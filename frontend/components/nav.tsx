"use client";

import Link from "@/components/app-link";
import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { PUBLIC_PATHS } from "@/lib/supabase/config";
import { isDemoPath } from "@/lib/demo/mode";
import { endSession } from "@/lib/end-session";
import { forgetHandOffs } from "@/lib/forget-visit";
import { forgetLiveOwner } from "@/lib/live-session";
import { isFromEndedSession, SIGNED_OUT_KEY } from "@/lib/session-end";
import { hasSession } from "@/lib/supabase/session-cookie";
import { Avatar } from "./avatar";
import { Wordmark } from "./logo";

/** The pages that open from You and go back to it, with an address of their own. */
const FROM_YOU = ["/dashboard", "/review", "/account", "/gyms", "/templates", "/exercises", "/privacy"];

/** A tab is current on its own page and the pages under it (/plan/proposal, /you/profile, /gyms). */
export function isCurrent(href: string, pathname: string): boolean {
  if (href === "/you" && FROM_YOU.includes(pathname)) return true;
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

const never = () => () => {};
const isPublic = (pathname: string) => PUBLIC_PATHS.includes(pathname);

/** Sign out and land on /sign-in (the You page). */
export function useSignOut() {
  const [busy, setBusy] = useState(false);
  async function signOut() {
    setBusy(true);
    forgetLiveOwner(); // a run that is not saved stays, for its owner only
    await endSession("global");
    // A full page load, so nothing of this visit stays in memory.
    window.location.replace(`${window.location.origin}/sign-in`);
  }
  return { busy, signOut };
}

/** The tabs (redesign 2026-11-30, #183): Today is the start page, and Plan has
 *  a tab of its own (this replaces Q2 in docs/training-plans.md). Log starts
 *  from Today, Sessions and the chat; the Dashboard, Account and the rest open
 *  from You. There is no top bar (fix/you-subpages-style): every page has its
 *  own header (components/page-header.tsx), and this menu is the navigation at
 *  every width. */
export const TABS = [
  { href: "/", label: "Today" },
  { href: "/plan", label: "Plan" },
  { href: "/coach", label: "Coach" },
  { href: "/sessions", label: "Sessions" },
  { href: "/you", label: "You" },
];

/** The demo has no account, so no You tab; the Dashboard takes its place. */
const DEMO_TABS = [...TABS.slice(0, 4), { href: "/dashboard", label: "Dashboard" }];

/** A page that the browser kept for its back button asks the server again when the
 *  visit it is from has ended (signed out here or in another tab, or a 401). */
function useNoKeptPage() {
  useEffect(() => {
    const leave = () => {
      document.documentElement.style.visibility = "hidden"; // the answer can take a while
      forgetHandOffs(); // each tab has its own
      window.location.reload();
    };
    const onShow = (e: PageTransitionEvent) => {
      const { pathname } = window.location;
      if (e.persisted && !isPublic(pathname) && !isDemoPath(pathname) && isFromEndedSession()) leave();
    };
    // Another tab that is open when the visit ends: it goes to the sign-in page too.
    const onEnd = (e: StorageEvent) => {
      const { pathname } = window.location;
      if (e.key === SIGNED_OUT_KEY && !isPublic(pathname) && !isDemoPath(pathname) && isFromEndedSession()) leave();
    };
    window.addEventListener("pageshow", onShow);
    window.addEventListener("storage", onEnd);
    return () => {
      window.removeEventListener("pageshow", onShow);
      window.removeEventListener("storage", onEnd);
    };
  }, []);
}

/** The menu: words, and a line over the page you are on. On a phone it is fixed at
 *  the bottom, solid, where the thumb is. From 768 px it is the top of the page,
 *  beside the logo. One list of links in both, so Tab and a screen reader meet it
 *  once. The words take their size from the screen's
 *  width before they would touch, so all five are there at 320 px and with large text. */
export function TabBar() {
  const pathname = usePathname();
  useNoKeptPage();
  const signedIn = useSyncExternalStore(never, hasSession, () => false);
  // The page about data is open to all, and a page of the app for who is signed in.
  if (isPublic(pathname) && !(pathname === "/privacy" && signedIn)) return null;
  // In the demo the tabs are compared without "/demo"; the links get it back (app-link).
  const demo = isDemoPath(pathname);
  const path = demo ? pathname.slice("/demo".length) || "/" : pathname;
  return (
    <nav
      aria-label="Main"
      data-tab-bar
      className="fixed inset-x-0 bottom-0 z-30 border-t border-line-strong bg-canvas pb-[env(safe-area-inset-bottom)] md:static md:z-auto md:border-t-0 md:bg-transparent md:pb-0"
    >
      <div className="mx-auto flex w-full max-w-wide items-center md:min-h-(--top-menu-h) md:flex-wrap md:gap-x-12 md:px-6 lg:px-12">
        {/* The logo stands with the menu on a wide screen; "Today" is the link home. */}
        <Wordmark className="max-md:hidden" />
        <ul className="-mt-px flex w-full md:mt-0 md:w-auto md:gap-6">
          {(demo ? DEMO_TABS : TABS).map(({ href, label }) => (
            <li key={href} className="min-w-0 flex-auto">
              <Link
                href={href}
                aria-current={isCurrent(href, path) ? "page" : undefined}
                className="flex h-(--tab-bar-h) min-w-[44px] items-center justify-center border-t-[3px] border-transparent text-[length:min(1rem,4.6vw)] text-ink-muted -outline-offset-3 aria-[current=page]:border-ink aria-[current=page]:font-semibold aria-[current=page]:text-ink md:h-11 md:px-1 md:border-t-0 md:border-b-2 md:text-[1.0625rem] md:outline-offset-2"
              >
                {label}
              </Link>
            </li>
          ))}
        </ul>
        {/* Today's way to You: in this row on a wide screen, in the page's header on a phone. */}
        {!demo && path === "/" && <Avatar className="ml-auto max-md:hidden" />}
      </div>
    </nav>
  );
}
