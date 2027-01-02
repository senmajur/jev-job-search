/**
 * The dashboard server: serves the page and the records from your own machine, and takes what
 * the page sends: a status change, an answer to an open question, your daily policy, the
 * schedule, your profile and resume. It listens on localhost only, answers only its own page, and takes a change only with
 * the token it gave that page when it started.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { z } from "zod";
import { documentsFor } from "../documents/tailor.js";
import { DAILY, DOCUMENTS, EXTENSION, PATHS, REPORT } from "../config.js";
import { answerExtension, fromExtension, leaveToken } from "../extension/routes.js";
import { loadQueue, mutateQueue, Response as ReplyKind, RUN_OWNED, updateEntry } from "../jobs/queue.js";
import { loadRows, saveRows, upsertEntry } from "../log/csv.js";
import { NeedsPerson } from "../oscar/board.js";
import { notForMe } from "../oscar/check.js";
import { whereIs } from "../oscar/postings.js";
import { sendPosting } from "../oscar/send.js";
import { showPosting } from "../oscar/show.js";
import { loadDaily, localDay, requestStop, stopRequested } from "../run/daily.js";
import { settleReview } from "../run/inbox.js";
import { BadProfile, ProfileMoved, profileForForm, saveProfile, saveResume, saveTranscript } from "../profile/form.js";
import { loadPolicy, Policy } from "../run/policy.js";
import { installSchedule, nextRun, removeSchedule, scheduleStatus } from "../run/schedule.js";
import { currentRun, withStore, writeAtomic } from "../util/store.js";
import { Phone } from "../phone/link.js";
import { qrSvg } from "../phone/qr.js";
import { buildState } from "../phone/state.js";
import { tapActions } from "../phone/taps.js";
import { buildReport, StatusChange } from "./data.js";
import { buildNeeds, saveAnswers, showForm, Stale } from "./needs.js";
import { reportPage } from "./page.js";

/** Applies one change from the page: the queue entry and the record row both move. A job a live run is working on is refused. */
export function applyStatusChange(c: StatusChange, files: { queue?: string; rows?: string } = {}): { company: string; title: string } {
  return withStore(() => {
    const e = mutateQueue((q) => {
      const was = q.entries.find((x) => x.job.id === c.id);
      if (c.status && was && RUN_OWNED.includes(was.status) && currentRun()) throw new Busy(`a run is working on ${was.job.company} right now`);
      // The page may be old: a status is changed only from the one the person was looking at.
      if (c.status && was && c.was !== undefined && c.was !== was.status) throw new Busy(`${was.job.company} changed since this page was loaded. Nothing was changed. Reload the page.`);
      return updateEntry(q, c.id, {
        ...(c.status ? { status: c.status, statusReason: c.reason ?? null, waitingFor: null } : {}),
        ...(c.notes !== undefined ? { notes: c.notes } : {}),
        ...(c.status === "applied" ? { appliedAt: new Date().toISOString() } : {}),
      });
    }, files.queue);
    saveRows(upsertEntry(loadRows(files.rows), e, c.notes !== undefined ? { Notes: c.notes } : {}), files.rows);
    return { company: e.job.company, title: e.job.title };
  });
}

/** A change that cannot be made now because a run owns the job. */
export class Busy extends Error {}

/** What the Automation screen shows: the policy, the fixed limits, the schedule and its next run, and today's runs. */
export function automation(now = new Date()) {
  const schedule = scheduleStatus();
  let policy: Policy | null = null;
  let policyError = "";
  try {
    policy = loadPolicy();
  } catch (err) {
    policyError = err instanceof Error ? err.message : String(err);
  }
  return {
    policy,
    policyError,
    defaults: Policy.parse({}),
    limits: { maxTarget: DAILY.maxTarget, perBoard: DAILY.perBoard, perEmployerPerDay: DAILY.perEmployerPerDay, gapMinutes: DAILY.gapMs.map((ms) => ms / 60_000), maxMinutes: DAILY.maxMinutes },
    schedule: { on: schedule.installed && schedule.loaded, at: schedule.at ?? DAILY.at, every: schedule.every, choices: DAILY.everyHours, lastHour: DAILY.lastHour, next: schedule.installed && schedule.at ? (nextRun(schedule.at, now, schedule.every)?.toISOString() ?? null) : null },
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    today: loadDaily(localDay(now)),
    /** True while a daily run is working, and whether it was asked to stop after its current application. */
    running: (currentRun()?.command ?? "").startsWith("daily"),
    stopAsked: stopRequested(),
  };
}

const readBytes = (req: IncomingMessage, most: number) =>
  new Promise<Buffer>((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    req.on("data", (d: Buffer) => {
      size += d.length;
      if (size > most) return reject(new Error("too large"));
      parts.push(d);
    });
    // Joined before it is read as text: a letter with an accent can arrive split between two parts.
    req.on("end", () => resolve(Buffer.concat(parts)));
    req.on("error", reject);
  });

const send = (res: ServerResponse, status: number, type: string, body: string) => {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  res.end(body);
};

