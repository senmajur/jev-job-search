/**
 * The Profile screen of the dashboard: which parts of the profile it shows, a blank one to start
 * from, and the save. A save is refused when the file changed since the page read it, and nothing
 * is written that the schema does not accept, so the profile on disk is always whole and valid.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { DOCUMENTS, PATHS } from "../config.js";
import { withStore, writeAtomic } from "../util/store.js";
import { ProfileSchema } from "./schema.js";

/**
 * One box on the screen. `path` is where the value lives in the profile. `optional` means an empty
 * box leaves the value out. `list` is separated by commas, `lines` is one per line, `levels` is
 * one "name: level" per line, `yes` is a yes or no kept as true or false.
 */
export type Box = { path: string; label: string; type: "text" | "number" | "list" | "lines" | "area" | "levels" | "yes" | "choice"; optional?: boolean; hint?: string; choices?: readonly (readonly [string, string])[] };
export type Part = { title: string; note?: string; boxes: Box[]; /** A list of entries, each with these boxes. */ each?: string; one?: string };

const YES_NO = [["yes", "Yes"], ["no", "No"]] as const;
const DECLINE = [["decline", "Prefer not to say"], ["yes", "Yes"], ["no", "No"]] as const;

export const PARTS: Part[] = [
  {
    title: "You",
    boxes: [
      { path: "name.first", label: "Legal first name", type: "text" },
      { path: "name.last", label: "Legal last name", type: "text" },
      { path: "name.preferred", label: "Name you go by, if different", type: "text", optional: true },
      { path: "pronouns", label: "Pronouns", type: "text", optional: true },
      { path: "email", label: "Email employers should write to", type: "text" },
      { path: "phone.countryCode", label: "Phone country code", type: "text", hint: "+1" },
      { path: "phone.national", label: "Phone number, digits only", type: "text" },
      { path: "links.linkedin", label: "LinkedIn", type: "text", optional: true, hint: "https://" },
      { path: "links.github", label: "GitHub", type: "text", optional: true, hint: "https://" },
      { path: "links.website", label: "Website", type: "text", optional: true, hint: "https://" },
      { path: "links.portfolio", label: "Portfolio", type: "text", optional: true, hint: "https://" },
    ],
  },
  {
    title: "Address",
    boxes: [
      { path: "address.line1", label: "Street", type: "text" },
      { path: "address.line2", label: "Unit", type: "text", optional: true },
      { path: "address.city", label: "City", type: "text" },
      { path: "address.region", label: "Province or state", type: "text", hint: "Ontario" },
      { path: "address.regionCode", label: "Its code", type: "text", hint: "ON" },
      { path: "address.postalCode", label: "Postal code", type: "text" },
      { path: "address.country", label: "Country", type: "text", hint: "Canada" },
      { path: "address.countryCode", label: "Its two-letter code", type: "text", hint: "CA" },
    ],
  },
  {
    title: "Education",
    boxes: [
      { path: "education.0.school", label: "School", type: "text" },
      { path: "education.0.degree", label: "Degree", type: "text", hint: "Bachelor of Engineering" },
      { path: "education.0.field", label: "Field", type: "text" },
      { path: "education.0.minor", label: "Minor", type: "text", optional: true },
      { path: "education.0.startMonth", label: "Start month, 1 to 12", type: "number", optional: true },
      { path: "education.0.startYear", label: "Start year", type: "number", optional: true },
      { path: "education.0.gradMonth", label: "Graduation month, 1 to 12", type: "number", optional: true },
      { path: "education.0.gradYear", label: "Graduation year", type: "number" },
      { path: "education.0.status", label: "Status", type: "choice", choices: [["in_progress", "In progress"], ["completed", "Completed"], ["transferred", "Transferred"]] },
      { path: "education.0.gpa.cumulative", label: "GPA", type: "number", optional: true },
      { path: "education.0.gpa.scale", label: "GPA scale", type: "number", optional: true, hint: "4" },
      { path: "education.0.gpa.volunteer", label: "Give the GPA whenever a form has a box for it?", type: "yes", optional: true },
    ],
  },
  {
    title: "Where you may work",
    note: "These go on forms exactly as you give them and are never changed to suit a job.",
    boxes: [
      { path: "workAuthorization.citizenships", label: "Citizenships", type: "list" },
      { path: "workAuthorization.authorizedCountries", label: "Countries you can work in with no sponsorship", type: "list" },
      { path: "workAuthorization.authorizedWithSponsorshipLater", label: "Countries you can work in now and will need sponsorship later", type: "list", optional: true },
      { path: "workAuthorization.requiresSponsorshipElsewhere", label: "Would you need sponsorship anywhere else?", type: "yes" },
      { path: "workAuthorization.statement", label: "Your status in one sentence", type: "area" },
    ],
  },
  {
    title: "What you want",
    boxes: [
      { path: "preferences.terms", label: "Work terms", type: "list", optional: true, hint: "Summer 2027" },
      { path: "preferences.termMonths.min", label: "Shortest term, in months", type: "number", optional: true },
      { path: "preferences.termMonths.max", label: "Longest term, in months", type: "number", optional: true },
      { path: "preferences.earliestStart", label: "Earliest start", type: "text", hint: "May 2027" },
      { path: "preferences.availability", label: "Availability, in words", type: "text", hint: "4 months, May to August 2027" },
      { path: "preferences.roleTypes", label: "Kinds of job: internship, new_grad, part_time (empty: all)", type: "list", optional: true },
      { path: "preferences.preferredLocations", label: "Places, best first", type: "list" },
      { path: "preferences.willingToRelocate", label: "Would you relocate?", type: "choice", choices: YES_NO },
      { path: "preferences.remote", label: "Remote work", type: "choice", choices: [["preferred", "Preferred"], ["open", "Open to it"], ["no", "No"]] },
      { path: "preferences.engineeringAreas", label: "Areas you prefer, in order", type: "list", optional: true },
      { path: "preferences.avoidCompanies", label: "Employers to skip", type: "list", optional: true },
      { path: "preferences.howDidYouHear", label: "How you heard about jobs", type: "text" },
      { path: "preferences.coverLetter", label: "Cover letters", type: "choice", choices: [["when_asked", "Write one when a form has a box for it"], ["when_required", "Only when a form requires it"], ["never", "Never"]] },
    ],
  },
  {
    title: "Experience",
    note: "Newest first. The tool only claims what is written here, so give exact numbers.",
    each: "experience",
    one: "a job",
    boxes: [
      { path: "company", label: "Company", type: "text" },
      { path: "title", label: "Title", type: "text" },
      { path: "location", label: "Location", type: "text" },
      { path: "start", label: "Start", type: "text", hint: "2026-05" },
      { path: "end", label: "End", type: "text", hint: "2026-08" },
      { path: "current", label: "Are you there now?", type: "yes" },
      { path: "bullets", label: "What you did, one per line", type: "lines" },
    ],
  },
  {
    title: "Projects",
    each: "projects",
    one: "a project",
    boxes: [
      { path: "name", label: "Name", type: "text" },
      { path: "role", label: "Your role", type: "text" },
      { path: "start", label: "Start", type: "text", hint: "2026-01" },
      { path: "end", label: "End", type: "text", hint: "present" },
      { path: "link", label: "Link", type: "text", optional: true },
      { path: "bullets", label: "What you did, one per line", type: "lines" },
    ],
  },
  {
    title: "Skills and facts",
    boxes: [
      { path: "skills.languages", label: "Programming languages", type: "list" },
      { path: "skills.frameworks", label: "Frameworks", type: "list" },
      { path: "skills.tools", label: "Tools", type: "list" },
      { path: "spokenLanguages", label: "Languages you speak, one per line", type: "levels", hint: "English: Native" },
      { path: "summary", label: "Who you are and what you want, in three or four sentences", type: "area" },
      { path: "facts", label: "Anything else true and worth saying, one per line", type: "lines" },
    ],
  },
  {
    title: "Voluntary questions",
    note: "Some forms ask these. Every one may be declined.",
    boxes: [
      { path: "demographics.gender", label: "Gender", type: "text" },
      { path: "demographics.ethnicity", label: "Race or ethnicity", type: "text" },
      { path: "demographics.hispanicOrLatino", label: "Hispanic or Latino", type: "choice", choices: DECLINE },
      { path: "demographics.veteran", label: "Veteran", type: "choice", choices: DECLINE },
      { path: "demographics.disability", label: "Disability", type: "choice", choices: DECLINE },
      { path: "demographics.sexualOrientation", label: "Sexual orientation", type: "text" },
      { path: "demographics.transgender", label: "Transgender", type: "choice", choices: DECLINE },
    ],
  },
  {
    title: "Standing answers",
    note: "How you want a question that keeps coming back answered.",
    each: "answers",
    one: "an answer",
    boxes: [
      { path: "question", label: "Question", type: "text" },
      { path: "answer", label: "Your answer", type: "area" },
    ],
  },
];

