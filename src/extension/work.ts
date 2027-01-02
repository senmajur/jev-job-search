/**
 * What the extension's buttons do. Each is the tool's own work on the page the person has open: the
 * job is read and rated like any other, its resume is written from the profile, and its form is
 * filled, checked and sent by the same code as in the tool's window. One piece of work at a time.
 */
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { PATHS } from "../config.js";
import { lendTab, returnTab } from "../browser/cdp.js";
import { reachForm } from "../browser/formRunner.js";
import { loadReport } from "../browser/report.js";
import { mutateSession } from "../browser/session.js";
import { documentsFor, setDocumentPolicy, tailorJob } from "../documents/tailor.js";
import { decidePageState } from "../forms/pageState.js";
import { JevClient } from "../jev/client.js";
import { addJob } from "../jobs/addJob.js";
import { jobId, type Job } from "../jobs/normalize.js";
import type { RawPosting } from "../jobs/postingPage.js";
import { loadQueue, type QueueEntry } from "../jobs/queue.js";
import { isOscar } from "../oscar/postings.js";
import { loadProfile, type Profile } from "../profile/schema.js";
import { buildNeeds, type Needs } from "../report/needs.js";
import { carryOn, record, recordApplied } from "../run/pipeline.js";
import { acquireRun, currentRun } from "../util/store.js";
import { TabLink } from "./link.js";

/** save: queued for the next run. tailor: its documents only. fill: filled and left for the person. apply: filled, and sent when everything checks out. */
export type Action = "save" | "tailor" | "fill" | "apply";
export type Work = { key: string; action: Action; url: string; jobId: string | null; say: string; done: boolean; ok: boolean };

export const FILLED = "filled in your own Chrome and not sent: check it there, then press Send it";
const ONLY_RESUME = "you asked for its resume only. Nothing applies to it by itself";
const REQUEUED = ["queued", "skipped", "failed", "blocked"];

/** The parts that reach outside this file, so a test can stand in for them. */
export type Parts = { jev: () => JevClient; profile: () => Profile; add: typeof addJob; tailor: typeof tailorJob; reach: typeof reachForm; carry: typeof carryOn };
const REAL: Parts = { jev: () => new JevClient(), profile: loadProfile, add: addJob, tailor: tailorJob, reach: reachForm, carry: carryOn };

let now: { work: Work; link: TabLink | null } | null = null;

export class CannotStart extends Error {}

const host = (url: string): string => {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
};
const reportUrl = (id: string): string => {
  try {
    return loadReport(id).url;
  } catch {
    return "";
  }
};

/**
 * The job a page belongs to. Its own address says it; on a later page of a form, whose address names
 * no posting, it is the job this tab was last worked on for, as long as the tab is still on that site.
 */
export function jobAt(url: string, before: string | null, entries: QueueEntry[] = loadQueue().entries): QueueEntry | null {
  const id = jobId(url);
  const own = entries.find((e) => e.job.id === id);
  if (own) return own;
  const last = before ? entries.find((e) => e.job.id === before) : undefined;
  return last && host(url) !== "" && [host(reportUrl(last.job.id)), host(last.job.url)].includes(host(url)) ? last : null;
}

/** What has to be set up before a button can work, in words for the person, or null. */
export function notSetUp(p: Parts = REAL): string | null {
  if (!existsSync(PATHS.profile)) return "Fill in your profile on the dashboard first.";
  try {
    p.profile();
  } catch {
    return "Your profile has something missing. Open the dashboard and look at the Profile screen.";
  }
  try {
    p.jev();
  } catch {
    return "Your Jev key is missing. Put it in the .env file in the tool's folder, then start the tool again.";
  }
  return null;
}

/** Starts one piece of work and returns at once. The caller lends the tab when the answer has a link. */
export function start(action: Action, page: { url: string; before: string | null; raw: RawPosting }, parts: Parts = REAL): { work: Work; link: TabLink | null } {
  if (now && !now.work.done) throw new CannotStart("It is still working on another page. Wait for that one to finish.");
  const missing = notSetUp(parts);
  if (missing) throw new CannotStart(missing);
  const known = jobAt(page.url, page.before);
  if (isOscar({ url: page.url }) || (known && isOscar(known.job))) throw new CannotStart("An OSCARplus posting is sent with its own Send it button.");
  if (known?.status === "applied" && action !== "tailor") throw new CannotStart(`You already applied to ${known.job.company} for this job.`);
  const drives = action === "fill" || action === "apply";
  let release: (() => void) | null = null;
  if (drives) {
    // The daily run may take any job in the queue, so the two never work at the same time.
    if (currentRun()) throw new CannotStart("The tool is busy with other applications. Press Save for later, and this one goes out with the next run.");
    release = acquireRun(`extension ${action}`);
  }
  const work: Work = { key: randomBytes(8).toString("hex"), action, url: page.url, jobId: known?.job.id ?? null, say: "Reading the job", done: false, ok: false };
  const link = drives ? new TabLink() : null;
  now = { work, link };
  void run(work, link, page, known, parts)
    .then(
      (r) => Object.assign(work, r),
      (err: unknown) => Object.assign(work, { ok: false, say: link?.why ? `Stopped: ${link.why}. Nothing was sent unless the page says so.` : err instanceof Error ? err.message : String(err) }),
    )
    .finally(() => {
      link?.end();
      release?.();
      work.done = true;
    });
  return { work, link };
}