/**
 * True for a request from the dashboard's own page: the Host is this server on this machine, and
 * a request that names where it came from (every POST from a browser does) names this server too.
 */
export function fromThisPage(req: Pick<IncomingMessage, "headers">, port: number): boolean {
  const here = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (!here.includes(String(req.headers.host ?? ""))) return false;
  const origin = req.headers.origin;
  return origin === undefined || here.some((h) => origin === `http://${h}`);
}

/** True when a request carries the token this server gave its page. */
export function hasToken(req: Pick<IncomingMessage, "headers">, token: string): boolean {
  const given = Buffer.from(String(req.headers["x-jev-token"] ?? ""));
  const want = Buffer.from(token);
  return given.length === want.length && timingSafeEqual(given, want);
}

const Answers = z.object({ id: z.string().min(1).max(64), answers: z.array(z.object({ question: z.string().min(1).max(700), answer: z.string().min(1).max(4000), remember: z.boolean().default(false) })).min(1).max(30) });
const SavedProfile = z.object({ version: z.string().max(64), profile: z.record(z.string(), z.unknown()) });
const Doc = z.object({ id: z.string().regex(/^[0-9a-f]{16}$/), kind: z.enum(["resume", "cover"]) });
const PhoneAsk = z.object({ fresh: z.boolean() });
const Show = z.object({ id: z.string().min(1).max(64) });
const Schedule = z.object({ on: z.boolean(), at: z.string().max(5).optional(), every: z.number().int().nullable().optional() });
const MailAnswer = z.object({ id: z.string().min(1).max(128), jobId: z.string().max(64).optional(), kind: ReplyKind.optional() });

