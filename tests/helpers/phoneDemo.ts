/** A made-up laptop for the app's test build: a mailbox on port 8790 and a link that carries taps out on a made-up list. Prints the code to paste. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Box, newSecret, pairingCode } from "../../src/phone/box.js";
import { Link } from "../../src/phone/link.js";
import { SupabaseRelay } from "../../src/phone/relay.js";
import { SeenTaps } from "../../src/phone/taps.js";
import { startRelay } from "./phoneRelay.js";
import { sample } from "./phoneSample.js";

const secret = newSecret();
const box = new Box(secret);
const dir = mkdtempSync(path.join(tmpdir(), "jev-phone-demo-"));
const host = process.argv[2] ?? "10.0.2.2";
const r = await startRelay(8790);
const now = sample(path.join(dir, "a.pdf"));
const gone = (id: string) => (now.state.needs.oscar = now.state.needs.oscar.filter((o) => o.id !== id));
const link = new Link({
  relay: new SupabaseRelay({ url: "http://127.0.0.1:8790", key: "k" }, box.name),
  box,
  seen: new SeenTaps(path.join(dir, "seen.json")),
  state: () => ({ papers: now.papers, state: { ...now.state, at: Date.now() } }),
  busy: () => false,
  log: (l) => process.stderr.write(`${l}\n`),
  act: {
    send: async (id) => {
      const o = now.state.needs.oscar.find((x) => x.id === id)!;
      gone(id);
      now.state.sent.unshift({ id, company: o.company, role: o.title, on: new Date().toISOString().slice(0, 10), board: "oscar", response: "", link: "" });
      return { ok: true, say: "Sent. OSCARplus shows it as applied." };
    },
    pass: (id) => {
      const o = now.state.needs.oscar.find((x) => x.id === id)!;
      gone(id);
      // Something new right after, for the test that the phone is told.
      now.state.needs.oscar.push({ ...o, id: "00000000000000a3", company: "Cyberdyne", title: "Robotics Co-op", resume: false, cover: false });
    },
    status: (c) => void (now.state.needs.unconfirmed = now.state.needs.unconfirmed.filter((u) => u.id !== c.id)),
    answer: (id) => void (now.state.needs.questions = now.state.needs.questions.filter((q) => q.id !== id)),
    mail: (id) => void (now.state.needs.mail = now.state.needs.mail.filter((m) => m.id !== id)),
    papers: (id) => now.state.papers[id] ?? "",
  },
});
link.start();
process.stdout.write(`${pairingCode({ url: `http://${host}:${(r.server.address() as { port: number }).port}`, key: "k" }, secret)}\n`);
