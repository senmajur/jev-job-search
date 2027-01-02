/** Writes the shared look into the phone app and the Chrome extension. Run it after a change here: npx tsx src/look/copy.ts */
import path from "node:path";
import { PATHS } from "../config.js";
import { writeAtomic } from "../util/store.js";
import { COPIES, lookCss, lookJs } from "./shared.js";

for (const dir of COPIES) {
  writeAtomic(path.join(PATHS.root, dir, "look.css"), lookCss());
  writeAtomic(path.join(PATHS.root, dir, "look.js"), lookJs());
}
