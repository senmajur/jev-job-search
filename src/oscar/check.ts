/**
 * One look at OSCARplus: read the lists, open the postings not seen before, rate them like any
 * other job, and write a resume and a cover letter for the ones that fit. What fits waits for the
 * person: nothing is sent from here.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { z } from "zod";
import { CACHE, JEV, OSCAR, PATHS } from "../config.js";
import { documentsFor, tailorJob } from "../documents/tailor.js";
import type { JevClient } from "../jev/client.js";
import { workRightsReason } from "../jobs/countries.js";
import { preFilter } from "../jobs/hardFilters.js";
import type { Job } from "../jobs/normalize.js";
import { entryFor, loadQueue, mutateQueue, sortEntries, updateEntry, type QueueEntry } from "../jobs/queue.js";
import { rateJob, type FitResult } from "../jobs/rate.js";
import { termRefused } from "../jobs/terms.js";
import { avoidedCompany, levelRefusedByTitle, wantsOf } from "../jobs/wants.js";
import type { Answer } from "../jev/types.js";
import { loadRows, saveRows, upsertEntries } from "../log/csv.js";
import { usStatus, type Profile } from "../profile/schema.js";
import { localDay } from "../run/daily.js";
import { KeyedCache } from "../util/cache.js";
import { withStore, writeAtomic } from "../util/store.js";
import { truncate } from "../util/text.js";
import { NeedsPerson, type Oscar } from "./board.js";
import { isOscar, jobsFrom, lengthRefused, wantsCover, whereIs, withPage } from "./postings.js";

export const READY = "OSCARplus: ready for you to send";

export const LastCheck = z.object({ at: z.string(), seen: z.number(), fit: z.number(), later: z.number(), problems: z.array(z.object({ kind: z.string(), say: z.string() })) });
export type LastCheck = z.infer<typeof LastCheck>;

export function loadLastCheck(file: string = PATHS.oscar): LastCheck | null {
  if (!existsSync(file)) return null;
  try {
    return LastCheck.parse(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return null;
  }
}
export const saveLastCheck = (c: LastCheck, file: string = PATHS.oscar): void => writeAtomic(file, JSON.stringify(c, null, 2));

/** Why a posting is out before its page is opened, or null. */
export function refusedByList(job: Job, profile: Profile, today: string): string | null {
  const wants = wantsOf(profile);
  if (job.deadline && job.deadline < today) return `closed on ${job.deadline}`;
  return avoidedCompany(job.company, wants) ?? workRightsReason(job, profile.workAuthorization) ?? preFilter(job, new Date(), () => false, usStatus(profile)) ?? levelRefusedByTitle(job.title, wants) ?? termRefused(job, wants);
}

type Files = { queue?: string; rows?: string };
const save = (found: QueueEntry[], files: Files) =>
  withStore(() => {
    mutateQueue((q) => {
      const had = new Set(q.entries.map((e) => e.job.id));
      q.entries = sortEntries([...q.entries, ...found.filter((e) => !had.has(e.job.id))]);
    }, files.queue);
    saveRows(upsertEntries(loadRows(files.rows), found), files.rows);
  });

export type CheckDeps = {
  /** Rates one posting. */
  rate: (job: Job) => Promise<FitResult>;
  now: () => Date;
  log: (line: string) => void;
  files?: Files;
};

