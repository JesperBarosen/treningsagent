// The intro (components/intro.tsx) shows once on a device. The mark is kept in
// localStorage like the theme. Where that can't be written the intro never shows:
// it would come back at every visit.

import { isDemo } from "./demo/mode";
import { localStore } from "./demo/storage";

export const INTRO_KEY = "treningsagent.intro";

/** The intro has not been shown here, and this device can remember that it was. */
export function introWaits(): boolean {
  if (isDemo()) return false;
  try {
    if (localStore().getItem(INTRO_KEY)) return false;
    localStore().setItem(`${INTRO_KEY}.try`, "1");
    localStore().removeItem(`${INTRO_KEY}.try`);
    return true;
  } catch {
    return false;
  }
}

/** Skipped or read to the end: not again on this device. */
export function endIntro(): void {
  try {
    localStore().setItem(INTRO_KEY, "seen");
  } catch {}
}
