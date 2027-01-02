/**
 * The part of the local server that answers the Chrome extension, and nothing else. A request counts
 * only when it comes from the extension's own origin, which Chrome sets and a web page cannot, and
 * carries the token this server wrote into the extension's folder when it started.
 */
import { readFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import path from "node:path";
import { z } from "zod";
import { EXTENSION, PATHS } from "../config.js";
import { documentsFor } from "../documents/tailor.js";
import { RawPosting } from "../jobs/postingPage.js";
import { notForMe } from "../oscar/check.js";
import { sendPosting } from "../oscar/send.js";
import { saveAnswers } from "../report/needs.js";
import { currentRun, writeAtomic } from "../util/store.js";
import { CannotStart, linkFor, panelState, seenAfter, start } from "./work.js";

/** True for a request the extension itself made. */
export function fromExtension(req: Pick<IncomingMessage, "headers">, port: number): boolean {
  return [`127.0.0.1:${port}`, `localhost:${port}`].includes(String(req.headers.host ?? "")) && req.headers.origin === `chrome-extension://${EXTENSION.id}`;
}

/** Leaves this run's address and token where only the extension reads them: a web page cannot open a file of an extension that does not offer it. */
export const leaveToken = (port: number, token: string, dir: string = PATHS.extension): void => writeAtomic(path.join(dir, EXTENSION.tokenFile), JSON.stringify({ port, token }) + "\n");

const Url = z.string().min(1).max(4000);
const Id = z.string().min(1).max(64);
const Key = z.string().regex(/^[0-9a-f]{16}$/);
const BODIES = {
  state: z.object({ url: Url, before: Id.nullable() }),
  start: z.object({ action: z.enum(["save", "tailor", "fill", "apply"]), url: Url, before: Id.nullable(), page: RawPosting }),
  next: z.object({ key: Key }),
  reply: z.object({ key: Key, messages: z.array(z.object({ id: z.string().max(40).optional(), result: z.unknown().optional(), error: z.object({ message: z.string() }).optional(), method: z.string().max(80).optional(), params: z.record(z.string(), z.unknown()).optional(), closed: z.string().max(200).optional() })).max(5000) }),
  seen: z.object({ id: Id, url: Url, text: z.string().max(60_000) }),
  answer: z.object({ id: Id, answers: z.array(z.object({ question: z.string().min(1).max(700), answer: z.string().min(1).max(4000), remember: z.boolean() })).min(1).max(30) }),
  document: z.object({ id: z.string().regex(/^[0-9a-f]{16}$/), kind: z.enum(["resume", "cover"]) }),
  oscar: z.object({ id: Id, action: z.enum(["send", "pass"]) }),
};

export type Reply = { status: number; json: unknown } | { status: number; pdf: Buffer };
const ok = (json: unknown): Reply => ({ status: 200, json });
const no = (error: string, status = 409): Reply => ({ status, json: { error } });

/** Answers one request that already proved where it came from. */
export async function answerExtension(name: string, body: unknown): Promise<Reply> {
  if (!Object.hasOwn(BODIES, name)) return no("not found", 404);
  const parsed = BODIES[name as keyof typeof BODIES].safeParse(body);
  if (!parsed.success) return no(parsed.error.issues.map((i) => i.message).join("; "), 400);
  const as = <K extends keyof typeof BODIES>(_: K) => parsed.data as z.infer<(typeof BODIES)[K]>;
  switch (name as keyof typeof BODIES) {
    case "state": {
      const b = as("state");
      return ok(panelState(b.url, b.before));
    }
    case "start": {
      const b = as("start");
      try {
        const { work, link } = start(b.action, { url: b.url, before: b.before, raw: b.page });
        return ok({ key: work.key, lend: !!link });
      } catch (err) {
        if (err instanceof CannotStart) return no(err.message);
        throw err;
      }
    }
    case "next": {
      const link = linkFor(as("next").key);
      return ok(link ? await link.next() : { commands: [], done: true });
    }
    case "reply": {
      const b = as("reply");
      linkFor(b.key)?.take(b.messages);
      return ok({});
    }
    case "seen": {
      const b = as("seen");
      return ok({ applied: await seenAfter(b.id, b.url, b.text) });
    }
    case "answer": {
      const b = as("answer");
      // An answer puts the job back in the queue, and a run that is going on could take it before this tab does.
      if (currentRun()) return no("The tool is busy with other applications. Save your answers again when it is done.");
      saveAnswers(b.id, b.answers);
      return ok({});
    }
    case "document": {
      const b = as("document");
      const file = documentsFor(b.id)?.[b.kind];
      return file ? { status: 200, pdf: readFileSync(file) } : no("not written yet", 404);
    }
    case "oscar": {
      const b = as("oscar");
      if (b.action === "pass") {
        notForMe(b.id);
        return ok({ say: "Taken off your list." });
      }
      if (currentRun()) return no("The tool is busy with other applications. Try again when it is done.");
      // The person's tap on Send it, for this one posting.
      return ok(await sendPosting(b.id));
    }
  }
}
