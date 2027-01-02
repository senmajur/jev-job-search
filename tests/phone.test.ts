/** The laptop's end of the phone app, against a mailbox on this machine and made-up records. */
import { mkdtempSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PHONE } from "../src/config.js";
import { Box, newSecret, pairingCode, RelayPlace } from "../src/phone/box.js";
import { Link } from "../src/phone/link.js";
import { qrSvg } from "../src/phone/qr.js";
import { SupabaseRelay } from "../src/phone/relay.js";
import { carryOut, SeenTaps, type Tap, type TapActions } from "../src/phone/taps.js";
import { Secret } from "../src/util/redact.js";
import { startRelay } from "./helpers/phoneRelay.js";
import { sample } from "./helpers/phoneSample.js";

const PAPERS = "mark-resume-mark-cover";
const A1 = "00000000000000a1";
let server: Server, relay: SupabaseRelay, letters: Map<string, string>, box: Box, dir: string, did: string[], busy: boolean, act: TapActions;

beforeEach(async () => {
  const r = await startRelay();
  ({ server, letters } = r);
  dir = mkdtempSync(path.join(tmpdir(), "jev-phone-"));
  box = new Box(newSecret());
  relay = new SupabaseRelay({ url: `http://127.0.0.1:${r.port}`, key: "k" }, box.name);
  did = [];
  busy = false;
  act = {
    send: async (id) => (did.push(`send ${id}`), { ok: true, say: "Sent." }),
    pass: (id) => void did.push(`pass ${id}`),
    status: (c) => void did.push(`${c.id} ${c.was} > ${c.status}`),
    answer: (id, a) => void did.push(`answer ${id} ${a.length}`),
    mail: (id) => void did.push(`mail ${id}`),
    papers: () => PAPERS,
  };
});
afterEach(() => void server.close());

const link = () => new Link({ relay, box, act, seen: new SeenTaps(path.join(dir, "seen.json")), state: () => sample(path.join(dir, "a.pdf")), busy: () => busy });
const tap = (name: string, t: Tap) => relay.put(`tap:${name}`, box.seal("phone", `tap:${name}`, t));
const done = async () => Promise.all((await relay.list("done:")).map(async (l) => box.open("laptop", l.slot, l.body) as { say: string; ok: boolean; working: boolean }));

describe("the letters", () => {
  it("opens only for the side and the slot it was written for, and only whole", () => {
    const s = box.seal("phone", "tap:1", { a: 1 });
    expect(box.open("phone", "tap:1", s)).toEqual({ a: 1 });
    expect(() => box.open("laptop", "tap:1", s)).toThrow();
    expect(() => box.open("phone", "tap:2", s)).toThrow();
    expect(() => new Box(newSecret()).open("phone", "tap:1", s)).toThrow();
    expect(() => box.open("phone", "tap:1", s.slice(0, -8))).toThrow();
  });
  it("derives what the app derives (android/app/src/test holds the same values)", () => {
    const b = new Box(new Secret(Buffer.alloc(32, 7).toString("base64url")));
    expect(b.name).toBe("a7a5d73a7935bb428f3f747c27c1bb95103747e7daa5d40989e7950d18fca66e");
  });
  it("leaves nothing readable in the mailbox", async () => {
    await link().turn();
    const all = [...letters.values()].join("");
    expect(letters.size).toBe(5);
    expect(all).not.toContain("Umbrella");
    expect(all).not.toContain("JVBER");
  });
  it("takes a mailbox only over https, this machine aside", () => {
    expect(RelayPlace.safeParse({ url: "https://x.supabase.co", key: "k" }).success).toBe(true);
    expect(RelayPlace.safeParse({ url: "http://x.supabase.co", key: "k" }).success).toBe(false);
  });
  it("draws the pairing code", () => {
    expect(qrSvg(pairingCode({ url: `https://${"x".repeat(20)}.supabase.co`, key: "k".repeat(46) }, newSecret()))).toMatch(/^<svg/);
  });
});

describe("a tap", () => {
  it("is carried out once, even when its letter is put back", async () => {
    const l = link();
    await tap("t1", { at: Date.now(), do: "send", id: A1, papers: PAPERS });
    const kept = [...letters].find(([k]) => k.includes("tap:t1"))!;
    await l.turn();
    letters.set(...kept);
    await l.turn();
    letters.set(...kept);
    await link().turn();
    expect(did).toEqual([`send ${A1}`]);
    expect(await done()).toMatchObject([{ ok: true, say: "Sent.", working: false }]);
  });
  it("to send waits while a run has the window, and can be taken back", async () => {
    busy = true;
    await tap("t1", { at: Date.now(), do: "send", id: A1, papers: PAPERS });
    await tap("t2", { at: Date.now(), do: "pass", id: "00000000000000a2" });
    const l = link();
    await l.turn();
    expect(did).toEqual(["pass 00000000000000a2"]);
    await relay.drop("tap:t1");
    busy = false;
    await l.turn();
    expect(did).toHaveLength(1);
  });
  it("is refused when it is old, or when the documents changed after the person looked", async () => {
    expect(await carryOut({ at: Date.now() - PHONE.tapMs - 1, do: "send", id: A1, papers: PAPERS }, act)).toMatchObject({ ok: false });
    expect(await carryOut({ at: Date.now(), do: "send", id: A1, papers: "other" }, act)).toMatchObject({ ok: false });
    expect(did).toEqual([]);
  });
  it("from anyone without the code is thrown away", async () => {
    await relay.put("tap:x", new Box(newSecret()).seal("phone", "tap:x", { at: Date.now(), do: "pass", id: "a" }));
    await relay.put("tap:y", box.seal("phone", "tap:y", { at: Date.now(), do: "policy", id: "a" }));
    await link().turn();
    expect(did).toEqual([]);
    expect(await relay.list("tap:")).toEqual([]);
  });
  it("that fails says why", async () => {
    act.pass = () => {
      throw new Error("that posting is not waiting for you any more.");
    };
    expect(await carryOut({ at: Date.now(), do: "pass", id: "a" }, act)).toEqual({ ok: false, say: "that posting is not waiting for you any more." });
  });
});

it("writes the picture again only when it changed or the phone should know the laptop is on", async () => {
  let now = Date.now(), puts = 0;
  const put = relay.put.bind(relay);
  relay.put = async (s, b) => (puts++, put(s, b));
  const fixed = sample(path.join(dir, "a.pdf"));
  const l = new Link({ relay, box, act, seen: new SeenTaps(path.join(dir, "s.json")), state: () => fixed, now: () => now });
  await l.turn();
  expect(puts).toBe(5);
  now += PHONE.lookMs;
  await l.turn();
  expect(puts).toBe(5);
  now += PHONE.beatMs;
  await l.turn();
  expect(puts).toBe(6);
  fixed.papers.length = 0;
  now += PHONE.beatMs;
  await l.turn();
  expect(await relay.list("doc:")).toEqual([]);
});
