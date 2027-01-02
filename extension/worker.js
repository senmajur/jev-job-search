// Starts the tool's work on a tab, and lends the tool that tab while it works: the tool's browser
// commands are passed to the tab, and the tab's answers are passed back. Nothing is decided here.
import { ask, jobOfTab, keepJob } from "./tool.js";

// The only things the tool does to a page. Anything else is refused.
const ALLOWED = new Set(["Page.enable", "Runtime.enable", "DOM.enable", "Network.enable", "Emulation.setFocusEmulationEnabled", "Runtime.evaluate", "Runtime.callFunctionOn", "Page.getFrameTree", "Page.navigate", "Page.bringToFront", "Input.dispatchMouseEvent", "Input.insertText", "Input.dispatchKeyEvent", "DOM.setFileInputFiles"]);
// What the tool listens to, cut down to what it reads: no headers, no bodies.
const EVENTS = {
  "Page.frameNavigated": (p) => ({ frame: { id: p.frame.id, parentId: p.frame.parentId, url: p.frame.url } }),
  "Network.requestWillBeSent": (p) => ({ requestId: p.requestId, documentURL: p.documentURL, request: { url: p.request.url, method: p.request.method } }),
  "Network.responseReceived": (p) => ({ requestId: p.requestId, response: { status: p.response.status } }),
  "Network.loadingFinished": (p) => ({ requestId: p.requestId }),
  "Network.loadingFailed": (p) => ({ requestId: p.requestId }),
};

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

const badge = (tabId, text, color) => {
  chrome.action.setBadgeText({ tabId, text }).catch(() => undefined);
  if (color) chrome.action.setBadgeBackgroundColor({ tabId, color }).catch(() => undefined);
};

let lent = null;

async function lend(tabId, key) {
  const target = { tabId };
  const out = [];
  let sending = null;
  // Answers and events leave in the order they came, one batch at a time.
  const flush = () => {
    sending ||= (async () => {
      while (out.length) await ask("reply", { key, messages: out.splice(0, 500) });
    })().catch(() => undefined).finally(() => {
      sending = null;
    });
    return sending;
  };
  const say = (m) => {
    out.push(m);
    void flush();
  };
  lent = { tabId, say };
  try {
    await chrome.debugger.attach(target, "1.3");
  } catch (err) {
    say({ closed: `Chrome did not let the tool use this tab (${err.message})`.slice(0, 200) });
    await flush();
    lent = null;
    return;
  }
  try {
    for (;;) {
      const { commands, done } = await ask("next", { key });
      for (const c of commands) {
        if (!ALLOWED.has(c.method)) {
          say({ id: c.id, error: { message: "not allowed" } });
          continue;
        }
        chrome.debugger.sendCommand(target, c.method, c.params).then(
          (result) => say({ id: c.id, result: result || {} }),
          (err) => say({ id: c.id, error: { message: String(err.message || err).slice(0, 500) } }),
        );
      }
      if (done) break;
    }
  } finally {
    lent = null;
    await chrome.debugger.detach(target).catch(() => undefined);
  }
}

chrome.debugger.onEvent.addListener((source, method, params) => {
  // A frame of its own process reports under a session. Only the tab's own page counts, as in the tool's window.
  if (lent && source.tabId === lent.tabId && !source.sessionId && EVENTS[method]) lent.say({ method, params: EVENTS[method](params) });
});
chrome.debugger.onDetach.addListener((source, reason) => {
  if (lent && source.tabId === lent.tabId) lent.say({ closed: reason === "canceled_by_user" ? "you pressed Cancel" : "the tab was closed" });
});

async function start(tabId, action) {
  const tab = await chrome.tabs.get(tabId);
  if (!/^https?:/.test(tab.url || "")) throw new Error("Open a job posting first.");
  let page;
  try {
    page = (await chrome.scripting.executeScript({ target: { tabId }, files: ["readPosting.js"] }))[0].result;
  } catch {
    throw new Error("Chrome does not let extensions read this page.");
  }
  const { key, lend: wanted } = await ask("start", { action, url: tab.url, before: await jobOfTab(tabId), page });
  badge(tabId, "…", "#2563eb");
  void (async () => {
    if (wanted) await lend(tabId, key).catch(() => undefined);
    for (;;) {
      const { work } = await ask("state", { url: tab.url, before: null });
      if (!work || work.key !== key) return;
      if (work.jobId) await keepJob(tabId, work.jobId);
      if (work.done) return badge(tabId, work.ok ? "✓" : "!", work.ok ? "#16a34a" : "#d97706");
      await new Promise((r) => setTimeout(r, 700));
    }
  })().catch(() => badge(tabId, "!", "#d97706"));
  return { ok: true };
}

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  // Only the extension's own panel asks for work.
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL("panel.html")) || m?.do !== "start") return;
  start(m.tabId, m.action).then(reply, (err) => reply({ error: err.message }));
  return true;
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command !== "apply" || !tab?.id) return;
  // The panel opens first: Chrome allows it only straight from the key press.
  chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => undefined);
  start(tab.id, "apply").catch(async (err) => {
    badge(tab.id, "!", "#d97706");
    await chrome.storage.session.set({ said: { tabId: tab.id, text: err.message } });
  });
});

chrome.tabs.onRemoved.addListener((tabId) => void chrome.storage.session.remove(`tab${tabId}`));
