/**
 * Running `daily` every day at a set time, or every few hours from that time on, through the system's own scheduler, in the person's
 * account: a LaunchAgent on macOS, a systemd user timer on Linux, a task in Task Scheduler on
 * Windows. Nothing is installed until the person runs `schedule install`, and `schedule remove`
 * takes it away again. The computer has to be on and the person signed in at that time, because
 * the run drives a browser window.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { childEnv, DAILY, PATHS, ROOT } from "../config.js";

export const agentFile = (home = homedir()) => path.join(home, "Library", "LaunchAgents", `${DAILY.label}.plist`);

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** "09:00" as an hour and a minute. Null for anything that is not a time of day. */
export function timeOfDay(at: string): { hour: number; minute: number } | null {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(at.trim());
  return m ? { hour: Number(m[1]), minute: Number(m[2]) } : null;
}

/** Every time of day a schedule starts a run: the first, then every so many hours, none from DAILY.lastHour on. */
export function runTimes(first: { hour: number; minute: number }, every: number | null = null): { hour: number; minute: number }[] {
  const out = [first];
  if (every) for (let hour = first.hour + every; hour < DAILY.lastHour; hour += every) out.push({ hour, minute: first.minute });
  return out;
}
const clockOf = (t: { hour: number; minute: number }) => `${String(t.hour).padStart(2, "0")}:${String(t.minute).padStart(2, "0")}`;
/** What a schedule file says about how often it runs, so its status can be read back. */
const everyWords = (every: number | null | undefined) => (every ? `every ${every} hours` : "");

/** The LaunchAgent: run `jev daily` in the project folder at that time each day, with its output in the daily log. */
export function agentPlist(o: { node: string; root: string; hour: number; minute: number; searchPath: string; log: string; every?: number | null }): string {
  const str = (s: string) => `<string>${xml(s)}</string>`;
  const slot = (t: { hour: number; minute: number }) => `<dict><key>Hour</key><integer>${t.hour}</integer><key>Minute</key><integer>${t.minute}</integer></dict>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>${str(DAILY.label)}
  <key>ProgramArguments</key>
  <array>${str(o.node)}${str(path.posix.join(o.root, "bin", "jev.js"))}${str("daily")}</array>
  <key>WorkingDirectory</key>${str(o.root)}
  <key>StartCalendarInterval</key>
  ${o.every ? `<!-- ${everyWords(o.every)} -->\n  <array>${runTimes(o, o.every).map(slot).join("")}</array>` : slot(o)}
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key>${str(o.searchPath)}</dict>
  <key>StandardOutPath</key>${str(o.log)}
  <key>StandardErrorPath</key>${str(o.log)}
  <key>RunAtLoad</key><false/>
  <key>ProcessType</key><string>Interactive</string>
</dict>
</plist>
`;
}

/** The scheduler's own command, by its arguments: launchctl, systemctl or schtasks. Replaceable in a test. */
type Scheduler = (args: string[]) => { status: number | null };
const launchctl: Scheduler = (args) => spawnSync("/bin/launchctl", args, { encoding: "utf8", env: childEnv() });
const systemctl: Scheduler = (args) => spawnSync("systemctl", ["--user", ...args], { encoding: "utf8", env: childEnv() });
const schtasks: Scheduler = (args) => spawnSync("schtasks.exe", args, { encoding: "utf8", env: childEnv(), windowsHide: true });
const domain = () => `gui/${process.getuid?.() ?? 0}`;

/** The systemd timer's file. Its service sits next to it under the same name. */
export const timerFile = (home = homedir()) => path.join(process.env.XDG_CONFIG_HOME || path.join(home, ".config"), "systemd", "user", `${DAILY.systemdUnit}.timer`);
const serviceFileOf = (timer: string) => timer.replace(/\.timer$/, ".service");
/** The small command file Task Scheduler runs on Windows. It lives with the other run data. */
export const taskFile = () => path.join(PATHS.runs, "daily-task.cmd");

/** A value inside a systemd unit: `%` starts a specifier there, and a quoted word ends at a quote. */
const unitWord = (s: string) => `"${s.replace(/%/g, "%%").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** The systemd service and timer: run `jev daily` in the project folder at that time each day, with its output in the daily log. */
export function systemdUnits(o: { node: string; root: string; hour: number; minute: number; searchPath: string; log: string; every?: number | null }): { service: string; timer: string } {
  const at = clockOf(o);
  const plain = (s: string) => s.replace(/%/g, "%%");
  const service = `[Unit]
Description=jev-job-search daily run

