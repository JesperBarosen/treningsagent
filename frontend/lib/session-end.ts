// A browser can keep a page whole and show it again on Back (the bfcache). After
// someone's visit ended, such a page still shows their training, so it must load anew.

import { localStore } from "./demo/storage";
import { hasSession } from "./supabase/session-cookie";

export const SESSION_ENDED_KEY = "treningsagent.session-ended";

/** Written only when a session really ended here. The other tabs listen for this one: the
 *  sign-in page also opens when the check of a good session fails, and that must not
 *  throw away what someone types in another tab. */
export const SIGNED_OUT_KEY = "treningsagent.signed-out";

export function tellOtherTabs(): void {
  try {
    localStore().setItem(SIGNED_OUT_KEY, String(Date.now()));
  } catch {}
}

/** Someone signed out here, the API ended their session, or it ended by itself and
 *  they were sent to the sign-in page. */
export function noteSessionEnd(): void {
  try {
    localStore().setItem(SESSION_ENDED_KEY, String(Date.now()));
  } catch {
    // No storage: the missing cookie still tells it, until someone else signs in.
  }
}

/** Whether this page is from a visit that is over: nobody is signed in now, or a
 *  session ended after the page was loaded, and another person may be here. */
export function isFromEndedSession(): boolean {
  if (!hasSession()) return true;
  try {
    return Number(localStore().getItem(SESSION_ENDED_KEY)) > performance.timeOrigin;
  } catch {
    return false;
  }
}
