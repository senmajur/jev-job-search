/**
 * The drawing every screen shares: a stamp for each application sent, and the few small pictures
 * around it. Used by the dashboard, the phone app and the Chrome panel, which get a copy of this
 * file (src/look/copy.ts). It reads nothing and sends nothing. Words from outside go through esc.
 */
globalThis.Look = (() => {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const hash = (s) => { let h = 2166136261; for (const c of String(s).toLowerCase().trim()) h = Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0; h ^= h >>> 15; return Math.imul(h, 2246822519) >>> 0; };
  // ground, far shape, near shape, light
  const INKS = [
    ["#ffc93c", "#f2711c", "#b3261e", "#fff3d1"], ["#8fd3f4", "#2f80c8", "#123a6d", "#ffffff"], ["#f7a9b8", "#d6336c", "#6a1139", "#fff0f3"], ["#bfe3b4", "#3f9b55", "#14532d", "#fbffe8"],
    ["#1f3b73", "#4f7bd9", "#f2b134", "#fdf3d7"], ["#ff8c61", "#c8402f", "#4a1525", "#ffe2c9"], ["#c9b6f2", "#7350c4", "#2e1a66", "#fff6d6"], ["#0f5e63", "#37a69b", "#f4d35e", "#eefaf3"],
  ];
  // Each picture is drawn on 100 by 100, far things first.
  const PICTURES = [
    (a, b, c, d) => `<circle cx="64" cy="40" r="21" fill="${d}"/><path d="M0 62q12-7 25 0t25 0 25 0 25 0V100H0z" fill="${b}"/><path d="M0 78q12-7 25 0t25 0 25 0 25 0V100H0z" fill="${c}"/>`,
    (a, b, c, d) => `<circle cx="24" cy="24" r="10" fill="${d}"/><path d="M-5 88 34 30 74 88z" fill="${b}"/><path d="M25 43 34 30l9 13-5 4-5-4-4 4z" fill="${d}"/><path d="M30 100 70 46l45 54z" fill="${c}"/><path d="M61 58 70 46l10 12-6 4-5-5-4 4z" fill="${d}"/>`,
    (a, b, c, d) => `<path d="M0 30h34v70H0zM66 22h34v78H66z" fill="${c}"/><path d="M34 30h32v56H34z" fill="${b}"/><path d="M39 30h4v56h-4zM49 30h5v56h-5zM60 30h3v56h-3z" fill="${d}"/><ellipse cx="50" cy="90" rx="40" ry="11" fill="${d}"/><ellipse cx="50" cy="95" rx="34" ry="8" fill="${b}"/>`,
    (a, b, c, d) => `<circle cx="76" cy="22" r="9" fill="${d}"/><path d="M0 74h100v26H0z" fill="${b}"/><path d="M22 20h6v62h-6zM72 20h6v62h-6z" fill="${c}"/><path d="M0 50Q14 46 25 21 50 76 75 21 86 46 100 50" fill="none" stroke="${c}" stroke-width="3"/><path d="M0 62h100v7H0z" fill="${c}"/><path d="M38 47v16M50 51v12M62 47v16" stroke="${c}" stroke-width="2"/>`,
    (a, b, c, d) => `<path d="M50 29 104 8v34z" fill="${d}"/><path d="M0 84q50-16 100 0v16H0z" fill="${c}"/><path d="M39 88 44 38h13l5 50z" fill="${d}"/><path d="M42.4 54h16.2l1 11H41.3zM40.2 76h20.6l1 10H39.2z" fill="${b}"/><path d="M42 24h17v14H42z" fill="${c}"/><path d="M39 25 50.5 14 62 25z" fill="${b}"/>`,
    (a, b, c, d) => `<circle cx="20" cy="26" r="2" fill="${d}"/><circle cx="82" cy="44" r="2.5" fill="${d}"/><circle cx="74" cy="16" r="1.8" fill="${d}"/><g transform="rotate(28 50 50)"><path d="M43 76h14l-7 20z" fill="${d}"/><path d="M34 62 24 80l14-4zM66 62l10 18-14-4z" fill="${c}"/><path d="M50 8q18 20 14 68H36Q32 28 50 8z" fill="${b}"/><path d="M50 8q18 20 14 68H50z" fill="${c}" opacity=".35"/><circle cx="50" cy="40" r="8" fill="${d}"/></g>`,
    (a, b, c, d) => `<circle cx="22" cy="24" r="11" fill="${d}"/><path d="M52 12v56H20Q46 46 52 12z" fill="${d}"/><path d="M56 22v46h26Q74 40 56 22z" fill="${b}"/><path d="M12 72h76l-12 15H24z" fill="${c}"/><path d="M0 86q12-6 25 0t25 0 25 0 25 0v14H0z" fill="${b}"/>`,
    (a, b, c, d) => `<path d="M8 44h20v56H8zM72 36h20v64H72z" fill="${b}"/><path d="M30 20h22v80H30zM54 54h22v46H54z" fill="${c}"/><path d="M35 28h4v5h-4zM43 28h4v5h-4zM35 40h4v5h-4zM43 40h4v5h-4zM35 52h4v5h-4zM43 64h4v5h-4zM59 62h4v5h-4zM67 62h4v5h-4zM59 74h4v5h-4zM13 54h4v5h-4zM80 46h4v5h-4z" fill="${d}"/>`,
    (a, b, c, d) => `<path d="M0 84q30-14 56-3t44-4v23H0z" fill="${c}"/><path d="M50 8c20 0 30 15 30 29S62 62 57 68H43C38 62 20 51 20 37S30 8 50 8z" fill="${b}"/><path d="M50 8c9 0 13 15 13 29S57 62 54 68h-8c-3-6-9-17-9-31S41 8 50 8z" fill="${d}"/><path d="M44 68l2 7h8l2-7" fill="none" stroke="${c}" stroke-width="1.5"/><path d="M44 75h12v9H44z" fill="${c}"/>`,
    (a, b, c, d) => `<circle cx="16" cy="18" r="2" fill="${d}"/><circle cx="84" cy="76" r="2.5" fill="${d}"/><circle cx="82" cy="20" r="1.8" fill="${d}"/><circle cx="50" cy="52" r="25" fill="${b}"/><path d="M28 41q22 9 45 0 3 6 2 12-25 9-50 1 0-7 3-13z" fill="${c}"/><ellipse cx="50" cy="52" rx="43" ry="10" transform="rotate(-20 50 52)" fill="none" stroke="${d}" stroke-width="4" stroke-dasharray="122 52" stroke-dashoffset="-2"/>`,
    (a, b, c, d) => `<path d="M0 82h100v18H0z" fill="${c}"/><path d="M22 46h48v20q0 16-16 16H38q-16 0-16-16z" fill="${b}"/><path d="M70 51h7q9 0 9 9t-9 9h-7" fill="none" stroke="${b}" stroke-width="5"/><path d="M36 38q-7-8 0-15t0-13M52 38q-7-8 0-15t0-13" fill="none" stroke="${d}" stroke-width="4" stroke-linecap="round"/>`,
    (a, b, c, d) => `<circle cx="50" cy="106" r="40" fill="${c}"/><path d="M16 50Q28 20 60 30q10-14 24-10-4 6-3 14 2 32-31 32Q24 68 6 82q2-20 10-32z" fill="${b}"/><path d="M24 54q20 10 40-10-4 20-24 20-10 0-16-10z" fill="${c}"/><circle cx="71" cy="31" r="3" fill="${d}"/><path d="M84 20l12 5-13 6z" fill="${d}"/>`,
  ];
  /** The stamp's paper, with its bitten edge. */
  const EDGE = (() => {
    const w = 120, h = 146, r = 2.7, along = (n, len) => len / n;
    const px = along(12, w), py = along(15, h); let p = "M0 0";
    for (let i = 0; i < 12; i++) p += `H${(i * px + px / 2 - r).toFixed(1)}a${r} ${r} 0 0 0 ${2 * r} 0`; p += `H${w}`;
    for (let i = 0; i < 15; i++) p += `V${(i * py + py / 2 - r).toFixed(1)}a${r} ${r} 0 0 0 0 ${2 * r}`; p += `V${h}`;
    for (let i = 11; i >= 0; i--) p += `H${(i * px + px / 2 + r).toFixed(1)}a${r} ${r} 0 0 0 ${-2 * r} 0`; p += "H0";
    for (let i = 14; i >= 0; i--) p += `V${(i * py + py / 2 + r).toFixed(1)}a${r} ${r} 0 0 0 0 ${-2 * r}`;
    return p + "z";
  })();
  const REPLY = { confirmation: "RECEIVED", interview: "INTERVIEW", assessment: "TEST", offer: "OFFER", rejection: "SAID NO" };
  const words = (t, x, y, size, room, more = "") => { const s = t.length > 24 ? t.slice(0, 23) + "\u2026" : t; let wide = s.length * size * 0.45; if (wide > room) { const was = size; size = Math.max(size * 0.68, (size * room) / wide); wide *= size / was; } return `<text x="${x}" y="${y}" font-size="${size.toFixed(1)}"${wide > room + 1 ? ` textLength="${room}" lengthAdjust="spacingAndGlyphs"` : ""}${more}>${esc(s)}</text>`; };
  const mark = (t) => `<g transform="translate(76 36) rotate(-16)" fill="none" stroke="#14211c" stroke-width="2"><circle r="27" fill="#fff" fill-opacity=".82"/><circle r="22" stroke-width="1"/><path d="M-27-7H27M-27 8H27" /></g><g transform="translate(76 36) rotate(-16)" fill="#14211c" text-anchor="middle">${words(t, 0, 5, 13, 46)}</g>`;

  /** One stamp. The same company always gets the same picture. An interview or an offer turns its paper to gold. */
  function stamp(company, o = {}) {
    const h = hash(company), ink = INKS[h % INKS.length], draw = PICTURES[o.picture ?? (h >>> 5) % PICTURES.length];
    const gold = o.reply === "interview" || o.reply === "offer" || o.gold;
    const fit = o.fit != null && o.fit !== "" && Number.isFinite(Number(o.fit)) ? Math.round(Number(o.fit) * 100) : null;
    return `<svg class="stamp${gold ? " gold" : ""}" viewBox="0 0 120 146" role="img" aria-label="${esc(company)} stamp${REPLY[o.reply] ? ", " + esc(REPLY[o.reply].toLowerCase()) : ""}"><path d="${EDGE}" fill="${gold ? "#f0bd32" : "#fffdf7"}" stroke="#14211c" stroke-opacity=".28"/><rect x="9" y="9" width="102" height="104" fill="${ink[0]}"/><svg x="9" y="9" width="102" height="104" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice">${draw(...ink)}</svg>` +
      `<g fill="#14211c">${words(String(company), 10, 132, 17, fit == null ? 100 : 76)}${fit == null ? "" : `<text x="110" y="132" text-anchor="end" font-size="17">${fit}</text>`}</g>${REPLY[o.reply] ? mark(REPLY[o.reply]) : ""}${gold ? '<path class="shine" d="M-60 0h26L-74 146h-26z" fill="#fff" opacity=".45"/>' : ""}</svg>`;
  }
  /** The place a stamp will go. */
  const slot = (label = "") => `<svg class="stamp slot" viewBox="0 0 120 146" aria-hidden="true"><path d="${EDGE}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="5 4"/><g fill="currentColor" text-anchor="middle">${words(label, 60, 78, 15, 92)}</g></svg>`;
  const letter = '<svg class="letter" viewBox="0 0 44 30" aria-hidden="true"><path d="M1 1h42v28H1z" fill="#fffdf7" stroke="#9fb0a8"/><path d="M1 1l21 16L43 1" fill="none" stroke="#9fb0a8" stroke-width="1.5"/><path d="M34 19h6v7h-6z" fill="#d9261c"/></svg>';
  /** The belt: letters lie still until the tool is working, then they move. */
  const belt = (n, moving) => `<div class="belt${moving ? " moving" : ""}" aria-hidden="true"><div class="tread"></div><div class="ride">${Array.from({ length: Math.min(6, moving ? Math.max(3, n) : n) }, (_, i) => `<span style="--i:${i}">${letter}</span>`).join("")}</div></div>`;
  /** A stamp pressed down on something, for the moment an application goes out. */
  function press(el, company, o) {
    if (!el) return;
    el.innerHTML = stamp(company, o);
    el.classList.remove("press"); void el.offsetWidth; el.classList.add("press");
  }

  /** What can be collected besides the company stamps. Only what moves the search along counts, and sending more is not one of them past the first ten. */
  function specials(x) {
    return [
      x.profile == null ? null : ["Ready to post", "Fill in your whole profile", x.profile, 10],
      x.auto == null ? null : ["Night shift", "Turn on the daily run", x.auto, 9],
      ["First letter", "Your first application goes out", x.sent > 0, 6],
      ["Hometown", "Send one on OSCARplus", x.oscar > 0, 2],
      ["Ten out", "Ten applications sent", x.sent >= 10, 11],
      ["Far and wide", "Reach five job boards", x.boards >= 5, 8],
      x.clear == null ? null : ["Clear desk", "Deal with everything that needs you", x.clear, 0],
      ["Someone wrote back", "Get a first reply", x.replies > 0, 3],
      ["Interview", "Get asked to an interview", x.interviews > 0, 4],
      ["Offer", "Get an offer", x.offers > 0, 5],
    ].filter(Boolean).map(([name, how, got, picture]) => ({ name, how, got: !!got, picture }));
  }
  return { esc, stamp, slot, letter, belt, press, specials };
})();