[Service]
Type=oneshot
WorkingDirectory=${plain(o.root)}
Environment=${unitWord(`PATH=${o.searchPath}`)}
ExecStart=${unitWord(o.node)} ${unitWord(path.posix.join(o.root, "bin", "jev.js"))} daily
StandardOutput=append:${plain(o.log)}
StandardError=append:${plain(o.log)}
`;
  const timer = `[Unit]
Description=jev-job-search daily run, every day at ${at}${o.every ? `, then ${everyWords(o.every)}` : ""}

[Timer]
${runTimes(o, o.every).map((t) => `OnCalendar=*-*-* ${clockOf(t)}:00`).join("\n")}
Persistent=false

[Install]
WantedBy=timers.target
`;
  return { service, timer };
}

/** The command file Task Scheduler runs: the same run, in the project folder, with its output in the daily log. */
export function taskScript(o: { node: string; root: string; hour: number; minute: number; searchPath: string; log: string; every?: number | null }): string {
  // Inside a command file `%` starts a variable, so a path that holds one doubles it.
  const q = (s: string) => `"${s.replace(/%/g, "%%")}"`;
  return ["@echo off", `rem jev-job-search daily at ${clockOf(o)}${o.every ? ` ${everyWords(o.every)}` : ""}`, `set "PATH=${o.searchPath.replace(/%/g, "%%")}"`, `cd /d ${q(o.root)}`, `${q(o.node)} ${q(path.win32.join("bin", "jev.js"))} daily >> ${q(o.log)} 2>&1`, ""].join("\r\n");
}

/** The task's own description, beside its command file. */
const taskXmlOf = (cmd: string) => cmd.replace(/\.cmd$/i, ".xml");

/**
 * The task as Task Scheduler takes it. Written out in full because the short form of schtasks makes
 * a task that never starts on battery and is dropped when its time passed while the laptop was
 * shut. This one runs on battery, starts late when it was missed, never runs twice at once, and
 * opens no console window. It runs as the person, with their ordinary rights, while they are signed in.
 */
export function taskXml(o: { cmd: string; hour: number; minute: number; every?: number | null; windows?: string }): string {
  const system = path.win32.join(o.windows ?? "C:\\Windows", "System32");
  const trigger = (t: { hour: number; minute: number }) => `    <CalendarTrigger>
      <StartBoundary>2026-01-01T${clockOf(t)}:00</StartBoundary>
      <Enabled>true</Enabled>
      <ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay>
    </CalendarTrigger>`;
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>jev-job-search daily run</Description></RegistrationInfo>
  <Triggers>
${runTimes(o, o.every).map(trigger).join("\n")}
  </Triggers>
  <Principals><Principal id="Author"><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>true</RunOnlyIfNetworkAvailable>
    <Enabled>true</Enabled>
    <ExecutionTimeLimit>PT4H</ExecutionTimeLimit>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${xml(path.win32.join(system, "conhost.exe"))}</Command>
      <Arguments>${xml(`--headless "${path.win32.join(system, "cmd.exe")}" /d /c "${o.cmd}"`)}</Arguments>
    </Exec>
  </Actions>
</Task>
`;
}

type ScheduleOptions = { file?: string; run?: Scheduler; platform?: NodeJS.Platform; /** The name in Task Scheduler. Another one is for a test, so it never touches the person's own task. */ task?: string };
const kindOf = (platform: NodeJS.Platform = process.platform): "launchd" | "systemd" | "task" => (platform === "darwin" ? "launchd" : platform === "win32" ? "task" : "systemd");

