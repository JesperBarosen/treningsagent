"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { PUBLIC_PATHS } from "@/lib/supabase/config";
import { DiscreetToggle } from "@/components/discreet-toggle";
import { ThemeToggle } from "@/components/theme-toggle";
import { supabaseBrowser } from "@/lib/supabase/client";
import { clearSavedChats } from "@/lib/chat-storage";
import { CoachOrbMark } from "./coach-orb";
import { KeyIcon, ListIcon, PlanIcon, SignOutIcon, SunIcon, UserIcon } from "./icons";

/** The Coach tab's icon: the orb as a small still mark, a little larger than
 *  the line icons since it is a filled shape. Its lines follow the tab's colour. */
const CoachTabIcon = () => <CoachOrbMark size={30} className="-my-px" />;

/** The top bar's links from `md`: the five tabs plus Log and the Dashboard, which have room there. */
const LINKS = [
  { href: "/", label: "Today" },
  { href: "/plan", label: "Plan" },
  { href: "/coach", label: "Coach" },
  { href: "/log", label: "Log" },
  { href: "/sessions", label: "Sessions" },
  { href: "/dashboard", label: "Dashboard" },
];

/** A tab is current on its own page and the pages under it (/plan/proposal, /you/profile). */
export function isCurrent(href: string, pathname: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

function Wordmark() {
  return (
    <span className="font-display text-lg font-semibold tracking-tight">
      trening<span className="text-accent">s</span>agent
    </span>
  );
}

const isPublic = (pathname: string) => PUBLIC_PATHS.includes(pathname);

/** Sign out and land on /sign-in; shared by the top bar and the You page. */
export function useSignOut() {
  const router = useRouter();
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

function SignOutButton() {
  const { busy, signOut } = useSignOut();
  return (
    <button
      type="button"
      onClick={signOut}
      disabled={busy}
      aria-label="Sign out"
      title="Sign out"
      className="-mr-2 grid size-11 place-items-center rounded-md text-ink-muted transition hover:bg-sunken hover:text-ink disabled:opacity-40"
    >
      <SignOutIcon size={20} />
    </button>
  );
}

/** The five tab screens: below md they have no top bar, only their own header
 *  (components/page-header.tsx) with the discreet eye. */
export const TAB_SCREENS = ["/", "/plan", "/coach", "/sessions", "/you"];

/** Top bar with the wordmark, the theme switch, account and sign out; from `md` it also holds the links.
 *  Below md it shows only on pages that aren't tabs (Log, Dashboard, Account and the like). */
export function TopBar() {
  const pathname = usePathname();
  const signedIn = !isPublic(pathname);
  const tab = signedIn && TAB_SCREENS.includes(pathname);
  return (
    <header
      data-testid="top-bar"
      className={`sticky top-0 z-20 border-b border-line bg-canvas ${tab ? "max-md:hidden" : ""}`}
    >
      <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4 sm:px-6">
        <Link href="/" className="rounded-sm">
          <Wordmark />
        </Link>
        <div className="flex items-center gap-2">
          {signedIn && (
            <nav aria-label="Main" className="hidden gap-1 md:flex">
              {LINKS.map(({ href, label }) => (
                <Link
                  key={href}
                  href={href}
                  aria-current={isCurrent(href, pathname) ? "page" : undefined}
                  className="inline-flex min-h-11 items-center rounded-md px-4 text-sm font-medium text-ink-muted hover:text-ink aria-[current=page]:bg-accent-soft aria-[current=page]:text-accent"
                >
                  {label}
                </Link>
              ))}
            </nav>
          )}
          {/* Discreet stays in the top bar on every width, so its pill is always visible. */}
          {signedIn && <DiscreetToggle />}
          {/* Signed in, on mobile, theme, account and sign out live on the You tab
              (N3: the top corners are hardest to reach one-handed). Signed out
              there is no You tab, so the theme switch stays here. */}
          <div className={`items-center gap-2 ${signedIn ? "hidden md:flex" : "flex"}`} data-testid="top-bar-account">
            <ThemeToggle />
            {signedIn && (
              <>
                <Link
                  href="/account"
                  aria-label="Account"
                  title="Account"
                  aria-current={pathname === "/account" ? "page" : undefined}
                  className="grid size-11 place-items-center rounded-md text-ink-muted transition hover:bg-sunken hover:text-ink aria-[current=page]:bg-accent-soft aria-[current=page]:text-accent"
                >
                  <KeyIcon size={20} />
                </Link>
                <SignOutButton />
              </>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}

/** The mobile tabs (redesign 2026-11-30, #183): Today is the start page, and
 *  Plan has a tab of its own (this replaces Q2 in docs/training-plans.md). Log
 *  moves to Today's Start session and "Log a session", and to Sessions; the
 *  Dashboard opens from You and Today's goal and load cards. Account things
 *  stay on You (N3). */
export const TABS = [
  { href: "/", label: "Today", Icon: SunIcon },
  { href: "/plan", label: "Plan", Icon: PlanIcon },
  { href: "/coach", label: "Coach", Icon: CoachTabIcon },
  { href: "/sessions", label: "Sessions", Icon: ListIcon },
  { href: "/you", label: "You", Icon: UserIcon },
];

/** Bottom tab bar on mobile, on glass: it floats over the page. */
export function TabBar() {
  const pathname = usePathname();
  if (isPublic(pathname)) return null;
  return (
    <nav
      aria-label="Main"
      data-tab-bar
      className="glass fixed inset-x-0 bottom-0 z-30 border-x-0 border-b-0 pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      <ul className="mx-auto flex max-w-md">
        {TABS.map(({ href, label, Icon }) => (
          <li key={href} className="flex-1">
            <Link
              href={href}
              aria-current={isCurrent(href, pathname) ? "page" : undefined}
              className="group flex h-(--tab-bar-h) flex-col items-center justify-center gap-0.5 text-xs font-medium text-ink-muted aria-[current=page]:text-accent"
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
