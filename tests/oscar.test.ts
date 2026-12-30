/** OSCARplus postings as jobs: what is read, what is left out, and that nothing but the person sends one. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { OSCAR, PATHS } from "../src/config.js";
import { NeedsPerson } from "../src/oscar/board.js";
import { notForMe, readBoards, refusedByList, waitingOnOscar } from "../src/oscar/check.js";
import { statesAverage, forTerm, isOscar, jobsFrom, lengthRefused, oscarDate, postingUrl, wantsCover, whereIs, withPage, type ListPage, type PostingPage } from "../src/oscar/postings.js";
import { packageFor, sendWith } from "../src/oscar/send.js";
import { mergeDecided } from "../src/discover.js";
import { jobId, type Job } from "../src/jobs/normalize.js";
import { entryFor, loadQueue, mutateQueue } from "../src/jobs/queue.js";
import type { FitResult } from "../src/jobs/rate.js";
import { wantsOf } from "../src/jobs/wants.js";
import { loadProfile } from "../src/profile/schema.js";
import { countToday } from "../src/run/daily.js";
import { pickJobs } from "../src/run/pipeline.js";
import { Policy, policyRefuses } from "../src/run/policy.js";

const example = loadProfile(PATHS.profileExample);
const profile = { ...example, preferences: { ...example.preferences, terms: ["Summer 2027"], termMonths: { min: 4, max: 4 } } };
const headings = ["", "App Status", "Tags", "ID", "Job Title", "Organization", "Division", "Location", "App Deadline", ""];
const row = (number: string, title: string, place = "Toronto, ON", deadline = "Jan 20, 2027 11:59 PM") => ({ number, cells: ["Shortlist Apply", "", "NEW", number, title, "Example Power", "Hiring", place, deadline, ""] });
const list = (...rows: ReturnType<typeof row>[]): ListPage => ({ headings, rows, page: 1, more: false });
const pageOf = (over: [string, string][] = []): PostingPage => [["Position Type:", "Summer Paid Internship"], ["What Will you be Doing?:", "Build software for the grid in TypeScript and Python with a small team."], ...over, ["Application Deadline:", "January 20, 2027 11:59 PM"], ["Application Procedure:", "OscarPlus"], ["If by Website, go to:", "https://jobs.example.com/1"], ["Application Documents Required:", "Resume, Transcript"]];
const fit = (score = 0.8): FitResult => ({ score, decision: "apply", skipReason: null, reasons: [], components: {}, locationTier: "canada", answers: {} }) as unknown as FitResult;

describe("reading OSCARplus", () => {
  it("reads each column by its heading, and refuses a list it does not know", () => {
    const [j] = jobsFrom("ssc", list(row("100001", "Job Title: Software Co-op")));
    expect(j).toMatchObject({ title: "Software Co-op", company: "Example Power", locations: ["Toronto, ON"], deadline: "2027-01-20", ats: "oscar", source: "oscarplus:ssc" });
    expect(whereIs(j as Job)).toMatchObject({ number: "100001", board: { key: "ssc" } });
    expect(() => jobsFrom("ssc", { ...list(row("1", "x")), headings: headings.map(() => "?") })).toThrow(/other columns/);
  });

  it("keeps one posting apart from the next, and the two boards apart", () => {
    const ids = [postingUrl("ssc", "100001"), postingUrl("ssc", "100002"), postingUrl("coop", "100001")].map(jobId);
    expect(new Set(ids).size).toBe(3);
    expect(isOscar({ url: "https://oscarplusmcmaster.ca.example.com/x" })).toBe(false);
    expect(whereIs({ url: `${OSCAR.boards[0].page}?posting=1;alert(1)` })).toBeNull();
  });

  it("reads dates as the site writes them", () => {
    expect(oscarDate("Jan 4, 2027 11:59 PM")).toBe("2027-01-04");
    expect(oscarDate("September 30, 2027")).toBe("2027-09-30");
    expect(oscarDate("January\n21, 2027\n11:59 PM")).toBe("2027-01-21");
    expect(oscarDate("May, 15th, 2027 or June, 14th, 2027")).toBe("2027-05-15");
    expect(oscarDate("rolling")).toBeNull();
  });

  it("takes the term, the text and how to apply from the posting's page", () => {
    const [j] = jobsFrom("ssc", list(row("100001", "Software Co-op")));
    const full = withPage(j as Job, pageOf([["Employment Start Date:", "May 3, 2027"], ["Employment End Date:", "August 27, 2027"]]));
    expect(full.terms).toEqual(["Summer 2027"]);
    expect(full.applying).toMatchObject({ how: "OscarPlus", documents: ["Resume", "Transcript"], website: "https://jobs.example.com/1" });
    expect(full.description).toMatch(/Build software/);
    expect(full.description).not.toMatch(/OscarPlus|Deadline/);
    // The co-op board takes only whole packages, so a cover letter is always written for it.
    expect(wantsCover(full)).toBe(false);
    expect(wantsCover({ ...full, url: postingUrl("coop", "1") })).toBe(true);
  });

  it("leaves out what is closed, for another term, or much shorter or longer than asked", () => {
    const at = (title: string, deadline?: string) => jobsFrom("ssc", list(row("1", title, "Toronto, ON", deadline)))[0] as Job;
    expect(refusedByList(at("Software Co-op", "Dec 1, 2026 11:59 PM"), profile, "2026-12-30")).toMatch(/closed on 2026-12-01/);
    expect(refusedByList(at("Software Co-op, Winter 2027"), profile, "2026-12-30")).toMatch(/Winter 2027/);
    for (const t of ["Summer 2027 - Co-Op - Computer Science & IT - Durham Region", "2027 Software Engineer Intern (Summer)", "Co-op Student: Computer Science, Software & Data Science"]) expect(refusedByList(at(t), profile, "2026-12-30"), t).toBeNull();
    const dates = (a: string, b: string) => pageOf([["Employment Start Date:", a], ["Employment End Date:", b]]);
    const w = wantsOf(profile);
    expect(lengthRefused(at("Software Co-op"), dates("May 3, 2027", "August 20, 2027"), w)).toBeNull();
    expect(lengthRefused(at("Software Co-op"), dates("July 2, 2027", "August 27, 2027"), w)).toMatch(/not the 4 months/);
    expect(lengthRefused(at("Software Co-op"), dates("May 3, 2027", "April 28, 2028"), w)).toMatch(/not the 4 months/);
    expect(lengthRefused(at("Software Co-op"), dates("May, 15th, 2027 or June, 14th, 2027", "August, 6th, 2027 or September 3rd, 2027"), w)).toBeNull();
    expect(lengthRefused(at("Software Co-op"), pageOf(), w)).toBeNull();
  });
});

describe("what one-tap sending will not do", () => {
  const entry = (how: string, documents: string[]) => ({ job: { ...jobsFrom("ssc", list(row("100001", "Software Co-op")))[0]!, applying: { how, documents, website: "", extra: "" } } }) as unknown as Parameters<typeof packageFor>[0];
  const written = { resume: PATHS.profileExample, cover: PATHS.profileExample };

  it("leaves to the person what it cannot do whole", () => {
    expect(() => packageFor(entry("Apply on Employer website", ["Resume"]), example, written)).toThrow(/employer's own site/);
    expect(() => packageFor(entry("Apply on OSCARplus", ["Resume", "Other"]), example, written)).toThrow(/Other/);
    expect(() => packageFor(entry("Apply on OSCARplus", ["Resume", "Unofficial Transcript"]), { ...example, transcript: undefined }, written)).toThrow(/transcript/);
    expect(() => packageFor(entry("Apply on OSCARplus", ["Resume"]), example, null)).toThrow(/not written/);
    expect(packageFor(entry("Apply on OSCARplus", ["Resume"]), example, written).map((d) => d.kind)).toEqual(["resume"]);
  });

  it("never presses Submit again when OSCARplus does not show the application", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "jev-oscar-"));
    const files = { queue: path.join(dir, "queue.json"), rows: path.join(dir, "all.csv") };
    const job = entry("Apply on OSCARplus", ["Resume"]).job as Job;
    mutateQueue((q) => void (q.entries = [{ ...entryFor(job, null, null), status: "needs_review" }]), files.queue);
    let clicks = 0;
    const name = () => packageFor({ job } as Parameters<typeof packageFor>[0], example, written)[0]!.name;
    const oscar = { applyPage: async () => ({ selects: [{ type: "18", options: [{ value: "9", text: name() }] }] }), upload: async () => undefined, fillPackage: async () => true, submit: async () => void clicks++, marked: async () => false };
    const send = () => sendWith(oscar, job.id, example, written, files, new Date(2026, 11, 30));
    expect((await send()).say).toMatch(/did not show it as applied/);
    expect(loadQueue(files.queue).entries[0]?.status).toBe("submission_unknown");
    await expect(send()).rejects.toThrow(/not waiting/);
    expect(clicks).toBe(1);
  });

  it("flags a stated minimum average", () => {
    expect(statesAverage("Have a minimum average of 70% GPA (B-).")).toBe(true);
    expect(statesAverage("We work on average with small teams.")).toBe(false);
  });
});

describe("the co-op board", () => {
  const coop = (title: string, type: string, term = "2027 - Spring", status = "") => jobsFrom("coop", { headings: ["", "App Status", "Term", "ID", "Job Title", "Organization", "Division", "Position Type", "Location", "Applications", "App Deadline", ""], rows: [{ number: "7", cells: ["", status, term, "7", title, "Example Power", "Hiring", type, "-", "12", "Jan 20, 2027 11:59 PM", ""] }], page: 1, more: false });

  it("reads the school's spring term as the summer, and the length from its own column", () => {
    const why = (...a: Parameters<typeof coop>) => refusedByList(coop(...a)[0] as Job, profile, "2026-12-30");
    expect(coop("Full Stack Co-op", "4-month")[0]).toMatchObject({ terms: ["Summer 2027"], months: 4 });
    expect(why("Full Stack Co-op", "4-month")).toBeNull();
    expect(why("Full Stack Co-op", "16-month")).toMatch(/16 month term/);
    // The title says more than the column does.
    expect(why("Software Developer Co-op (4-16 months)", "16-month")).toBeNull();
    expect(why("Full Stack Co-op", "4-month", "2027 - Winter")).toMatch(/Winter 2027/);
    expect(coop("Full Stack Co-op", "4-month", "2027 - Spring", "Applied")).toEqual([]);
  });

  it("reads only the searches of a term asked for", () => {
    expect(forTerm("All Active Jobs - Spring - 2027", ["Summer 2027"])).toBe(true);
    expect(forTerm("All Active Jobs - Winter - 2027", ["Summer 2027"])).toBe(false);
    expect(forTerm("Summer Paid Internship", ["Summer 2027"])).toBe(true);
  });

  it("reads its dates and how to apply, and writes no cover letter an employer's own site did not ask for", () => {
    expect(oscarDate("05/01/2027")).toBe("2027-05-01");
    const full = withPage(coop("Full Stack Co-op", "4-month")[0] as Job, [["Position Start Date:", "05/01/2027"], ["Position Description:", "Build things."], ["Targeted Degrees and Disciplines:", "Many"], ["Application Documents Required:", "Resume, Unofficial Transcript"], ["Application Method:", "Apply on Employer website https://jobs.example.com/9"]]);
    expect(full.applying).toMatchObject({ how: "Apply on Employer website", website: "https://jobs.example.com/9", documents: ["Resume", "Unofficial Transcript"] });
    expect(full.description).not.toMatch(/Many|jobs\.example/);
    expect(wantsCover(full)).toBe(false);
  });
});

describe("a look at both boards", () => {
  const files = () => {
    const dir = mkdtempSync(path.join(tmpdir(), "jev-oscar-"));
    return { queue: path.join(dir, "queue.json"), rows: path.join(dir, "all.csv") };
  };
  const site = (rows: ReturnType<typeof row>[], read: string[] = []) => ({
    toBoard: async (b: { name: string }) => {
      if (b.name === "Engineering co-op") throw new NeedsPerson("locked", "Engineering co-op postings are closed to you: accept the conditions");
    },
    searches: async () => ["Summer Paid Internship"],
    search: async (_: string, visit: (l: ListPage) => Promise<boolean>) => void (await visit(list(...rows))),
    read: async (n: string) => (read.push(n), n === "100009" ? null : pageOf()),
  });
  const deps = (f: ReturnType<typeof files>) => ({ rate: async () => fit(), now: () => new Date(2026, 11, 30, 12), log: () => undefined, files: f });

  it("reads the open board when the other is closed, and hands what fits to the person", async () => {
    const f = files();
    const read: string[] = [];
    const rows = [row("100001", "Software Co-op"), row("100002", "Software Co-op, Fall 2026"), row("100009", "Web Developer Intern")];
    const c = await readBoards(site(rows, read), profile, deps(f));
    expect(c).toMatchObject({ seen: 3, fit: 1, later: 1, problems: [{ kind: "locked" }] });
    // One ruled out by its title is never opened.
    expect(read).toEqual(["100001", "100009"]);
    const q = loadQueue(f.queue).entries;
    expect(q.map((e) => [e.job.title, e.status])).toEqual([["Software Co-op", "needs_review"], ["Software Co-op, Fall 2026", "skipped"]]);
    // The next look opens only the one that could not be read before.
    read.length = 0;
    await readBoards(site(rows, read), profile, deps(f));
    expect(read).toEqual(["100009"]);
  });

  it("opens no more than its limit in one look", async () => {
    const f = files();
    const read: string[] = [];
    const rows = Array.from({ length: OSCAR.maxOpened + 5 }, (_, i) => row(String(200000 + i), "Software Co-op"));
    const c = await readBoards(site(rows, read), profile, deps(f));
    expect(read.length).toBe(OSCAR.maxOpened);
    expect(c.later).toBe(5);
  });

  it("is never sent by a run, whatever its status, and stays when a search does not see it", async () => {
    const f = files();
    await readBoards(site([row("100001", "Software Co-op")]), profile, deps(f));
    const [e] = loadQueue(f.queue).entries;
    if (!e) throw new Error("no entry");
    const queued = { ...e, status: "queued" as const };
    expect(pickJobs([queued], [], { count: 5, dry: false }).picked).toEqual([]);
    expect(pickJobs([queued], [e.job.id], { count: 1, dry: true })).toMatchObject({ picked: [], refused: [{ why: expect.stringMatching(/sent by you/) }] });
    expect(policyRefuses(queued, Policy.parse({}))).toMatch(/OSCARplus/);
    expect(mergeDecided([{ ...e, status: "skipped" }], [])).toHaveLength(1);
    // What the person sends there does not use up the tool's own number for the day.
    const now = new Date();
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    expect(countToday([{ ...e, status: "applied", appliedAt: now.toISOString() }], day).sent).toBe(0);
  });

  it("shows the soonest deadline first, drops what has closed, and sets aside what the person passes on", async () => {
    const f = files();
    await readBoards(site([row("100001", "Software Co-op"), row("100002", "Backend Co-op")]), profile, deps(f));
    const q = loadQueue(f.queue).entries;
    (q[0] as { job: { deadline: string } }).job.deadline = "2027-01-25";
    expect(waitingOnOscar(q, "2026-12-30").map((e) => e.job.id)).toEqual([q[1]?.job.id, q[0]?.job.id]);
    expect(waitingOnOscar(q, "2027-01-22").map((e) => e.job.id)).toEqual([q[0]?.job.id]);
    const id = q[0]?.job.id as string;
    expect(notForMe(id, f).status).toBe("skipped");
    expect(() => notForMe(id, f)).toThrow(/not waiting/);
  });
});
