/** The dashboard's Profile screen: what it may save, and what it must refuse. */
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { PATHS } from "../src/config.js";
import { BadProfile, blankProfile, PARTS, profileForForm, ProfileMoved, saveProfile, saveResume } from "../src/profile/form.js";
import { ProfileSchema, type Profile } from "../src/profile/schema.js";

const example = () => JSON.parse(readFileSync(PATHS.profileExample, "utf8")) as Profile;
let files: { profile: string; resume: string };
beforeEach(() => {
  const dir = mkdtempSync(path.join(tmpdir(), "jev-profile-"));
  files = { profile: path.join(dir, "profile.json"), resume: path.join(dir, "documents", "resume.pdf") };
});

describe("the Profile screen", () => {
  it("shows only boxes the profile really has", () => {
    // Every path set to a value of its kind must come through the schema, which drops what it does not know.
    const p = example() as unknown as Record<string, unknown>;
    const parsed = ProfileSchema.parse(p) as unknown as Record<string, unknown>;
    const at = (o: unknown, k: string) => k.split(".").reduce<unknown>((x, s) => (x == null ? undefined : (x as Record<string, unknown>)[s]), o);
    for (const part of PARTS) for (const b of part.boxes) if (!b.optional) expect(at(part.each ? (parsed[part.each] as unknown[])[0] : parsed, b.path), `${part.title}: ${b.path}`).toBeDefined();
  });

  it("starts blank with nothing claimed, and a blank one cannot be saved", () => {
    const got = profileForForm(files);
    expect(got).toMatchObject({ exists: false, version: "", resume: false });
    expect(JSON.stringify(blankProfile().workAuthorization)).not.toMatch(/true|Canada/);
    expect(() => saveProfile(got.profile, "", files)).toThrow(BadProfile);
    expect(existsSync(files.profile)).toBe(false);
  });

  it("names what is wrong in the screen's own words", () => {
    const p = example();
    p.email = "nobody";
    (p.experience[0] as { title?: string }).title = undefined as never;
    expect(() => saveProfile(p, "", files)).toThrow(/You, Email employers should write to; Experience 1, Title/);
  });

  it("saves a whole valid profile, decides itself where the resume is, and keeps what it does not show", () => {
    const { resume: _r, ...p } = example();
    saveProfile({ ...p, resume: { path: "/etc/passwd", filename: "x" } }, "", files);
    const saved = JSON.parse(readFileSync(files.profile, "utf8")) as Profile;
    expect(saved.resume).toEqual({ path: files.resume, filename: "Ada_Lovelace_Resume.pdf" });
    expect(saved.answers).toEqual(p.answers);
    const again = profileForForm(files);
    saveProfile({ ...saved, summary: `${saved.summary} More.`, resume: { path: "/etc/passwd", filename: "x" } }, again.version, files);
    expect((JSON.parse(readFileSync(files.profile, "utf8")) as Profile).resume.path).toBe(files.resume);
  });

  it("refuses a save from a page that is out of date", () => {
    writeFileSync(files.profile, JSON.stringify(example()));
    const { version } = profileForForm(files);
    writeFileSync(files.profile, JSON.stringify({ ...example(), pronouns: "they/them" }));
    expect(() => saveProfile(example(), version, files)).toThrow(ProfileMoved);
    expect(readFileSync(files.profile, "utf8")).toMatch(/they\/them/);
  });

  it("takes a PDF as the resume, nothing else, and points the profile at it", () => {
    writeFileSync(files.profile, JSON.stringify(example()));
    const before = profileForForm(files).version;
    expect(() => saveResume(Buffer.from("<html>"), files)).toThrow(/not a PDF/);
    const pdf = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.from([0, 255, 128, 10])]);
    const marks = saveResume(pdf, files);
    expect(readFileSync(files.resume).equals(pdf)).toBe(true);
    expect(marks.was).toBe(before);
    expect(marks.version).toBe(profileForForm(files).version);
    expect((JSON.parse(readFileSync(files.profile, "utf8")) as Profile).resume.path).toBe(files.resume);
  });
});
