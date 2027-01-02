/**
 * Job boards that offer a feed or a public API for reading their postings:
 * Job Bank (the Government of Canada's), Himalayas, Remotive, Jobicy, a file
 * of Canadian early-career roles read from employers' own boards, and Adzuna
 * with the person's own free key. Nothing is signed in to. Each link kept is
 * the one the board asks readers to use, and answers are cached for as long
 * as the board asks (DISCOVER.openBoards).
 *
 * Job sites that forbid automated reading or want a sign-in (LinkedIn, Indeed,
 * Glassdoor and the like) are not here on purpose. See docs/SOURCES.md.
 */
import { z } from "zod";
import { adzunaKeys, DISCOVER } from "../config.js";
import { atsFromUrl, canonicalUrl, jobId, type Job } from "../jobs/normalize.js";
import { getJson, getText } from "../util/http.js";
import { decodeEntities, htmlToText } from "../util/text.js";

const boards = () => DISCOVER.openBoards;
const day = (v: string | number | null | undefined): string | null => {
  if (v === null || v === undefined || v === "") return null;
  const d = new Date(typeof v === "number" ? v * 1000 : v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
};
const words = (html: string | undefined) => (html ? htmlToText(html) : undefined);

type Row = { source: string; company: string; title: string; url: string; locations: string[]; postedAt: string | null; terms?: string[]; description?: string | undefined };
function job(r: Row): Job {
  const url = canonicalUrl(r.url);
  return {
    id: jobId(url),
    source: r.source,
    company: r.company.trim(),
    title: r.title.trim(),
    url,
    ats: atsFromUrl(url),
    locations: r.locations.map((s) => s.trim()).filter(Boolean),
    postedAt: r.postedAt,
    terms: r.terms ?? [],
    sponsorship: "unknown",
    degrees: [],
    category: null,
    ...(r.description ? { description: r.description, descriptionSource: "api" as const } : {}),
  };
}

/** Each item that fits the shape; one that does not is left out rather than failing the board. */
function each<T>(items: unknown[], shape: z.ZodType<T>): T[] {
  return items.flatMap((i) => {
    const p = shape.safeParse(i);
    return p.success ? [p.data] : [];
  });
}

const cdata = (s: string) => decodeEntities(s.replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, ""));
const tag = (xml: string, name: string) => cdata(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`).exec(xml)?.[1] ?? "").trim();

/** Job Bank's Atom feed: title, link, date, and "Location:" and "Employer:" lines in the summary. */
export function parseJobBank(xml: string): Job[] {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].flatMap((m) => {
    const e = m[1] as string;
    const url = /<link[^>]*href="(https:\/\/www\.jobbank\.gc\.ca\/jobsearch\/jobposting\/\d+)"/.exec(e)?.[1];
    const summary = tag(e, "summary");
    const line = (name: string) => htmlToText(new RegExp(`${name}:</strong>([\\s\\S]*?)(?:<br|$)`).exec(summary)?.[1] ?? "").trim();
    const title = tag(e, "title"), company = line("Employer"), place = line("Location");
    if (!url || !title || !company) return [];
    return [job({ source: "jobbank", company, title, url, locations: place ? [`${place}, Canada`] : ["Canada"], postedAt: day(tag(e, "updated")) })];
  });
}

const Himalaya = z.object({
  title: z.string(),
  companyName: z.string(),
  employmentType: z.string().optional(),
  locationRestrictions: z.array(z.string()).optional(),
  pubDate: z.number().optional(),
  applicationLink: z.string().url(),
  description: z.string().optional(),
});
export function parseHimalayas(raw: unknown): Job[] {
  return each(z.object({ jobs: z.array(z.unknown()) }).parse(raw).jobs, Himalaya).map((j) =>
    job({
      source: "himalayas", company: j.companyName, title: j.title, url: j.applicationLink,
      locations: j.locationRestrictions?.length ? j.locationRestrictions.map((c) => `Remote, ${c}`) : ["Remote"],
      postedAt: day(j.pubDate), terms: j.employmentType === "Intern" ? ["N/A"] : [], description: words(j.description),
    }));
}

const Remotive = z.object({
  title: z.string(),
  company_name: z.string(),
  url: z.string().url(),
  job_type: z.string().optional(),
  candidate_required_location: z.string().optional(),
  publication_date: z.string().optional(),
  description: z.string().optional(),
});
export function parseRemotive(raw: unknown): Job[] {
  return each(z.object({ jobs: z.array(z.unknown()) }).parse(raw).jobs, Remotive).map((j) =>
    job({
      source: "remotive", company: j.company_name, title: j.title, url: j.url,
      locations: [j.candidate_required_location ? `Remote, ${j.candidate_required_location}` : "Remote"],
      postedAt: day(j.publication_date), terms: j.job_type === "internship" ? ["N/A"] : [], description: words(j.description),
    }));
}

const Jobicy = z.object({
  jobTitle: z.string(),
  companyName: z.string(),
  url: z.string().url(),
  jobGeo: z.string().optional(),
  jobType: z.array(z.string()).optional(),
  pubDate: z.string().optional(),
  jobDescription: z.string().optional(),
});
export function parseJobicy(raw: unknown): Job[] {
  return each(z.object({ jobs: z.array(z.unknown()) }).parse(raw).jobs, Jobicy).map((j) =>
    job({
      source: "jobicy", company: decodeEntities(j.companyName), title: decodeEntities(j.jobTitle), url: j.url,
      locations: [j.jobGeo ? `Remote, ${j.jobGeo.trim()}` : "Remote"],
      postedAt: day(j.pubDate), terms: j.jobType?.some((t) => /intern/i.test(t)) ? ["N/A"] : [], description: words(j.jobDescription),
    }));
}

const Role = z.object({
  company: z.string(),
  title: z.string(),
  url: z.string().url(),
  location: z.string().optional(),
  term: z.string().nullable().optional(),
  posted: z.string().nullable().optional(),
});
export function parseCanadaCoop(raw: unknown): Job[] {
  return each(z.object({ roles: z.array(z.unknown()) }).parse(raw).roles, Role).map((j) =>
    job({
      source: "canada-coop", company: j.company, title: j.title, url: j.url,
      locations: j.location ? [/canada/i.test(j.location) ? j.location : `${j.location}, Canada`] : ["Canada"],
      postedAt: day(j.posted), terms: j.term ? [j.term] : [],
    }));
}

const Ad = z.object({
  title: z.string(),
  redirect_url: z.string().url(),
  company: z.object({ display_name: z.string() }),
  location: z.object({ display_name: z.string() }).optional(),
  created: z.string().optional(),
  description: z.string().optional(),
});
export function parseAdzuna(raw: unknown): Job[] {
  return each(z.object({ results: z.array(z.unknown()) }).parse(raw).results, Ad).map((j) =>
    job({
      source: "adzuna", company: j.company.display_name, title: htmlToText(j.title), url: j.redirect_url,
      locations: [j.location?.display_name ? `${j.location.display_name}, Canada` : "Canada"],
      postedAt: day(j.created), description: words(j.description),
    }));
}

async function jobBank(): Promise<Job[]> {
  const b = boards().jobBank;
  const out: Job[] = [];
  for (const q of b.queries) {
    const url = new URL(b.feed);
    url.search = new URLSearchParams({ searchstring: q, sort: "D", rows: String(b.rows) }).toString();
    out.push(...parseJobBank(await getText(url.toString(), { cacheMs: b.everyMs })));
  }
  return out;
}

async function himalayas(): Promise<Job[]> {
  const b = boards().himalayas;
  const out: Job[] = [];
  for (let page = 1; page <= b.pages; page++) {
    const url = `${b.search}?country=${b.country}&employment_type=Intern&sort=recent&page=${page}`;
    const found = parseHimalayas(await getJson(url, { cacheMs: b.everyMs }));
    out.push(...found);
    if (!found.length) break;
  }
  return out;
}

async function adzuna(): Promise<Job[]> {
  const keys = adzunaKeys();
  if (!keys) return [];
  const b = boards().adzuna;
  const out: Job[] = [];
  for (const q of b.queries) {
    const url = `${b.api}/1?${new URLSearchParams({ app_id: keys.id, app_key: keys.key, what: q, results_per_page: String(b.perPage), sort_by: "date", "content-type": "application/json" })}`;
    // The address holds the key, so an error never carries it.
    out.push(...parseAdzuna(await getJson(url, { cacheMs: b.everyMs }).catch(() => { throw new Error("Adzuna did not answer; check ADZUNA_APP_ID and ADZUNA_APP_KEY in .env"); })));
  }
  return out;
}

/** Every open board, side by side. One that fails is said and skipped. */
export async function fetchOpenBoards(log: (line: string) => void = () => {}): Promise<Job[]> {
  const b = boards();
  const readers: [string, () => Promise<Job[]>][] = [
    ["jobbank", jobBank],
    ["canada-coop", async () => parseCanadaCoop(await getJson(b.canadaCoop.file, { cacheMs: b.canadaCoop.everyMs }))],
    ["himalayas", himalayas],
    ["remotive", async () => parseRemotive(await getJson(`${b.remotive.api}?category=${b.remotive.category}`, { cacheMs: b.remotive.everyMs }))],
    ["jobicy", async () => parseJobicy(await getJson(`${b.jobicy.api}?${new URLSearchParams({ geo: b.jobicy.geo, industry: b.jobicy.industry, count: String(b.jobicy.count) })}`, { cacheMs: b.jobicy.everyMs }))],
    ["adzuna", adzuna],
  ];
  const read = await Promise.all(readers.map(async ([name, fetchBoard]) => {
    try {
      return { name, jobs: await fetchBoard() };
    } catch (e) {
      log(`[sources] ${name} failed: ${e instanceof Error ? e.message : String(e)}`);
      return { name, jobs: [] as Job[] };
    }
  }));
  log(`[sources] ${read.filter((r) => r.jobs.length).map((r) => `${r.name} ${r.jobs.length}`).join(", ") || "no open board answered"}`);
  return read.flatMap((r) => r.jobs);
}
