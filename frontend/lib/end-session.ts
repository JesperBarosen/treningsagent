// The one way a visit ends on this device: Sign out, and a 401 from the API. It must
// also work with no network: supabase-js keeps the session when it can't reach the server.

import { clearSavedChats } from "./chat-storage";
import { isDemo } from "./demo/mode";
import { IS_APP } from "./is-app";
import { sessionStore } from "./demo/storage";
import { clearSavedReads } from "./saved-reads";
import { noteSessionEnd, tellOtherTabs } from "./session-end";
import { supabaseBrowser } from "./supabase/client";
import { clearSessionCookies } from "./supabase/session-cookie";

/** How long the server gets to end the session. */
export const SERVER_WAIT_MS = 3000;

/** What one page hands to the next in this tab: a plan to view, a session to review, a chat
 *  to open. It has no owner in it, so it goes when the visit ends. */
export function forgetHandOffs(): void {
  try {
    const store = sessionStore();
    const keys = Array.from({ length: store.length }, (_, i) => store.key(i));
    keys.forEach((k) => {
      if (k?.startsWith("treningsagent.")) store.removeItem(k);
    });
  } catch {}
}

function forgetVisit(): void {
  clearSavedChats(); // the next person on this browser must not see this chat
  clearSavedReads(); // nor this training
  forgetHandOffs();
}

/** Ends the session on the server when it answers in time ("global": on every device),
 *  and on this device always. The caller then leaves with a full page load. */
export async function endSession(scope: "global" | "local"): Promise<void> {
  if (isDemo()) return; // the demo has no session of its own, and must not end a real one
  forgetVisit();
  // The page works on until the browser leaves it. Coach can save its chat again, and an
  // answer that was on its way can save the session.
  window.addEventListener("pagehide", () => { forgetVisit(); clearSessionCookies(); }, { once: true });
  const signOut = async (of: "global" | "local") => {
    try {
      await supabaseBrowser().auth.signOut({ scope: of });
    } catch {
      // The rest of this function does what the library could not.
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, SERVER_WAIT_MS);
  });
  await Promise.race([signOut(scope), late]);
  clearTimeout(timer);
  clearSessionCookies();
  // With the cookies gone this sends nothing. It stops a refresh that is on its way
  // from saving the session again.
  if (scope === "global") void signOut("local");
  noteSessionEnd();
  tellOtherTabs();
  // The caller loads a page now, and that would stop the Keychain's own write.
  if (IS_APP) {
    const app = await import("./app-session");
    if (scope === "global") app.writeAnyway(); // not after a 401: then the Keychain may only have been slow
    await app.sessionKept();
  }
}
