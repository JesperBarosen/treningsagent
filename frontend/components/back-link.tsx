"use client";

import type { MouseEvent, ReactNode } from "react";
import Link from "@/components/app-link";
import { openedInApp } from "@/lib/opener";

/** The arrow in a page's header: to the page the user came from, or to `href` when there is none. */
export function BackLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  function back(e: MouseEvent) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !openedInApp()) return;
    e.preventDefault();
    window.history.back();
  }
  return (
    <Link href={href} aria-label="Back" onClick={back} className={className}>
      {children}
    </Link>
  );
}
