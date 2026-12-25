"use client";

import { usePathname } from "next/navigation";

/** The demo's one line on every page, and its way out. The plain anchor loads
 *  the app anew, so nothing of the demo comes along. */
export function DemoBar() {
  // The two screens with charts or load on them.
  const charts = ["/demo", "/demo/dashboard"].includes(usePathname());
  return (
    <div
      data-testid="demo-bar"
      data-demo-bar=""
      className="-mx-5 flex h-(--demo-bar-h) items-center justify-center gap-2 border-b border-line px-5 pt-[env(safe-area-inset-top)] sm:-mx-6 sm:px-6"
    >
      <p className="min-w-0 text-sm text-ink-muted">
        Sample athlete. Changes disappear when you reload.{charts && " Charts and load stay the same."}
      </p>
      <a href="/sign-in" className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center text-sm font-medium text-ink underline decoration-control decoration-1 underline-offset-4 hover:decoration-ink">
        Sign in
      </a>
    </div>
  );
}
