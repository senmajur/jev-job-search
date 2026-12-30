/**
 * What OSCARplus's pages say, turned into jobs. Pure: it takes the words the page gave, finds each
 * one by its heading or its label, and leaves out what is not there.
 */
import { z } from "zod";
import { OSCAR } from "../config.js";
import { hostIs, jobId, type Job } from "../jobs/normalize.js";
import { monthsStated, termsNamed } from "../jobs/terms.js";
import type { Wants } from "../jobs/wants.js";

export type BoardKey = (typeof OSCAR.boards)[number]["key"];
export const boardOfKey = (key: string) => OSCAR.boards.find((b) => b.key === key);

export const isOscar = (job: Pick<Job, "url">): boolean => {
  try {
    return hostIs(new URL(job.url).hostname.toLowerCase(), OSCAR.host);
  } catch {
    return false;
  }
};

/** OSCARplus gives a posting no address of its own, so its number is carried on its board's address. */
export const postingUrl = (key: BoardKey, number: string): string => `${boardOfKey(key)!.page}?posting=${encodeURIComponent(number)}`;

/** Which board a job is on, and its number there. */
export function whereIs(job: Pick<Job, "url">): { board: (typeof OSCAR.boards)[number]; number: string } | null {
  if (!isOscar(job)) return null;
  const u = new URL(job.url);
  const board = OSCAR.boards.find((b) => new URL(b.page).pathname === u.pathname);
  const number = u.searchParams.get("posting") ?? "";
  return board && /^\d{1,12}$/.test(number) ? { board, number } : null;
}

/** One list page as the browser script gives it: the headings, and each row's number and cells. */
export const ListPage = z.object({ headings: z.array(z.string()), rows: z.array(z.object({ number: z.string().regex(/^\d{1,12}$/), cells: z.array(z.string()) })), page: z.number(), more: z.boolean() });
export type ListPage = z.infer<typeof ListPage>;
/** One posting's page: every label with what stands beside it. */
export const PostingPage = z.array(z.tuple([z.string(), z.string()]));
export type PostingPage = z.infer<typeof PostingPage>;

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** Every day a text names, in its order: "Jan 4, 2027 11:59 PM", "May, 15th, 2027 or June 14, 2027", and "05/01/2027", which the co-op board writes month first. */
function datesIn(s: string): string[] {
  const numbers = [...s.matchAll(/\b(0?[1-9]|1[0-2])\/(\d{1,2})\/(20\d\d)\b/g)].map((m) => `${m[3]}-${(m[1] as string).padStart(2, "0")}-${(m[2] as string).padStart(2, "0")}`);
  if (numbers.length) return numbers;
  return [...s.matchAll(/\b([A-Za-z]{3,9})\.?,?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d\d)\b/g)].flatMap((m) => {
    const month = MONTHS.indexOf((m[1] as string).slice(0, 3).toLowerCase());
    return month < 0 ? [] : [`${m[3]}-${String(month + 1).padStart(2, "0")}-${(m[2] as string).padStart(2, "0")}`];
  });
}
/** The first day a text names, as 2027-01-04. */
export const oscarDate = (s: string): string | null => datesIn(s)[0] ?? null;

/** The terms a text of the school's names. Its spring term is the one that starts in May, which everyone else calls summer. */
const schoolTerms = (s: string): string[] => termsNamed({ title: s.replace(/\b(20\d\d)\s*-\s*([A-Za-z]+)/g, "$2 $1"), terms: [] }).map((t) => t.replace("Spring", "Summer"));

/** False for a search named after a term the person did not ask for. */
export function forTerm(search: string, terms?: string[]): boolean {
  const named = schoolTerms(search);
  return !named.length || !terms?.length || named.some((t) => terms.includes(t));
}

/** The rows of a list as jobs. A list whose title, employer or number cannot be found by heading is an error, never a guess. */
export function jobsFrom(key: BoardKey, list: ListPage): Job[] {
  const col = (...names: RegExp[]) => {
    for (const n of names) {
      const i = list.headings.findIndex((h) => n.test(h.trim()));
      if (i >= 0) return i;
    }
    return -1;
  };
  const title = col(/^(job|position) title$/i, /^title$/i, /^position$/i);
  const company = col(/^organi[sz]ation( name)?$/i, /^(company|employer)$/i);
  if (title < 0 || company < 0) throw new Error("the list on OSCARplus has other columns than the tool knows, so nothing was read from it");
  const place = col(/^(job )?location$/i, /^city$/i);
  const deadline = col(/^app(lication)? deadline$/i, /^deadline$/i);
  const term = col(/^(work )?term$/i);
  const type = col(/^position type$/i);
  const status = col(/^app(lication)? status$/i);
  // One the person already applied to is theirs, and is not offered again.
  return list.rows.filter((r) => !/appl/i.test(r.cells[status] ?? "")).map((r) => {
    const cell = (i: number) => (i < 0 ? "" : (r.cells[i] ?? "").replace(/\s+/g, " ").trim());
    const url = postingUrl(key, r.number);
    const long = months(cell(type));
    return {
      id: jobId(url),
      source: `oscarplus:${key}`,
      company: cell(company),
      title: cell(title).replace(/^job title:\s*/i, ""),
      url,
      ats: "oscar" as const,
      locations: cell(place) ? [cell(place)] : [],
      postedAt: null,
      terms: schoolTerms(cell(term)),
      ...(long ? { months: long } : {}),
      sponsorship: "unknown" as const,
      degrees: [],
      category: null,
      deadline: oscarDate(cell(deadline)),
    };
  }).filter((j) => j.title && j.company);
}

