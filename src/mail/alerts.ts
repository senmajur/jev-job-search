/**
 * Job alert emails from LinkedIn, Indeed and Glassdoor. Those sites forbid a tool from reading
 * them, so the person asks each one for alerts and the tool reads the emails, through the
 * read-only Gmail connection. Only mail from the addresses in ALERTS is opened. From each, a
 * posting's title, company, place and link are taken. Nothing is ever fetched from these sites:
 * the posting waits for the person, who opens it and applies.
 */
import { ALERTS } from "../config.js";
import { jobId, type Job } from "../jobs/normalize.js";
import { decodeEntities, htmlToText } from "../util/text.js";
import type { Mail, MailClient } from "./verification.js";

export type Board = "linkedin" | "indeed" | "glassdoor";

const under = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);
const boardOf = (host: string): Board | null =>
  under(host, "linkedin.com") ? "linkedin" : /(^|\.)indeed\.(com|ca)$/.test(host) ? "indeed" : /(^|\.)glassdoor\.(com|ca)$/.test(host) ? "glassdoor" : null;

/** True for a posting on a site the tool never opens. */
export function isAlertOnly(job: Pick<Job, "url">): boolean {
  return URL.canParse(job.url) && boardOf(new URL(job.url).hostname.toLowerCase()) !== null;
}

/** The one plain address of the posting a link leads to, without its tracking. Null for any other link. */
export function postingLink(href: string): { board: Board; url: string } | null {
  if (!URL.canParse(href)) return null;
  const u = new URL(href);
  if (u.protocol !== "https:") return null;
  const board = boardOf(u.hostname.toLowerCase());
  if (board === "linkedin") {
    const id = /\/jobs\/view\/(?:[^/]*-)?(\d+)/.exec(u.pathname)?.[1];
    return id ? { board, url: `https://www.linkedin.com/jobs/view/${id}` } : null;
  }
  if (board === "indeed") {
    const id = u.searchParams.get("jk");
    return id && /^[a-z0-9]+$/i.test(id) ? { board, url: `https://${u.hostname.toLowerCase()}/viewjob?jk=${id}` } : null;
  }
  if (board === "glassdoor") {
    const id = u.searchParams.get("jobListingId") ?? u.searchParams.get("jl");
    return id && /^\d+$/.test(id) ? { board, url: `https://${u.hostname.toLowerCase()}/partner/jobListing.htm?jobListingId=${id}` } : null;
  }
  return null;
}

/** Text a link or a row carries that is not a title, a company or a place. */
const NOISE = /^(view|see|apply|save)\b|^(easily apply|easy apply|new|promoted|actively recruiting|just posted|today)$|^\d+(\.\d)?\s*★?$|\$\s?\d|\b(ago|alumni|connections?|applicants?)\b/i;
const lines = (html: string) => htmlToText(html.replace(/<\/(td|a|span)>/gi, "\n")).split(/\n|\s+[·•]\s+/).map((s) => s.replace(/^\*\s*/, "").trim()).filter((s) => s && !NOISE.test(s));

/**
 * The postings one alert email lists. Each posting is a link to it, followed by its company and
 * place. A posting whose title or company cannot be told is left out, never guessed.
 */
export function parseAlert(mail: Pick<Mail, "html" | "receivedAt">): Job[] {
  const anchors = [...mail.html.matchAll(/<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)].map((m) => ({
    link: postingLink(decodeEntities(m[1] as string)),
    inner: m[2] as string,
    from: m.index,
    to: m.index + m[0].length,
  }));
  const found = new Map<string, { board: Board; text: string[] }>();
  anchors.forEach((a, i) => {
    if (!a.link || found.has(a.link.url)) return;
    const inside = lines(a.inner);
    if (!inside.length) return;
    // What follows the link, up to the next posting's link, holds the company and place when the link does not.
    const next = anchors.slice(i + 1).find((b) => b.link && b.link.url !== a.link!.url)?.from ?? mail.html.length;
    const after = lines(mail.html.slice(a.to, Math.min(next, a.to + ALERTS.tailChars)));
    found.set(a.link.url, { board: a.link.board, text: [...inside, ...after.filter((l) => !inside.includes(l))] });
  });
  const on = new Date(mail.receivedAt).toISOString().slice(0, 10);
  return [...found].flatMap(([url, f]) => {
    const [title, company, place] = f.text;
    if (!title || !company || title.length > ALERTS.longest || company.length > ALERTS.longest) return [];
    return [{
      id: jobId(url), source: `${f.board}-alert`, company: company.replace(/\s+\d\.\d\s*★?$/, ""), title, url, ats: "other" as const,
      locations: place && place.length <= ALERTS.longest ? [place] : [], postedAt: on, terms: [], sponsorship: "unknown" as const, degrees: [], category: null,
    }];
  });
}

/** Every posting in the recent alert emails. Mail from any other address is not opened. */
export async function readAlerts(client: MailClient): Promise<Job[]> {
  const ids = await client.search(`from:(${ALERTS.senders.join(" OR ")}) newer_than:${ALERTS.days}d`, ALERTS.maxEmails);
  const out: Job[] = [];
  for (const id of ids) {
    const mail = await client.get(id);
    if ((ALERTS.senders as readonly string[]).includes(mail.from)) out.push(...parseAlert(mail));
  }
  return out;
}

/** Drops an alert's posting that another source already has from the employer itself, which the tool can apply to. */
export function preferDirect(jobs: Job[]): Job[] {
  const name = (j: Job) => `${j.company}|${j.title}`.toLowerCase().replace(/[^a-z0-9|]+/g, "");
  const direct = new Set(jobs.filter((j) => !j.source.endsWith("-alert")).map(name));
  return jobs.filter((j) => !j.source.endsWith("-alert") || !direct.has(name(j)));
}
