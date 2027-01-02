/**
 * What the laptop and the phone share: one random secret, shown once as a code to scan. From it
 * both sides derive the mailbox's name and one key for each direction. Every letter is encrypted
 * and bound to its slot, so whoever keeps the mailbox can neither read a letter, write one, nor
 * move one to another slot.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { z } from "zod";
import { PHONE } from "../config.js";
import { registerSecret, Secret } from "../util/redact.js";

export type Side = "laptop" | "phone";

const derive = (secret: Buffer, what: string): Buffer => Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), `${PHONE.scheme} ${what}`, 32));

export const newSecret = (): Secret => new Secret(randomBytes(32).toString("base64url"));

export class Box {
  /** The mailbox's name. Whoever knows it can fetch or remove letters, so it is kept like a secret. */
  readonly name: string;
  readonly #keys: Record<Side, Buffer>;
  constructor(secret: Secret) {
    const raw = Buffer.from(secret.reveal(), "base64url");
    if (raw.length !== 32) throw new Error("the phone's pairing secret is damaged. Pair the phone again.");
    this.name = derive(raw, "box").toString("hex");
    registerSecret(this.name);
    this.#keys = { laptop: derive(raw, "from laptop"), phone: derive(raw, "from phone") };
  }
  /** Encrypts a letter written by one side for one slot. */
  seal(from: Side, slot: string, letter: unknown): string {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.#keys[from], iv);
    c.setAAD(Buffer.from(slot, "utf8"));
    return Buffer.concat([iv, c.update(JSON.stringify(letter), "utf8"), c.final(), c.getAuthTag()]).toString("base64");
  }
  /** Opens a letter. Throws when it was not written by that side for that slot. */
  open(from: Side, slot: string, sealed: string): unknown {
    const b = Buffer.from(sealed, "base64");
    if (b.length < 28) throw new Error("not a letter");
    const d = createDecipheriv("aes-256-gcm", this.#keys[from], b.subarray(0, 12), { authTagLength: 16 });
    d.setAAD(Buffer.from(slot, "utf8"));
    d.setAuthTag(b.subarray(-16));
    return JSON.parse(Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString("utf8"));
  }
}

/** Where the mailbox is. The key is the one a service publishes for apps; it opens nothing without the box's name. */
export const RelayPlace = z.object({ url: z.string().regex(/^(https:\/\/[^\s/]+|http:\/\/(127\.0\.0\.1|localhost|10\.0\.2\.2)(:\d+)?)$/), key: z.string().min(1).max(400) });
export type RelayPlace = z.infer<typeof RelayPlace>;

/** The text in the code the phone scans. */
export const pairingCode = (place: RelayPlace, secret: Secret): string => `${PHONE.scheme}:${Buffer.from(JSON.stringify({ u: place.url, k: place.key, s: secret.reveal() })).toString("base64url")}`;
