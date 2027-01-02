/**
 * Sends one OSCARplus application, on the person's own tap and never otherwise: no run, command or
 * schedule calls this. It uploads the documents written for the posting, puts them in a new package,
 * reads the choices back, and presses Submit Application once.
 */
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { ensureBrowser } from "../browser/cdp.js";
import { OSCAR } from "../config.js";
import { documentsFor } from "../documents/tailor.js";
import type { Job } from "../jobs/normalize.js";
import { loadQueue, mutateQueue, updateEntry, type QueueEntry } from "../jobs/queue.js";
import { loadRows, saveRows, upsertEntries } from "../log/csv.js";
import { loadProfile, type Profile } from "../profile/schema.js";
import { localDay } from "../run/daily.js";
import { acquireRun, withStore } from "../util/store.js";
import { NeedsPerson, Oscar, type PackageSelect } from "./board.js";
import { waitingOnOscar } from "./check.js";
import { sentThere, wantsCover, whereIs } from "./postings.js";

export type Doc = { kind: keyof typeof OSCAR.docTypes; type: string; name: string; file: string };
type Files = { queue?: string; rows?: string };

const cannot = (why: string) => new NeedsPerson("changed", `${why} Nothing was sent.`);

/** The files this application needs, or why the tool cannot send it. */
export function packageFor(e: QueueEntry, profile: Profile, written: { resume: string; cover: string | null } | null): Doc[] {
  const job = e.job as Job;
  const at = whereIs(job);
  if (!at) throw cannot("That posting is not on OSCARplus.");
  if (!sentThere(job)) throw cannot("This posting is applied to on the employer's own site.");
  if (!written) throw cannot("Its documents are not written yet.");
  const asked = job.applying?.documents ?? [];
  const unknown = asked.filter((d) => !/resume|cover|transcript/i.test(d));
  if (unknown.length) throw cannot(`It also asks for: ${unknown.join(", ")}. Add that yourself on OSCARplus.`);
  const wanted: [Doc["kind"], string | null | undefined][] = [["resume", written.resume]];
  if (wantsCover(job)) wanted.push(["cover", written.cover]);
  if (at.board.everyDocument || asked.some((d) => /transcript/i.test(d))) wanted.push(["transcript", profile.transcript?.path]);
  return wanted.map(([kind, file]) => {
    if (!file) throw cannot(kind === "transcript" ? "It asks for your unofficial transcript. Add it on the Profile screen." : "Its cover letter is not written yet.");
    if (statSync(file).size > OSCAR.maxFileBytes) throw cannot(`The ${kind} is over the 1 MB OSCARplus takes.`);
    // The name carries the file's own mark, so an older upload is never sent in its place.
    const mark = createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 6);
    return { kind, type: OSCAR.docTypes[kind], name: `JEV ${at.number} ${kind} ${mark}`, file };
  });
}

/** Which uploaded document goes in each box of the package, or null when one of ours is not there yet. */
export function picksFor(selects: PackageSelect[], docs: Doc[]): [string, string][] | null {
  const picks: [string, string][] = [];
  for (const s of selects) {
    const doc = docs.find((d) => d.type === s.type);
    if (!doc) throw cannot("OSCARplus asks for a document the posting did not name.");
    const found = s.options.find((o) => o.text === doc.name || o.text.startsWith(`${doc.name} (`));
    if (!found) return null;
    picks.push([s.type, found.value]);
  }
  return picks;
}

const record = (id: string, patch: Partial<QueueEntry>, files: Files) =>
  withStore(() => {
    const e = mutateQueue((q) => updateEntry(q, id, patch), files.queue);
    saveRows(upsertEntries(loadRows(files.rows), [e]), files.rows);
  });

export type Sender = Pick<Oscar, "applyPage" | "upload" | "fillPackage" | "submit" | "marked">;

export async function sendWith(oscar: Sender, id: string, profile: Profile, written: Parameters<typeof packageFor>[2], files: Files = {}, now = new Date()): Promise<{ ok: boolean; say: string }> {
  // Read again here, under the run lock: a posting already clicked or passed on is no longer waiting.
  const e = waitingOnOscar(loadQueue(files.queue).entries, localDay(now)).find((x) => x.job.id === id);
  if (!e) throw cannot("That posting is not waiting for you any more. Reload the page.");
  const docs = packageFor(e, profile, written);
  const { board, number } = whereIs(e.job as Job)!;

  let page = await oscar.applyPage(board, number);
  let picks = page.selects?.length ? picksFor(page.selects, docs) : null;
  if (!picks) {
    for (const [i, d] of docs.entries()) {
      if (i) page = await oscar.applyPage(board, number);
      await oscar.upload(d.name, d.type, d.file);
    }
    page = await oscar.applyPage(board, number);
    picks = page.selects?.length ? picksFor(page.selects, docs) : null;
  }
  if (!picks) throw cannot("The uploaded documents did not show in the application.");
  if (!picks.some(([type]) => type === OSCAR.docTypes.resume)) throw cannot("The application has no box for a resume.");
  if (!(await oscar.fillPackage(`JEV ${number}`, picks))) throw cannot("The package did not take the choices.");

  // Written down before the click: from here on it may be with the employer, and is never sent again by itself.
  record(id, { status: "submission_unknown", statusReason: "Submit was pressed on OSCARplus" }, files);
  await oscar.submit();
  if (await oscar.marked(board, number, profile.preferences.terms).catch(() => false)) {
    record(id, { status: "applied", statusReason: "sent on OSCARplus on your tap", appliedAt: new Date().toISOString() }, files);
    return { ok: true, say: "Sent. OSCARplus shows it as applied." };
  }
  return { ok: true, say: "Submit was pressed, but OSCARplus did not show it as applied yet. Check there, then say which on this page. It will not be sent again." };
}

export async function sendPosting(id: string): Promise<{ ok: boolean; say: string }> {
  const release = acquireRun("oscar send");
  try {
    const profile = loadProfile();
    const written = documentsFor(id, profile);
    await ensureBrowser();
    const oscar = await Oscar.open();
    try {
      return await sendWith(oscar, id, profile, written);
    } finally {
      oscar.close();
    }
  } finally {
    release();
  }
}
