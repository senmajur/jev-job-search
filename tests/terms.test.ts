import { describe, expect, it } from "vitest";
import { fitQuestions } from "../src/jobs/rate.js";
import { monthsStated, termRefused, termsNamed } from "../src/jobs/terms.js";
import type { Wants } from "../src/jobs/wants.js";
import { parseReadmeTable } from "../src/sources/githubReadme.js";
import { loadProfile } from "../src/profile/schema.js";
import { PATHS } from "../src/config.js";

const wants: Wants = { levels: [], places: [], remote: "open", relocate: true, areas: [], terms: ["Summer 2027"], termMonths: { min: 3, max: 6 } };
const job = (title: string, o: { terms?: string[]; locations?: string[] } = {}) => ({ title, terms: o.terms ?? [], locations: o.locations ?? ["Toronto, ON"] });

describe("the work term asked for", () => {
  it("keeps the term, and drops a posting that names only others", () => {
    expect(termRefused(job("Software Intern, Summer 2027"), wants)).toBeNull();
    expect(termRefused(job("Software Intern - Winter/Summer 2027"), wants)).toBeNull();
    expect(termRefused(job("Software Intern", { terms: ["Fall 2027"] }), wants)).toMatch(/Fall 2027/);
    expect(termRefused(job("Software Intern Summer 2026"), wants)).toMatch(/Summer 2026/);
  });
  it("keeps a posting that names no term", () => {
    expect(termRefused(job("Software Intern", { terms: ["N/A"] }), wants)).toBeNull();
    expect(termRefused(job("2027 Software Internship"), wants)).toBeNull();
  });
  it("reads a Canadian spring term as the one that starts in May, and an American one as not", () => {
    expect(termRefused(job("Developer Co-op Spring 2027"), wants)).toBeNull();
    expect(termRefused(job("Developer Intern Spring 2027", { locations: ["Austin, TX"] }), wants)).toMatch(/Spring 2027/);
  });
  it("drops lengths outside the range and keeps ones that overlap it", () => {
    expect(termRefused(job("Developer Co-op (8 months)"), wants)).toMatch(/8 month/);
    expect(termRefused(job("Developer Co-op, 12-16 month"), wants)).toMatch(/12 to 16/);
    expect(termRefused(job("Developer Co-op, 4 or 8 months"), wants)).toBeNull();
    expect(termRefused(job("Data Engineering Intern (May - December 2027)"), wants)).toMatch(/8 month/);
    expect(termRefused(job("Developer Intern (April to September 2027)"), wants)).toBeNull();
  });
  it("asks nothing of a person who set no term", () => {
    expect(termRefused(job("Developer Co-op Winter 2027, 16 months"), { ...wants, terms: undefined, termMonths: undefined } as unknown as Wants)).toBeNull();
  });
  it("reads terms and lengths out of titles", () => {
    expect(termsNamed(job("Winter/Summer 2027 Co-op"))).toEqual(["Winter 2027", "Summer 2027"]);
    expect(monthsStated("Co-op, September 2027 to April 2028")).toEqual({ min: 8, max: 8 });
    expect(monthsStated("Software Intern")).toBeNull();
  });
  it("asks the rater about the term wanted, not the year of graduation", () => {
    const p = loadProfile(PATHS.profileExample);
    const later = { ...p, education: [{ ...p.education[0]!, gradYear: 2028 }], preferences: { ...p.preferences, terms: ["Summer 2027"] } };
    const q = JSON.stringify(fitQuestions(later).term);
    expect(q).toContain("Summer 2027 internship");
    expect(q).toContain("April 2028");
  });
});

describe("lists with a term column or ages in place of dates", () => {
  const now = new Date("2026-12-30T12:00:00Z");
  it("reads the Term column", () => {
    const [j] = parseReadmeTable("| Company | Role | Type | Location | Posted | Term | Mode | Pay | Apply |\n| --- | --- | --- | --- | --- | --- | --- | --- | :---: |\n| Acme | Developer Intern | Software | Toronto, ON | Dec 28 | Summer 2027 | \u2014 | \u2014 | [Apply](https://acme.bamboohr.com/careers/141/) |", "t", now);
    expect(j).toMatchObject({ company: "Acme", terms: ["Summer 2027"], postedAt: "2026-12-28", ats: "bamboohr" });
  });
  it("reads ages, linked company names and escaped brackets, and skips closed rows", () => {
    const jobs = parseReadmeTable("| Company | Role | Location | Posted | Apply |\n|---|---|---|---|---|\n| [Acme](https://list.example.com/acme/) | Intern \\(AI\\) | Toronto \\(remote OK\\) | 14d | [Apply](https://jobs.ashbyhq.com/acme/51d219e3-94fa-469e-a47a-5b5e485b9f81) |\n| [Beta](https://list.example.com/beta/) | Intern | Toronto | 27d | \ud83d\udea7 Closed |", "t", now);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ company: "Acme", title: "Intern (AI)", locations: ["Toronto (remote OK)"], postedAt: "2026-12-16" });
  });
});
