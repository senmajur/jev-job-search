/**
 * The app's test build on a running Android emulator, against the made-up laptop of phoneDemo.ts:
 * it is paired, shows what needs the person, opens a document, sends one on a tap, and tells of
 * something new while closed. Run by .github/workflows/android.yml; needs `adb` on the path.
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const APP = "dev.jobsearch.phone", OUT = "android/shots", PORT = 9333;
mkdirSync(OUT, { recursive: true });
/** What the page says, for the log of a run that failed. */
let onPage: () => Promise<string> = async () => "";
const adb = (...a: string[]) => {
  const r = spawnSync("adb", a, { maxBuffer: 64_000_000, timeout: 60_000 });
  if (r.status !== 0) throw new Error(`adb ${a.join(" ")}: ${r.stderr.toString()}${r.stdout.toString().slice(0, 500)}`);
  return r.stdout;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const shot = (name: string) => {
  writeFileSync(`${OUT}/${name}.png`, adb("exec-out", "screencap", "-p"));
  console.log(`${new Date().toISOString().slice(11, 19)} ${name}`);
};
async function until<T>(what: string, look: () => Promise<T> | T, ms = 90_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(1000)) {
    const v = await Promise.resolve().then(look).catch(() => null);
    if (v) return v as NonNullable<T>;
  }
  shot("failed");
  console.log(await onPage().catch(String));
  console.log(adb("logcat", "-d", "-t", "400").toString().split("\n").filter((l) => /jobsearch|AndroidRuntime|chromium|System\.err/.test(l)).slice(-60).join("\n"));
  throw new Error(`waited in vain for: ${what}`);
}

const demo = spawn(process.execPath, ["--import", "tsx", "tests/helpers/phoneDemo.ts"], { stdio: ["ignore", "pipe", "inherit"] });
let code = "";
demo.stdout.on("data", (d: Buffer) => (code += d.toString()));
try {
  await until("the made-up laptop", () => code.includes("\n"));
  adb("install", "-r", "android/app/build/outputs/apk/debug/app-debug.apk");
  adb("shell", "pm", "grant", APP, "android.permission.POST_NOTIFICATIONS");
  adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`);
  const pid = await until("the app", () => spawnSync("adb", ["shell", "pidof", APP]).stdout.toString().trim());
  adb("forward", `tcp:${PORT}`, `localabstract:webview_devtools_remote_${pid}`);
  const target = await until("its page", async () => ((await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()) as { webSocketDebuggerUrl: string; url: string }[]).find((t) => t.url.startsWith("https://app.")));
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, no) => ((ws.onopen = r), (ws.onerror = no)));
  let n = 0;
  const run = <T>(expression: string) =>
    new Promise<T>((done, no) => {
      const id = ++n;
      const hear = (e: MessageEvent) => {
        const m = JSON.parse(String(e.data)) as { id?: number; result?: { result?: { value: T }; exceptionDetails?: unknown } };
        if (m.id !== id) return;
        ws.removeEventListener("message", hear);
        if (m.result?.exceptionDetails) no(new Error(JSON.stringify(m.result.exceptionDetails)));
        else done(m.result?.result?.value as T);
      };
      ws.addEventListener("message", hear);
      ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, returnByValue: true, awaitPromise: true } }));
    });
  onPage = () => run<string>(`document.body.innerText.slice(0, 1500) + " | " + Phone.have().slice(0, 600)`);
  const says = (text: string) => until(text, () => run<boolean>(`document.body.innerText.includes(${JSON.stringify(text)})`));

  await sleep(1500);
  shot("1-connect");
  await run(`document.querySelector("#code").value = "nonsense"; document.querySelector("#paste").click()`);
  await until("a wrong code is refused", () => run<boolean>(`document.querySelector("#say").textContent.includes("not the code")`));
  // A phone that has just started may have no network yet. The app then says so, and the person tries again.
  for (let i = 0; i < 5 && (await run<boolean>(`!JSON.parse(Phone.have()).paired`)); i++) {
    await run(`document.querySelector("#code").value = ${JSON.stringify(code.trim())}; document.querySelector("#say").textContent = ""; document.querySelector("#paste").click()`);
    const said = await until("an answer to the code", () => run<string>(`JSON.parse(Phone.have()).paired ? "paired" : document.querySelector("#say").textContent`));
    console.log(`pairing: ${said}`);
    if (said !== "paired" && !said.startsWith("No connection")) throw new Error(`the code was refused: ${said}`);
    if (said !== "paired") await sleep(5000);
  }
  await says("Umbrella");
  await sleep(1000);
  shot("2-needs");
  await run(`document.querySelector("[data-paper=resume]").click()`);
  await until("the resume is drawn", () => run<boolean>(`(document.querySelector(".pages img") || {}).naturalWidth > 1000`));
  await sleep(1000);
  shot("3-resume");
  await run(`document.querySelector("#close").click(); document.querySelector("[data-do=send]").click()`);
  await says("On its way");
  shot("4-tapped");
  // The letter leaves the desk. The name alone may stay: the strip of new stamps shows the company just sent to.
  await until("it was sent", () => run<boolean>(`![...document.querySelectorAll("#main [data-id]")].some((e) => e.innerText.includes("Umbrella"))`));
  await run(`document.querySelector("[data-screen=sent]").click()`);
  await says("Umbrella");
  await sleep(500);
  shot("5-sent");
  // The widget: the app asks the home screen to add it, the person agrees, and it shows what waits.
  await run(`document.querySelector("[data-screen=more]").click(); document.querySelector("#widget").click()`);
  const seen = () => adb("exec-out", "uiautomator", "dump", "/dev/tty").toString();
  const tapOn = async (what: string, words: RegExp) => {
    const at = await until(what, () => [...seen().matchAll(/<node[^>]*?(?: text="([^"]*)")[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)].find((m) => words.test(m[1]!)), 40_000);
    adb("shell", "input", "tap", String((Number(at[2]) + Number(at[4])) / 2 | 0), String((Number(at[3]) + Number(at[5])) / 2 | 0));
  };
  await tapOn("the home screen's own question", /^add( to home screen| automatically)?$/i);
  await sleep(2000);
  adb("shell", "input", "keyevent", "KEYCODE_HOME");
  await until("the widget on the home screen", () => /\d things need you/.test(seen()) && seen().includes("Initech: due"), 40_000);
  shot("6-widget");
  await tapOn("the widget's last line", /\d+ sent, /);
  await until("the widget opened the sent list", () => run<boolean>(`document.querySelector("nav .on").innerText === "Stamps"`), 20_000);
  await run(`document.querySelector("[data-screen=needs]").click(); document.querySelector("[data-do=pass]").click()`);
  await until("the tap left", () => run<boolean>(`document.querySelector("#main").innerText.includes("Undo")`));
  adb("shell", "input", "keyevent", "KEYCODE_HOME");
  await sleep(15_000);
  adb("shell", "cmd", "jobscheduler", "run", "-f", APP, "1");
  await until("a notification", () => adb("shell", "dumpsys", "notification", "--noredact").toString().includes("Cyberdyne is ready to send"), 30_000);
  await until("the widget has it too", () => seen().includes("Cyberdyne: due"), 20_000);
  adb("shell", "cmd", "statusbar", "expand-notifications");
  await sleep(1500);
  shot("7-notification");
  console.log("The app works on the emulator.");
  ws.close();
} finally {
  demo.kill();
}
process.exit(0);
