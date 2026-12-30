/**
 * A stand-in for OSCARplus: the same page structure as the real one (seen in December 2026), with
 * made-up employers. It writes down every request, so a test can prove what was never asked for.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export type Posting = { number: string; title: string; company: string; place: string; deadline: string; about: string; rows?: [string, string][] };
const PER_PAGE = 2;

export async function fakeOscar(postings: Posting[], o: { locked?: boolean; swallow?: boolean } = {}) {
  const asked: { path: string; method: string; body: string }[] = [];
  const state = { signedIn: true, docs: [] as { name: string; type: string }[], applied: new Map<string, string>() };
  const app = `<script>
    window.orbisAppSr = { buildForm(fields, action, target) {
      const f = document.createElement("form"); f.method = "post"; f.enctype = "multipart/form-data"; f.setAttribute("action", action || ""); if (target) f.target = target;
      for (const [k, v] of Object.entries(fields)) { const i = document.createElement("input"); i.type = "hidden"; i.name = k; i.value = v; f.append(i); }
      document.body.append(f); return { jquery: "1", 0: f, submit() { f.submit(); } };
    } };
    function displayQuickSearch(action) { orbisAppSr.buildForm({ action: "search-" + action }, "", "").submit(); }
    function loadPostingTable(page) { fetch(location.href, { method: "POST", body: new URLSearchParams({ action: "table", page }) }).then((r) => r.text()).then((h) => { document.querySelector("#postingsTablePlaceholder").innerHTML = h; }); }
  </script>`;
  const shell = (main: string) => `<!doctype html><html><head><title>OSCARplus</title>${app}</head><body>${state.signedIn ? '<a href="/logout.htm">Logout</a>' : ""}<main>${main}</main></body></html>`;
  const table = (page: number) => {
    const pages = Math.ceil(postings.length / PER_PAGE);
    const row = (p: Posting) => `<tr id="posting${p.number}" class="searchResult"><td><a href="javascript:void(0)" onclick="orbisAppSr.buildForm({action:'shortlist',postingId:'${p.number}'}, '', '').submit()">Shortlist</a><a href="javascript:void(0)" class="np-apply-btn-${p.number}" onclick="orbisAppSr.buildForm({action:'apply',postingId:'${p.number}'}, '', '_BLANK').submit()">Apply</a></td><td>${state.applied.has(p.number) ? "Applied" : ""}</td><td><span>NEW</span></td><td>${p.number}</td><td><strong><a href="javascript:void(0)" class="np-view-btn-${p.number}" onclick="orbisAppSr.buildForm({action:'view',postingId:'${p.number}'}, '', '_BLANK').submit()">${p.title}</a></strong></td><td>${p.company}</td><td>Division</td><td>${p.place}</td><td> ${p.deadline} </td><td></td></tr>`;
    return `<div class="pagination"><input type="hidden" id="currentPageabc" value="${page}"><ul>${pages > 1 ? Array.from({ length: pages }, (_, i) => `<li><a href="javascript:void(0)" onclick="loadPostingTable('${i + 1}')">${i + 1}</a></li>`).join("") : ""}</ul></div>
      <table id="postingsTable"><thead><tr><td></td><th>App Status</th><th>Tags</th><th>ID</th><th><a>Job Title</a></th><th>Organization</th><th>Division</th><th>Location</th><th>App Deadline</th><th></th></tr></thead><tbody>${postings.slice((page - 1) * PER_PAGE, page * PER_PAGE).map(row).join("")}</tbody></table>`;
  };
  const posting = (p: Posting) => `<h1 class="dashboard-header__profile-information-name">${p.number} - ${p.title}</h1><button class="applyButton" onclick="orbisAppSr.buildForm({action:'form',postingId:'${p.number}'}, '', '').submit()">APPLY</button><table>
    <tr><td>Job Posting Status:</td><td>Approved</td></tr></table><table><tbody>
    <tr><td>What Will you be Doing?:</td><td><p>${p.about}</p><table><tr><td>Start Date</td><td>January 1, 2020</td></tr></table></td></tr>
    ${(p.rows ?? []).map(([l, v]) => `<tr><td>${l}</td><td>${v}</td></tr>`).join("")}
    <tr><td>Application Deadline:</td><td>${p.deadline}</td></tr></tbody></table><script>window.ran = true</script>`;
  const uploadLink = (n: string) => `<a href="javascript:void(0)" onclick="orbisAppSr.buildForm({action:'upload',postingId:'${n}'}, '', '').submit()">Upload Document</a>`;
  const applyPage = (p: Posting) => {
    const need = ["17", "18", "91"];
    const missing = need.filter((t) => !state.docs.some((d) => d.type === t));
    if (missing.length) return `<div>APPLICATION REQUIREMENTS</div><div>MISSING DOCUMENTS</div>${uploadLink(p.number)}<form id="applyToPostingForm"></form>`;
    const select = (t: string) => `<select id="requiredInPackage${t}" name="${t}"><option value="">-select--</option>${state.docs.map((d, i) => (d.type === t ? `<option value="d${i}">${d.name} (Date created: January 1, 2027)</option>` : "")).join("")}</select>`;
    return `<div>APPLICATION REQUIREMENTS</div><form id="applyToPostingForm" method="post" enctype="multipart/form-data"><input type="hidden" name="action" value="send"><input type="hidden" name="postingId" value="${p.number}"><input type="radio" name="applyOption" value="customPkg"><input type="text" name="packageName">${need.map(select).join("")}<input type="submit" class="sel_SubmitApplications" value="Submit Application"></form>${uploadLink(p.number)}`;
  };
  const uploadPage = `<form id="fileUploadForm" method="post" enctype="multipart/form-data"><input type="hidden" name="action" value="save"><input type="text" id="docName" name="docName"><select id="docType" name="docType"><option value="">--</option><option value="17">Cover Letter</option><option value="18">Resume</option><option value="91">Transcript</option></select><input type="file" id="fileUpload_docUpload" onchange="document.querySelector('[name=docUploaded]').value = this.files[0].name"><input type="hidden" name="docUploaded"><button type="submit" id="submitFileUploadFormBtn">Upload Document</button></form>`;
  const home = `<a href="javascript:void(0)" onclick="displayQuickSearch('a')">Summer Paid Internship</a><a href="javascript:void(0)" onclick="displayQuickSearch('b')">Global Opportunities</a><form id="searchByPostingNumberForm" method="post" enctype="multipart/form-data"><input type="hidden" name="action" value="view"><input name="postingId" id="postingId"></form>`;
  const closed = `<div>You are not able to access co-op job postings at this time.</div><table><tr><td class="text-success">You are on a work term</td></tr><tr><td class="text-error">You have not accepted terms and conditions for this term yet</td></tr></table><a href="#accept">Click Here to Accept</a>`;
  const server: Server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c: Buffer) => (raw += c.toString()));
    req.on("end", () => {
      const path = req.url ?? "";
      asked.push({ path, method: req.method ?? "", body: raw });
      const send = (h: string) => res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(h);
      const field = (n: string) => new RegExp(`name="${n}"\\r\\n\\r\\n([^\\r]*)`).exec(raw)?.[1] ?? new URLSearchParams(raw).get(n) ?? "";
      if (!state.signedIn) return send(shell("Sign in"));
      if (path.startsWith("/coop") && o.locked) return send(shell(closed));
      if (req.method === "GET") return send(shell(home));
      const action = field("action");
      if (action === "table") return send(table(Number(field("page"))));
      const p = postings.find((x) => x.number === field("postingId"));
      if (action === "form" && p) return send(shell(applyPage(p)));
      if (action === "upload") return send(shell(uploadPage));
      if (action === "save") return void (state.docs.push({ name: field("docName"), type: field("docType") }), send(shell("saved")));
      if (action === "send" && p) {
        if (!o.swallow) state.applied.set(p.number, ["17", "18", "91"].map((t) => state.docs[Number(field(t).slice(1))]?.name).join("|"));
        return send(shell("thank you"));
      }
      if (action === "view" && p) return send(shell(posting(p)));
      if (action.startsWith("search-")) return send(shell(`<div id="postingsTablePlaceholder">${table(1)}</div>`));
      send(shell("nothing"));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked, state, close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }) };
}
