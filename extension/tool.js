// Talks to the tool on this computer. The address and the token are read from key.json, which the tool
// writes here each time it starts, so there is nothing to type in and nothing to pair.
export class NotRunning extends Error {}

export async function ask(name, body) {
  let res;
  try {
    const { port, token } = await (await fetch(chrome.runtime.getURL("key.json"), { cache: "no-store" })).json();
    res = await fetch(`http://127.0.0.1:${port}/api/ext/${name}`, { method: "POST", headers: { "content-type": "application/json", "x-jev-token": token }, body: JSON.stringify(body) });
  } catch {
    throw new NotRunning("The Job Search tool is not running.");
  }
  if (res.status === 403) throw new NotRunning("The Job Search tool was started again. Try once more.");
  if (/pdf/.test(res.headers.get("content-type") || "")) return res.blob();
  const got = await res.json();
  if (!res.ok) throw new Error(got.error || "That did not work.");
  return got;
}

export const dashboard = async () => {
  const { port } = await (await fetch(chrome.runtime.getURL("key.json"), { cache: "no-store" })).json();
  return `http://127.0.0.1:${port}/`;
};

// Which job each tab was last worked on for. A later page of a form has an address that does not say.
export const jobOfTab = async (tabId) => (await chrome.storage.session.get(`tab${tabId}`))[`tab${tabId}`] || null;
export const keepJob = (tabId, id) => chrome.storage.session.set({ [`tab${tabId}`]: id });
