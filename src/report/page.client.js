// The dashboard's script. It draws what the server says and sends back what the person presses.
// Every word from a job, a form or an email goes in through esc. Nothing here decides anything.
(() => {
  const { esc, stamp, slot, letter, belt, press, specials } = Look;
  const $ = (s) => document.querySelector(s);
  const START = JSON.parse($("#start").textContent), embedded = $("#data"), live = !embedded;
  const LEFT = START.left, STATUSES = START.statuses;
  const SCREENS = live ? [["needs", "Desk"], ["stamps", "Stamps"], ["apps", "Applications"], ["auto", "Automation"], ["profile", "Profile"], ["phone", "Phone"]] : [["stamps", "Stamps"], ["apps", "Applications"]];
  const TABS = [
    { key: "applied", label: "Sent", keep: (r) => r.status_key === "applied" },
    { key: "waiting", label: "Waiting for you", keep: (r) => ["awaiting_user_action", "awaiting_email_verification", "submission_unknown"].includes(r.status_key) },
    { key: "manual", label: "Left for you", keep: (r) => LEFT.includes(r.status_key) },
    { key: "takehome", label: "Take-home", keep: (r) => !!r.takehome_link },
    { key: "queued", label: "Ready to go", keep: (r) => r.status_key === "queued" },
    { key: "all", label: "Everything", keep: () => true },
  ];
  const KINDS = { confirmation: "received your application", rejection: "said no", assessment: "sent an assessment", interview: "asked for an interview", offer: "made an offer" };
  const REPLIES = { confirmation: "They received it", interview: "Interview", assessment: "Assessment", offer: "Offer", rejection: "They said no" };
  let data = null, needs = null, auto = null, prof = null, phone = null;
  let screen = SCREENS[0][0], open = "", part = 0, tab = "applied", sortKey = "applied_on", sortDir = -1, q = "", most = 100;
  // dirty: a typed profile that is not saved. rules: typed rules that are not saved. busy: something is on its way, so nothing is redrawn under it.
  let dirty = false, rules = false, busy = 0, code = "";

  // Kept in this browser only: which stamps were seen, and the days the desk was clear. Losing them loses nothing else.
  const keep = { get: (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* it is only a memory */ } } };
  const dayKey = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  // A date with no time is a day where the person is, not midnight in London.
  const dateOf = (s) => { const p = String(s).slice(0, 10).split("-").map(Number); return p.length === 3 && p.every(Number.isFinite) ? new Date(p[0], p[1] - 1, p[2]) : null; };
  const nice = (s) => { const d = dateOf(s); return d ? d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }) : String(s ?? ""); };
  const left = (s) => { const d = dateOf(s), t = new Date(); return d ? Math.round((d - new Date(t.getFullYear(), t.getMonth(), t.getDate())) / 864e5) : 99; };
  const due = (s) => { const n = left(s); return n < 0 ? "Closed " + nice(s) : n === 0 ? "Due today" : n === 1 ? "Due tomorrow" : "Due " + nice(s) + (n < 99 ? ", " + n + " days left" : ""); };
  const clock = (s) => new Date(s).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
  const many = (n, one, more) => n + " " + (n === 1 ? one : more || one + "s");
  const web = (u) => (/^https?:/i.test(u || "") ? esc(u) : "");
  const link = (u, t, c = "") => (web(u) ? '<a class="' + c + '" href="' + web(u) + '" target="_blank" rel="noopener">' + t + "</a>" : t);

  const post = (path, body) => fetch(path, { method: "POST", headers: { "content-type": "application/json", "x-jev-token": START.token }, body: JSON.stringify(body) });
  function toast(text, bad, stay) {
    const el = document.createElement("div"), p = document.createElement("p"), x = document.createElement("button");
    el.className = "toast" + (bad ? " bad" : ""); p.textContent = text; x.textContent = "Close"; x.onclick = () => el.remove();
    el.append(p, x); $("#toasts").append(el);
    if (!stay) setTimeout(() => el.remove(), bad ? 9000 : 4200);
  }
  /** Sends one change. It says what happened, and the page is drawn again from the server's own account of it. */
  async function act(path, body, said) {
    busy++;
    let got = {}, ok = false;
    try { const res = await post(path, body); ok = res.ok; got = await res.json().catch(() => ({})); } catch { got = { error: "Job Search is not running. Open it from your desktop." }; } finally { busy--; }
    if (!ok) toast(got.error || "That was not saved.", true); else if (said) toast(said);
    if (ok) await load();
    return ok;
  }
  /** Puts new words in a part of the page only when they changed, and puts back what was half typed in it. */
  function set(el, html) {
    if (el.drawn === html) return false;
    const at = () => [...el.querySelectorAll("[data-item] :is(select, textarea, input)")].map((x) => [x.closest("[data-item]").dataset.item + JSON.stringify(x.dataset), x]);
    const had = Object.fromEntries(at().map(([k, x]) => [k, x.type === "checkbox" ? x.checked : x.value]));
    el.innerHTML = el.drawn = html;
    for (const [k, x] of at()) if (k in had) { if (x.type === "checkbox") x.checked = had[k]; else x.value = had[k]; }
    return true;
  }

  // ---- the desk: what needs the person, one letter at a time ----
  const keys = (...b) => '<div class="keys">' + b.join("") + "</div>";
  const key = (attr, label, main) => '<button class="key' + (main ? " main" : "") + '" ' + attr + ">" + label + "</button>";
  const card = (id, kind, tags, name, role, body, where) => '<article class="sheet card" data-item="' + esc(id) + '" data-kind="' + kind + '"><div class="top"><div>' + tags.map(([t, c]) => '<span class="tag ' + (c || "") + '">' + esc(t) + "</span>").join("") + "<h2>" + esc(name) + '</h2><p class="role">' + role + '</p></div><div class="spot">' + slot(where) + "</div></div>" + body + '<p class="say" role="status"></p></article>';

  function letters() {
    if (!needs) return [];
    const out = [];
    for (const o of [...(needs.oscar || [])].sort((a, b) => String(a.deadline || "9").localeCompare(String(b.deadline || "9")))) {
      const id = esc(o.id), paper = (kind, label) => '<a class="key" href="/api/document?id=' + id + "&kind=" + kind + '" target="_blank" rel="noopener">' + label + "</a>";
      out.push({ id: o.id, name: o.company, sub: o.deadline ? due(o.deadline) : "Ready to send", soon: !!o.deadline && left(o.deadline) <= 2, html: card(o.id, "oscar", [["OSCARplus " + o.number], ...(o.deadline ? [[due(o.deadline), left(o.deadline) <= 2 ? "now" : "due"]] : []), ...(o.score == null ? [] : [[Math.round(o.score * 100) + "% fit"]])], o.company, esc(o.title),
        (o.average ? '<p class="warn">It states a minimum average. Check that you meet it before sending.</p>' : "") +
        (o.needs.length ? "<p>Goes with it: " + esc(o.needs.join(", ")) + "</p>" : "") +
        (o.website ? "<p>The posting also names the employer\u2019s own site: " + link(o.website, esc(o.website.replace(/^https?:\/\//, "").slice(0, 70))) + "</p>" : "") +
        (o.extra ? "<details><summary>What the posting says about applying</summary><p>" + esc(o.extra) + "</p></details>" : "") +
        (o.resume ? "" : '<p class="note">Its documents are written at the next check.</p>') +
        keys(...(o.sendable ? [key('data-oscar-send="' + id + '"', "Send it", true)] : []), key('data-oscar-open="' + id + '"', "Open on OSCARplus", !o.sendable), ...(o.resume ? [paper("resume", "Read resume")] : []), ...(o.cover ? [paper("cover", "Read cover letter")] : []), key('data-oscar-sent="' + id + '"', "I sent it myself"), key('data-oscar-pass="' + id + '"', "Not for me")) +
        '<p class="note">Only send what you would interview for. The co-op office expects you at every interview you are invited to.</p>', "Send it") });
    }
    for (const j of needs.questions) {
      const ask = j.items.some((x) => x.kind === "ask"), id = esc(j.id);
      out.push({ id: j.id, name: j.company, sub: many(j.items.length, "question"), html: card(j.id, "question", [["Needs your answer", "due"]], j.company + " needs " + (j.items.length === 1 ? "one answer" : j.items.length + " answers"), link(j.link, esc(j.title)),
        j.items.map((x, n) => '<p class="q" id="q-' + id + n + '">' + esc(x.question) + "</p>" + (x.note ? '<p class="note">' + esc(x.note) + "</p>" : "") + (x.kind !== "ask" ? (x.kind === "profile" ? keys(key('data-go="profile"', "Open your profile")) : "") :
          (x.options.length ? '<select data-q="' + n + '" aria-labelledby="q-' + id + n + '"><option value="">Choose</option>' + x.options.map((o) => "<option>" + esc(o) + "</option>").join("") + "</select>" : '<textarea data-q="' + n + '" aria-labelledby="q-' + id + n + '" placeholder="In your own words"></textarea>') +
          (x.canRemember ? '<label class="keep"><input type="checkbox" data-keep="' + n + '"> Remember for future applications</label>' : ""))).join("") +
        (ask ? keys(key('data-answer="' + id + '"', "Save for next run", true)) + '<p class="note">Nothing is sent now. The next run fills the form with your answer.</p>' : ""), "Next run") });
    }
    for (const w of needs.waiting) out.push({ id: w.id, name: w.company, sub: "Form is open", html: card(w.id, "waiting", [["Form is open", "due"]], w.company, esc(w.title),
      "<p>To do: <b>" + esc(w.todo) + "</b></p>" + (w.reason ? '<p class="note">' + esc(w.reason) + "</p>" : "") + (w.open ? "" : '<p class="note">Its window was closed. It is on your by-hand list.</p>') +
      keys(...(w.open ? [key('data-show="' + esc(w.id) + '"', "Show the form", true)] : []), ...(w.mail ? [link(w.mail, "Find the email", "key")] : [])) + '<p class="note">Finish it in the tool\u2019s Chrome window, then type /resume in Claude Code.</p>', "Almost") });
    for (const u of needs.unconfirmed) out.push({ id: u.id, name: u.company, sub: "Did it arrive?", html: card(u.id, "unconfirmed", [["No confirmation seen", "due"]], u.company, link(u.link, esc(u.title)),
      "<p>Submit was pressed, but the site showed no confirmation. Did they email you one? It is never sent again until you say.</p>" + keys(key('data-set="' + esc(u.id) + '" data-to="applied"', "Yes, it arrived", true), key('data-set="' + esc(u.id) + '" data-to="queued"', "It was not sent. Try again")), "Arrived?") });
    for (const m of needs.mail) {
      const hot = m.kind === "interview" || m.kind === "offer" || m.kind === "assessment", id = esc(m.id);
      // Someone waits for an answer, and the co-op office counts a missed interview: it goes on top.
      out[hot ? "unshift" : "push"]({ id: m.id, name: m.subject, sub: hot ? "Reply to this one" : "Email to sort", soon: hot, html: card(m.id, "mail", [[hot ? "Looks like good news" : "Email to sort", hot ? "now" : ""]], m.subject, "From " + esc(m.from) + ", " + esc(nice(m.on)),
        '<p class="note">' + esc(m.why) + '</p><div class="row2" data-mail="' + id + '"><div><label>Which application</label><select data-mjob aria-label="Which application"><option value="">Choose</option>' + m.jobs.map((j) => '<option value="' + esc(j.id) + '">' + esc(j.company + ", " + j.title) + "</option>").join("") + '</select></div><div><label>What it says</label><select data-mkind aria-label="What it says">' + Object.entries(KINDS).map(([k, l]) => '<option value="' + k + '"' + (k === m.kind ? " selected" : "") + ">They " + l + "</option>").join("") + "</select></div></div>" +
        keys(key('data-mail-ok="' + id + '"', "Put it on the record", true), key('data-mail-no="' + id + '"', "Not about an application")), "Reply") });
    }
    return out;
  }

  // ---- setting up, shown until it is done ----
  const at = (o, p) => p.split(".").reduce((x, k) => (x == null ? undefined : x[k]), o);
  const blank = (v) => v == null || v === "" || (Array.isArray(v) && !v.length);
  /** How many boxes of a part are still empty that a form is likely to ask. */
  function missing(p) {
    const must = p.boxes.filter((b) => !b.optional);
    if (!p.each) return must.filter((b) => b.path !== "facts" && blank(at(prof.profile, b.path))).length;
    const all = at(prof.profile, p.each) || [];
    return all.length ? all.reduce((n, x) => n + must.filter((b) => blank(at(x, b.path)) && !(b.path === "end" && x.current)).length, 0) : p.each === "experience" ? 1 : 0;
  }
  const filled = () => { const must = prof.parts.reduce((n, p) => n + (p.each ? Math.max(p.each === "experience" ? 1 : 0, (at(prof.profile, p.each) || []).length * p.boxes.filter((b) => !b.optional).length) : p.boxes.filter((b) => !b.optional && b.path !== "facts").length), 0); return Math.round(100 * (1 - prof.parts.reduce((n, p) => n + missing(p), 0) / Math.max(1, must))); };
  const setup = () => !prof || !auto ? [] : [
    ["Add your resume", "The PDF you want sent.", prof.resume, "profile", "Choose it"],
    ["Fill in your profile", "Once. Every form is answered from it.", prof.exists && !prof.parts.some(missing), "profile", "Fill it in"],
    ["Say what to apply to", "How many a day, where, and how good a fit.", !!auto.policy, "auto", "Set rules"],
    ["Turn on the daily run", "From then on it looks and applies by itself.", auto.schedule.on, "auto", "Turn it on"],
  ];
  const tick = (on) => '<svg class="tick" viewBox="0 0 30 30" aria-hidden="true"><circle cx="15" cy="15" r="13" fill="' + (on ? "var(--good)" : "none") + '" stroke="' + (on ? "var(--good)" : "var(--edge)") + '" stroke-width="2"/>' + (on ? '<path d="M9 15.5l4.5 4.5 8-9" fill="none" stroke="var(--paper)" stroke-width="3"/>' : "") + "</svg>";

  const sent = () => data.rows.filter((r) => r.status_key === "applied").sort((a, b) => String(b.applied_on).localeCompare(String(a.applied_on)));
  const stampOf = (r) => stamp(r.company, { fit: r.fit_score, reply: r.response });
  const fresh = () => { const seen = new Set(keep.get("seenStamps") || []); return sent().filter((r) => !seen.has(r.job_id)); };

  function renderDesk() {
    if (!live || !data) return;
    const all = letters(), todo = setup().filter((s) => !s[2]), t = data.totals, done = !all.length;
    const old = open;
    if (!all.some((x) => x.id === open) && !(open === "setup" && todo.length)) { const list = [...$("#s-needs").querySelectorAll("[data-letter]")].map((b) => b.dataset.letter), i = list.indexOf(open); open = (all[Math.min(Math.max(i, 0), all.length - 1)] || {}).id || (todo.length ? "setup" : ""); }
    const clear = new Set(keep.get("clearDays") || []), today = dayKey(new Date());
    if (done && !todo.length && !clear.has(today)) { clear.add(today); keep.set("clearDays", [...clear].slice(-400)); }
    const replies = data.rows.filter((r) => r.response).length, run = auto && auto.running;
    const next = auto && auto.schedule.on && auto.schedule.next ? "Next run " + clock(auto.schedule.next) + "." : "The daily run is off.";
    const now = run ? "Working on applications now." : next;
    const mon = new Date(); mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7));
    const week = Array.from({ length: 7 }, (_, i) => { const d = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + i), k = dayKey(d), n = (data.byDay.find((x) => x.day === k) || {}).applied || 0; return '<div class="' + (clear.has(k) ? "ok " : "") + (k === today ? "today" : "") + '"' + (clear.has(k) ? ' title="Desk clear"' : "") + "><i>" + d.toLocaleDateString(undefined, { weekday: "narrow" }) + "</i><small>" + (n ? n + " sent" : "\u00a0") + "</small></div>"; }).join("");
    const pack = fresh(), last = sent().slice(0, 4);
    const html =
      '<div class="head"><h1>' + (all.length ? many(all.length, "thing needs", "things need") + " you" : todo.length ? "Let\u2019s get you set up" : "Your desk is clear") + "</h1><p>" + esc(many(t.appliedToday, "application") + " sent today. " + now) + "</p></div>" +
      (pack.length ? '<button id="pack">' + pack.slice(0, 2).map(stampOf).join("") + "<span><strong>" + many(pack.length, "new stamp") + "</strong>" + (pack.length === 1 ? "An application went out" : "Applications went out") + ' since you last looked</span><span class="go">Open</span></button>' : "") +
      '<div class="route"><button data-list="queued"><strong>' + t.queued + "</strong><small>ready to go</small></button>" + belt(t.queued, run) + '<button data-list="applied"><strong>' + t.applied + "</strong><small>sent</small></button>" + belt(Math.min(2, replies), false) + '<button data-list="applied" data-by="response"><strong>' + replies + "</strong><small>" + (replies === 1 ? "reply" : "replies") + "</small></button></div>" +
      (needs.oscarProblems || []).map((p) => '<div class="sheet"><h2>OSCARplus needs a hand</h2><p>' + esc(p) + "</p></div>").join("") +
      (all.length + (todo.length ? 1 : 0) > 0 ? '<div class="desk"><div class="tray" aria-label="What needs you">' + all.map((x) => '<button data-letter="' + esc(x.id) + '"><b>' + esc(x.name) + '</b><span class="' + (x.soon ? "soon" : "") + '">' + esc(x.sub) + "</span></button>").join("") + (todo.length ? '<button data-letter="setup"><b>Finish setting up</b><span>' + many(todo.length, "step") + " left</span></button>" : "") + "</div><div>" + all.map((x) => x.html).join("") +
        (todo.length ? '<article class="sheet card" data-item="setup"><h2>' + many(todo.length, "step") + ' left, then it runs by itself</h2><ul class="steps">' + setup().map(([name, how, ok, to, go], i, l) => "<li>" + tick(ok) + "<div><b>" + name + '</b><p class="note">' + how + "</p></div>" + (ok ? "" : key('data-go="' + to + '"', go, l.findIndex((s) => !s[2]) === i)) + "</li>").join("") + "</ul></article>" : "") + "</div></div>"
        : '<div class="sheet clear"><div class="pic"><svg viewBox="0 0 170 120" aria-hidden="true"><path d="M6 24h128v84H6z" fill="#fffdf7" stroke="#b6c6bd" stroke-width="2"/><path d="M6 24l64 46 64-46" fill="none" stroke="#b6c6bd" stroke-width="2.5"/><g transform="translate(124 46) rotate(-14)"><circle r="36" fill="#d9261c"/><circle r="29" fill="none" stroke="#fffdf7" stroke-width="2"/><path d="M-14 1l10 10 18-21" fill="none" stroke="#fffdf7" stroke-width="7"/></g></svg></div><h2>Nothing needs you</h2><p>' + esc(now) + " New jobs and replies land here by themselves.</p></div>") +
      '<div class="under"><div class="sheet"><h2>This week</h2><p class="note">A day gets its postmark when you leave the desk clear.</p><div class="week">' + week + '</div></div><div class="sheet"><h2>Latest stamps</h2>' + (last.length ? '<p class="note">One for every application that went out.</p><div class="fan">' + last.map(stampOf).join("") + "</div>" : '<p class="note">Every application that goes out earns its company\u2019s stamp.</p><div class="fan">' + slot("First letter") + slot() + slot() + "</div>") + "</div></div>";
    set($("#s-needs"), html);
    show(open, old !== open);
  }
  function show(id, fresh) {
    open = id;
    for (const b of document.querySelectorAll("[data-letter]")) { b.classList.toggle("on", b.dataset.letter === id); b.setAttribute("aria-current", String(b.dataset.letter === id)); }
    for (const c of document.querySelectorAll(".card")) { c.classList.toggle("on", c.dataset.item === id); c.classList.toggle("fresh", fresh && c.dataset.item === id); }
  }

  // ---- stamps ----
  const bars = (title, obj) => { const e = Object.entries(obj).slice(0, 10), top = Math.max(1, ...e.map((x) => x[1])); return "<div><h3>" + title + "</h3>" + (e.map(([k, v]) => '<div class="bar"><span title="' + esc(k) + '">' + esc(k) + '</span><i style="width:' + Math.max(2, (100 * v) / top) + '%"></i><b>' + v + "</b></div>").join("") || '<p class="note">Nothing yet.</p>') + "</div>"; };
  function renderStamps() {
    const all = sent(), by = (k) => data.rows.filter((r) => r.response === k).length;
    const extra = specials({ sent: all.length, oscar: all.filter((r) => /oscar/i.test(r.ats + r.source)).length, boards: Object.keys(data.byBoard).length, replies: data.rows.filter((r) => r.response).length, interviews: by("interview"), offers: by("offer"), profile: prof ? prof.exists && !prof.parts.some(missing) : null, auto: auto ? auto.schedule.on : null, clear: live ? (keep.get("clearDays") || []).length > 0 : null });
    const t = data.totals;
    set($("#s-stamps"), '<div class="head"><h1>' + (all.length ? many(all.length, "stamp") + " collected" : "Your stamp album is empty") + "</h1><p>Every application that goes out earns its company\u2019s stamp. An interview or an offer turns it gold. The number is how well the job fits you, out of 100.</p></div>" +
      '<div class="sheet dark">' + (all.length ? '<div class="album">' + all.slice(0, most).map((r) => '<button data-stamp="' + esc(r.job_id) + '">' + stampOf(r) + "</button>").join("") + "</div>" + (all.length > most ? keys(key("data-more", "Show more")) : "") : '<div class="album">' + slot("First letter") + slot() + slot() + slot() + "</div>") + "</div>" +
      '<div class="sheet"><h2>Special issues</h2><p class="note">' + extra.filter((s) => s.got).length + " of " + extra.length + '</p><div class="specials">' + extra.map((s) => "<div>" + (s.got ? stamp(s.name, { picture: s.picture, gold: s.name === "Offer" || s.name === "Interview" }) : slot()) + "<b>" + s.name + "</b><p>" + s.how + "</p></div>").join("") + "</div></div>" +
      '<div class="sheet"><h2>The numbers</h2><p>' + t.considered + " jobs looked at, " + t.skipped + " skipped, " + t.applied + " sent, " + t.leftForYou + ' left for you.</p><div class="charts">' + bars("Sent per day", Object.fromEntries(data.byDay.slice(-10).reverse().map((d) => [nice(d.day), d.applied]))) + bars("Sent, by job board", data.byBoard) + bars("Every job, by status", data.byStatus) + "</div></div>");
  }
  const box = (html) => { $("#box").innerHTML = html; $("#box").showModal(); $("#box").scrollTop = 0; };
  function openPack() {
    const all = fresh(), shown = all.slice(0, 12);
    box("<h2>" + many(all.length, "new stamp") + '</h2><div class="album">' + shown.map((r, i) => '<div style="--i:' + i + '">' + stampOf(r) + esc(r.role) + "</div>").join("") + "</div>" + (all.length > 12 ? '<p class="note" style="margin-top:16px">And ' + (all.length - 12) + " more, in your album.</p>" : "") + keys(key("data-shut", "Add to my album", true)));
    keep.set("seenStamps", sent().map((r) => r.job_id));
  }
  function openStamp(r) {
    box('<div class="one"><div>' + stampOf(r) + "</div><div><h2 style=\"margin-bottom:6px\">" + esc(r.company) + '</h2><p class="role">' + link(r.job_link, esc(r.role)) + "</p><p>Sent " + esc(nice(r.applied_on)) + (r.ats ? " through " + esc(r.ats) : "") + "." + (r.response ? "<br>" + esc(REPLIES[r.response] || r.response) + (r.response_on ? ", " + esc(nice(r.response_on)) : "") + "." : "<br>No reply yet.") + "</p>" + (r.why_fit ? '<p class="note">' + esc(r.why_fit) + "</p>" : "") + keys(key("data-shut", "Close")) + "</div></div>");
  }

  // ---- every application ----
  function renderApps() {
    $("#mode").textContent = live ? "Everything the tool looked at, and what became of it." : "A snapshot from " + new Date(data.generatedAt).toLocaleString() + ". Nothing can be changed here.";
    set($("#tabs"), TABS.map((x) => '<button class="' + (x.key === tab ? "on" : "") + '" data-tab="' + x.key + '">' + x.label + " " + data.rows.filter(x.keep).length + "</button>").join(""));
    const on = TABS.find((x) => x.key === tab).keep, needle = q.toLowerCase();
    const rows = data.rows.filter(on).filter((r) => !needle || [r.company, r.role, r.ats, r.source, r.skip_reason, r.location, r.status, r.response].join(" ").toLowerCase().includes(needle));
    rows.sort((a, b) => String(a[sortKey] ?? "").localeCompare(String(b[sortKey] ?? "")) * sortDir || String(a.company).localeCompare(String(b.company)));
    $("#count").textContent = many(rows.length, "job");
    const cols = [["", ""], ["company", "Job"], ["applied_on", "Sent"], ["source", "Found on"], ["fit_score", "Fit"], ["status", "Status"], ["response", "Reply"], ["notes", "Notes"]];
    set($("#table thead"), "<tr>" + cols.map(([k, l]) => "<th" + (sortKey === k ? ' aria-sort="' + (sortDir > 0 ? "ascending" : "descending") + '"' : "") + ">" + (k ? '<button data-sort="' + k + '">' + l + (sortKey === k ? (sortDir > 0 ? " \u2191" : " \u2193") : "") + "</button>" : "") + "</th>").join("") + "</tr>");
    set($("#table tbody"), rows.slice(0, most).map((r) => {
      // A status the page does not offer (a run's own, or one waiting on you) is shown as it is, never as "queued".
      const now = r.status_key, plain = esc(r.status.replace(/:.*$/, ""));
      const other = STATUSES.includes(now) ? "" : '<option value="" selected disabled>' + plain + "</option>";
      const why = r.skip_reason || r.status.replace(/^[^:]*:\s*/, "").replace(r.status.replace(/:.*$/, ""), "");
      return "<tr><td>" + (now === "applied" ? stampOf(r) : "") + "</td><td><b>" + esc(r.company) + "</b><br>" + link(r.job_link, esc(r.role)) + (r.takehome_link ? " " + link(r.takehome_link, "take-home") : "") + (r.location ? '<br><span class="note">' + esc(r.location) + "</span>" : "") + "</td><td>" + esc(r.applied_on ? nice(r.applied_on) : "") + "</td><td>" + esc(String(r.source || r.ats).split("+").join(", ")) + (r.ats && r.ats !== r.source ? '<br><span class="note">' + esc(r.ats) + "</span>" : "") + "</td><td>" + (r.fit_score ? Math.round(Number(r.fit_score) * 100) : "") + "</td><td>" +
        (live ? '<select aria-label="Status of ' + esc(r.company) + '" data-id="' + esc(r.job_id) + '" data-was="' + esc(now) + '">' + other + STATUSES.map((s) => '<option value="' + s + '"' + (s === now ? " selected" : "") + ">" + (s === "applied" ? "sent" : s.replace("_", " ")) + "</option>").join("") + "</select>" : plain) + (why ? '<br><span class="note">' + esc(why) + "</span>" : "") +
        "</td><td>" + (r.response ? esc(REPLIES[r.response] || r.response) + '<br><span class="note">' + esc(nice(r.response_on)) + "</span>" : "") + "</td><td>" + (live ? '<textarea aria-label="Notes on ' + esc(r.company) + '" data-notes="' + esc(r.job_id) + '" rows="1">' + esc(r.notes) + "</textarea>" : esc(r.notes)) + "</td></tr>";
    }).join("") || '<tr><td colspan="8" class="note">Nothing here yet.</td></tr>');
    $("#more").hidden = rows.length <= most;
  }

  // ---- automation ----
  const list = (v) => (v || []).join(", ");
  const picks = (name, all, on) => '<div class="pills" style="margin:0">' + all.map(([v, l]) => '<label class="pick"><input type="checkbox" name="' + name + '" value="' + esc(v) + '"' + ((on || []).includes(v) ? " checked" : "") + "> " + esc(l) + "</label>").join("") + "</div>";
  function renderAuto() {
    if (!auto || rules) return;
    const p = auto.policy || auto.defaults, L = auto.limits, sch = auto.schedule, last = auto.today[auto.today.length - 1];
    const boards = [...new Set(["greenhouse", "lever", "ashby", "workday", ...(p.boards || [])])].map((b) => [b, b[0].toUpperCase() + b.slice(1)]);
    set($("#s-auto"), '<div class="head"><h1>' + (sch.on ? "It runs while you don\u2019t" : "Put it on autopilot") + "</h1><p>" + (sch.on && sch.next ? "Next run " + esc(clock(sch.next)) + "." : "It looks for jobs, writes your documents and applies, inside the rules below.") + "</p></div>" +
      '<div class="sheet"><div class="auto"><label class="switch"><input type="checkbox" id="autoOn" aria-label="Apply automatically"' + (sch.on ? " checked" : "") + (auto.policy ? "" : " disabled") + '><i></i></label><div><h2 style="margin:0">Apply automatically</h2><p class="note" style="margin:2px 0 0">' + (sch.on ? "On. Flip it to pause future runs." : auto.policy ? "Off. Nothing runs by itself." : "Save your daily rules below first.") + "</p></div></div>" +
      '<div class="when"><label for="autoAt">Every day from</label><input type="time" id="autoAt" value="' + esc(sch.at) + '"><select id="autoEvery" aria-label="How often"><option value="">once a day</option>' + (sch.choices || []).map((n) => '<option value="' + n + '"' + (n === sch.every ? " selected" : "") + ">then every " + n + " hours</option>").join("") + '</select><span class="note">' + esc(auto.timezone) + "</span></div>" +
      (auto.running ? (auto.stopAsked ? '<p class="warn">A run is working now and was asked to stop. It finishes the application it is on.</p>' : "<p>A run is working now.</p>" + keys(key('id="autoStop"', "Stop it after this application"))) : "") +
      '<p class="note">Your computer has to be on and you signed in. Runs of one day share the same limits, so running often finds new postings sooner and sends no more. The tool\u2019s Chrome window opens while it works. Pausing does not stop a run that is already working.</p></div>' +
      '<div class="sheet" id="rules"><h2>Your daily rules</h2>' + (auto.policyError ? '<p class="warn">' + esc(auto.policyError) + "</p>" : "") + '<div class="row2">' +
      '<div><label for="pTarget">Applications a day, at most</label><output id="pTargetN">' + esc(p.target) + '</output><input type="range" id="pTarget" min="1" max="' + L.maxTarget + '" value="' + esc(p.target) + '"></div>' +
      '<div><label for="pScore">Only jobs that fit at least this well, out of 100</label><output id="pScoreN">' + Math.round(p.minScore * 100) + '</output><input type="range" id="pScore" min="0" max="1" step="any" value="' + esc(p.minScore) + '"></div>' +
      '<div class="wide"><p class="lab">Where (none picked means anywhere)</p>' + picks("where", [["canada", "Canada"], ["remote", "Remote"], ["us", "United States"], ["international", "Elsewhere"], ["vancouver", "Vancouver"], ["unclear", "Not stated"]], p.where) + "</div>" +
      '<div><p class="lab">Kind of job (none means both)</p>' + picks("levels", [["internship", "Internship"], ["new_grad", "New grad"]], p.levels) + "</div>" +
      '<div><p class="lab">OSCARplus</p><label class="pick"><input type="checkbox" id="pOscar"' + (p.oscar ? " checked" : "") + '> Find postings and prepare documents</label><p class="note" style="margin-top:6px">You still send each one yourself.</p></div>' +
      '<div class="wide"><p class="lab">Documents</p><div class="pills" style="margin:0"><label class="pick"><input type="checkbox" id="pTailor"' + (p.documents.tailor ? " checked" : "") + '> A resume written for each job</label><label class="pick"><input type="checkbox" id="pCover"' + (p.documents.cover ? " checked" : "") + "> A cover letter where a form takes one</label></div></div>" +
      '<div class="wide"><label for="pExclude">Employers never to apply to, with commas between</label><input type="text" id="pExclude" value="' + esc(list(p.excludeEmployers)) + '"></div></div>' +
      '<details style="margin-top:16px"><summary>More rules</summary><div class="row2"><div class="wide"><p class="lab">Job boards (none picked means all)</p>' + picks("boards", boards, p.boards) + '</div><div><label for="pBudget">Most JEV may cost in a day, in dollars (JEV only: Claude is not counted)</label><input type="number" id="pBudget" min="0" step="0.05" value="' + esc(p.jevBudgetUsd) + '"></div></div></details>' +
      keys(key('id="pSave"', "Save rules", true)) + '<p class="note">Used from the next run. Fixed for everyone: at most ' + L.perBoard + " a day to one job board, " + L.perEmployerPerDay + " a day to one employer, " + L.gapMinutes[0] + " to " + L.gapMinutes[1] + " minutes between two to one board, and runs of at most " + L.maxMinutes + " minutes. A board that asks whether a person is there is left alone until tomorrow.</p></div>" +
      '<div class="sheet"><h2>Today</h2>' + (last ? "<p>" + esc(last.sent.length + " sent. " + (last.waiting.length + last.unconfirmed.length) + " need you. " + last.leftForYou.length + " could not be sent.") + '</p><p class="note">Stopped because ' + esc(last.stoppedBecause) + ". JEV today: $" + Number(last.jevUsd).toFixed(4) + "</p>" : '<p class="note">No run yet today.</p>') + "</div>");
  }

  // ---- profile ----
  function put(o, p, v) {
    const ks = p.split("."), last = ks.pop();
    let x = o;
    ks.forEach((k, i) => { if (x[k] == null) x[k] = /^[0-9]+$/.test(ks[i + 1] ?? last) ? [] : {}; x = x[k]; });
    if (v === undefined) delete x[last]; else x[last] = v;
  }
  const shown = (b, v) => v == null ? "" : b.type === "list" ? v.join(", ") : b.type === "lines" ? v.join("\n") : b.type === "levels" ? v.map((x) => x.name + ": " + x.level).join("\n") : String(v);
  function given(b, text) {
    const t = text.trim(), rows = () => t.split("\n").map((x) => x.trim()).filter(Boolean);
    if (!t && b.optional) return undefined;
    if (b.type === "list") return t.split(",").map((x) => x.trim()).filter(Boolean);
    if (b.type === "lines") return rows();
    if (b.type === "levels") return rows().map((x) => { const i = x.indexOf(":"); return i < 0 ? { name: x, level: "" } : { name: x.slice(0, i).trim(), level: x.slice(i + 1).trim() }; });
    if (b.type === "number") return t === "" ? undefined : Number(t);
    if (b.type === "yes") return t === "" ? undefined : t === "true";
    return t || (b.type === "choice" ? undefined : "");
  }
  function field(b, base) {
    const path = base + b.path, v = shown(b, at(prof.profile, path)), id = "f-" + path.replace(/[.]/g, "-"), attr = ' id="' + id + '" data-path="' + esc(path) + '"';
    const wide = ["lines", "area", "levels"].includes(b.type), opts = b.type === "yes" ? [["true", "Yes"], ["false", "No"]] : b.choices;
    return "<div" + (wide ? ' class="wide"' : "") + '><label for="' + id + '">' + esc(b.label) + "</label>" +
      (opts ? "<select" + attr + '><option value="">Choose</option>' + opts.map(([k, l]) => '<option value="' + esc(k) + '"' + (k === v ? " selected" : "") + ">" + esc(l) + "</option>").join("") + "</select>"
        : wide ? "<textarea" + attr + ' rows="' + (b.type === "lines" ? 4 : 3) + '" placeholder="' + esc(b.hint) + '">' + esc(v) + "</textarea>"
        : '<input type="text"' + attr + ' placeholder="' + esc(b.hint) + '" value="' + esc(v) + '">') + "</div>";
  }
  const partNames = () => [["Your files", prof.resume ? "Resume saved" : "Resume missing", !prof.resume], ...prof.parts.map((p) => { const n = missing(p); return [p.title, n ? n + " to fill in" : "Done", n > 0]; })];
  function renderProfile() {
    if (!prof) return;
    const names = partNames(), file = (kind, title, text) => "<h3>" + title + "</h3><p>" + text + '</p><input type="file" id="' + kind + 'File" accept="application/pdf" aria-label="' + title + ' PDF"> <span class="good" id="saved-' + kind + '" role="status"></span>';
    const pages = ["<h2>Your files</h2>" + file("resume", "Resume", prof.resume ? "A resume is saved. Choose a file to replace it." : "Choose the PDF you want sent.") + file("transcript", "Unofficial transcript", "Some OSCARplus applications ask for it. Choose a PDF without a password.") + '<p class="note" style="margin-top:18px">Resumes written for each job come from Experience, Projects and Skills here, so keep both up to date.</p>',
      ...prof.parts.map((p, n) => {
        const boxes = (base) => '<div class="row2">' + p.boxes.map((b) => field(b, base)).join("") + "</div>";
        return "<h2>" + esc(p.title) + "</h2>" + (p.note ? '<p class="note">' + esc(p.note) + "</p>" : "") +
          (p.each ? (at(prof.profile, p.each) || []).map((x, i) => '<div class="entry">' + boxes(p.each + "." + i + ".") + keys(key('data-drop="' + n + "." + i + '"', "Remove")) + "</div>").join("") + keys(key('data-add="' + n + '"', "Add " + esc(p.one))) : boxes(""));
      })];
    $("#s-profile").innerHTML = '<div class="head"><h1>Your profile</h1><p>Every form is answered from here, and from nothing else. It stays on this computer.</p><div class="meter" role="img" aria-label="How much is filled in"><i></i></div></div>' +
      '<div class="prof"><div class="tray" aria-label="Parts of your profile">' + names.map(([name], i) => '<button data-part="' + i + '"><b>' + esc(name) + "</b><span></span></button>").join("") + "</div><div>" + pages.map((h, i) => '<div class="sheet part" data-page="' + i + '">' + h + (i < pages.length - 1 ? keys(key('data-part="' + (i + 1) + '"', "Next: " + esc(names[i + 1][0]))) : "") + "</div>").join("") +
      '<div class="savebar"><p id="saved-profile" role="status"></p><button class="key main" id="profileSave">Save profile</button></div></div></div>';
    marks();
  }
  /** What is done and what is left, without touching the boxes. */
  function marks(said) {
    partNames().forEach(([, sub, open], i) => { const b = $('.tray [data-part="' + i + '"]'), s = b.querySelector("span"); s.textContent = sub; s.className = open ? "soon" : ""; b.classList.toggle("on", i === part); b.setAttribute("aria-current", String(i === part)); $('[data-page="' + i + '"]').classList.toggle("on", i === part); });
    const n = filled();
    $("#s-profile .meter i").style.width = n + "%";
    $("#saved-profile").className = said?.bad ? "warn" : "";
    $("#saved-profile").textContent = said?.text || (dirty ? "You have changes that are not saved." : n + "% filled in.");
  }
  const boxFor = (path) => { for (const p of prof.parts) for (const b of p.boxes) if (p.each ? path.startsWith(p.each + ".") && path.split(".").slice(2).join(".") === b.path : b.path === path) return b; return null; };
  /** What the person filled in, without the groups they left empty. */
  function wholeProfile() {
    const p = structuredClone(prof.profile), m = at(p, "preferences.termMonths"), g = at(p, "education.0.gpa");
    if (m && m.min == null && m.max == null) delete p.preferences.termMonths;
    if (g && g.cumulative == null && g.major == null) delete p.education[0].gpa;
    return p;
  }

  // ---- phone ----
  function renderPhone() {
    if (!phone) return;
    const p = phone.phone;
    set($("#s-phone"), '<div class="head"><h1>' + (p ? "Your phone is connected" : "Take the desk with you") + "</h1><p>See what needs you, read the documents and send with a tap, from anywhere. Your laptop does the rest.</p></div>" + '<div class="sheet">' +
      (!phone.ready ? '<p>The phone\u2019s mailbox is not set up on this computer yet. See docs/PHONE.md.</p>' :
        (p ? "<h2>" + esc(p.name) + "</h2><p>Last there " + esc(new Date(p.at).toLocaleString()) + ".</p>" : "<h2>Three steps</h2><ol><li>Install the Job Search app on your Android phone and open it.</li><li>Tap <b>Scan the code</b> there.</li><li>Press the button here and point the phone at it.</li></ol>") +
        (phone.problem ? '<p class="warn">' + esc(phone.problem) + ". It keeps trying.</p>" : "") +
        keys(key('id="phoneShow"', "Show the code", !p), ...(phone.paired ? [key('id="phoneFresh"', "Lost the phone? Shut it out")] : [])) + '<div id="phoneCode">' + code + '</div><p class="note" style="margin-top:16px">Whoever scans the code can see your applications and send the ones that wait, so show it to nobody else. What travels between the two is encrypted on each end. Shutting a phone out makes a new code.</p>') + "</div>");
  }
  async function phoneCode(again) {
    const r = await post("/api/phone", { fresh: again }), got = await r.json().catch(() => ({}));
    code = r.ok ? '<div class="code">' + got.svg + '</div><details><summary>Cannot scan? Paste this text in the app instead</summary><p style="word-break:break-all;font-family:monospace;font-size:13px">' + esc(got.code) + "</p></details>" : '<p class="warn">' + esc(got.error || "The code could not be made.") + "</p>";
    if (again) phone = await (await fetch("/api/phone")).json();
    renderPhone();
  }

  // ---- the page ----
  function renderNav() {
    const n = letters().length, run = live && auto && auto.running;
    set($("#brand"), letter + "<span>Job Search</span>");
    set($("#nav"), SCREENS.map(([k, l]) => '<button data-screen="' + k + '"' + (k === screen ? ' class="on" aria-current="page"' : "") + ">" + l + (k === "needs" && n ? " <b>" + n + "</b>" : "") + "</button>").join(""));
    for (const [k] of SCREENS) $("#s-" + k).classList.toggle("on", k === screen);
    document.title = (n ? "(" + n + ") " : "") + "Job Search" + (run ? ", working" : "");
  }
  const go = (to) => { screen = to; most = 100; renderNav(); renderStamps(); renderApps(); scrollTo(0, 0); };
  const render = () => { renderDesk(); renderStamps(); renderApps(); renderAuto(); renderPhone(); renderNav(); };

  /** An application the person sends: the stamp comes down when it is out, and not before. */
  async function sendOne(b) {
    const id = b.dataset.oscarSend, c = b.closest(".card"), say = c.querySelector(".say"), o = needs.oscar.find((x) => x.id === id);
    const all = c.querySelectorAll("button"); for (const x of all) x.disabled = true;
    say.textContent = "Sending. Your documents are uploaded first, so this takes a minute or two.";
    busy++;
    let r = null, got = {};
    try { r = await post("/api/oscar/send", { id }); got = await r.json().catch(() => ({})); } catch { got = { error: "The answer got lost. Look on OSCARplus before you send it again." }; } finally { busy--; }
    if (!r || !r.ok) { say.textContent = got.error || "It could not be sent."; for (const x of all) x.disabled = false; return; }
    say.textContent = got.say;
    const out = /^Sent/.test(got.say);
    toast(o.company + ": " + got.say, !out, !out);
    if (out) { press(c.querySelector(".spot"), o.company, { fit: o.score }); c.classList.add("thud"); keep.set("seenStamps", [...(keep.get("seenStamps") || []), id]); busy++; await new Promise((f) => setTimeout(f, 1700)); busy--; }
    await load();
  }

  document.addEventListener("click", async (e) => {
    const t = e.target, by = (a) => t.closest("[data-" + a + "]");
    let b;
    if ((b = by("screen"))) return go(b.dataset.screen);
    if ((b = by("go"))) return go(b.dataset.go);
    if ((b = by("letter"))) return show(b.dataset.letter, true);
    if (t.closest("#pack")) { openPack(); return render(); }
    if (by("shut") || t === $("#box")) return $("#box").close();
    if ((b = by("stamp"))) return openStamp(data.rows.find((r) => r.job_id === b.dataset.stamp));
    if ((b = by("list"))) { tab = b.dataset.list; sortKey = b.dataset.by || "applied_on"; sortDir = -1; return go("apps"); }
    if ((b = by("tab"))) { tab = b.dataset.tab; most = 100; return renderApps(); }
    if (by("more") || t.id === "more") { most += 200; renderStamps(); return renderApps(); }
    if ((b = by("sort"))) { if (sortKey === b.dataset.sort) sortDir = -sortDir; else { sortKey = b.dataset.sort; sortDir = 1; } return renderApps(); }
    if ((b = by("part"))) { part = Number(b.dataset.part); marks(); return scrollTo({ top: 0, behavior: "smooth" }); }
    if ((b = by("add"))) { const p = prof.parts[Number(b.dataset.add)], x = {}; for (const f of p.boxes) if (!f.optional) x[f.path] = f.type === "lines" ? [] : f.type === "yes" ? false : ""; prof.profile[p.each] = [...(prof.profile[p.each] || []), x]; dirty = true; return renderProfile(); }
    if ((b = by("drop"))) { const [n, i] = b.dataset.drop.split(".").map(Number); prof.profile[prof.parts[n].each].splice(i, 1); dirty = true; return renderProfile(); }
    if (t.id === "profileSave") {
      const res = await post("/api/profile", { version: prof.version, profile: wholeProfile() }).catch(() => null), got = res ? await res.json().catch(() => ({})) : {};
      if (res?.ok) { dirty = false; await load(); toast("Profile saved"); return; }
      return marks({ bad: true, text: got.error || "Not saved. Job Search is not running." });
    }
    if ((b = by("show"))) { const r = await post("/api/show", { id: b.dataset.show }), ok = r.ok && (await r.json()).ok; b.textContent = ok ? "It is in front now" : "Its window is closed"; return; }
    if ((b = by("oscar-open"))) {
      const say = b.closest(".card").querySelector(".say");
      b.disabled = true; say.textContent = "Opening in the tool\u2019s Chrome window."; busy++;
      const r = await post("/api/oscar/open", { id: b.dataset.oscarOpen }).catch(() => null), got = r ? await r.json().catch(() => ({})) : {};
      busy--; b.disabled = false;
      say.textContent = r?.ok && got.ok ? "It is open in the tool\u2019s Chrome window. Press Apply there and attach the documents." : got.error || "It could not be opened. It may have closed.";
      return;
    }
    if ((b = by("oscar-send"))) return sendOne(b);
    if ((b = by("oscar-sent"))) return act("/api/status", { id: b.dataset.oscarSent, status: "applied", was: "needs_review" }, "Noted as sent");
    if ((b = by("oscar-pass"))) return act("/api/oscar/pass", { id: b.dataset.oscarPass }, "Off your desk");
    if ((b = by("set"))) return act("/api/status", { id: b.dataset.set, status: b.dataset.to, was: "submission_unknown" }, b.dataset.to === "applied" ? "Good. It counts as sent" : "Back in line for the next run");
    if ((b = by("answer"))) {
      const c = b.closest(".card"), job = needs.questions.find((j) => j.id === b.dataset.answer);
      const answers = [...c.querySelectorAll("[data-q]")].map((el) => ({ question: job.items[Number(el.dataset.q)].question, answer: el.value.trim(), remember: !!c.querySelector('[data-keep="' + el.dataset.q + '"]')?.checked })).filter((a) => a.answer);
      if (!answers.length) { c.querySelector(".say").textContent = "Type an answer first."; return c.querySelector("[data-q]").focus(); }
      return act("/api/answer", { id: job.id, answers }, job.company + " goes out with the next run");
    }
    if ((b = by("mail-ok"))) { const c = b.closest(".card"), jobId = c.querySelector("[data-mjob]").value; if (!jobId) return c.querySelector("[data-mjob]").focus(); return act("/api/mail", { id: b.dataset.mailOk, jobId, kind: c.querySelector("[data-mkind]").value }, "On the record"); }
    if ((b = by("mail-no"))) return act("/api/mail", { id: b.dataset.mailNo }, "Off your desk");
    if (t.id === "pSave") {
      const on = (n) => [...document.querySelectorAll('[name="' + n + '"]:checked')].map((x) => x.value);
      const body = { target: Number($("#pTarget").value), jevBudgetUsd: Number($("#pBudget").value), minScore: Number(Number($("#pScore").value).toFixed(4)), where: on("where"), levels: on("levels"), boards: on("boards"), excludeEmployers: $("#pExclude").value.split(",").map((x) => x.trim()).filter(Boolean), documents: { tailor: $("#pTailor").checked, cover: $("#pCover").checked }, oscar: $("#pOscar").checked };
      const was = rules; rules = false;
      if (!(await act("/api/policy", body, "Rules saved"))) rules = was;
      return;
    }
    if (t.id === "phoneShow") return phoneCode(false);
    if (t.id === "phoneFresh") return phoneCode(true);
    if (t.id === "autoStop") return act("/api/stop", {}, "It stops after this application");
  });
  document.addEventListener("change", async (e) => {
    const t = e.target;
    if (t.closest("#rules")) rules = true;
    if (t.id === "autoOn" || ((t.id === "autoAt" || t.id === "autoEvery") && $("#autoOn").checked)) { const on = $("#autoOn").checked; if (!(await act("/api/schedule", on ? { on, at: $("#autoAt").value, every: Number($("#autoEvery").value) || null } : { on }, on ? "The daily run is on" : "Future runs are paused")) && t.id === "autoOn") t.checked = !on; return; }
    if (t.matches("select[data-id]")) { if (!(await act("/api/status", { id: t.dataset.id, status: t.value, was: t.dataset.was }, "Saved"))) { $("#table tbody").drawn = ""; renderApps(); } return; }
    if (t.matches("textarea[data-notes]")) return void act("/api/status", { id: t.dataset.notes, notes: t.value }, "Note saved");
    const kind = t.id === "resumeFile" ? "resume" : t.id === "transcriptFile" ? "transcript" : "";
    if (!kind || !t.files[0]) return;
    const res = await fetch("/api/" + kind, { method: "POST", headers: { "content-type": "application/pdf", "x-jev-token": START.token }, body: t.files[0] }).catch(() => null), got = res ? await res.json().catch(() => ({})) : {};
    // Saving the PDF can change the profile file. The page takes the new mark only if nobody else changed it, and keeps what is typed.
    if (res?.ok) { if (got.was === prof.version) prof.version = got.version; if (kind === "resume") prof.resume = true; marks(); }
    $("#saved-" + kind).className = res?.ok ? "good" : "warn";
    $("#saved-" + kind).textContent = res?.ok ? "Saved" : got.error || "Not saved";
  });
  document.addEventListener("input", (e) => {
    const t = e.target;
    if (t.id === "q") { q = t.value; most = 100; return renderApps(); }
    if (t.closest("#rules")) { rules = true; if (t.id === "pTarget") $("#pTargetN").textContent = t.value; if (t.id === "pScore") $("#pScoreN").textContent = Math.round(t.value * 100); }
    if (t.dataset.path) { const b = boxFor(t.dataset.path); if (b) { put(prof.profile, t.dataset.path, given(b, t.value)); dirty = true; marks(); } }
  });
  document.addEventListener("keydown", (e) => {
    if (screen !== "needs" || $("#box").open || e.target.closest("input, select, textarea, details") || !["ArrowDown", "ArrowUp"].includes(e.key) || (!e.target.closest(".tray") && e.target !== document.body)) return;
    const l = [...document.querySelectorAll("#s-needs [data-letter]")], i = l.findIndex((b) => b.dataset.letter === open) + (e.key === "ArrowDown" ? 1 : -1);
    if (l[i]) { e.preventDefault(); show(l[i].dataset.letter, true); l[i].focus(); }
  });
  addEventListener("beforeunload", (e) => { if (dirty || busy) e.preventDefault(); });

  async function load() {
    const get = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(u); return r.json(); };
    if (!live) { data = JSON.parse(embedded.textContent); return render(); }
    const first = !data;
    let got;
    try {
      got = await Promise.all(["data", "needs", "automation", "phone", ...(dirty ? [] : ["profile"])].map((x) => get("/api/" + x)));
    } catch {
      $("#away").hidden = false;
      $("#away").textContent = "Job Search is not running. Open it from your desktop and this page wakes up by itself.";
      return;
    }
    $("#away").hidden = true;
    [data, needs, auto, phone] = got;
    // What is typed and not saved stays: a change made on another screen must not wipe it.
    if (!dirty && got[4] && JSON.stringify(got[4]) !== JSON.stringify(prof)) { prof = got[4]; renderProfile(); if (first && !prof.exists) screen = "profile"; }
    render();
  }
  // The page keeps itself up to date, but never under someone's hands.
  const typing = () => document.activeElement?.matches("main :is(input, select, textarea)");
  const look = () => { if (!document.hidden && !busy && !typing() && !$("#box").open) void load(); };
  if (live) { setInterval(look, 20000); document.addEventListener("visibilitychange", look); }
  void load();
})();
