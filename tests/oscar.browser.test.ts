/**
 * The OSCARplus reader in a real Chrome against a stand-in with the real site's structure. It
 * proves the lists and the postings are read, and that Apply, Shortlist and the conditions of a
 * term are never touched. Skipped where Chrome is not installed.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { createServer as netServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Page, sleep, type Target } from "../src/browser/cdp.js";
import { BROWSER, childEnv, OSCAR } from "../src/config.js";
import { NeedsPerson, Oscar } from "../src/oscar/board.js";
import { jobsFrom, type ListPage } from "../src/oscar/postings.js";
import { dropProfile } from "./dropProfile.js";
import { fakeOscar } from "./helpers/fakeOscar.js";

const posting = (number: string, title: string) => ({ number, title, company: "Example Power", place: "Toronto, ON", deadline: "Jan 20, 2027 11:59 PM", about: "Build software.<br>Test it.", rows: [["Employment Start Date:", "May 3, 2027"], ["Application Procedure:", "OscarPlus"]] as [string, string][] });

describe.skipIf(!existsSync(BROWSER.chromePath))("OSCARplus in a real browser", () => {
  let chrome: ChildProcess;
  let port = 0;
  let profile = "";
  let site: Awaited<ReturnType<typeof fakeOscar>>;

  beforeAll(async () => {
    site = await fakeOscar([posting("100001", "Software Co-op"), posting("100002", "Data Co-op"), posting("100003", "Web Co-op")], { locked: true });
    port = await new Promise<number>((resolve) => {
      const s = netServer();
      s.listen(0, "127.0.0.1", () => {
        const p = (s.address() as AddressInfo).port;
        s.close(() => resolve(p));
      });
    });
    profile = mkdtempSync(path.join(tmpdir(), "jev-chrome-"));
    chrome = spawn(BROWSER.chromePath, ["--headless=new", `--remote-debugging-port=${port}`, "--remote-debugging-address=127.0.0.1", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "about:blank"], { stdio: "ignore", env: childEnv() });
    for (let i = 0; i < 240; i++) {
      if (await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.ok, () => false)) return;
      await sleep(250);
    }
    throw new Error("headless Chrome did not start");
  }, 90_000);

  afterAll(async () => {
    chrome?.kill();
    await site.close();
    await sleep(300);
    dropProfile(profile);
  });

  const tab = async () => Page.attach((await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json()) as Target);
  const ssc = () => ({ ...OSCAR.boards[1], page: `${site.origin}/ssc` });
  const open = async (waitMs = 5_000) => Oscar.open({ page: await tab(), signIn: `${site.origin}/signin`, pause: async () => undefined, waitMs });

  it("reads every page of a search and the postings on it, and touches nothing else", async () => {
    const oscar = await open();
    await oscar.toBoard(ssc());
    expect(await oscar.searches(ssc())).toEqual(["Summer Paid Internship"]);
    const lists: ListPage[] = [];
    const pages: Record<string, unknown> = {};
    await oscar.search("Summer Paid Internship", async (l) => {
      lists.push(l);
      for (const r of l.rows) pages[r.number] = await oscar.read(r.number);
      return true;
    });
    expect(lists.flatMap((l) => jobsFrom("ssc", l)).map((j) => [j.title, j.company, j.deadline])).toEqual([["Software Co-op", "Example Power", "2027-01-20"], ["Data Co-op", "Example Power", "2027-01-20"], ["Web Co-op", "Example Power", "2027-01-20"]]);
    const first = pages["100001"] as [string, string][];
    expect(Object.keys(pages)).toEqual(["100001", "100002", "100003"]);
    expect(first.map(([l]) => l)).toEqual(["Job Posting Status:", "What Will you be Doing?:", "Employment Start Date:", "Application Procedure:", "Application Deadline:"]);
    expect(first[1]?.[1]).toMatch(/^Build software\.\nTest it\./);
    expect(await oscar.read("999999")).toBeNull();
    expect(await oscar.show(ssc(), "100002")).toBe(true);
    expect(site.asked.map((a) => a.body).join("\n")).not.toMatch(/apply|shortlist|accept/i);
    oscar.close();
  }, 60_000);

  it("says in the school's words why a board is closed, and accepts nothing", async () => {
    const oscar = await open();
    const before = site.asked.length;
    await expect(oscar.toBoard({ name: "Engineering co-op", page: `${site.origin}/coop` })).rejects.toThrow(/closed to you: You have not accepted terms and conditions for this term yet/);
    expect(site.asked.slice(before).filter((a) => a.path !== "/favicon.ico").map((a) => a.method)).toEqual(["GET"]);
    oscar.close();
  }, 60_000);

  it("asks the person to sign in when there is no session", async () => {
    site.state.signedIn = false;
    try {
      await expect(open(1_500)).rejects.toBeInstanceOf(NeedsPerson);
    } finally {
      site.state.signedIn = true;
    }
  }, 60_000);
});