export function installSchedule(at: string = DAILY.at, o: ScheduleOptions & { node?: string; root?: string; searchPath?: string; every?: number | null } = {}): { file: string; at: string } {
  const time = timeOfDay(at);
  const every = o.every ?? null;
  if (every !== null && !DAILY.everyHours.includes(every)) throw new Error(`A run can start every ${DAILY.everyHours.join(", ")} hours, or once a day`);
  if (!time) throw new Error(`"${at}" is not a time of day. Give it as HH:MM, for example 09:00`);
  const kind = kindOf(o.platform);
  const what = { node: o.node ?? process.execPath, root: o.root ?? ROOT, ...time, every, searchPath: o.searchPath ?? process.env.PATH ?? "/usr/bin:/bin", log: PATHS.dailyLog };
  const clock = clockOf(time);
  mkdirSync(path.dirname(PATHS.dailyLog), { recursive: true });
  if (kind === "systemd") {
    const file = o.file ?? timerFile();
    const run = o.run ?? systemctl;
    const units = systemdUnits(what);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(serviceFileOf(file), units.service);
    writeFileSync(file, units.timer);
    run(["daemon-reload"]);
    if (run(["enable", "--now", path.basename(file)]).status !== 0) throw new Error(`systemd did not take the schedule. Its files are ${file} and ${serviceFileOf(file)}. On a system without systemd, run \`npx jev daily\` from your own scheduler`);
    return { file, at: clock };
  }
  if (kind === "task") {
    const file = o.file ?? taskFile();
    const run = o.run ?? schtasks;
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, taskScript(what));
    // Task Scheduler reads the description as UTF-16, so a folder name in any script survives.
    writeFileSync(taskXmlOf(file), `\ufeff${taskXml({ cmd: file, ...time, every, ...(process.env.SystemRoot ? { windows: process.env.SystemRoot } : {}) })}`, "utf16le");
    // /F replaces a task of the same name, so a new time replaces the old one.
    if (run(["/Create", "/F", "/TN", o.task ?? DAILY.windowsTask, "/XML", taskXmlOf(file)]).status !== 0) throw new Error(`Task Scheduler did not take the schedule. The command file is at ${file}`);
    return { file, at: clock };
  }
  const file = o.file ?? agentFile();
  const run = o.run ?? launchctl;
  mkdirSync(path.dirname(file), { recursive: true });
  // One that is already loaded is taken out first, so a new time replaces the old one.
  run(["bootout", `${domain()}/${DAILY.label}`]);
  writeFileSync(file, agentPlist(what));
  if (run(["bootstrap", domain(), file]).status !== 0) throw new Error(`macOS did not take the schedule. The file is at ${file}`);
  return { file, at: clock };
}

export function removeSchedule(o: ScheduleOptions = {}): boolean {
  const kind = kindOf(o.platform);
  if (kind === "systemd") {
    const file = o.file ?? timerFile();
    const run = o.run ?? systemctl;
    const was = existsSync(file);
    run(["disable", "--now", path.basename(file)]);
    rmSync(file, { force: true });
    rmSync(serviceFileOf(file), { force: true });
    run(["daemon-reload"]);
    return was;
  }
  if (kind === "task") {
    const file = o.file ?? taskFile();
    const was = existsSync(file);
    (o.run ?? schtasks)(["/Delete", "/F", "/TN", o.task ?? DAILY.windowsTask]);
    rmSync(file, { force: true });
    rmSync(taskXmlOf(file), { force: true });
    return was;
  }
  const file = o.file ?? agentFile();
  (o.run ?? launchctl)(["bootout", `${domain()}/${DAILY.label}`]);
  const was = existsSync(file);
  rmSync(file, { force: true });
  return was;
}

/** Whether a schedule is installed, whether the system's scheduler has it, the time of day it first runs, and how many hours lie between runs (null: once a day). */
export function scheduleStatus(o: ScheduleOptions = {}): { installed: boolean; loaded: boolean; file: string; at: string | null; every: number | null } {
  const kind = kindOf(o.platform);
  const file = o.file ?? (kind === "systemd" ? timerFile() : kind === "task" ? taskFile() : agentFile());
  const installed = existsSync(file);
  let at: string | null = null;
  let every: number | null = null;
  if (installed) {
    const text = readFileSync(file, "utf8");
    every = Number(/\bevery (\d+) hours\b/.exec(text)?.[1] ?? 0) || null;
    const m = kind === "systemd" ? /OnCalendar=\*-\*-\* (\d+):(\d+)/.exec(text) : kind === "task" ? /rem jev-job-search daily at (\d+):(\d+)/.exec(text) : /<key>Hour<\/key><integer>(\d+)<\/integer><key>Minute<\/key><integer>(\d+)<\/integer>/.exec(text);
    if (m) at = `${String(m[1]).padStart(2, "0")}:${String(m[2]).padStart(2, "0")}`;
  }
  const ask = kind === "systemd" ? () => (o.run ?? systemctl)(["is-enabled", path.basename(file)]) : kind === "task" ? () => (o.run ?? schtasks)(["/Query", "/TN", o.task ?? DAILY.windowsTask]) : () => (o.run ?? launchctl)(["print", `${domain()}/${DAILY.label}`]);
  return { installed, loaded: installed && ask().status === 0, file, at, every };
}

/** The next moment a schedule at this time of day, or every so many hours from it, runs after now. */
export function nextRun(at: string, now = new Date(), every: number | null = null): Date | null {
  const t = timeOfDay(at);
  if (!t) return null;
  const on = (day: number) => runTimes(t, every).map((x) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + day, x.hour, x.minute, 0));
  return [...on(0), ...on(1)].find((d) => d.getTime() > now.getTime()) ?? null;
}