/** Starts the server and returns the address it listens on. */
export function startReportServer(port: number = REPORT.port, o: { extensionDir?: string } = {}): Promise<string> {
  const token = randomBytes(24).toString("hex");
  const extensionToken = randomBytes(24).toString("hex");
  const json = (res: ServerResponse, body: unknown, status = 200) => send(res, status, "application/json", JSON.stringify(body));
  const phone = new Phone(tapActions((c) => void applyStatusChange(c)), () => {
    const a = automation();
    return buildState({ next: a.schedule.on ? a.schedule.next : null, running: a.running });
  });
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      // The Chrome extension has its own part of the server, its own origin and its own token. It reaches nothing else here.
      if (url.pathname.startsWith("/api/ext/")) {
        if (req.method !== "POST" || !fromExtension(req, port) || !hasToken(req, extensionToken)) return send(res, 403, "text/plain", "forbidden");
        const r = await answerExtension(url.pathname.slice("/api/ext/".length), JSON.parse((await readBytes(req, EXTENSION.maxBodyBytes)).toString("utf8")));
        if ("json" in r) return json(res, r.json, r.status);
        res.writeHead(r.status, { "content-type": "application/pdf", "cache-control": "no-store" });
        return res.end(r.pdf);
      }
      // Only this machine's own page may talk to the server: a web page elsewhere must not be able to read the records or change anything.
      if (!fromThisPage(req, port)) return send(res, 403, "text/plain", "forbidden");
      if (req.method === "GET") {
        if (url.pathname === "/") return send(res, 200, "text/html; charset=utf-8", reportPage(null, token));
        if (url.pathname === "/api/data") return json(res, { ...buildReport(loadRows()), run: currentRun() });
        if (url.pathname === "/api/needs") return json(res, buildNeeds(loadQueue().entries));
        if (url.pathname === "/api/automation") return json(res, automation());
        if (url.pathname === "/api/profile") return json(res, profileForForm());
        if (url.pathname === "/api/phone") return json(res, phone.status());
        if (url.pathname === "/api/document") {
          const p = Doc.safeParse(Object.fromEntries(url.searchParams));
          const docs = p.success ? documentsFor(p.data.id) : null;
          const file = p.success && docs ? docs[p.data.kind] : null;
          if (!file) return send(res, 404, "text/plain", "not written yet");
          res.writeHead(200, { "content-type": "application/pdf", "cache-control": "no-store", "content-disposition": `inline; filename="${p.data?.kind}.pdf"` });
          return res.end(readFileSync(file));
        }
        return send(res, 404, "text/plain", "not found");
      }
      if (req.method !== "POST") return send(res, 405, "text/plain", "not allowed");
      // A change needs the token the page was given, as JSON: a form on another site can send neither.
      if (!hasToken(req, token)) return send(res, 403, "text/plain", "forbidden");
      if (url.pathname === "/api/resume" || url.pathname === "/api/transcript") {
        // A PDF body cannot come from another site's form, and the token is checked above.
        if (!/^application\/pdf/.test(String(req.headers["content-type"] ?? ""))) return send(res, 415, "text/plain", "send a PDF");
        const marks = (url.pathname === "/api/resume" ? saveResume : saveTranscript)(await readBytes(req, DOCUMENTS.maxResumeBytes + 1));
        console.log(`${url.pathname.slice(5)} saved`);
        return json(res, { ok: true, ...marks });
      }
      if (!/^application\/json/.test(String(req.headers["content-type"] ?? ""))) return send(res, 415, "text/plain", "send JSON");
      const body: unknown = JSON.parse((await readBytes(req, REPORT.maxBodyBytes)).toString("utf8"));
      const bad = (e: z.ZodError) => json(res, { error: e.issues.map((i) => i.message).join("; ") }, 400);
      if (url.pathname === "/api/status") {
        const p = StatusChange.safeParse(body);
        if (!p.success) return bad(p.error);
        // The page says which status it was showing, so an old page cannot move a job that has moved on.
        if (p.data.status && p.data.was === undefined) return json(res, { error: "say which status the job had" }, 400);
        const changed = applyStatusChange(p.data);
        console.log(`${changed.company} | ${changed.title} → ${p.data.status ?? "notes"}`);
        return json(res, { ok: true });
      }
      if (url.pathname === "/api/answer") {
        const p = Answers.safeParse(body);
        if (!p.success) return bad(p.error);
        const saved = saveAnswers(p.data.id, p.data.answers);
        console.log(`${saved.company} | ${saved.title} → answered, back in the queue${saved.kept ? ` (${saved.kept} kept for other forms)` : ""}`);
        return json(res, { ok: true });
      }
      if (url.pathname === "/api/profile") {
        const p = SavedProfile.safeParse(body);
        if (!p.success) return bad(p.error);
        saveProfile(p.data.profile, p.data.version);
        console.log("profile saved");
        return json(res, { ok: true });
      }
      if (url.pathname === "/api/phone") {
        // The code lets whoever scans it act as the person, so it is given only to the page's own token, on a click.
        const p = PhoneAsk.safeParse(body);
        if (!p.success) return bad(p.error);
        const code = await phone.code(p.data.fresh);
        return json(res, { code, svg: qrSvg(code) });
      }
      if (url.pathname === "/api/show") {
        const p = Show.safeParse(body);
        if (!p.success) return bad(p.error);
        return json(res, { ok: await showForm(p.data.id) });
      }
      if (url.pathname === "/api/oscar/open" || url.pathname === "/api/oscar/pass" || url.pathname === "/api/oscar/send") {
        const p = Show.safeParse(body);
        if (!p.success) return bad(p.error);
        if (url.pathname === "/api/oscar/pass") {
          notForMe(p.data.id);
          return json(res, { ok: true });
        }
        const at = whereIs(loadQueue().entries.find((e) => e.job.id === p.data.id)?.job ?? { url: "" });
        if (!at) return json(res, { error: "that posting is not on OSCARplus" }, 400);
        // It drives the tool's window, so it waits its turn like any run.
        if (currentRun()) throw new Busy("a run is using the tool's Chrome window right now. Try again when it is done.");
        // The person's tap on "Send it" is the approval for this one application.
        if (url.pathname === "/api/oscar/send") return json(res, await sendPosting(p.data.id));
        return json(res, { ok: await showPosting(at) });
      }
      if (url.pathname === "/api/policy") {
        const p = Policy.safeParse(body);
        if (!p.success) return bad(p.error);
        writeAtomic(PATHS.policy, JSON.stringify(p.data, null, 2) + "\n");
        console.log("daily policy saved");
        return json(res, { ok: true });
      }
      if (url.pathname === "/api/schedule") {
        const p = Schedule.safeParse(body);
        if (!p.success) return bad(p.error);
        if (p.data.on) {
          if (!loadPolicy()) return json(res, { error: "save your daily rules first" }, 400);
          const s = installSchedule(p.data.at ?? DAILY.at, { every: p.data.every ?? null });
          console.log(`daily run scheduled at ${s.at}`);
        } else {
          removeSchedule();
          console.log("daily run schedule removed");
        }
        return json(res, { ok: true });
      }
      if (url.pathname === "/api/stop") {
        requestStop();
        console.log("the daily run was asked to stop after its current application");
        return json(res, { ok: true });
      }
      if (url.pathname === "/api/mail") {
        const p = MailAnswer.safeParse(body);
        if (!p.success) return bad(p.error);
        return json(res, { ok: settleReview(p.data.id, p.data.jobId && p.data.kind ? { jobId: p.data.jobId, kind: p.data.kind } : null) });
      }
      send(res, 404, "text/plain", "not found");
    } catch (err) {
      json(res, { error: err instanceof Error ? err.message : String(err) }, err instanceof BadProfile ? 400 : err instanceof Busy || err instanceof Stale || err instanceof ProfileMoved || err instanceof NeedsPerson ? 409 : 500);
    }
  });
  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => {
      // Only the server on the usual port is the one the extension talks to. A second one started for a moment must not take its place.
      if (o.extensionDir || port === REPORT.port) leaveToken(port, extensionToken, o.extensionDir);
      resolve(`http://127.0.0.1:${port}`);
      // Only the one server that holds the port answers the phone. A phone that cannot be reached never keeps the dashboard from opening.
      phone.start().catch((err: unknown) => console.log(`[phone] ${err instanceof Error ? err.message : String(err)}`));
    });
    server.on("close", () => phone.stop());
  });
}
