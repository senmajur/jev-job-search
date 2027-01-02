# Sources

*What is read, how, and how fresh. Last verified 2026-10-02; the job boards, 2027-01-02.*

OSCARplus comes first. While the app's server is up it searches every four
hours (`DISCOVER.background`): OSCARplus where you are signed in, then
everything else. It only reads.

Every source produces the same `Job` shape (`src/jobs/normalize.ts`) and
is deduplicated by canonical URL (tracking parameters stripped), so a
posting found by three lists is rated once.

| Source | Read how | Freshness | Notes |
|---|---|---|---|
| SimplifyJobs Summer2027-Internships | `listings.json` behind the README (`.github/scripts/listings.json`, dev branch). Fields: category, company, title, active, terms, date_posted, url, locations, sponsorship, degrees | Updated continuously; about 17,000 rows, 4,500 active, about 1,000 posted in the last two weeks | Only `Software` and `Software Engineering` categories. `sponsorship` and `degrees` flags feed the pre-filter. |
| SimplifyJobs New-Grad-Positions | Same format, no `terms` | About 19,600 rows | New-grad roles for a May 2027 start. |
| negarprh/Canadian-Tech-Internships-2027 | README markdown table, badge links, `MMM DD, YYYY` dates, `↳` for repeated companies, 🔒 closed | 450+ rows, most Workday | Canada only. |
| vanshb03/Summer2027-Internships | README table, `<a href>` links, `MMM DD` dates, 🛂 and 🇺🇸 flags | About 200 rows | US and Canada. |
| michelleokolie/canada-tech-internships-summer-2027 | README table, `<a href>` links | Small | Canada only. |
| JobsWithPay | Public search API `jobswithpay.com/api/v1/jobs/search` (no key), intern and entry-level tech jobs, 40 a page, up to 15 pages, plus up to 3 pages for each country you may work in outside the United States | Each job is read from the company's own board and checked every day | Keeps `apply_url`, the posting on the company board, so a job dedupes with the lists and the board polling. `visa_sponsor` feeds the sponsorship pre-filter. |
| Greenhouse boards | `boards-api.greenhouse.io/v1/boards/{slug}/jobs?content=true` | Live | Polled for every company the lists mention plus the seed list in `src/sources/companies.ts`. Full description included. |
| Lever boards | `api.lever.co/v0/postings/{slug}?mode=json` | Live | Same. |
| Workable listing | `jobs.workable.com/api/v1/jobs?query=&location=` | Live, one request at a time | Only for India (`DISCOVER.workable`): the site allows few requests, and a 429 ends the read. |
| Ashby boards | `api.ashbyhq.com/posting-api/job-board/{slug}` | Live | Same. Includes `descriptionPlain`. |
| Job Bank (Government of Canada) | Its Atom search feed, one request every 5 seconds as `robots.txt` asks | Live | `DISCOVER.openBoards.jobBank`. |
| Himalayas | Public search API, intern postings open to Canada | Refreshed daily | Links to the Himalayas page, as its terms ask. |
| Remotive | Public API, read at most twice a day | Delayed 24 hours | Remote software. Source credited. |
| Jobicy | Public API, Canada, engineering | Live | Remote. Source credited. |
| Tooonnnnyyy/canada-coop-internships-2027 | `data/roles.json`, read from about 180 employers' own boards | Every 4 hours | Canada, early career. |
| Adzuna | Public API with your own free key (`ADZUNA_APP_ID`, `ADZUNA_APP_KEY` in `.env`) | Live | Gathers many job sites. Off without a key. Personal search is a permitted use; credit Adzuna. |
| Your tracking sheet | CSV files in `data/imports/` with at least Company and Job Link columns | When you export it | Rows already marked applied are ignored. |

Board polling matters because the lists lag by a day or two and the user
wants the freshest postings. On one run, boards contributed about 2,000
early-career postings on top of the lists, of which a few hundred were
new.

## Job alert emails

