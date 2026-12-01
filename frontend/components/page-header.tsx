import type { ReactNode } from "react";
import { DiscreetToggle } from "./discreet-toggle";

/** The header of a tab screen (Today, Plan, Coach, Sessions, You). Below md the
 *  old top bar is gone on these screens (DESIGN.md, "Defaults we avoid"), so
 *  the discreet eye sits here, top right, as a 44 px button: the same
 *  component as in the desktop top bar, which keeps it from md. */
export function PageHeader({
  title,
  above,
  below,
  actions,
  titleId,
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
  /** The big 32 px title; false for a quieter 22 px one. */
  big?: boolean;
}) {
  return (
    <header className="flex items-start justify-between gap-3 pt-[max(1rem,env(safe-area-inset-top))]">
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
        {/* From md the top bar has the eye. */}
        <span className="md:hidden">
          <DiscreetToggle />
        </span>
      </div>
    </header>
  );
}