async function run(work: Work, link: TabLink | null, page: { url: string; raw: RawPosting }, known: QueueEntry | null, p: Parts): Promise<Pick<Work, "ok" | "say">> {
  const jev = p.jev();
  const profile = p.profile();
  const { action } = work;
  const onPosting = !known || jobId(page.url) === known.job.id;
  // A job the tool set aside, sent or is unsure about keeps its place. Only one that was never worked on is put first.
  const add = !known || (action === "save" && REQUEUED.includes(known.status));
  // Kept out of the runs' reach while only its resume is asked for, and until this fill has settled it.
  const entry = add ? await p.add(jev, profile, known?.job.url ?? page.url, { signsInByHand: true, page: page.raw, ...(action === "save" ? {} : { holdFor: action === "tailor" ? ONLY_RESUME : FILLED }) }) : known;
  const id = entry.job.id;
  work.jobId = id;
  if (action === "save") return { ok: true, say: entry.status === "queued" ? "Saved. It goes out with the next run." : "This job is already in your records." };
  const wish = profile.preferences.coverLetter;
  work.say = "Writing your resume for this job";
  const written = await p.tailor(profile, entry, { cover: action === "tailor" && !!wish && wish !== "never" });
  if (action === "tailor") return { ok: true, say: `Your resume is ready${written.cover ? ", with a cover letter" : ""}.` };

  work.say = "Filling in the form. Keep this tab in front";
  setDocumentPolicy({ resume: true, cover: wish === "when_asked", ...(wish === "when_required" ? { coverIfRequired: true } : {}) });
  const tab = `lent-${work.key}`;
  lendTab({ id: tab, type: "page", url: page.url, title: "", webSocketDebuggerUrl: "" }, (link as TabLink).open);
  try {
    mutateSession((s) => void (s[id] = { targetId: tab, url: page.url, state: "filling", since: new Date().toISOString() }));
    // Only a posting is left for its form. A later page of a form stays where the person has it.
    if (onPosting && entry.status !== "submission_unknown") await p.reach(entry.job as Job);
    const r = await p.carry(jev, id, { submit: action === "apply", quiet: true, tab });
    if (r.sent) return { ok: true, say: "Sent. It is in your records." };
    // A form filled for the person to send is theirs from here: no run takes it up and sends it as well.
    if (r.status === "in_progress") {
      record(id, "awaiting_user_action", FILLED, {}, "unknown");
      return { ok: true, say: "Filled in. Check it, then press Send it." };
    }
    return { ok: false, say: r.reason ?? "The form is not finished." };
  } catch (err) {
    const left = loadQueue().entries.find((e) => e.job.id === id);
    if (left?.status === "in_progress") record(id, "needs_review", `the fill in your own Chrome stopped: ${(link?.why || (err instanceof Error ? err.message : String(err))).slice(0, 160)}`);
    throw err;
  } finally {
    returnTab(tab);
    mutateSession((s) => void delete s[id]);
  }
}

/** The link of the work that is going on, for the extension that lent the tab to it. */
export const linkFor = (key: string): TabLink | null => (now?.work.key === key ? now.link : null);

export type JobView = { id: string; company: string; title: string; score: number | null; status: string; reason: string; resume: boolean; cover: boolean; filled: boolean };
export type PanelState = { setup: string | null; job: JobView | null; work: Work | null; questions: Needs["questions"][number] | null; oscar: Needs["oscar"]; needs: number };

/** What the panel shows for the page in front. */
export function panelState(url: string, before: string | null, parts: Parts = REAL): PanelState {
  const entries = loadQueue().entries;
  const e = jobAt(url, before, entries);
  const needs = buildNeeds(entries);
  const docs = e ? documentsFor(e.job.id) : null;
  return {
    setup: notSetUp(parts),
    job: e ? { id: e.job.id, company: e.job.company, title: e.job.title, score: e.fit?.score ?? null, status: e.status, reason: e.statusReason ?? "", resume: !!docs, cover: !!docs?.cover, filled: e.status === "awaiting_user_action" } : null,
    work: now?.work ?? null,
    questions: (e && needs.questions.find((q) => q.id === e.job.id)) || null,
    oscar: needs.oscar,
    needs: needs.oscar.length + needs.waiting.length + needs.questions.length + needs.unconfirmed.length + needs.mail.length,
  };
}

/** Statuses in which the person may be finishing a form by hand. */
const THEIRS = ["awaiting_user_action", "submission_unknown", "needs_review"];

/** The person finished a form themselves, and its tab now shows something else: a confirmation is recorded, anything else changes nothing. */
export async function seenAfter(id: string, url: string, text: string, parts: Parts = REAL): Promise<boolean> {
  const e = loadQueue().entries.find((x) => x.job.id === id);
  if (!e || !THEIRS.includes(e.status) || (now && !now.work.done) || ![host(reportUrl(id)), host(e.job.url)].includes(host(url))) return false;
  const s = await decidePageState(parts.jev(), text, url, id);
  if (s.state !== "submitted") return false;
  recordApplied(id);
  return true;
}
