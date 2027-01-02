/**
 * The laptop's end of the phone app. It dials out to the mailbox, so nothing on this machine
 * listens for the phone. Every few seconds it looks for taps; when something changed, or every
 * few minutes, it leaves the phone a fresh picture and the documents that go with it.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";
import { defaultStore, type SecretStore } from "../accounts/secrets.js";
import { PATHS, PHONE } from "../config.js";
import { currentRun } from "../util/store.js";
import { Box, newSecret, pairingCode, RelayPlace } from "./box.js";
import { SupabaseRelay, type Relay } from "./relay.js";
import type { Paper, PhoneState } from "./state.js";
import { carryOut, SeenTaps, Tap, type TapActions } from "./taps.js";

const Hello = z.object({ at: z.number(), name: z.string().max(80) });

export type LinkDeps = {
  relay: Relay;
  box: Box;
  seen: SeenTaps;
  act: TapActions;
  state: () => { state: PhoneState; papers: Paper[] };
  busy?: () => boolean;
  now?: () => number;
  log?: (line: string) => void;
};

/** One pairing at work. `turn` is one look at the mailbox; `start` takes turns until stopped. */
export class Link {
  /** The phone that said hello last, for the dashboard. */
  phone: { at: number; name: string } | null = null;
  problem = "";
  #left = { body: "", at: 0 };
  #papers: Map<string, string> | null = null;
  #looked = 0;
  #timer: NodeJS.Timeout | null = null;
  #stopped = false;
  constructor(private readonly d: LinkDeps) {}

  #now = () => (this.d.now ?? Date.now)();

  async #leave(slot: string, letter: unknown) {
    await this.d.relay.put(slot, this.d.box.seal("laptop", slot, letter));
  }

  async #taps(): Promise<boolean> {
    let any = false;
    for (const l of await this.d.relay.list("tap:")) {
      if (this.#stopped) break;
      const name = l.slot.slice(4);
      let tap: Tap;
      try {
        tap = Tap.parse(this.d.box.open("phone", l.slot, l.body));
      } catch {
        // Not written by the paired phone.
        await this.d.relay.drop(l.slot);
        continue;
      }
      if (this.d.seen.has(name)) {
        await this.d.relay.drop(l.slot);
        continue;
      }
      // Sending drives the tool's window, so it waits for a run to finish. The tap stays where it is and can still be taken back.
      if (tap.do === "send" && (this.d.busy ?? (() => !!currentRun()))()) continue;
      this.d.seen.add(name, this.#now());
      await this.d.relay.drop(l.slot);
      if (tap.do === "send") await this.#leave(`done:${name}`, { at: this.#now(), id: tap.id, do: tap.do, working: true, ok: true, say: "Sending now. This takes a minute or two." });
      const out = await carryOut(tap, this.d.act, this.#now());
      this.d.log?.(`[phone] ${tap.do}: ${out.say}`);
      any = true;
      await this.#leave(`done:${name}`, { at: this.#now(), id: tap.id, do: tap.do, working: false, ...out });
    }
    return any;
  }

  async #picture(force: boolean) {
    const now = this.#now();
    if (!force && now - this.#looked < PHONE.lookMs) return;
    this.#looked = now;
    const { state, papers } = this.d.state();
    if (!this.#papers) {
      this.#papers = new Map();
      // What an earlier process left is written again once: its marks are not known here.
      for (const l of await this.d.relay.list("doc:")) this.#papers.set(l.slot, "");
    }
    // Documents first, so the picture never names one that is not there yet.
    for (const p of papers) {
      if (this.#papers.get(p.slot) === p.mark) continue;
      await this.#leave(p.slot, { mark: p.mark, pdf: readFileSync(p.file).toString("base64") });
      this.#papers.set(p.slot, p.mark);
    }
    const body = createHash("sha256").update(JSON.stringify({ ...state, at: 0 })).digest("hex");
    if (body !== this.#left.body || now - this.#left.at >= PHONE.beatMs) {
      await this.#leave("state", state);
      this.#left = { body, at: now };
    }
    for (const slot of this.#papers.keys()) {
      if (papers.some((p) => p.slot === slot)) continue;
      await this.d.relay.drop(slot);
      this.#papers.delete(slot);
    }
    for (const l of await this.d.relay.list("hello")) {
      const h = Hello.safeParse(this.d.box.open("phone", l.slot, l.body));
      if (h.success) this.phone = h.data;
    }
  }

  async turn(): Promise<void> {
    const changed = await this.#taps();
    if (!this.#stopped) await this.#picture(changed);
  }

  start(): void {
    const go = async () => {
      try {
        await this.turn();
        this.problem = "";
      } catch (err) {
        const say = err instanceof Error ? err.message : String(err);
        if (say !== this.problem) this.d.log?.(`[phone] ${say}`);
        this.problem = say;
      }
      if (!this.#stopped) this.#timer = setTimeout(go, this.problem ? PHONE.retryMs : PHONE.tapEveryMs);
    };
    void go();
  }
  stop(): void {
    this.#stopped = true;
    if (this.#timer) clearTimeout(this.#timer);
  }
}

/** The phone as the dashboard sees it: whether it can be paired, the code to scan, and when it was last there. */
export class Phone {
  #link: Link | null = null;
  constructor(
    private readonly act: TapActions,
    private readonly state: LinkDeps["state"],
    private readonly o: { file?: string; store?: () => SecretStore; seenFile?: string; log?: (l: string) => void } = {},
  ) {}

  #place(): RelayPlace | null {
    const file = this.o.file ?? PATHS.phone;
    return existsSync(file) ? RelayPlace.parse(JSON.parse(readFileSync(file, "utf8"))) : null;
  }
  #store = () => (this.o.store ?? defaultStore)();

  /** Starts answering the phone when one was paired. Does nothing otherwise. */
  async start(): Promise<void> {
    const place = this.#place();
    const secret = place ? await this.#store().get(PHONE.item) : null;
    if (!place || !secret) return;
    this.#link?.stop();
    const box = new Box(secret);
    this.#link = new Link({ relay: new SupabaseRelay(place, box.name), box, seen: new SeenTaps(this.o.seenFile), act: this.act, state: this.state, log: this.o.log ?? console.log });
    this.#link.start();
  }
  stop(): void {
    this.#link?.stop();
    this.#link = null;
  }
  status() {
    return { ready: !!this.#place(), paired: !!this.#link, phone: this.#link?.phone ?? null, problem: this.#link?.problem ?? "" };
  }
  /** The code to scan. `fresh` makes a new one, and the phone paired before is shut out. */
  async code(fresh: boolean): Promise<string> {
    const place = this.#place();
    if (!place) throw new Error("the phone's mailbox is not set up on this computer yet");
    const store = this.#store();
    let secret = await store.get(PHONE.item);
    if (!secret || fresh) {
      const old = secret;
      this.stop();
      secret = newSecret();
      await store.set(PHONE.item, secret);
      // With the old name emptied and no longer read, a lost phone can do nothing. Not reaching the mailbox does not undo that.
      if (old) await new SupabaseRelay(place, new Box(old).name).clear().catch(() => undefined);
    }
    if (!this.#link) await this.start();
    return pairingCode(place, secret);
  }
}