/** The length a co-op posting is listed under: "4-month". */
const months = (type: string): number | undefined => Number(/^(\d{1,2})-month$/i.exec(type)?.[1]) || undefined;

/** A job with what its own page says: the text to rate and write from, the dates, and how to apply. */
export function withPage(job: Job, page: PostingPage): Job {
  const said = (label: RegExp) => page.find(([l]) => label.test(l))?.[1].trim() ?? "";
  const start = oscarDate(said(/start date/i));
  const term = start ? termOf(start) : null;
  const how = said(/^application (procedure|method)/i);
  const website = /https?:\/\/[^\s<>"]+/.exec(`${said(/by website/i)} ${how}`)?.[0] ?? "";
  // How to apply and the board's own bookkeeping say nothing about the work, and would only mislead the rating.
  const about = page.filter(([l, v]) => v && !/^(job posting status|application |additional application|if by|salary|number of|student level|organization|term posted|long term|hours per|industry|all degrees|targeted degrees)/i.test(l));
  return {
    ...job,
    terms: [...new Set([...job.terms, ...(term && !termsNamed(job).length ? [term] : [])])],
    deadline: oscarDate(said(/^application deadline/i)) ?? job.deadline ?? null,
    description: about.map(([l, v]) => `${l.replace(/:+$/, "").replace(/\?$/, "")}: ${v}`).join("\n\n"),
    descriptionSource: "html",
    applying: {
      how: how.replace(/https?:\S+/g, "").trim(),
      documents: said(/documents required/i).split(/[,;\n]/).map((x) => x.trim()).filter(Boolean),
      website,
      extra: said(/^additional application information/i).slice(0, 1500),
    },
  };
}

/** The term a job that starts on this day belongs to. A job that starts in April to July is a summer one. */
function termOf(day: string): string {
  const [y, m] = day.split("-").map(Number) as [number, number];
  return m >= 4 && m <= 7 ? `Summer ${y}` : m >= 8 && m <= 10 ? `Fall ${y}` : `Winter ${m >= 11 ? y + 1 : y}`;
}

/** Why the dates on a posting's page rule it out for someone who wants another length of term, or null. A length the title or the list states was already held against it. */
export function lengthRefused(job: Pick<Job, "title" | "months">, page: PostingPage, w: Wants): string | null {
  if (!w.termMonths || monthsStated(job.title) || job.months) return null;
  const at = (label: RegExp) => datesIn(page.find(([l]) => label.test(l))?.[1] ?? "").sort();
  // With two starts and two ends given ("May 15 or June 14"), the longest of them is the one held against what was asked.
  const start = at(/start date/i)[0];
  const end = at(/end date/i).at(-1);
  if (!start || !end || end <= start) return null;
  const months = (Date.parse(end) - Date.parse(start)) / (86_400_000 * 30.4);
  return months < w.termMonths.min - OSCAR.monthsSlack || months > w.termMonths.max + OSCAR.monthsSlack ? `runs ${start} to ${end}, not the ${w.termMonths.min === w.termMonths.max ? w.termMonths.min : `${w.termMonths.min} to ${w.termMonths.max}`} months you asked for` : null;
}

/** True when the posting is applied to inside OSCARplus, not on the employer's own site. */
export const sentThere = (job: Pick<Job, "applying">): boolean => /oscar\s*plus/i.test(job.applying?.how ?? "") && !/website|employer/i.test(job.applying?.how ?? "");

/** True when a posting's words set a lowest average or GPA. The person checks that themselves. */
export const statesAverage = (text: string): boolean => /\b(minimum|min\.)\b[^.\n]{0,40}\b(average|c?gpa)\b|\b(c?gpa|average)\b[^.\n]{0,30}\b(of at least|or (higher|above|better)|\d{2}%|\d\.\d)/i.test(text);

/** True when the application needs a cover letter: the posting asks for one, or it goes through a board that takes only whole packages. */
export const wantsCover = (job: Job): boolean => (!!whereIs(job)?.board.everyDocument && !/employer website/i.test(job.applying?.how ?? "")) || !!job.applying?.documents.some((d) => /cover/i.test(d));
