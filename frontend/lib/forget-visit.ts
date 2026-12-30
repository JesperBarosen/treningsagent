// What a visit leaves on this device: the chats, the saved reads and what one page hands to the
// next. It is removed when the visit ends, and by the pages for nobody signed in (the landing
// page and the sign-in page), for a session that ended by itself. A run that is not saved stays
// for the one who ran it (lib/live-session.ts). No sign-in library here: the landing page has none.

import { clearSavedChats } from "./chat-storage";
import { sessionStore } from "./demo/storage";
import { forgetDrafts } from "./import-draft";
import { clearSavedReads } from "./saved-reads";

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

export function forgetVisit(): void {
  clearSavedChats(); // the next person on this browser must not see this chat
  clearSavedReads(); // nor this training
  forgetDrafts(); // nor the plan they pasted
  forgetHandOffs();
}
