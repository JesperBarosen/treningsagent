import type { Metadata } from "next";
import Link from "next/link";
import { ChevronIcon, PauseIcon } from "@/components/icons";
import { PageHeader } from "@/components/page-header";
import { AutoSaveSetting } from "./auto-save-setting";
import { ChartSettings } from "./chart-settings";
import { SetPasswordForm } from "./set-password-form";

export const metadata: Metadata = { title: "Account" };

const section = "border-t border-line py-4";

/** Account (restyled in fix/you-subpages-style): sections under small labels
 *  with dividers, no cards. The break has a page of its own; here it is a link. */
export default function AccountPage() {
  return (
    <div className="mx-auto max-w-content pb-12">
      <PageHeader title="Account" back="/you" />

      <section aria-labelledby="password-title" className="mt-8 pb-4">
        <h2 id="password-title" className="section-label">
          Set password
        </h2>
        <p className="mt-2 mb-4 text-sm text-ink-muted">
          Sign in with your email and a password instead of an email link. The iPhone home-screen app needs this,
          because it can&apos;t open sign-in links.
        </p>
        <SetPasswordForm />
      </section>

      <section aria-labelledby="break-link-title" className={section}>
        <h2 id="break-link-title" className="section-label">
          A break from training
        </h2>
        <Link href="/you/break" className="mt-2 flex min-h-14 items-center gap-4">
          <PauseIcon size={20} className="shrink-0 text-ink-muted" />
          <span className="flex-1 font-medium">Start or end a break</span>
          <ChevronIcon size={18} className="text-ink-muted" />
        </Link>
      </section>

      <section aria-labelledby="chat-title" className={section}>
        <h2 id="chat-title" className="section-label mb-2">
          Coach
        </h2>
        <AutoSaveSetting />
      </section>

      <section aria-labelledby="charts-title" className={section}>
        <h2 id="charts-title" className="section-label mb-2">
          Charts and Dashboard
        </h2>
        <ChartSettings />
      </section>
    </div>
  );
}
