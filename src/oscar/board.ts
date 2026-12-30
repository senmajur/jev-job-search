/**
 * OSCARplus in the tool's own Chrome, read only. It opens the job boards the person can see, runs
 * the ready-made searches, and reads the postings. The person signs in; no password box is ever
 * touched. It accepts no conditions, and nothing here presses Apply, Shortlist or Not Interested.
 */
import { listTargets, newTab, Page, sleep } from "../browser/cdp.js";
import { OSCAR } from "../config.js";
import { hostIs } from "../jobs/normalize.js";
import { forTerm, ListPage, PostingPage } from "./postings.js";

/** Something only the person can put right. Its words are shown to them as they are. */
export class NeedsPerson extends Error {
  constructor(readonly kind: "signed_out" | "locked" | "changed", message: string) {
    super(message);
  }
}

const STATE = `() => {
  const main = document.querySelector("main") || document.body;
  const text = main ? main.innerText || "" : "";
  return {
    ready: document.readyState !== "loading" && location.protocol !== "about:",
    signedIn: !!document.querySelector('a[href="/logout.htm"]'),
    list: !!document.querySelector("#postingsTable"),
    search: !!document.querySelector("#searchByPostingNumberForm"),
    locked: /not able to access/i.test(text) ? [...main.querySelectorAll("td.text-error")].map((e) => e.textContent.replace(/\\s+/g, " ").trim()).filter(Boolean) : null,
  };
}`;
type State = { ready: boolean; signedIn: boolean; list: boolean; search: boolean; locked: string[] | null };

const SEARCHES = `() => [...document.querySelectorAll("main a")].filter((a) => /displayQuickSearch/.test(a.getAttribute("onclick") || "")).map((a) => a.innerText.replace(/\\s+/g, " ").trim())`;
const RUN_SEARCH = `(name) => { const a = [...document.querySelectorAll("main a")].find((a) => /displayQuickSearch/.test(a.getAttribute("onclick") || "") && a.innerText.replace(/\\s+/g, " ").trim() === name); if (!a) return false; a.click(); return true; }`;

const LIST = `() => {
  const table = document.querySelector("#postingsTable");
  const words = (el) => (el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim();
  const page = Number((document.querySelector("#postingsTablePlaceholder input[id^=currentPage]") || {}).value || 1);
  const rows = [...table.querySelectorAll("tbody tr")].filter((r) => /^posting[0-9]+$/.test(r.id)).map((r) => ({ number: r.id.slice(7), cells: [...r.children].map(words) }));
  const next = [...document.querySelectorAll("#postingsTablePlaceholder .pagination a")].some((a) => words(a) === String(page + 1));
  return { headings: [...table.querySelectorAll("thead tr:first-child > *")].map(words), rows, page, more: next };
}`;
const TO_PAGE = `(n) => { const a = [...document.querySelectorAll("#postingsTablePlaceholder .pagination a")].find((a) => (a.innerText || "").trim() === String(n)); if (!a) return false; a.click(); return true; }`;

/**
 * Reads one posting without leaving the list. The posting's own link builds a form and sends it to
 * a new tab; here the same form is asked for its page in place. Only the link that shows a posting
 * is used, and only when the form goes to this site and names this posting.
 */
const READ = `async (number) => {
  const link = document.querySelector("a.np-view-btn-" + number);
  const app = window.orbisAppSr;
  if (!link || !app || typeof app.buildForm !== "function") return null;
  const build = app.buildForm;
  let asked = null;
  app.buildForm = (fields, action) => { asked = [fields, action]; return { submit() {} }; };
  try { link.click(); } finally { app.buildForm = build; }
  if (!asked || String(asked[0].postingId) !== number) return null;
  const made = build.call(app, asked[0], asked[1], "");
  const form = made && made.jquery ? made[0] : made;
  const to = new URL(form.getAttribute("action") || location.href, location.href);
  if (to.origin !== location.origin) return null;
  const res = await fetch(to.href, { method: "POST", body: new FormData(form) });
  form.remove();
  if (!res.ok) return null;
  const doc = new DOMParser().parseFromString(await res.text(), "text/html");
  const title = doc.querySelector("main h1.dashboard-header__profile-information-name, main h1");
  if (!title || !title.textContent.includes(number)) return null;
  for (const el of doc.querySelectorAll("main script, main style")) el.remove();
  const words = (el) => {
    for (const br of el.querySelectorAll("br")) br.replaceWith("\\n");
    for (const b of el.querySelectorAll("p, li, div, tr, h1, h2, h3, h4, h5, h6")) b.append("\\n");
    return el.textContent.replace(/[ \\t\\u00a0]+/g, " ").replace(/ ?\\n ?/g, "\\n").replace(/\\n{2,}/g, "\\n").trim();
  };
  // A table inside an answer is part of that answer, not a row of labels of its own.
  return [...doc.querySelectorAll("main table tr")].filter((r) => r.children.length === 2 && !r.parentElement.closest("td")).map((r) => [words(r.children[0]), words(r.children[1])]);
}`;

