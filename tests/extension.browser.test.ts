/**
 * The Chrome extension against the real local server, in a real Chrome with the extension loaded: a
 * form in the person's own tab is filled through it, by the same code that fills one in the tool's
 * window, and sent only when asked. Everything that costs money or writes for the person is stood
 * in for. Skipped where Chrome is missing or does not load an extension from the command line.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, request, type Server } from "node:http";
import { createServer as netServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FieldsDump, FillPlan } from "../src/forms/fields.js";
import type { Job } from "../src/jobs/normalize.js";
import { dropProfile } from "./dropProfile.js";

const home = vi.hoisted(() => ({ dir: "", resume: "", labels: [] as string[], unsure: false }));
// Every record of this test lives in a folder of its own, never in the person's.
vi.mock("../src/config.js", async (load) => {
  const real = await load<typeof import("../src/config.js")>();
  const fs = await import("node:fs");
  const p = await import("node:path");
  home.dir = fs.mkdtempSync(p.join((await import("node:os")).tmpdir(), "jev-ext-"));
  home.resume = p.join(home.dir, "Ada_Resume.pdf");
  const moved = Object.fromEntries(Object.entries(real.PATHS).map(([k, v]) => [k, ["browserScripts", "extension", "root", "knowledgeShipped", "voice", "bankExample", "profileExample"].includes(k) ? v : p.join(home.dir, p.relative(real.ROOT, v as string))]));
  return { ...real, PATHS: moved, ASSIST: { ...real.ASSIST, notify: false, openMail: false } };
});
vi.mock("../src/jev/client.js", async (load) => ({ ...(await load<typeof import("../src/jev/client.js")>()), JevClient: class {} }));
vi.mock("../src/documents/tailor.js", async (load) => ({ ...(await load<typeof import("../src/documents/tailor.js")>()), tailorJob: async () => ({ dir: home.dir, resume: home.resume, cover: null, coverText: null, json: "", reused: false }) }));
vi.mock("../src/knowledge/sites.js", async (load) => ({ ...(await load<typeof import("../src/knowledge/sites.js")>()), notesFor: () => ({ controls: {} }), learn: () => undefined }));
vi.mock("../src/forms/pageState.js", async (load) => ({
  ...(await load<typeof import("../src/forms/pageState.js")>()),
  decidePageState: async (_j: unknown, text: string) => ({ state: /thank you/i.test(text) ? "submitted" : /email/i.test(text) ? "application_form" : "job_description", confidence: 1, probabilities: {}, hasApplyButton: 1, hasMorePages: 1, requiresReferences: 0, requiresCoverLetter: 0 }),
}));
vi.mock("../src/answers/resolve.js", async (load) => ({ ...(await load<typeof import("../src/answers/resolve.js")>()), resolveOpenFields: async () => ({ verdict: "needs_review", reason: "", answers: [] }) }));
vi.mock("../src/jobs/addJob.js", async () => {
  const { entryFor, mutateQueue } = await import("../src/jobs/queue.js");
  const { jobId } = await import("../src/jobs/normalize.js");
  return {
    addJob: async (_j: unknown, _p: unknown, url: string, o: { holdFor?: string; page?: { h1s: string[] } }) =>
      mutateQueue((q) => {
        const job = { id: jobId(url), source: "link", company: "Example Co", title: o.page?.h1s[0] ?? "", url, ats: "other", locations: [], postedAt: null, terms: [], sponsorship: "unknown", degrees: [], category: null } as Job;
        const e = { ...entryFor(job, null, null), status: o.holdFor ? ("needs_review" as const) : ("queued" as const), statusReason: o.holdFor ?? null };
        q.entries = [e, ...q.entries.filter((x) => x.job.id !== job.id)];
        return e;
      }),
  };
});
const SAID: Record<string, string> = { "First name": "Ada", "Last name": "Lovelace", Email: "ada@example.com", Degree: "Bachelor", "Why us": "I like compilers." };
vi.mock("../src/forms/mapForm.js", async (load) => ({
  ...(await load<typeof import("../src/forms/mapForm.js")>()),
  mapForm: async (_j: unknown, _p: unknown, job: { id: string }, d: FieldsDump): Promise<FillPlan> => {
    home.labels.push(...d.fields.map((f) => f.label));
    const fields = d.fields.map((f) => {
      const value = f.kind === "file" ? home.resume : (SAID[f.label] ?? null);
      return { id: f.id, selector: f.selector, kind: f.kind, label: f.label, required: f.required, action: f.kind === "file" ? "upload" : value ? "fill" : "review", key: "x", value, optionLabel: null, confidence: 1, note: null };
    });
    return { jobId: job.id, url: d.url, fields, fills: fields.filter((f) => f.action === "fill"), drafts: [], reviews: fields.filter((f) => f.action === "review").map((f) => ({ ...f, options: [], why: "the profile does not say" })), uploads: fields.filter((f) => f.action === "upload").map((f) => ({ selector: f.selector, path: f.value })), submitSelectors: d.submitSelectors, jevCostUsd: 0 } as unknown as FillPlan;
  },
}));

const { BROWSER, childEnv, EXTENSION, PATHS } = await import("../src/config.js");
const { Page, sleep } = await import("../src/browser/cdp.js");
const { startReportServer } = await import("../src/report/server.js");
const { loadQueue } = await import("../src/jobs/queue.js");
const { jobId } = await import("../src/jobs/normalize.js");

const POSTING = (n: string) => `<h1>Compiler Intern ${n}</h1><p>Build compilers.</p><a href="/form${n}">Apply now</a>`;
const FORM = (n: string) => `<h1>Compiler Intern ${n}</h1><form action="/sent" method="post" enctype="multipart/form-data">
  <label>First name <input name="first" required></label><label>Last name <input name="last" required></label><label>Email <input type="email" name="email" required></label>
  <label for="deg">Degree</label><select id="deg" name="deg" required><option value="">Select</option><option>Bachelor</option><option>Master</option></select>
  <label for="cv">Resume</label><input type="file" id="cv" name="cv" required onchange="cvname.textContent = this.files[0].name"><span id="cvname"></span>
  <label>Why us <textarea name="why"></textarea></label>${n === "3" ? '<label>Favourite colour <input name="colour" required></label>' : ""}
  <button type="submit">Submit application</button></form>`;

const freePort = () => new Promise<number>((resolve) => {
  const s = netServer();
  s.listen(0, "127.0.0.1", () => {
    const p = (s.address() as AddressInfo).port;
    s.close(() => resolve(p));
  });
});

type Tabs = { id: string; type: string; url: string; title: string; webSocketDebuggerUrl: string }[];
let chrome: ChildProcess | null = null;
let port = 0;
let profile = "";
const targets = async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Tabs;

/** Chrome with the extension in it, or false: branded Chrome no longer takes one from the command line. */
async function startChrome(ext: string): Promise<boolean> {
  if (!existsSync(BROWSER.chromePath)) return false;
  port = await freePort();
  profile = mkdtempSync(path.join(tmpdir(), "jev-chrome-"));
  chrome = spawn(BROWSER.chromePath, ["--headless=new", `--remote-debugging-port=${port}`, "--remote-debugging-address=127.0.0.1", `--user-data-dir=${profile}`, `--load-extension=${ext}`, `--disable-extensions-except=${ext}`, "--disable-features=DisableLoadExtensionCommandLineSwitch", "--no-first-run", "--no-default-browser-check", "about:blank"], { stdio: "ignore", env: childEnv() });
  for (let i = 0; i < 120; i++) {
    const up = await targets().catch(() => null);
    if (up?.some((t) => t.url.startsWith(`chrome-extension://${EXTENSION.id}/`))) return true;
    if (up && i > 40) return false;
    await sleep(250);
  }
  return false;
}

