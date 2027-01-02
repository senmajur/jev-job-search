// The panel beside the page: the job in front, the buttons for it, what the tool is doing, and the
// questions a form asked that the profile could not answer. Every word from a page goes in as text.
import { ask, dashboard, jobOfTab, keepJob, NotRunning } from "./tool.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
};
const STATUS = { queued: "Saved. Goes out with the next run.", applied: "You applied to this one.", submission_unknown: "Submit was pressed, but no confirmation was seen.", in_progress: "Being worked on.", skipped: "Skipped.", login_required: "This site wants you to sign in. Sign in here, then press Apply for me." };

let tab = null;
let said = null;
let starting = false;
let lastAction = "fill";
let asked = "";
let listed = "";
const watched = {};
let drawn = "", before = "";

const showSay = (text, kind = "") => {
  $("say").textContent = text;
  $("say").className = kind;
};

/** The stamp of a job that went out, or the place for it. It comes down hard only when the job went out just now, while the panel looked on. */
function spot(job) {
  const sent = job?.status === "applied", now = job ? `${job.id} ${sent}` : "";
  if (now === drawn) return;
  const justNow = sent && before === `${job.id} false`;
  drawn = before = now;
  const box = $("spot"), o = { fit: job?.score };
  box.classList.remove("press");
  // Look draws the company's name through its own escape: a name is never markup.
  if (justNow) Look.press(box, job.company, o);
  else box.innerHTML = job ? (sent ? Look.stamp(job.company, o) : Look.slot("Apply")) : "";
}

async function refresh() {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  const web = /^https?:/.test(tab.url || "");
  let s;
  try {
    s = await ask("state", { url: web ? tab.url : "about:blank", before: await jobOfTab(tab.id) });
  } catch (err) {
    $("problem").hidden = false;
    $("problem").textContent = err instanceof NotRunning ? "The Job Search tool is not running. Open Job Search from your desktop, and this panel wakes up by itself." : err.message;
    $("actions").hidden = true;
    $("belt").replaceChildren();
    return;
  }
  $("problem").hidden = !s.setup;
  $("problem").textContent = s.setup || "";
  const stored = (await chrome.storage.session.get("said")).said;
  if (stored) {
    said = stored;
    await chrome.storage.session.remove("said");
  }
  const { job } = s;
  const oscar = /(^|\.)oscarplusmcmaster\.ca$/.test(web ? new URL(tab.url).hostname : "");
  const working = s.work && !s.work.done;
  const mine = s.work && (job ? s.work.jobId === job.id : s.work.url === tab.url) ? s.work : null;
  if (mine?.jobId) await keepJob(tab.id, mine.jobId);

  $("title").textContent = job ? job.title : oscar ? "OSCARplus" : web ? tab.title || "This page" : "Open a job posting";
  $("company").textContent = job ? job.company + (job.score == null ? "" : `, fit ${Math.round(job.score * 100)} out of 100`) : "";
  $("status").textContent = job && !mine ? STATUS[job.status] || job.reason : "";
  $("actions").hidden = !web || oscar || !!s.setup;
  const sent = job && (job.status === "applied" || job.status === "submission_unknown");
  for (const b of ["apply", "fill", "save", "tailor"]) $(b).disabled = working || starting || (sent && b !== "tailor" && !(b === "apply" && job.status === "submission_unknown"));
  $("apply").textContent = job?.filled ? "Send it" : "Apply for me";
  $("fill").hidden = !!job?.filled;
  $("save").hidden = !!job && job.status !== "skipped";

  spot(job);
  if (!!working !== !!$("belt").firstChild) $("belt").innerHTML = working ? Look.belt(3, true) : "";

  lastAction = mine?.action || "fill";
  const wanted = working ? 0 : (s.questions?.items.filter((q) => q.kind === "ask").length ?? 0);
  if (wanted && !said) showSay(wanted === 1 ? "It needs one answer from you, then it carries on." : `It needs ${wanted} answers from you, then it carries on.`, "warn");
  else if (mine && !(said && mine.done)) showSay(mine.say + (mine.done ? "" : "…"), mine.done ? (mine.ok ? "good" : "warn") : "");
  else if (said && said.tabId === tab.id) showSay(said.text, "warn");
  else showSay(working ? "Working on another page…" : "");

  $("docs").replaceChildren(...(job?.resume ? [docLink(job.id, "resume", "Open the resume")] : []), ...(job?.cover ? [docLink(job.id, "cover", "Open the cover letter")] : []));
  questions(working ? null : s.questions);
  oscarList(oscar ? s.oscar : []);
  $("dashboard").textContent = s.needs ? `Open the dashboard (${s.needs} waiting for you)` : "Open the dashboard";
  if (job && !working && ["awaiting_user_action", "submission_unknown", "needs_review"].includes(job.status)) await watch(job.id);
}

const docLink = (id, kind, words) => el("a", { href: "#", textContent: words, onclick: async (e) => {
  e.preventDefault();
  const url = URL.createObjectURL(await ask("document", { id, kind }));
  await chrome.tabs.create({ url });
} });

