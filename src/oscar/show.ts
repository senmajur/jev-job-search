/** Opens one OSCARplus posting in the tool's Chrome for the person, under the run lock. They attach the documents and press Apply. */
import { ensureBrowser } from "../browser/cdp.js";
import { acquireRun } from "../util/store.js";
import { Oscar } from "./board.js";
import type { whereIs } from "./postings.js";

export async function showPosting(at: NonNullable<ReturnType<typeof whereIs>>): Promise<boolean> {
  const release = acquireRun("oscar open");
  try {
    await ensureBrowser();
    const oscar = await Oscar.open();
    try {
      return await oscar.show(at.board, at.number);
    } finally {
      oscar.close();
    }
  } finally {
    release();
  }
}
