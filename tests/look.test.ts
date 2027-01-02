/** The look the dashboard, the phone app and the Chrome panel share. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { PATHS } from "../src/config.js";
import { COPIES, lookCss, lookJs } from "../src/look/shared.js";

type Special = { name: string; got: boolean };
const box: { Look?: { stamp: (c: string, o?: object) => string; specials: (x: object) => Special[] } } = {};
runInNewContext(lookJs(), box);
const look = box.Look!;

describe("the shared look", () => {
  it.each(COPIES)("is the same in %s (if not: npx tsx src/look/copy.ts)", (dir) => {
    const copy = (f: string) => readFileSync(path.join(PATHS.root, dir, f), "utf8").replace(/\r\n/g, "\n");
    expect(copy("look.js") === lookJs()).toBe(true);
    expect(copy("look.css") === lookCss()).toBe(true);
  });
  it("loads nothing from the network", () => {
    expect(lookCss()).not.toMatch(/@import|url\((?!data:)/);
  });
  it("gives a company the same stamp every time, and never lets a name be markup", () => {
    expect(look.stamp("Umbrella")).toBe(look.stamp("Umbrella"));
    expect(look.stamp("Umbrella")).not.toBe(look.stamp("Initech"));
    expect(look.stamp('"><script>x</script>', { fit: "<b>" })).not.toMatch(/<script|<b>/);
  });
  it("turns gold for an interview or an offer only", () => {
    expect(look.stamp("A", { reply: "interview" })).toMatch(/INTERVIEW/);
    expect(look.stamp("A", { reply: "interview" })).toMatch(/gold/);
    expect(look.stamp("A", { reply: "rejection" })).not.toMatch(/gold/);
  });
  it("gives a special stamp only for what happened, and leaves out what it was not told", () => {
    const none = { sent: 0, oscar: 0, boards: 0, replies: 0, interviews: 0, offers: 0, profile: null, auto: null, clear: null };
    expect(look.specials(none).some((s) => s.got)).toBe(false);
    expect(look.specials(none).map((s) => s.name)).not.toContain("Night shift");
    expect(look.specials({ ...none, sent: 1, auto: true }).filter((s) => s.got).map((s) => s.name)).toEqual(["Night shift", "First letter"]);
  });
});
