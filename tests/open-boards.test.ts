import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { searchSteps } from "../src/report/keepSearching.js";
import { parseAdzuna, parseCanadaCoop, parseHimalayas, parseJobBank, parseJobicy, parseRemotive } from "../src/sources/openBoards.js";
import { turn } from "../src/util/http.js";

const feed = readFileSync(new URL("./fixtures/jobbank-feed.xml", import.meta.url), "utf8");

describe("open job boards", () => {
  it("reads Job Bank's feed", () => {
    const jobs = parseJobBank(feed);
    expect(jobs).toHaveLength(2);
    expect(jobs[0]).toMatchObject({ source: "jobbank", company: "Maarut", title: "cloud architect", url: "https://www.jobbank.gc.ca/jobsearch/jobposting/51018657", locations: ["Toronto (ON), Canada"], postedAt: "2027-01-01" });
  });
  it("keeps the link each board asks readers to use, and leaves a broken row out", () => {
    const h = parseHimalayas({ jobs: [{ title: "Software Intern", companyName: "Acme", employmentType: "Intern", locationRestrictions: ["Canada"], pubDate: 1798563385, applicationLink: "https://himalayas.app/companies/acme/jobs/software-intern" }, { title: "no link" }] });
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ locations: ["Remote, Canada"], terms: ["N/A"], postedAt: "2026-12-29" });
    const r = parseRemotive({ jobs: [{ title: "Junior Developer", company_name: "Acme", url: "https://remotive.com/remote-jobs/x/1", candidate_required_location: "Worldwide", publication_date: "2027-01-01T10:00:00" }] });
    expect(r[0]).toMatchObject({ source: "remotive", locations: ["Remote, Worldwide"], terms: [] });
    const j = parseJobicy({ jobs: [{ jobTitle: "Intern", companyName: "A &amp; B", url: "https://jobicy.com/jobs/1-intern", jobGeo: "Canada", jobType: ["internship"] }] });
    expect(j[0]).toMatchObject({ company: "A & B", terms: ["N/A"] });
  });
  it("reads the Canadian early-career file and Adzuna", () => {
    const c = parseCanadaCoop({ roles: [{ company: "AbbVie", title: "Intern", url: "https://jobs.smartrecruiters.com/AbbVie/1", location: "Montreal, QC", term: "Summer 2027", posted: "2026-12-22" }] });
    expect(c[0]).toMatchObject({ source: "canada-coop", locations: ["Montreal, QC, Canada"], terms: ["Summer 2027"] });
    const a = parseAdzuna({ results: [{ title: "<strong>Software</strong> Co-op", redirect_url: "https://www.adzuna.ca/land/ad/1", company: { display_name: "Acme" }, location: { display_name: "Hamilton, Ontario" }, created: "2027-01-01T00:00:00Z" }] });
    expect(a[0]).toMatchObject({ title: "Software Co-op", locations: ["Hamilton, Ontario, Canada"] });
  });
  it("makes requests to a site that asks for a pause wait their turn", async () => {
    const delays = { "slow.test": 40 };
    const started = Date.now();
    await turn("https://slow.test/a", delays);
    await turn("https://slow.test/b", delays);
    expect(Date.now() - started).toBeGreaterThanOrEqual(35);
  });
});

describe("searching while the app is up", () => {
  const checked = (kind?: string) => ({ at: "2027-01-02T00:00:00Z", seen: 0, fit: 0, later: 0, problems: kind ? [{ kind, say: "x" }] : [] });
  it("reads OSCARplus first, only when the person has signed in, and never sends", () => {
    expect(searchSteps(true, checked())).toEqual([["oscar", "check"], ["discover"]]);
    expect(searchSteps(true, checked("signed_out"))).toEqual([["discover"]]);
    expect(searchSteps(true, null)).toEqual([["discover"]]);
    expect(searchSteps(false, checked())).toEqual([]);
  });
});