/**
 * A profile with nothing said yet. What only the person can say (the right to work, relocation,
 * remote work) starts unanswered, so it cannot be saved by accident. Voluntary questions start declined.
 */
export const blankProfile = (): Record<string, unknown> => ({
  name: { first: "", last: "" },
  email: "",
  phone: { national: "", countryCode: "" },
  address: { line1: "", city: "", region: "", regionCode: "", postalCode: "", country: "", countryCode: "" },
  links: {},
  education: [{ school: "", degree: "", field: "", status: "in_progress" }],
  experience: [],
  projects: [],
  skills: { languages: [], frameworks: [], tools: [] },
  spokenLanguages: [],
  workAuthorization: { citizenships: [], authorizedCountries: [], statement: "" },
  demographics: { gender: "Prefer not to say", ethnicity: "Prefer not to say", hispanicOrLatino: "decline", veteran: "decline", disability: "decline", sexualOrientation: "Prefer not to say", transgender: "decline" },
  preferences: { earliestStart: "", availability: "", salaryExpectation: "", preferredLocations: [], howDidYouHear: "Online job board", references: "skip", coverLetter: "when_asked" },
  summary: "",
  facts: [],
  answers: [],
});

const versionOf = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);
export type ProfileFiles = { profile?: string; resume?: string; transcript?: string };

