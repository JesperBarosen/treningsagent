// A browser can keep a page whole and show it again on Back (the bfcache). After
// someone's visit ended, such a page still shows their training, so it must load anew.

import { localStore } from "./demo/storage";

const KEY = "treningsagent.session-ended";

/** Someone signed out here, or the API ended their session. */
export function noteSessionEnd(): void {
  try {
    localStore().setItem(KEY, String(Date.now()));
  } catch {
    // No storage: the missing cookie still tells it, until someone else signs in.
  }
}

/** Whether this page is from a visit that is over: nobody is signed in now, or a
 *  session ended after the page was loaded, and another person may be here. The
 *  cookie is only looked for, never read. */
export function isFromEndedSession(): boolean {
  if (!/(?:^|; )sb-[^=]*-auth-token/.test(document.cookie)) return true;
  try {
    return Number(localStore().getItem(KEY)) > performance.timeOrigin;
  } catch {
    return false;
  }
}