/** Drawn once per set of questions, so an answer being typed is never wiped. */
function questions(q) {
  const key = q ? JSON.stringify([q.id, q.items]) : "";
  if (key === asked) return;
  asked = key;
  const form = $("questions");
  form.hidden = !q;
  form.replaceChildren();
  if (!q) return;
  form.append(el("h2", { textContent: "The form asks" }));
  let open = 0;
  q.items.forEach((item, i) => {
    const id = `q${i}`;
    form.append(el("label", { htmlFor: id, textContent: item.question }));
    if (item.note) form.append(el("p", { className: "note", textContent: item.note }));
    if (item.kind !== "ask") return;
    open++;
    const box = item.options.length ? el("select", { id }, el("option", { value: "", textContent: "Choose" }), ...item.options.map((o) => el("option", { value: o, textContent: o }))) : item.question.length > 80 ? el("textarea", { id }) : el("input", { id, type: "text" });
    box.dataset.question = item.question;
    form.append(box);
    if (item.canRemember) form.append(el("label", { className: "keep" }, el("input", { type: "checkbox", id: `${id}keep`, checked: true }), "Use this answer on other forms too"));
  });
  if (open) form.append(el("button", { className: "key main", textContent: "Save and carry on" }));
  form.onsubmit = async (e) => {
    e.preventDefault();
    const answers = [...form.querySelectorAll("[data-question]")].filter((b) => b.value.trim()).map((b) => ({ question: b.dataset.question, answer: b.value.trim(), remember: !!$(`${b.id}keep`)?.checked }));
    if (!answers.length) return;
    try {
      await ask("answer", { id: q.id, answers });
      // Carried on the way it was started: a form they wanted to send themselves is not sent for them.
      await begin(lastAction === "apply" ? "apply" : "fill");
    } catch (err) {
      said = { tabId: tab.id, text: err.message };
      await refresh();
    }
  };
}

function oscarList(items) {
  const key = JSON.stringify(items);
  if (key === listed) return;
  listed = key;
  const box = $("oscar");
  box.hidden = !items.length;
  box.replaceChildren();
  if (!items.length) return;
  box.append(el("h2", { textContent: "Ready for you to send" }));
  for (const o of items) {
    const note = el("p", { className: "note", role: "status" });
    const act = (action, words, main) => el("button", { textContent: words, className: main ? "key main" : "key", onclick: async (e) => {
      for (const b of e.target.parentElement.children) b.disabled = true;
      note.textContent = action === "send" ? "Sending. Your documents are uploaded first, so this takes a minute." : "";
      try {
        note.textContent = (await ask("oscar", { id: o.id, action })).say;
      } catch (err) {
        note.textContent = err.message;
        for (const b of e.target.parentElement.children) b.disabled = false;
      }
    } });
    box.append(el("div", { className: "item" },
      el("strong", { textContent: o.company }),
      el("p", { textContent: o.title }),
      el("p", { className: "note", textContent: [`Posting ${o.number}`, o.deadline && `due ${o.deadline}`].filter(Boolean).join(", ") }),
      ...(o.average ? [el("p", { className: "note", textContent: "It names a lowest average. Check that you meet it." })] : []),
      ...(o.extra ? [el("p", { className: "note", textContent: o.extra })] : []),
      ...(o.sendable ? [] : [el("p", { className: "note", textContent: o.website ? "Applied to on the employer's site. Open it, then press Apply for me there." : "This one is finished from the dashboard." })]),
      el("div", {}, ...(o.sendable ? [act("send", "Send it", true)] : o.website ? [el("button", { className: "key main", textContent: "Open the employer's site", onclick: () => chrome.tabs.create({ url: o.website }) })] : []), ...(o.resume ? [docLink(o.id, "resume", "Resume")] : []), ...(o.cover ? [docLink(o.id, "cover", "Cover letter")] : []), act("pass", "Not for me")),
      note));
  }
}

/** A form the person finishes by hand: once its tab shows something that reads like a confirmation, the tool is asked whether it is one. */
async function watch(id) {
  const read = () => (document.body?.innerText || "").slice(0, 40000);
  const text = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: read }).then((r) => r[0].result, () => "");
  if (watched[id] === undefined || text === watched[id]) {
    watched[id] = text;
    return;
  }
  watched[id] = text;
  if (!/thank|received|submitted|success|merci/i.test(text)) return;
  if ((await ask("seen", { id, url: tab.url, text })).applied) await refresh();
}

async function begin(action) {
  starting = true;
  said = null;
  showSay("Starting…");
  for (const b of $("actions").querySelectorAll("button")) b.disabled = true;
  const r = await chrome.runtime.sendMessage({ do: "start", tabId: tab.id, action });
  starting = false;
  if (r?.error) said = { tabId: tab.id, text: r.error };
  await refresh();
}
for (const a of ["apply", "fill", "save", "tailor"]) $(a).onclick = () => begin(a);
$("dashboard").onclick = async (e) => {
  e.preventDefault();
  await chrome.tabs.create({ url: await dashboard().catch(() => "http://127.0.0.1:4545/") });
};

let busy = false;
const tick = async () => {
  if (busy || document.hidden) return;
  busy = true;
  await refresh().catch(() => undefined);
  busy = false;
};
chrome.tabs.onActivated.addListener(tick);
chrome.tabs.onUpdated.addListener((id, change) => void (id === tab?.id && (change.url || change.status === "complete") && tick()));
setInterval(tick, 1500);
void tick();
