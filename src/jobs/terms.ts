/**
 * Which work term a posting is for, and how long it runs, held against what the person asked for.
 * Only what a posting states counts: one that names no term and no length is kept.
 */
import { locationTier } from "./hardFilters.js";
import type { Job } from "./normalize.js";
import type { Wants } from "./wants.js";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const RANGE = new RegExp(`\\b${MONTH}\\s*(20\\d\\d)?\\s*(?:-|\\u2013|\\u2014|to|until)\\s*${MONTH}\\s*(20\\d\\d)?\\b`, "i");
const NAMED = /\b(winter|spring|summer|fall|autumn)\s*(?:\/|&|and|or|-)?\s*(?:(winter|spring|summer|fall|autumn)\s*)?,?\s*(20\d\d)\b/gi;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
const monthAt = (s: string) => MONTHS.indexOf(s.slice(0, 3).toLowerCase());

/** Every term the title and the source name, as "Summer 2027". */
export function termsNamed(job: Pick<Job, "title" | "terms">): string[] {
  const out = new Set<string>();
  for (const text of [job.title, ...job.terms]) {
    for (const m of text.matchAll(NAMED)) for (const s of [m[1], m[2]]) if (s) out.add(`${cap(s === "autumn" ? "fall" : s)} ${m[3]}`);
  }
  return [...out];
}

/** The shortest and longest term a title states, in months: "4-month", "8 or 12 months", "May to August 2027". Null when it states none. */
export function monthsStated(title: string): { min: number; max: number } | null {
  const said = [...title.matchAll(/\b(\d{1,2})(?:\s*(?:-|\u2013|to|\/|or|,)\s*(\d{1,2}))?[\s-]*(?:months?|mos?)\b/gi)].flatMap((m) => [m[1], m[2]]).filter((x): x is string => !!x).map(Number).filter((n) => n >= 1 && n <= 24);
  if (said.length) return { min: Math.min(...said), max: Math.max(...said) };
  const r = RANGE.exec(title);
  if (!r) return null;
  const from = monthAt(r[1] as string);
  const to = monthAt(r[3] as string);
  const years = r[2] && r[4] ? Number(r[4]) - Number(r[2]) : to < from ? 1 : 0;
  const n = years * 12 + to - from + 1;
  return n >= 1 && n <= 24 ? { min: n, max: n } : null;
}

/**
 * Why a posting is out by its term or its length, or null. In Canada the spring term is the one that
 * starts in May, so a spring posting there counts for someone who wants that summer.
 */
export function termRefused(job: Pick<Job, "title" | "terms" | "locations" | "months">, w: Wants): string | null {
  if (w.terms?.length) {
    const tier = locationTier(job.locations);
    const canadian = tier === "canada" || tier === "vancouver";
    const named = termsNamed(job);
    const fits = (t: string) => (w.terms as string[]).includes(t) || (canadian && t.startsWith("Spring ") && (w.terms as string[]).includes(t.replace("Spring", "Summer")));
    if (named.length && !named.some(fits)) return `for ${named.join(" and ")}, and you asked for ${w.terms.join(" or ")}`;
  }
  if (w.termMonths) {
    const m = monthsStated(job.title) ?? (job.months ? { min: job.months, max: job.months } : null);
    if (m && (m.max < w.termMonths.min || m.min > w.termMonths.max)) return `${m.min === m.max ? m.min : `${m.min} to ${m.max}`} month term, and you asked for ${w.termMonths.min} to ${w.termMonths.max}`;
  }
  return null;
}

/** The year of the first term asked for, for wording questions about it. */
export function termYearOf(terms: string[] | undefined): number | undefined {
  const y = /(20\d\d)$/.exec(terms?.[0] ?? "")?.[1];
  return y ? Number(y) : undefined;
}