Ask LinkedIn, Indeed and Glassdoor for job alerts and connect Gmail
(`/accounts gmail`, [ACCOUNTS.md](ACCOUNTS.md)). Each search then reads the
last 14 days of alerts: title, company, place and link. Nothing is fetched
from those sites, so they are rated from the title and company, and you apply
to them yourself. Where an employer's own board has the same posting, that one
is kept. The parser has not yet been run on a real alert email.

## Descriptions

The rating needs the posting text. `src/jobs/describe.ts` gets it from the
ATS API when the URL is Greenhouse, Lever or Ashby (clean text, cached six
hours) and otherwise fetches the page and strips it to text. Pages that
render only in JavaScript (some Tesla, Rubrik, Epic careers pages) come
back empty and are rated from the title and company alone.

## Workday

Workday postings come from the public lists. Each posting's text is read
from Workday's own posting data (`src/sources/ats/workday.ts`), the same
data its careers page shows, with no sign-in. Applying needs an account
with that employer, so these jobs are kept only once the person has
allowed accounts ([ACCOUNTS.md](ACCOUNTS.md)). In one run 876 of the
postings found were on Workday, across 290 employers.

## OSCARplus

McMaster's job portal has no public feed, so `src/oscar/` reads it in the
tool's own Chrome, in the session the person signed in to. It runs the
boards' ready-made searches named in `OSCAR` (`src/config.ts`), and on the
co-op board only the one for a term asked for. The school's "Spring" term
starts in May, so it counts as summer. Lengths come from the "Position
Type" column, then the start and end dates. Pages are asked for 3 to 7
seconds apart, at most 25 postings are opened in one check, and the rest
wait for the next. Reading presses nothing. "Send it" on the dashboard submits one posting (`src/oscar/send.ts`); its upload and package steps were built from the live pages but not yet run there. Last seen working
2026-12-30.

## Deliberately not read yet

| Source | Why not yet | How it would be added |
|---|---|---|
| LinkedIn Jobs, Indeed, Glassdoor | They forbid or block automated reading. The tool does not sign in there | Read from their job alert emails instead (below) |
| Handshake, Wellfound, Work at a Startup | Behind the person's own sign-in | Not planned |
| ZipRecruiter, Monster, Workopolis, Talent.com, Eluta | No feed or API for job seekers; Eluta's `robots.txt` closes its search and RSS | Partly covered by Adzuna |
| TalentEgg | Its job postings are offline while it moves platforms (seen 2027-01-02) | Look again later |
| iCIMS, Taleo, Oracle, SuccessFactors, Amazon Jobs | Every one needs an account | An adapter in `src/accounts/`, like the one for Workday. Until then these jobs are skipped |
| SmartRecruiters | Its form is drawn inside components the page scripts cannot read yet | Reading through shadow roots in `dumpFields.js` and `fillFields.js` |
| German-language boards | English only for version one | A `lang` field on `Job` and a German `voice.md` |
| Company careers pages with no public API | No structured feed | Per-company HTML parsers; the board APIs cover most of the early-career market |

## Adding a source

1. Write `src/sources/<name>.ts` exporting `fetch<Name>(): Promise<Job[]>`.
   Use `getText`/`getJson` from `src/util/http.ts` so caching and timeouts
   apply.
2. Set `source` to a short stable name, `postedAt` to an ISO date when
   known, and run every URL through `canonicalUrl`.
3. Call it from `collectJobs` in `src/discover.ts`.
4. Add a fixture under `tests/fixtures/` and a parser test.

## Reading every board ahead of time

Company boards are the slowest part of a search and are the same for everyone.
A host that searches for many people can read them once with
`read-boards <file>` and point each search at the copy with
`JEV_BOARDS_FILE=<file>`. A search reads a board itself when the copy does not
hold it, and ignores a copy older than 12 hours (`DISCOVER.snapshotMaxAgeMs`).
The file holds public postings only. On your own machine you do not need this:
`/discover` keeps what it read for 20 minutes.
