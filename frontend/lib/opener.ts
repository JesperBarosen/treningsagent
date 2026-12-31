import { isDemoPath } from "./demo/mode";
import { PUBLIC_PATHS } from "./supabase/config";

/** The part of the Navigation API that is used here. TypeScript 5 does not know it, and Safari has it from 26.2. */
type History = { currentEntry: { index: number } | null; entries(): { url: string | null }[] };

/** True when the page before this one, in this tab, is another page of the app: then the arrow goes back to
 *  it, as the phone's own Back does. False also in a browser without the Navigation API: the arrow then goes
 *  to its fixed page. */
export function openedInApp(): boolean {
  const nav = (window as { navigation?: History }).navigation;
  const at = nav?.currentEntry?.index ?? 0;
  const url = at > 0 ? nav?.entries()[at - 1]?.url : null;
  if (!url) return false;
  const before = new URL(url);
  const here = window.location.pathname;
  if (before.origin !== window.location.origin || before.pathname === here) return false;
  if (/^(\/demo)?\/session$/.test(before.pathname)) return false; // the session has ended: nothing is left there
  if (isDemoPath(here) || isDemoPath(before.pathname)) return isDemoPath(here) && isDemoPath(before.pathname);
  return !PUBLIC_PATHS.includes(before.pathname) && !before.pathname.startsWith("/auth");
}
