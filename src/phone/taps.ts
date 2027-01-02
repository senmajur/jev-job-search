/**
 * What a tap on the phone may do: the same few things the dashboard's "Needs you" screen does,
 * through the same functions with the same checks, and nothing else. A tap is carried out at most
 * once: it is written down before it is acted on, and one that is too old is refused.
 */
import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";
import { PATHS, PHONE } from "../config.js";
import { Response as ReplyKind } from "../jobs/queue.js";
import { notForMe } from "../oscar/check.js";
import { sendPosting } from "../oscar/send.js";
import type { StatusChange } from "../report/data.js";
import { saveAnswers } from "../report/needs.js";
import { settleReview } from "../run/inbox.js";
import { currentRun, writeAtomic } from "../util/store.js";
import { marksOf, papersFor } from "./state.js";

const id = z.string().min(1).max(64);
export const Tap = z.intersection(
  z.object({ at: z.number() }),
  z.discriminatedUnion("do", [
    z.object({ do: z.literal("send"), id, papers: z.string().min(1).max(64) }),
    z.object({ do: z.literal("pass"), id }),
    z.object({ do: z.literal("sent"), id }),
    z.object({ do: z.literal("answer"), id, answers: z.array(z.object({ question: z.string().min(1).max(700), answer: z.string().min(1).max(4000), remember: z.boolean() })).min(1).max(30) }),
    z.object({ do: z.literal("settle"), id, to: z.enum(["applied", "queued"]) }),
    z.object({ do: z.literal("mail"), id: z.string().min(1).max(128), jobId: z.string().max(64).optional(), kind: ReplyKind.optional() }),
  ]),
);
export type Tap = z.infer<typeof Tap>;
export type Outcome = { ok: boolean; say: string };

export type TapActions = {
  send: (id: string) => Promise<Outcome>;
  pass: (id: string) => void;
  status: (c: StatusChange) => void;
  answer: (id: string, answers: { question: string; answer: string; remember: boolean }[]) => void;
  mail: (id: string, as: { jobId: string; kind: z.infer<typeof ReplyKind> } | null) => void;
  papers: (id: string) => string;
};

export const tapActions = (status: TapActions["status"]): TapActions => ({
  send: async (x) => {
    // Checked again right before: this process may have taken the window for the dashboard's own button meanwhile.
    if (currentRun()) return { ok: false, say: "The laptop was busy with another run. Nothing was sent. Tap again in a few minutes." };
    return sendPosting(x);
  },
  pass: (x) => void notForMe(x),
  status,
  answer: (x, a) => void saveAnswers(x, a),
  mail: (x, as) => {
    if (!settleReview(x, as)) throw new Error("That email was already settled.");
  },
  papers: (x) => marksOf(papersFor(x)),
});

/** Carries out one tap. Everything that goes wrong comes back as words for the person. */
export async function carryOut(tap: Tap, act: TapActions, now = Date.now()): Promise<Outcome> {
  if (now - tap.at > PHONE.tapMs || tap.at - now > PHONE.clockMs) return { ok: false, say: "That tap was more than a day old, so nothing was done. Tap again if you still want it." };
  try {
    switch (tap.do) {
      case "send":
        if (act.papers(tap.id) !== tap.papers) return { ok: false, say: "The documents changed after you looked at them. Nothing was sent. Look again, then tap Send it." };
        return await act.send(tap.id);
      case "pass":
        act.pass(tap.id);
        return { ok: true, say: "Passed on it." };
      case "sent":
        act.status({ id: tap.id, status: "applied", was: "needs_review" });
        return { ok: true, say: "Marked as sent." };
      case "answer":
        act.answer(tap.id, tap.answers);
        return { ok: true, say: "Saved. The next run uses it." };
      case "settle":
        act.status({ id: tap.id, status: tap.to, was: "submission_unknown" });
        return { ok: true, say: tap.to === "applied" ? "Marked as applied." : "Back in the queue." };
      case "mail":
        act.mail(tap.id, tap.jobId && tap.kind ? { jobId: tap.jobId, kind: tap.kind } : null);
        return { ok: true, say: "Saved." };
    }
  } catch (err) {
    return { ok: false, say: err instanceof Error ? err.message : String(err) };
  }
}

const Seen = z.record(z.string(), z.number());

/** Which taps were already taken up, kept on disk so that a restart, or a letter put back in the mailbox, never repeats one. */
export class SeenTaps {
  readonly #seen: Record<string, number>;
  constructor(private readonly file: string = PATHS.phoneTaps) {
    // A damaged record throws: without it a tap could be carried out twice.
    this.#seen = existsSync(file) ? Seen.parse(JSON.parse(readFileSync(file, "utf8"))) : {};
  }
  has(tap: string): boolean {
    return tap in this.#seen;
  }
  /** Written before the tap is acted on. */
  add(tap: string, now = Date.now()): void {
    for (const [k, at] of Object.entries(this.#seen)) if (now - at > 3 * PHONE.tapMs) delete this.#seen[k];
    this.#seen[tap] = now;
    writeAtomic(this.file, JSON.stringify(this.#seen));
  }
}
