import { describe, expect, it } from "vitest";
import { describe as describeJob } from "../src/jobs/describe.js";
import { isAlertOnly, parseAlert, postingLink, preferDirect, readAlerts } from "../src/mail/alerts.js";
import type { Mail } from "../src/mail/verification.js";

// Made up: no real alert email has been captured.
const html = `<table><tr><td><a href="https://www.linkedin.com/comm/jobs/view/4012345678/?trackingId=abc&amp;x=1"><img src="x"></a></td>
<td><a href="https://www.linkedin.com/comm/jobs/view/4012345678/?trackingId=def">Software Engineer Intern</a><p>Acme · Toronto, ON</p><p>3 connections</p></td></tr>
<tr><td><a href="https://ca.indeed.com/rc/clk?jk=0a1b2c3d&from=ja"><span>Firmware Co-op</span></a><div>Beta Labs</div><div>Hamilton, ON</div><div>$25 an hour</div></td></tr>
<tr><td><a href="https://www.linkedin.com/comm/jobs/search">See all jobs</a><a href="https://www.glassdoor.ca/partner/jobListing.htm?jobListingId=99">View job</a></td></tr></table>`;
const mail = (from: string): Mail => ({ id: "1", from, to: [], subject: "jobs", receivedAt: Date.parse("2027-01-02T00:00:00Z"), auth: [], text: "", html });

describe("job alert emails", () => {
  it("reads title, company, place and a clean link", () => {
    const jobs = parseAlert(mail("x"));
    expect(jobs.map((j) => [j.source, j.title, j.company, j.locations[0], j.url])).toEqual([
      ["linkedin-alert", "Software Engineer Intern", "Acme", "Toronto, ON", "https://www.linkedin.com/jobs/view/4012345678"],
      ["indeed-alert", "Firmware Co-op", "Beta Labs", "Hamilton, ON", "https://ca.indeed.com/viewjob?jk=0a1b2c3d"],
    ]);
  });
  it("takes no link to another site", () => {
    expect(postingLink("https://linkedin.com.evil.test/jobs/view/1")).toBeNull();
    expect(postingLink("http://www.linkedin.com/jobs/view/1")).toBeNull();
    expect(isAlertOnly({ url: "https://jobs.lever.co/acme/1" })).toBe(false);
  });
  it("opens only mail from an alert address, and never a posting's page", async () => {
    const client = { search: async () => ["1"], get: async () => mail("someone@example.com") };
    expect(await readAlerts(client)).toEqual([]);
    const jobs = await readAlerts({ ...client, get: async () => mail("alert@indeed.com") });
    expect((await describeJob(jobs[0]!)).descriptionSource).toBe("none");
  });
  it("keeps the employer's own posting over an alert's copy of it", () => {
    const [alert] = parseAlert(mail("x"));
    const direct = { ...alert!, id: "d", source: "greenhouse:acme", url: "https://boards.greenhouse.io/acme/jobs/1" };
    expect(preferDirect([alert!, direct])).toEqual([direct]);
  });
});
