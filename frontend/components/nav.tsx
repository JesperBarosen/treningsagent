"use client";

import Link, { useAppRouter } from "@/components/app-link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { PUBLIC_PATHS } from "@/lib/supabase/config";
import { supabaseBrowser } from "@/lib/supabase/client";
import { clearSavedChats } from "@/lib/chat-storage";
import { isDemoPath } from "@/lib/demo/mode";
import { CoachOrbMark } from "./coach-orb";
import { ChartIcon, ListIcon, PlanIcon, SunIcon, UserIcon } from "./icons";

/** The Coach tab's icon: the orb as a small still mark, a little larger than
 *  the line icons since it is a filled shape. Its lines follow the tab's colour. */
const CoachTabIcon = () => <CoachOrbMark size={30} className="-my-px" />;

/** A tab is current on its own page and the pages under it (/plan/proposal, /you/profile). */
export function isCurrent(href: string, pathname: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

const isPublic = (pathname: string) => PUBLIC_PATHS.includes(pathname);

/** Sign out and land on /sign-in (the You page). */
export function useSignOut() {
  const router = useAppRouter();
  const [busy, setBusy] = useState(false);
  async function signOut() {
    setBusy(true);
    clearSavedChats(); // the next person on this browser must not see this chat
    await supabaseBrowser().auth.signOut();
    router.replace("/sign-in");
    router.refresh();
  }
  return { busy, signOut };
}

/** The tabs (redesign 2026-11-30, #183): Today is the start page, and Plan has
 *  a tab of its own (this replaces Q2 in docs/training-plans.md). Log starts
 *  from Today, Sessions and the chat; the Dashboard, Account and the rest open
 *  from You. There is no top bar (fix/you-subpages-style): every page has its
 *  own header (components/page-header.tsx), and this bar is the navigation at
 *  every width. */
export const TABS = [
  { href: "/", label: "Today", Icon: SunIcon },
  { href: "/plan", label: "Plan", Icon: PlanIcon },
  { href: "/coach", label: "Coach", Icon: CoachTabIcon },
  { href: "/sessions", label: "Sessions", Icon: ListIcon },
  { href: "/you", label: "You", Icon: UserIcon },
];

/** The demo has no account, so no You tab; the Dashboard takes its place. */
const DEMO_TABS = [...TABS.slice(0, 4), { href: "/dashboard", label: "Dashboard", Icon: ChartIcon }];

/** The tab bar, on glass: it floats over the page, on phones and desktops alike. */
export function TabBar() {
  const pathname = usePathname();
  if (isPublic(pathname)) return null;
  // In the demo the tabs are compared without "/demo"; the links get it back (app-link).
  const demo = isDemoPath(pathname);
  const path = demo ? pathname.slice("/demo".length) || "/" : pathname;
  return (
    <nav
      aria-label="Main"
      data-tab-bar
      className="glass fixed inset-x-0 bottom-0 z-30 border-x-0 border-b-0 pb-[env(safe-area-inset-bottom)]"
    >
      <ul className="mx-auto flex max-w-md">
        {(demo ? DEMO_TABS : TABS).map(({ href, label, Icon }) => (
          <li key={href} className="flex-1">
            <Link
              href={href}
              aria-current={isCurrent(href, path) ? "page" : undefined}
              className="group flex h-(--tab-bar-h) flex-col items-center justify-center gap-1 text-xs font-medium text-ink-muted aria-[current=page]:text-accent"
            >
              <span className="grid h-7 w-12 place-items-center">
                <Icon size={20} />
              </span>
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
