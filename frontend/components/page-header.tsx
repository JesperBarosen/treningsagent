import Link from "@/components/app-link";
import type { ReactNode } from "react";
import { DiscreetToggle } from "./discreet-toggle";
import { ChevronIcon } from "./icons";

/** Every page's header (there is no top bar, DESIGN.md "Defaults we avoid"): an
 *  optional back button, a big title, optional text above and below it,
 *  actions, and the discreet eye top right as a 44 px button. The eye is the
 *  same DiscreetToggle on every page. Titles are plain text: no shadow, no
 *  glow, no gradient. */
export function PageHeader({
  title,
  above,
  below,
  actions,
  titleId,
  back,
  big = true,
}: {
  title: ReactNode;
  /** Small text above the title (Today's wordmark and weekday). */
  above?: ReactNode;
  /** Muted text under the title. */
  below?: ReactNode;
  /** Buttons before the eye, such as Sessions' "+ Log". */
  actions?: ReactNode;
  titleId?: string;
  /** Where the back button goes; no back button without it (the tab screens). */
  back?: string;
  /** The big 32 px title; false for a quieter 22 px one. */
  big?: boolean;
}) {
  return (
    <header data-demo-header="" className="pt-[max(1rem,env(safe-area-inset-top))]">
      {back && (
        <Link
          href={back}
          aria-label="Back"
          className="-ml-3 inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-ink-muted"
        >
          <ChevronIcon size={22} className="rotate-180" />
        </Link>
      )}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {above}
          <h1
            id={titleId}
            className={`${big ? "text-[2rem] leading-[1.1] font-extrabold" : "text-xl font-bold"} tracking-tight text-balance`}
          >
            {title}
          </h1>
          {below && <p className="mt-1 text-ink-muted">{below}</p>}
        </div>
        <div className="-mr-2 flex shrink-0 items-center gap-1">
          {actions}
          <DiscreetToggle />
        </div>
      </div>
    </header>
  );
}
