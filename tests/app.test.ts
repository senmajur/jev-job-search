/** The app window and its launcher. */
import { describe, expect, it } from "vitest";
import { launcher, windowArgs } from "../src/report/app.js";

describe("the dashboard as an app", () => {
  it("opens one window of its own on this machine's page", () => {
    const args = windowArgs("http://127.0.0.1:4545");
    expect(args[0]).toBe("--app=http://127.0.0.1:4545");
    expect(args.join(" ")).toMatch(/--user-data-dir=.*app-window/);
  });

  it("starts with no console, whatever the folder is called", () => {
    const text = launcher("C:\\Program Files\\nodejs\\node.exe", "C:\\My Files\\jev");
    expect(text).toContain('shell.Run """C:\\Program Files\\nodejs\\node.exe"" ""C:\\My Files\\jev\\bin\\jev.js"" app", 0, False');
    expect(launcher("n", "r", " --background")).toContain('app --background", 0, False');
  });
});
