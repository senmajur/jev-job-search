/** The phone's mailbox on this machine, with the calls of src/phone/relay.sql, for tests and for the Android emulator. */
import { createServer, type Server } from "node:http";

export function startRelay(port = 0): Promise<{ server: Server; port: number; letters: Map<string, string> }> {
  const letters = new Map<string, string>();
  const server = createServer((req, res) => {
    let text = "";
    req.on("data", (d: Buffer) => (text += d.toString("utf8")));
    req.on("end", () => {
      const a = JSON.parse(text) as { p_box: string; p_slot?: string; p_body?: string; p_prefix?: string };
      const fn = (req.url ?? "").split("/").pop();
      const key = (slot: string) => `${a.p_box} ${slot}`;
      let out: unknown = null;
      if (fn === "relay_put") letters.set(key(a.p_slot!), a.p_body!);
      if (fn === "relay_drop") out = letters.delete(key(a.p_slot!));
      if (fn === "relay_clear") for (const k of [...letters.keys()]) if (k.startsWith(a.p_box)) letters.delete(k);
      if (fn === "relay_list") out = [...letters].filter(([k]) => k.startsWith(key(a.p_prefix!))).map(([k, body]) => ({ slot: k.slice(a.p_box.length + 1), body }));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(out === null ? "" : JSON.stringify(out));
    });
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({ server, port: (server.address() as { port: number }).port, letters })));
}
