/**
 * Searching while the app's server is up, so the list stays current with nothing scheduled. It only
 * reads: OSCARplus first, where the person has read it before and is still signed in, then every other
 * source. Nothing is filled or sent. Each step is the command a person would type, in its own process.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { childEnv, DISCOVER, PATHS } from "../config.js";
import { loadLastCheck, type LastCheck } from "../oscar/check.js";

/** What one round runs. OSCARplus is left out until it has been read once, and while it waits for a sign-in, so no window opens for nothing. */
export function searchSteps(profile: boolean, oscar: LastCheck | null): string[][] {
  if (!profile) return [];
  const signedIn = !!oscar && !oscar.problems.some((p) => p.kind === "signed_out");
  return [...(signedIn ? [["oscar", "check"]] : []), ["discover"]];
}

/** Runs one command to its end. A command that fails (a run already holds the browser, say) is left for the next round. */
const runCommand = (args: string[]): Promise<void> =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(PATHS.root, "bin", "jev.js"), ...args], { cwd: PATHS.root, stdio: "ignore", windowsHide: true, env: childEnv() });
    child.on("error", () => resolve());
    child.on("exit", () => resolve());
  });

export function keepSearching(run: (args: string[]) => Promise<void> = runCommand, when = DISCOVER.background): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout;
  const round = async () => {
    for (const args of searchSteps(existsSync(PATHS.profile), loadLastCheck())) await run(args);
    if (!stopped) timer = setTimeout(round, when.everyMs).unref();
  };
  timer = setTimeout(round, when.firstAfterMs).unref();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