/** Reads both boards and puts what is new in the queue. A board that is closed to the person does not keep the other from being read. */
export async function readBoards(oscar: Pick<Oscar, "toBoard" | "searches" | "search" | "read">, profile: Profile, deps: CheckDeps): Promise<LastCheck> {
  const today = localDay(deps.now());
  const known = new Set(loadQueue(deps.files?.queue).entries.map((e) => e.job.id));
  const check: LastCheck = { at: deps.now().toISOString(), seen: 0, fit: 0, later: 0, problems: [] };
  const wants = wantsOf(profile);
  let opened = 0;
  for (const board of OSCAR.boards) {
    try {
      await oscar.toBoard(board);
      const names = await oscar.searches(board, wants.terms);
      if (!names.length) check.problems.push({ kind: "changed", say: `The ${board.name} board has none of the searches the tool knows.` });
      for (const [i, name] of names.entries()) {
        if (i) await oscar.toBoard(board);
        deps.log(`[oscar] ${board.name}: ${name}`);
        await oscar.search(name, async (list) => {
          for (const job of jobsFrom(board.key, list)) {
            if (known.has(job.id)) continue;
            const out = refusedByList(job, profile, today);
            if (!out && opened >= OSCAR.maxOpened) {
              check.later++;
              continue;
            }
            known.add(job.id);
            check.seen++;
            if (out) {
              save([entryFor(job, null, out)], deps.files ?? {});
              continue;
            }
            opened++;
            const text = await oscar.read((whereIs(job) as { number: string }).number);
            // A page that could not be read is left out of the queue, so the next check tries it again.
            if (!text) {
              check.later++;
              continue;
            }
            const full = withPage(job, text);
            full.description = truncate(full.description ?? "", JEV.maxDescriptionChars);
            const late = refusedByList(full, profile, today) ?? lengthRefused(full, text, wants);
            const e = entryFor(full, late ? null : await deps.rate(full), late);
            // Only the person sends here, so a match is theirs from the start and never sits in the queue a run takes from.
            if (e.status === "queued") {
              e.status = "needs_review";
              e.statusReason = `${READY}${full.deadline ? ` by ${full.deadline}` : ""}`;
              check.fit++;
              deps.log(`[oscar] fits: ${full.company} | ${full.title}`);
            }
            save([e], deps.files ?? {});
          }
          return true;
        });
      }
    } catch (err) {
      if (err instanceof NeedsPerson && err.kind === "signed_out") throw err;
      check.problems.push({ kind: err instanceof NeedsPerson ? err.kind : "failed", say: err instanceof Error ? err.message : String(err) });
    }
  }
  return check;
}

export const rater = (jev: JevClient, profile: Profile) => {
  const ratings = CACHE.ratings ? new KeyedCache<Record<string, Answer>>(PATHS.ratings) : undefined;
  return { rate: (job: Job) => rateJob(jev, job, profile, new Date(), ratings), done: () => ratings?.save() };
};

/** The postings that wait for the person, soonest deadline first. One whose deadline has passed is left out. */
export function waitingOnOscar(entries: QueueEntry[], today: string): QueueEntry[] {
  return entries
    .filter((e) => isOscar(e.job) && (e.status === "needs_review" || e.status === "queued") && !(e.job.deadline && e.job.deadline < today))
    .sort((a, b) => (a.job.deadline ?? "9999").localeCompare(b.job.deadline ?? "9999") || (b.fit?.score ?? 0) - (a.fit?.score ?? 0));
}

/** Writes the documents the waiting postings still lack, soonest deadline first. Says how many were written. */
export async function writeDocuments(profile: Profile, log: (l: string) => void, most: number = OSCAR.maxWritten): Promise<number> {
  let written = 0;
  for (const e of waitingOnOscar(loadQueue().entries, localDay(new Date()))) {
    if (written >= most) break;
    const cover = wantsCover(e.job as Job);
    const have = documentsFor(e.job.id, profile);
    if (have && (!cover || have.cover)) continue;
    try {
      const d = await tailorJob(profile, e, { cover });
      written++;
      const big = [d.resume, d.cover].filter((f): f is string => !!f && statSync(f).size > OSCAR.maxFileBytes);
      log(`[oscar] wrote documents for ${e.job.company} | ${e.job.title}${big.length ? ". One is over the 1 MB OSCARplus takes" : ""}`);
    } catch (err) {
      log(`[oscar] no documents for ${e.job.company} | ${e.job.title}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return written;
}

/** Sets a posting aside because the person does not want it. */
export function notForMe(id: string, files: Files = {}): QueueEntry {
  return withStore(() => {
    const e = mutateQueue((q) => {
      const was = q.entries.find((x) => x.job.id === id);
      if (!was || !isOscar(was.job) || (was.status !== "needs_review" && was.status !== "queued")) throw new Error("that posting is not waiting for you any more. Reload the page.");
      return updateEntry(q, id, { status: "skipped", statusReason: "you passed on it" });
    }, files.queue);
    saveRows(upsertEntries(loadRows(files.rows), [e]), files.rows);
    return e;
  });
}
