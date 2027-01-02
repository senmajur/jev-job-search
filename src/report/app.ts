/**
 * The dashboard as an app: its own window with its own icon and no terminal. The window is the
 * installed Chrome in app mode, so nothing new is installed. The server starts quietly when the person
 * signs in to Windows and stays up after the window closes, for the window and the browser extension.
 */
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { BROWSER, childEnv, PATHS, REPORT } from "../config.js";
import { powershellArgs, powershellPath } from "../util/platform.js";
import { writeAtomic } from "../util/store.js";
import { keepSearching } from "./keepSearching.js";
import { startReportServer } from "./server.js";

export const windowArgs = (url: string): string[] => [`--app=${url}`, `--user-data-dir=${REPORT.appProfileDir}`, "--no-first-run", "--no-default-browser-check", "--disable-background-mode", "--window-size=1100,850"];

/** True when what already holds the port is this dashboard. */
const isOurs = (url: string) => fetch(url).then(async (r) => (await r.text()).includes("<title>jev-job-search</title>"), () => false);

/** Starts the dashboard server on its port, or finds it already there. It runs until this process ends. */
export async function serve(port: number = REPORT.port): Promise<string> {
  const url = `http://127.0.0.1:${port}`;
  try {
    await startReportServer(port);
    // Only the process that serves searches, so a second window never starts a second search.
    keepSearching();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EADDRINUSE" || !(await isOurs(url))) throw err;
  }
  return url;
}

export async function openApp(port: number = REPORT.port): Promise<void> {
  const url = await serve(port);
  mkdirSync(REPORT.appProfileDir, { recursive: true });
  await new Promise<void>((resolve, reject) => {
    const child = spawn(BROWSER.chromePath, windowArgs(url), { stdio: "ignore", detached: true, env: childEnv(), windowsHide: false });
    child.on("error", reject);
    child.on("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

/** A VBScript string: a quote is doubled. */
const vbs = (s: string) => `"${s.replace(/"/g, '""')}"`;

/** The few lines that start the app with no console window. Paths are this computer's own. */
export const launcher = (node: string, root: string, more = ""): string =>
  ['Set shell = CreateObject("WScript.Shell")', `shell.CurrentDirectory = ${vbs(root)}`, `shell.Run ${vbs(`"${node}" "${path.win32.join(root, "bin", "jev.js")}" app${more}`)}, 0, False`, ""].join("\r\n");

// The paths are read from the environment by a fixed script, never joined into it.
const SHORTCUTS = [
  "$shell = New-Object -ComObject WScript.Shell",
  "function Link($folder, $launcher) {",
  "  $link = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath($folder)) ($env:JEV_APP_NAME + '.lnk')))",
  "  $link.TargetPath = Join-Path $env:SystemRoot 'System32\\wscript.exe'",
  "  $link.Arguments = '\"' + $launcher + '\"'",
  "  $link.IconLocation = $env:JEV_APP_ICON",
  "  $link.Save()",
  "}",
  "Link 'Desktop' $env:JEV_APP_LAUNCHER",
  "Link 'Programs' $env:JEV_APP_LAUNCHER",
  "Link 'Startup' $env:JEV_APP_BACKGROUND",
].join("\n");

/** Puts the app on the Desktop and in the Start menu, and starts its server at each sign-in. Windows only. */
export async function installShortcuts(root: string = PATHS.root): Promise<void> {
  if (process.platform !== "win32") throw new Error("shortcuts are made on Windows only. Elsewhere, run: npx jev app");
  const write = (name: string, more: string) => {
    const file = path.join(root, "data", "runs", name);
    mkdirSync(path.dirname(file), { recursive: true });
    // UTF-16 with its mark, which wscript reads whatever letters a folder's name has.
    writeAtomic(file, Buffer.from("\ufeff" + launcher(process.execPath, root, more), "utf16le"));
    return file;
  };
  const env = { JEV_APP_NAME: REPORT.appName, JEV_APP_LAUNCHER: write("app.vbs", ""), JEV_APP_BACKGROUND: write("app-background.vbs", " --background"), JEV_APP_ICON: REPORT.appIcon };
  await new Promise<void>((resolve, reject) => {
    const child = spawn(powershellPath(), powershellArgs(SHORTCUTS), { stdio: "ignore", windowsHide: true, env: childEnv(env) });
    child.on("error", reject);
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error("Windows did not make the shortcuts"))));
  });
}