const BY_NUMBER = `(number) => { const f = document.querySelector("#searchByPostingNumberForm"); const box = f && f.querySelector("#postingId"); if (!box) return false; box.value = number; f.submit(); return true; }`;
const SHOWN = `(number) => { const h = document.querySelector("main h1"); return !!h && h.innerText.includes(number); }`;

const onSite = (url: string): boolean => {
  try {
    return hostIs(new URL(url).hostname, OSCAR.host);
  } catch {
    return false;
  }
};

export type Board = { name: string; page: string; searches: readonly string[] };

export class Oscar {
  private constructor(private page: Page, private pause: () => Promise<void>) {}

  /** The tool's OSCARplus tab, signed in. With no session it waits `waitMs` for the person to make one, then says so. */
  static async open(o: { waitMs?: number; pause?: () => Promise<void>; signIn?: string; page?: Page } = {}): Promise<Oscar> {
    const open = o.page ? undefined : ((await listTargets()) ?? []).find((t) => onSite(t.url));
    const page = o.page ?? (await Page.attach(open ?? (await newTab("about:blank"))));
    const [least, most] = OSCAR.gapMs;
    const oscar = new Oscar(page, o.pause ?? (() => sleep(least + Math.random() * (most - least))));
    await page.navigate(o.signIn ?? OSCAR.signIn);
    const inside = await oscar.until((s) => s.signedIn, o.waitMs ?? OSCAR.pageMs);
    if (!inside) {
      await page.bringToFront();
      page.close();
      throw new NeedsPerson("signed_out", "OSCARplus wants you to sign in. Do it in the tool's Chrome window, then check again.");
    }
    return oscar;
  }

  close(): void {
    this.page.close();
  }

  private state(): Promise<State | null> {
    // Between two pages there is nothing to ask. That is a wait, not a fault.
    return this.page.call<State>(STATE).catch(() => null);
  }

  private async until(ok: (s: State) => boolean, ms: number = OSCAR.pageMs): Promise<State | null> {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      await sleep(400);
      const s = await this.state();
      if (s?.ready && ok(s)) return s;
    }
    return null;
  }

  /** Opens a board's first page. A board the school has closed to the person is said in the school's own words. */
  async toBoard(board: Pick<Board, "name" | "page">): Promise<void> {
    await this.pause();
    await this.page.navigate("about:blank");
    await this.page.navigate(board.page);
    const s = await this.until((x) => x.search || !!x.locked || !x.signedIn);
    if (s && !s.signedIn) throw new NeedsPerson("signed_out", "OSCARplus signed you out. Sign in again in the tool's Chrome window.");
    if (s?.locked) throw new NeedsPerson("locked", `${board.name} postings are closed to you${s.locked.length ? `: ${s.locked.join("; ")}` : ""}. Your co-op record says what to do: ${OSCAR.coopRecord}`);
    if (!s) throw new NeedsPerson("changed", `The ${board.name} board did not open the way the tool knows. OSCARplus may have changed.`);
  }

  /** The board's ready-made searches the tool wants, in its order. One that names a term is wanted only for a term asked for. */
  async searches(board: Pick<Board, "searches">, terms?: string[]): Promise<string[]> {
    const there = await this.page.call<string[]>(SEARCHES);
    return board.searches.flatMap((s) => there.filter((t) => t.startsWith(s) && forTerm(t, terms)));
  }

  /** Runs one ready-made search and hands over each page of its list. `visit` may read postings while that page is open. */
  async search(name: string, visit: (list: ListPage) => Promise<boolean>): Promise<void> {
    await this.pause();
    if (!(await this.page.call<boolean>(RUN_SEARCH, name))) return;
    if (!(await this.until((s) => s.list))) return;
    for (let n = 1; n <= OSCAR.maxPages; n++) {
      const list = ListPage.parse(await this.page.call<unknown>(LIST));
      if (!(await visit(list)) || !list.more) return;
      await this.pause();
      if (!(await this.page.call<boolean>(TO_PAGE, list.page + 1))) return;
      for (let i = 0; i < 40; i++) {
        await sleep(400);
        if ((await this.page.call<{ page: number }>(LIST).catch(() => null))?.page === list.page + 1) break;
      }
    }
  }

  /** What a posting on the open list says, or null when its page could not be read. */
  async read(number: string): Promise<PostingPage | null> {
    await this.pause();
    const got = PostingPage.safeParse(await this.page.call<unknown>(READ, number).catch(() => null));
    return got.success && got.data.length ? got.data : null;
  }

  /** Opens one posting for the person and brings it to the front. They press Apply. */
  async show(board: Board, number: string): Promise<boolean> {
    await this.toBoard(board);
    if (!(await this.page.call<boolean>(BY_NUMBER, number))) return false;
    for (let i = 0; i < 40; i++) {
      await sleep(400);
      if (await this.page.call<boolean>(SHOWN, number).catch(() => false)) {
        await this.page.bringToFront();
        return true;
      }
    }
    return false;
  }
}