/** What the screen draws: the profile as it is on disk, and a mark of the file it was read from. */
export function profileForForm(files: ProfileFiles = {}): { exists: boolean; version: string; profile: unknown; parts: Part[]; resume: boolean } {
  const file = files.profile ?? PATHS.profile;
  const resume = existsSync(files.resume ?? DOCUMENTS.resume);
  if (!existsSync(file)) return { exists: false, version: "", profile: blankProfile(), parts: PARTS, resume };
  const text = readFileSync(file, "utf8");
  return { exists: true, version: versionOf(text), profile: JSON.parse(text), parts: PARTS, resume };
}

/** The file changed since the page read it. */
export class ProfileMoved extends Error {}

const labelFor = (at: readonly PropertyKey[]): string => {
  const key = at.join(".");
  for (const p of PARTS) {
    const inside = p.each && at[0] === p.each ? at.slice(2).join(".") : key;
    const box = p.boxes.find((b) => (p.each ? at[0] === p.each : true) && (inside === b.path || inside.startsWith(`${b.path}.`)));
    if (box) return p.each ? `${p.title} ${Number(at[1]) + 1}, ${box.label}` : `${p.title}, ${box.label}`;
  }
  return key;
};

/** Saves what the screen sent. The page never says where the resume is: that stays as it was, or the tool's own place for it. */
export function saveProfile(next: unknown, version: string, files: ProfileFiles = {}): void {
  const file = files.profile ?? PATHS.profile;
  withStore(() => {
    const text = existsSync(file) ? readFileSync(file, "utf8") : "";
    if ((text ? versionOf(text) : "") !== version) throw new ProfileMoved("Your profile changed since this page was loaded. Nothing was saved. Reload the page.");
    const was = text ? (JSON.parse(text) as { resume?: unknown; transcript?: unknown }) : {};
    const given = objectOf(next);
    const name = (given.name ?? {}) as { first?: string; last?: string };
    const whole: Record<string, unknown> = { ...given, resume: was.resume ?? { path: files.resume ?? DOCUMENTS.resume, filename: `${[name.first, name.last].filter(Boolean).join("_").replace(/[^\p{L}\p{N}_-]+/gu, "_") || "My"}_Resume.pdf` } };
    if (was.transcript) whole.transcript = was.transcript;
    else delete whole.transcript;
    const parsed = ProfileSchema.safeParse(whole);
    if (!parsed.success) throw new BadProfile([...new Set(parsed.error.issues.map((i) => labelFor(i.path)))].slice(0, 6));
    writeAtomic(file, JSON.stringify(whole, null, 2) + "\n");
  });
}

const objectOf = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new BadProfile(["the whole profile"]);
  return v as Record<string, unknown>;
};

/** Something on the screen is missing or not in a form the profile takes. */
export class BadProfile extends Error {
  constructor(readonly fields: string[]) {
    super(`Not saved. Check: ${fields.join("; ")}`);
  }
}

/** Keeps a resume the person gave the screen as the one that is sent. A profile that points somewhere else is pointed at it. Says the mark of the profile before and after, so a page that had it open can go on. */
export function saveResume(pdf: Buffer, files: ProfileFiles = {}): { was: string; version: string } {
  return saveFile("resume", pdf, files);
}

/** The same for an unofficial transcript, for the applications that ask for one. */
export function saveTranscript(pdf: Buffer, files: ProfileFiles = {}): { was: string; version: string } {
  return saveFile("transcript", pdf, files);
}

function saveFile(kind: "resume" | "transcript", pdf: Buffer, files: ProfileFiles): { was: string; version: string } {
  if (pdf.subarray(0, 5).toString("latin1") !== "%PDF-") throw new BadProfile(["that file is not a PDF"]);
  if (pdf.length > DOCUMENTS.maxResumeBytes) throw new BadProfile([`the PDF is over ${Math.round(DOCUMENTS.maxResumeBytes / 1_000_000)} MB, more than most forms take`]);
  const to = files[kind] ?? DOCUMENTS[kind];
  const file = files.profile ?? PATHS.profile;
  return withStore(() => {
    writeAtomic(to, pdf);
    if (!existsSync(file)) return { was: "", version: "" };
    const text = readFileSync(file, "utf8");
    const was = versionOf(text);
    const raw = JSON.parse(text) as Record<"resume" | "transcript", { path?: string; filename?: string } | undefined>;
    if (raw[kind]?.path === to) return { was, version: was };
    const next = { ...raw, [kind]: kind === "resume" ? { filename: "Resume.pdf", ...raw.resume, path: to } : { path: to } };
    ProfileSchema.parse(next);
    const whole = JSON.stringify(next, null, 2) + "\n";
    writeAtomic(file, whole);
    return { was, version: versionOf(whole) };
  });
}
