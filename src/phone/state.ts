/**
 * What the phone is shown: what needs the person, and what was sent. The profile, the policy,
 * the accounts and every job that was only considered stay on the laptop.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { PHONE } from "../config.js";
import { documentsFor } from "../documents/tailor.js";
import { loadQueue } from "../jobs/queue.js";
import { loadRows } from "../log/csv.js";
import { buildReport, type Report } from "../report/data.js";
import { buildNeeds, type Needs } from "../report/needs.js";

export type Paper = { slot: string; mark: string; file: string };
export type PhoneState = {
  at: number;
  /** When the schedule next looks for jobs, or null when nothing is scheduled. */
  next: string | null;
  running: boolean;
  totals: Pick<Report["totals"], "applied" | "appliedToday" | "queued">;
  needs: Needs;
  /** For each OSCARplus posting, the mark of the documents that go with it: a tap names the ones the person saw. */
  papers: Record<string, string>;
  sent: { id: string; company: string; role: string; on: string; board: string; response: string; link: string }[];
};

const markOf = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 16);

/** The documents written for a posting, each with the slot it travels in and a mark of its bytes. */
export function papersFor(id: string, find: typeof documentsFor = documentsFor): Paper[] {
  const d = find(id);
  if (!d) return [];
  return ([["resume", d.resume], ["cover", d.cover]] as const).flatMap(([kind, file]) => (file ? [{ slot: `doc:${id}:${kind}`, mark: markOf(file), file }] : []));
}
export const marksOf = (papers: Paper[]): string => papers.map((p) => p.mark).join("-");

export function buildState(o: { next: string | null; running: boolean; now?: number }): { state: PhoneState; papers: Paper[] } {
  const needs = buildNeeds(loadQueue().entries);
  needs.oscar = needs.oscar.slice(0, PHONE.maxOscar).map((x) => ({ ...x, extra: x.extra.slice(0, 1500) }));
  const report = buildReport(loadRows());
  const each = needs.oscar.map((x) => ({ id: x.id, papers: papersFor(x.id) }));
  const sent = report.rows
    .filter((r) => r.status_key === "applied")
    .sort((a, b) => b.applied_on.localeCompare(a.applied_on))
    .slice(0, PHONE.maxSent)
    .map((r) => ({ id: r.job_id, company: r.company, role: r.role, on: r.applied_on, board: r.ats, response: r.response, link: r.job_link }));
  const { applied, appliedToday, queued } = report.totals;
  return {
    state: { at: o.now ?? Date.now(), next: o.next, running: o.running, totals: { applied, appliedToday, queued }, needs, papers: Object.fromEntries(each.map((e) => [e.id, marksOf(e.papers)])), sent },
    papers: each.flatMap((e) => e.papers),
  };
}
