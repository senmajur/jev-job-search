/**
 * The dashboard page: one HTML file with its style and script inside, no library, no network
 * beyond the server it came from. With data embedded it is a snapshot a person can keep.
 * The style is page.css and the script page.client.js, both beside this file; the look it
 * shares with the phone app and the Chrome panel is in src/look.
 */
import { readFileSync } from "node:fs";
import type { Report } from "./data.js";
import { PATHS, REPORT } from "../config.js";
import { lookCss, lookJs } from "../look/shared.js";
import { LEFT_FOR_YOU } from "./data.js";

const beside = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");
/** JSON that can sit inside a script element: nothing in it can close the element. */
const inScript = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

/** The page. With a snapshot it is a file to keep, read-only. Without one it is live, and `token` is what lets it send a change back. */
export function reportPage(snapshot: Report | null, token = ""): string {
  const icon = readFileSync(`${PATHS.extension}/icons/48.png`).toString("base64");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>jev-job-search</title>
<link rel="icon" type="image/png" href="data:image/png;base64,${icon}">
<style>${lookCss()}${beside("page.css")}</style></head>
<body class="mat">
<div class="wrap">
  <header><div class="brand" id="brand"></div><nav id="nav" aria-label="Screens"></nav></header>
  <p id="away" role="alert" hidden></p>
  <main>
    <section class="screen" id="s-needs"></section>
    <section class="screen" id="s-stamps"></section>
    <section class="screen" id="s-apps">
      <div class="head"><h1>Every application</h1><p id="mode"></p></div>
      <div class="sheet"><div class="pills" id="tabs"></div>
        <div class="find"><input type="search" id="q" aria-label="Filter" placeholder="Company, role, board or reason"><span class="note" id="count"></span></div>
        <div class="scroll"><table id="table"><thead></thead><tbody></tbody></table></div><div class="keys"><button class="key" id="more" hidden>Show more</button></div></div>
    </section>
    <section class="screen" id="s-auto"></section>
    <section class="screen" id="s-profile"></section>
    <section class="screen" id="s-phone"></section>
  </main>
</div>
<div id="toasts" role="status"></div>
<dialog id="box"></dialog>
${snapshot ? `<script id="data" type="application/json">${inScript(snapshot)}</script>` : ""}
<script id="start" type="application/json">${inScript({ token, statuses: REPORT.statuses, left: LEFT_FOR_YOU })}</script>
<script>${lookJs()}</script>
<script>${beside("page.client.js")}</script>
</body></html>`;
}
