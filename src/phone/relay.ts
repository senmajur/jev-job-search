/** The mailbox's four calls. What travels is already encrypted (`box.ts`). */
import { z } from "zod";
import { PHONE } from "../config.js";
import type { RelayPlace } from "./box.js";

export const Letters = z.array(z.object({ slot: z.string().max(120), body: z.string() }));
export type Letter = z.infer<typeof Letters>[number];

export interface Relay {
  put(slot: string, body: string): Promise<void>;
  list(prefix: string): Promise<Letter[]>;
  drop(slot: string): Promise<void>;
  clear(): Promise<void>;
}

export class SupabaseRelay implements Relay {
  constructor(private readonly place: RelayPlace, private readonly box: string, private readonly fetcher: typeof fetch = fetch) {}
  async #call(fn: string, args: Record<string, string>): Promise<unknown> {
    const res = await this.fetcher(`${this.place.url}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: { "content-type": "application/json", apikey: this.place.key },
      body: JSON.stringify({ p_box: this.box, ...args }),
      signal: AbortSignal.timeout(PHONE.callMs),
    });
    if (!res.ok) throw new Error(`the phone's mailbox answered ${res.status}`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }
  async put(slot: string, body: string) {
    await this.#call("relay_put", { p_slot: slot, p_body: body });
  }
  async list(prefix: string) {
    return Letters.parse(await this.#call("relay_list", { p_prefix: prefix }));
  }
  async drop(slot: string) {
    await this.#call("relay_drop", { p_slot: slot });
  }
  async clear() {
    await this.#call("relay_clear", {});
  }
}
