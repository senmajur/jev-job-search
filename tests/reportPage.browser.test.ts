/**
 * The dashboard page in a real Chrome, against a stand-in server with made-up records. It proves
 * the page draws its screens, sends an answer with the token it was given, and offers
 * "remember" only for a question that may be kept. Skipped where Chrome is not installed.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createServer as netServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Page, sleep, type Target } from "../src/browser/cdp.js";
import { BROWSER, childEnv, DAILY } from "../src/config.js";
import { buildReport } from "../src/report/data.js";
import type { Needs } from "../src/report/needs.js";
import { reportPage } from "../src/report/page.js";
import { blankProfile, PARTS } from "../src/profile/form.js";
import { PATHS } from "../src/config.js";
import { ProfileSchema } from "../src/profile/schema.js";
import { Policy } from "../src/run/policy.js";
import { dropProfile } from "./dropProfile.js";

const TOKEN = "made-up-token-for-the-test";
const needs: Needs = {
  oscar: [{ id: "0123456789abcdef", company: "Umbrella", title: "Software Co-op", number: "100001", board: "Engineering co-op", deadline: "2027-01-20", score: 0.8, how: "OscarPlus", needs: ["Resume", "Transcript"], website: "https://jobs.example.com/umbrella", extra: "Apply in both places.", resume: true, cover: true, coverWanted: true, sendable: false, average: false }],
  oscarProblems: ["Engineering co-op postings are closed to you: You have not accepted terms and conditions for this term yet."],
  waiting: [{ id: "w1", company: "Globex", title: "Software Intern", todo: "type the code the board emailed you, then click Submit", reason: "the board emailed you a code", mail: "https://mail.google.com/mail/u/0/#search/greenhouse", open: true }],
  questions: [
    {
      id: "q1",
      company: "Acme",
      title: "Backend Intern",
      link: "https://jobs.example.com/acme/1",
      reason: "empty: Which team interests you most?",
      items: [
        { question: "Which team interests you most?", kind: "ask", options: ["Payments", "Platform"], canRemember: true, note: "" },
        { question: "Are you legally authorized to work in the United States?", kind: "profile", options: [], canRemember: false, note: "Your profile does not say this for the job's country." },
      ],
    },
  ],
  unconfirmed: [{ id: "u1", company: "Initech", title: "New Grad Engineer", link: "https://jobs.example.com/initech/2" }],
  mail: [{ id: "m1", from: "Hooli Careers", subject: "An update on your application", on: "2026-10-03", kind: null, why: "the tool could not tell what it says", jobs: [{ id: "h1", company: "Hooli", title: "SWE Intern" }] }],
};
const automation = { running: true, stopAsked: false, policy: null, policyError: "", defaults: Policy.parse({}), limits: { maxTarget: DAILY.maxTarget, perBoard: DAILY.perBoard, perEmployerPerDay: DAILY.perEmployerPerDay, gapMinutes: [3, 6], maxMinutes: DAILY.maxMinutes }, schedule: { on: false, at: "09:00", next: null }, timezone: "America/Vancouver", today: [] };

describe.skipIf(!existsSync(BROWSER.chromePath))("the dashboard page in a real browser", () => {
  let chrome: ChildProcess;
  let server: Server;
  let origin = "";
  let port = 0;
  let profile = "";
  let profileShown: Record<string, unknown> = { exists: true, version: "v1", resume: true, parts: PARTS, profile: JSON.parse(readFileSync(PATHS.profileExample, "utf8")) };
  let sendable = false;
  let refuse = true;
  const posts: { path: string; token: string; body: unknown }[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      const send = (body: string, type = "application/json") => res.writeHead(200, { "content-type": type }).end(body);
      if (req.method === "POST") {
        let raw = "";
        req.on("data", (c: Buffer) => (raw += c.toString()));
        req.on("end", () => {
          posts.push({ path: req.url ?? "", token: String(req.headers["x-jev-token"] ?? ""), body: JSON.parse(raw) });
          if (req.url === "/api/oscar/send" && refuse) return res.writeHead(409, { "content-type": "application/json" }).end(JSON.stringify({ error: "a run is busy" }));
          send(JSON.stringify({ ok: true, say: "Sent. OSCARplus shows it as applied." }));
        });
        return;
      }
      if (req.url === "/") return send(reportPage(null, TOKEN), "text/html; charset=utf-8");
      if (req.url === "/api/data") return send(JSON.stringify({ ...buildReport([]), run: null }));
      if (req.url === "/api/needs") return send(JSON.stringify({ ...needs, oscar: needs.oscar.map((o) => ({ ...o, sendable })) }));
      if (req.url === "/api/automation") return send(JSON.stringify(automation));
      if (req.url === "/api/profile") return send(JSON.stringify(profileShown));
      if (req.url === "/api/phone") return send(JSON.stringify({ ready: true, paired: true, phone: { at: 1, name: "Pixel" }, problem: "" }));
      res.writeHead(404).end();
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    port = await new Promise<number>((resolve) => {
      const s = netServer();
      s.listen(0, "127.0.0.1", () => {
        const p = (s.address() as AddressInfo).port;
        s.close(() => resolve(p));
      });
    });
    profile = mkdtempSync(path.join(tmpdir(), "jev-chrome-"));
    chrome = spawn(BROWSER.chromePath, ["--headless=new", `--remote-debugging-port=${port}`, "--remote-debugging-address=127.0.0.1", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "about:blank"], { stdio: "ignore", env: childEnv() });
    // A cold Chrome on a shared Windows CI machine can take most of a minute to listen.
    for (let i = 0; i < 240; i++) {
      if (await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.ok, () => false)) return;
      await sleep(250);
    }
    throw new Error("headless Chrome did not start");
  }, 90_000);

  afterAll(async () => {
    chrome?.kill();
    await new Promise<void>((r) => server.close(() => r()));
    await sleep(300);
    dropProfile(profile);
  });

  it("draws its screens, and sends an answer with the token and only what was typed", async () => {
    const tab = (await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json()) as Target;
    const page = await Page.attach(tab);
    const errors: string[] = [];
    page.on("Runtime.exceptionThrown", (p) => void errors.push(JSON.stringify(p).slice(0, 300)));
    await page.navigate(origin);
    for (let i = 0; i < 40 && !(await page.evaluate<boolean>("!!document.querySelector('#nav button')").catch(() => false)); i++) await sleep(150);
    expect(errors).toEqual([]);
    const nav = await page.evaluate<string[]>("[...document.querySelectorAll('#nav button')].map((b) => b.textContent)");
    expect(nav).toEqual(["Desk 5", "Stamps", "Applications", "Automation", "Profile", "Phone"]);

    await page.evaluate("document.querySelector('[data-screen=needs]').click()");
    const text = await page.evaluate<string>("document.querySelector('#s-needs').textContent");
    expect(text).toMatch(/Acme needs 2 answers/);
    expect(text).toMatch(/GlobexSoftware InternAlmostTo do: type the code the board emailed you/);
    expect(text).toMatch(/Initech/);
    expect(text).toMatch(/An update on your application/);
    expect(text).toMatch(/UmbrellaSoftware Co-op/);
    expect(text).toMatch(/Jan 20|Closed/);
    // One letter is open at a time, an OSCARplus posting first, and its name in the tray opens another.
    const open = () => page.evaluate<string[]>("[...document.querySelectorAll('.card')].filter((c) => c.offsetParent).map((c) => c.dataset.item)");
    expect(await open()).toEqual(["0123456789abcdef"]);
    await page.evaluate("document.querySelector('[data-letter=q1]').click()");
    expect(await open()).toEqual(["q1"]);
    expect(text).toMatch(/You have not accepted terms/);
    expect(await page.evaluate<string>("document.querySelector('.card a[href*=document]').getAttribute('href')")).toBe("/api/document?id=0123456789abcdef&kind=resume");
    // The work-authorization question has no answer box and no "remember": it is the profile's.
    expect(await page.evaluate<number>("document.querySelectorAll('[data-item=q1] [data-q]').length")).toBe(1);
    expect(await page.evaluate<number>("document.querySelectorAll('[data-item=q1] [data-keep]').length")).toBe(1);

    await page.evaluate("(() => { const s = document.querySelector('[data-item=q1] select[data-q]'); s.value = 'Platform'; document.querySelector('[data-item=q1] [data-keep]').checked = true; document.querySelector('[data-answer=q1]').click(); })()");
    for (let i = 0; i < 30 && !posts.length; i++) await sleep(100);
    expect(posts[0]).toEqual({ path: "/api/answer", token: TOKEN, body: { id: "q1", answers: [{ question: "Which team interests you most?", answer: "Platform", remember: true }] } });

    await page.evaluate("document.querySelector('[data-screen=auto]').click()");
    const auto = await page.evaluate<string>("document.querySelector('#s-auto').textContent");
    expect(auto).toMatch(/Apply automatically/);
    expect(auto).toMatch(/Save your daily rules below first/);
    expect(auto).toMatch(/Your computer has to be on/);
    // The switch cannot be turned on before there are rules.
    expect(await page.evaluate<boolean>("document.querySelector('#autoOn').disabled")).toBe(true);
    await page.evaluate("(() => { document.querySelector('#pTarget').value = '7'; document.querySelector('#pExclude').value = 'Acme, Globex'; document.querySelector('#pSave').click(); })()");
    for (let i = 0; i < 30 && posts.length < 2; i++) await sleep(100);
    expect(posts[1]).toMatchObject({ path: "/api/policy", token: TOKEN, body: { target: 7, excludeEmployers: ["Acme", "Globex"], where: [], documents: { tailor: false, cover: false }, oscar: false } });
    expect(Policy.safeParse(posts[1]?.body).success).toBe(true);
    // The answer button says what it does: nothing is sent now.
    expect(text).toMatch(/Save for next run/);
    expect(text).not.toMatch(/and continue/);
    // A run that is working can be asked to stop, apart from pausing the schedule.
    expect(auto).toMatch(/A run is working now/);
    expect(auto).toMatch(/JEV only/);
    await page.evaluate("document.querySelector('#autoStop').click()");
    for (let i = 0; i < 30 && posts.length < 3; i++) await sleep(100);
    expect(posts[2]).toMatchObject({ path: "/api/stop", token: TOKEN });
    // A status set from the page carries the status the page was showing.
    await page.evaluate("(() => { document.querySelector('[data-screen=needs]').click(); document.querySelector('[data-set=u1][data-to=applied]').click(); })()");
    for (let i = 0; i < 30 && posts.length < 4; i++) await sleep(100);
    expect(posts[3]).toEqual({ path: "/api/status", token: TOKEN, body: { id: "u1", status: "applied", was: "submission_unknown" } });
    // A send is refused here, so no stamp comes down and the buttons come back.
    sendable = true;
    await page.navigate(origin);
    for (let i = 0; i < 40 && !(await page.evaluate<boolean>("!!document.querySelector('[data-oscar-send]')").catch(() => false)); i++) await sleep(150);
    const stamped = () => page.evaluate<boolean>("!!document.querySelector('.card .spot .stamp:not(.slot)')");
    await page.evaluate("document.querySelector('[data-oscar-send]').click()");
    for (let i = 0; i < 30 && !(await page.evaluate<string>("document.querySelector('.card .say').textContent")).includes("busy"); i++) await sleep(100);
    expect(await page.evaluate<string>("document.querySelector('.card .say').textContent")).toBe("a run is busy");
    expect(await stamped()).toBe(false);
    expect(await page.evaluate<boolean>("document.querySelector('[data-oscar-send]').disabled")).toBe(false);
    refuse = false;
    await page.evaluate("document.querySelector('[data-oscar-send]').click()");
    for (let i = 0; i < 30 && !(await stamped()); i++) await sleep(50);
    expect(await stamped()).toBe(true);
    expect(posts.at(-1)).toEqual({ path: "/api/oscar/send", token: TOKEN, body: { id: "0123456789abcdef" } });
    expect(errors).toEqual([]);
    page.close();
  }, 60_000);

  it("sends back the whole profile with only what was changed, and opens on it when there is none", async () => {
    const tab = (await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json()) as Target;
    const page = await Page.attach(tab);
    const errors: string[] = [];
    page.on("Runtime.exceptionThrown", (p) => void errors.push(JSON.stringify(p).slice(0, 300)));
    const open = async () => {
      await page.navigate(origin);
      await sleep(300);
      for (let i = 0; i < 40 && !(await page.evaluate<boolean>("!!document.querySelector('#profileSave')").catch(() => false)); i++) await sleep(150);
    };
    await open();
    const type = (id: string, v: string) => page.call("(id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }", id, v);
    await type("f-name-first", "Grace");
    await type("f-experience-0-bullets", "Did one thing\nDid another");
    await type("f-preferences-terms", "Summer 2027");
    await type("f-preferences-termMonths-min", "4");
    await type("f-preferences-termMonths-max", "4");
    await type("f-education-0-gpa-cumulative", "");
    await type("f-education-0-gpa-volunteer", "");
    await page.evaluate("document.querySelector('[data-add=\"5\"]').click()");
    await type("f-experience-1-company", "Second Co");
    const n = posts.length;
    await page.evaluate("document.querySelector('#profileSave').click()");
    for (let i = 0; i < 30 && posts.length === n; i++) await sleep(100);
    const sent = posts[n] as { path: string; token: string; body: { version: string; profile: Record<string, never> } };
    expect(sent).toMatchObject({ path: "/api/profile", token: TOKEN, body: { version: "v1" } });
    const saved = ProfileSchema.parse(sent.body.profile);
    expect(saved.name.first).toBe("Grace");
    expect(saved.preferences).toMatchObject({ terms: ["Summer 2027"], termMonths: { min: 4, max: 4 } });
    expect(saved.experience.map((e) => e.company)).toEqual(["Example Corp", "Second Co"]);
    expect(saved.experience[0]?.bullets).toEqual(["Did one thing", "Did another"]);
    expect(saved.spokenLanguages).toEqual([{ name: "English", level: "Native" }]);
    expect(saved.answers.length).toBeGreaterThan(2);
    await sleep(300);
    profileShown = { exists: false, version: "", resume: false, parts: PARTS, profile: blankProfile() };
    await open();
    expect(await page.evaluate<boolean>("document.querySelector('#s-profile').classList.contains('on')")).toBe(true);
    // Nothing about the right to work is chosen for the person.
    expect(await page.evaluate<string>("document.getElementById('f-workAuthorization-requiresSponsorshipElsewhere').value")).toBe("");
    expect(errors).toEqual([]);
    page.close();
  }, 60_000);
});
