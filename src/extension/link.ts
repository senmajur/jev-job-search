/**
 * A tab of the person's own Chrome, lent to the tool through the extension for one piece of work.
 * The commands the tool would send its own window wait here until the extension asks for them, and
 * what the tab answers comes back the same way. So the code that fills, checks and sends a form is
 * the same one for both windows.
 */
import { EXTENSION } from "../config.js";
import type { Wire } from "../browser/cdp.js";

export type Command = { id: string; method: string; params: Record<string, unknown> };
/** An answer to a command, a browser event, or word that the tab is gone. */
export type FromTab = { id?: string | undefined; result?: unknown; error?: { message: string } | undefined; method?: string | undefined; params?: Record<string, unknown> | undefined; closed?: string | undefined };

const tell = (w: Wire | undefined, message: unknown): void => void w?.onmessage?.call(w as WebSocket, { data: JSON.stringify(message) } as MessageEvent);
const tellClosed = (w: Wire): void => void w.onclose?.call(w as WebSocket, {} as never);

export class TabLink {
  private waiting: Command[] = [];
  private asked: (() => void) | null = null;
  private wires = new Map<number, Wire>();
  private count = 0;
  private lastSeen = Date.now();
  private ended = false;
  private readonly watch: NodeJS.Timeout;
  /** Why the tab went away, when it did before the work was done. */
  why = "";

  constructor(private readonly goneMs: number = EXTENSION.goneMs) {
    this.watch = setInterval(() => {
      if (Date.now() - this.lastSeen > this.goneMs) this.end("the extension stopped answering");
    }, Math.min(1000, goneMs));
    this.watch.unref();
  }

  /** One connection to the tab. Each step of a fill opens its own, one after another, so ids carry the connection's number. */
  open = (): Wire => {
    const n = ++this.count;
    const wire: Wire = {
      onmessage: null,
      onclose: null,
      send: (text) => {
        const c = JSON.parse(text) as { id: number; method: string; params: Record<string, unknown> };
        this.waiting.push({ ...c, id: `${n}:${c.id}` });
        this.asked?.();
      },
      close: () => void this.wires.delete(n),
    };
    this.wires.set(n, wire);
    if (this.ended) setTimeout(() => tellClosed(wire), 0);
    return wire;
  };

  /** The commands that wait, as soon as there is one. An empty list after `holdMs`, and `done` once the work is over. */
  async next(holdMs: number = EXTENSION.holdMs): Promise<{ commands: Command[]; done: boolean }> {
    this.lastSeen = Date.now();
    if (!this.waiting.length && !this.ended)
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, holdMs);
        this.asked = () => {
          clearTimeout(t);
          resolve();
        };
      });
    this.asked = null;
    this.lastSeen = Date.now();
    return { commands: this.waiting.splice(0), done: this.ended };
  }

  take(messages: FromTab[]): void {
    this.lastSeen = Date.now();
    for (const m of messages) {
      if (m.closed !== undefined) {
        this.end(m.closed || "the tab was closed");
      } else if (m.id !== undefined) {
        const [n, id] = m.id.split(":").map(Number);
        tell(this.wires.get(n as number), { id, result: m.result ?? {}, error: m.error });
      } else if (m.method) {
        for (const w of this.wires.values()) tell(w, { method: m.method, params: m.params ?? {} });
      }
    }
  }

  /** The work is over, or the tab is gone: whatever still waits for an answer fails, so nothing hangs. */
  end(why = ""): void {
    if (this.ended) return;
    this.ended = true;
    this.why = why;
    clearInterval(this.watch);
    this.waiting = [];
    for (const w of this.wires.values()) tellClosed(w);
    this.wires.clear();
    this.asked?.();
  }
}