const ext = path.join(mkdtempSync(path.join(tmpdir(), "jev-extdir-")), "extension");
mkdirSync(ext, { recursive: true });
cpSync(PATHS.extension, ext, { recursive: true });
const loaded = await startChrome(ext);
if (!loaded) (chrome as ChildProcess | null)?.kill();

describe.skipIf(!loaded)("the extension on the page a person has open", () => {
  let site: Server;
  let origin = "";
  let serverPort = 0;
  let posted: string[] = [];
  let panel: Awaited<ReturnType<typeof Page.attach>>;

  beforeAll(async () => {
    mkdirSync(path.dirname(PATHS.profile), { recursive: true });
    cpSync(PATHS.profileExample, PATHS.profile);
    writeFileSync(home.resume, "%PDF-1.4 made up");
    site = createServer((req, res) => {
      const parts: Buffer[] = [];
      req.on("data", (d: Buffer) => parts.push(d)).on("end", () => {
        const n = /\d+/.exec(req.url ?? "")?.[0] ?? "";
        if (req.url === "/sent") posted.push(Buffer.concat(parts).toString("utf8"));
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html><title>Example Co</title>${req.url === "/sent" ? "<h1>Thank you for applying</h1>" : req.url?.startsWith("/form") ? FORM(n) : POSTING(n)}`);
      });
    });
    await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
    origin = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
    serverPort = await freePort();
    await startReportServer(serverPort, { extensionDir: ext });
    const t = (await (await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(`chrome-extension://${EXTENSION.id}/panel.html`)}`, { method: "PUT" })).json()) as Tabs[number];
    panel = await Page.attach(t);
    await sleep(500);
  }, 60_000);

  afterAll(async () => {
    panel?.close();
    chrome?.kill();
    await new Promise<void>((r) => site.close(() => r()));
    await sleep(300);
    dropProfile(profile);
    dropProfile(home.dir);
  });

  const inPanel = <T>(fn: string, ...args: unknown[]) => panel.call<T>(fn, ...args);
  const openTab = async (at: string): Promise<number> => {
    const id = await inPanel<number>("async (url) => (await chrome.tabs.create({ url })).id", origin + at);
    await sleep(700);
    return id;
  };
  const press = (tabId: number, action: string) => inPanel<{ ok?: boolean; error?: string }>("(tabId, action) => chrome.runtime.sendMessage({ do: 'start', tabId, action })", tabId, action);
  const state = (at: string) => inPanel<{ work: { done: boolean; ok: boolean; say: string } | null; job: { status: string } | null; questions: { items: { question: string }[] } | null }>("async (url) => (await import('./tool.js')).ask('state', { url, before: null })", origin + at);
  const finished = async (at: string) => {
    for (let i = 0; i < 400; i++) {
      const s = await state(at);
      if (s.work?.done) return s;
      await sleep(150);
    }
    throw new Error("the work did not finish");
  };
  const inTab = <T>(tabId: number, fn: string) => inPanel<T>(`async (tabId) => (await chrome.scripting.executeScript({ target: { tabId }, func: ${fn} }))[0].result`, tabId);
  const entry = (at: string) => loadQueue().entries.find((e) => e.job.id === jobId(origin + at));

  it("goes from the posting to its form, fills it, attaches the resume, and leaves sending to the person", async () => {
    const tab = await openTab("/job1");
    expect(await press(tab, "fill")).toEqual({ ok: true });
    const s = await finished("/job1");
    expect(s.work).toMatchObject({ ok: true, say: "Filled in. Check it, then press Send it." });
    expect(await inTab(tab, "() => [...document.querySelectorAll('input:not([type=file]), select, textarea')].map((x) => x.value)")).toEqual(["Ada", "Lovelace", "ada@example.com", "Bachelor", "I like compilers."]);
    expect(await inTab(tab, "() => document.querySelector('#cv').files[0]?.name")).toBe("Ada_Resume.pdf");
    expect(posted).toEqual([]);
    // No run takes it up now, so it cannot go out twice.
    expect(entry("/job1")?.status).toBe("awaiting_user_action");
    // What the person changes stays, and their Send it sends the form as it is.
    await inTab(tab, "() => { const w = document.querySelector('textarea'); w.value = 'My own words.'; w.dispatchEvent(new Event('input', { bubbles: true })); }");
    await sleep(1000);
    expect(await inPanel("async (t) => Object.values(await chrome.storage.session.get('tab' + t))", tab)).toEqual([jobId(`${origin}/job1`)]);
    expect(await press(tab, "apply")).toEqual({ ok: true });
    expect((await finished("/job1")).work).toMatchObject({ ok: true, say: "Sent. It is in your records." });
    expect(posted).toHaveLength(1);
    expect(posted[0]).toContain("My own words.");
    expect(posted[0]).toContain("%PDF-1.4 made up");
    expect(entry("/job1")?.status).toBe("applied");
    expect((await press(tab, "apply")).error).toMatch(/already applied/);
  }, 120_000);

  it("holds a form with a question the profile does not answer, and asks it in the panel", async () => {
    posted = [];
    const tab = await openTab("/job3");
    await press(tab, "apply");
    const s = await finished("/job3");
    expect(s.work?.ok).toBe(false);
    expect(s.questions?.items.map((q) => q.question)).toEqual(["Favourite colour"]);
    expect(posted).toEqual([]);
  }, 120_000);

  it("records an application the person finished by hand", async () => {
    const id = jobId(`${origin}/job3`);
    const seen = (text: string, url = `${origin}/sent`) => inPanel<{ applied: boolean }>("async (id, url, text) => (await import('./tool.js')).ask('seen', { id, url, text })", id, url, text);
    expect(await seen("Thank you", "https://elsewhere.example/")).toEqual({ applied: false });
    expect(await seen("The form again. Email")).toEqual({ applied: false });
    expect(await seen("Thank you for applying")).toEqual({ applied: true });
    expect(entry("/job3")?.status).toBe("applied");
  }, 60_000);

  it("keeps a resume-only job out of the runs, and a saved one in them", async () => {
    const tab = await openTab("/job4");
    await press(tab, "tailor");
    await finished("/job4");
    expect(entry("/job4")?.status).toBe("needs_review");
    const other = await openTab("/job5");
    await press(other, "save");
    expect((await finished("/job5")).work?.ok).toBe(true);
    expect(entry("/job5")?.status).toBe("queued");
  }, 60_000);

  it("stops when the person presses Cancel or closes the tab, and nothing is sent", async () => {
    posted = [];
    const tab = await openTab("/job6");
    await press(tab, "apply");
    await sleep(600);
    await inPanel("(t) => chrome.tabs.remove(t)", tab);
    expect((await finished("/job6")).work).toMatchObject({ ok: false });
    expect(entry("/job6")?.status).toBe("needs_review");
    expect(posted).toEqual([]);
  }, 60_000);

  it("gives a web page nothing: not the token, and not an answer even with it", async () => {
    const tab = await openTab("/job7");
    const tried = await inTab<string[]>(tab, `async () => [await fetch("chrome-extension://${EXTENSION.id}/key.json").then(() => "read", () => "refused"), await fetch("http://127.0.0.1:${serverPort}/api/ext/state", { method: "POST", body: "{}" }).then((r) => "answered " + r.status, () => "refused")]`);
    expect(tried).toEqual(["refused", "refused"]);
    const { token } = JSON.parse(readFileSync(path.join(ext, "key.json"), "utf8")) as { token: string };
    const ask = (headers: Record<string, string>, at = "/api/ext/state") => new Promise<number>((resolve, reject) => {
      const r = request({ port: serverPort, host: "127.0.0.1", path: at, method: "POST", headers: { "content-type": "application/json", ...headers } }, (x) => (x.resume(), resolve(x.statusCode ?? 0)));
      r.on("error", reject);
      r.end(JSON.stringify({ url: "https://x.example/", before: null }));
    });
    const own = `chrome-extension://${EXTENSION.id}`;
    expect(await ask({ origin: own, "x-jev-token": token })).toBe(200);
    expect(await ask({ origin: "https://evil.example", "x-jev-token": token })).toBe(403);
    expect(await ask({ origin: "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "x-jev-token": token })).toBe(403);
    expect(await ask({ "x-jev-token": token })).toBe(403);
    expect(await ask({ origin: own, "x-jev-token": "0".repeat(48) })).toBe(403);
    expect(await ask({ origin: own, "x-jev-token": token, host: "evil.example" })).toBe(403);
    // Its token opens the extension's part and nothing else on the server.
    expect(await ask({ origin: own, "x-jev-token": token }, "/api/status")).toBe(403);
  }, 60_000);
});
