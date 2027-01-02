/** The look all screens share, as text to put in a page: the style with its three typefaces inside, and the stamps. No network. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (name: string) => readFileSync(path.join(here, name), "utf8").replace(/\r\n/g, "\n");
const FONTS = [["Barlow", 400, "barlow-latin-400-normal"], ["Barlow", 600, "barlow-latin-600-normal"], ["Barlow Condensed", 700, "barlow-condensed-latin-700-normal"]] as const;

export const lookCss = (): string =>
  FONTS.map(([family, weight, file]) => `@font-face { font-family: "${family}"; font-weight: ${weight}; font-display: swap; src: url(data:font/woff2;base64,${readFileSync(path.join(here, "fonts", `${file}.woff2`)).toString("base64")}) format("woff2"); }\n`).join("") + read("look.css");
export const lookJs = (): string => read("look.js");

/** The phone app and the Chrome panel cannot read this folder, so each holds a copy. A test fails when one is old. */
export const COPIES = ["extension", "android/app/src/main/assets"] as const;
