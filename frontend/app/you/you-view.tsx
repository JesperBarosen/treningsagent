"use client";

import Link from "next/link";
import { useEffect, useState, type ComponentType } from "react";
import { ChartIcon, ChevronIcon, KeyIcon, ListIcon, PaletteIcon, PinIcon, PlanIcon, StrengthIcon, UserIcon } from "@/components/icons";
import { useSignOut } from "@/components/nav";
import { BreakSection } from "@/components/break-section";
import { PageHeader } from "@/components/page-header";
import { ThemeToggle } from "@/components/theme-toggle";
import { currentUserName } from "@/lib/user-name";

type Row = { href: string; label: string; Icon: ComponentType<{ size?: number; className?: string }> };

const TRAINING: Row[] = [
  { href: "/you/profile", label: "Training profile", Icon: UserIcon },
  { href: "/dashboard", label: "Dashboard", Icon: ChartIcon },
  { href: "/templates", label: "Log forms", Icon: ListIcon },
  { href: "/exercises", label: "Exercises", Icon: StrengthIcon },
  { href: "/gyms", label: "Gyms", Icon: PinIcon },
  { href: "/you/rules", label: "Plan rules", Icon: PlanIcon },
  { href: "/you/colours", label: "Colours", Icon: PaletteIcon },
];

const ACCOUNT: Row[] = [{ href: "/account", label: "Account", Icon: KeyIcon }];

/** 56 px rows: a muted line icon (no tinted square), the label and a chevron. */
const row = "flex min-h-14 w-full items-center gap-4 text-left";

function Group({ title, rows, children }: { title: string; rows: Row[]; children?: React.ReactNode }) {
  const id = `you-${title.toLowerCase()}`;
  return (
    <section aria-labelledby={id} className="mt-8">
      <h2 id={id} className="label-caps">
        {title}
      </h2>
      <ul className="mt-2 divide-y divide-line border-b border-line">
        {rows.map(({ href, label, Icon }) => (
          <li key={href}>
            <Link href={href} className={row}>
              <Icon size={20} className="shrink-0 text-ink-muted" />
              <span className="flex-1 font-medium">{label}</span>
              <ChevronIcon size={18} className="text-ink-muted" />
            </Link>
          </li>
        ))}
        {children}
      </ul>
    </section>
  );
}

/** The You tab (N3, restyled in fix/redesign-polish): a big title with the
 *  first name under it when the account has one, two plain lists of settings
 *  under small labels, the break section, and Sign out alone at the bottom.
 *  On desktop the top bar has theme, account and sign out too. */
export function YouView() {
  const { busy, signOut } = useSignOut();
  const [name, setName] = useState<string | null>(null);

  useEffect(() => {
    currentUserName().then(setName);
  }, []);

  return (
    <div className="pb-12">
      <PageHeader title="You" below={name ?? undefined} />

      <Group title="Training" rows={TRAINING} />
      <Group title="Account" rows={ACCOUNT}>
        <li className={row}>
          <span className="flex-1 font-medium">Light or dark</span>
          <ThemeToggle />
        </li>
      </Group>

      <BreakSection className="mt-8" />

      <button
        type="button"
        onClick={signOut}
        disabled={busy}
        className="mt-8 inline-flex min-h-11 items-center text-sm font-medium text-ink-muted disabled:opacity-40"
      >
        {busy ? "Signing out" : "Sign out"}
      </button>
    </div>
  );
}
