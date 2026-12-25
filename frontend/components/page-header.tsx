import Link from "@/components/app-link";
import type { ReactNode } from "react";
import { DiscreetToggle } from "./discreet-toggle";
import { ChevronIcon } from "./icons";

/** Every page's header: one quiet row with an optional back button, the page's
 *  small title, the eye that hides numbers, and the page's own action at the
 *  right end. What leads the page is a large number or sentence under it
 *  (BigNumber, BigTitle), never this title. When that is the page's heading,
 *  pass titleAs="p". With large text the eye and the action go on a line of their own. */
export function PageHeader({
  title,
  titleAs: Title = "h1",
  above,
  below,
  actions,
  titleId,
  back,
}: {
  title: ReactNode;
  titleAs?: "h1" | "p";
  /** Small text above the title (Today's weekday). */
  above?: ReactNode;
  /** Muted text under the title. */
  below?: ReactNode;
  /** The page's own action, right of the eye. */
  actions?: ReactNode;
  titleId?: string;
  /** Where the back button goes; no back button without it (the menu's pages). */
  back?: string;
}) {
  return (
    <header data-demo-header="" className="pt-[max(0.5rem,env(safe-area-inset-top))]">
      <div className="flex min-h-11 flex-wrap items-center gap-1">
        {back && (
          <Link
            href={back}
            aria-label="Back"
            className="-ml-3 inline-flex size-11 shrink-0 items-center justify-center rounded-md text-ink"
          >
            <ChevronIcon size={22} className="rotate-180" />
          </Link>
        )}
        <div className="min-w-20 flex-1 basis-0 py-1">
          {above}
          <Title id={titleId} className="text-[1.0625rem] leading-6 font-medium text-balance [overflow-wrap:anywhere]">
            {title}
          </Title>
        </div>
        <div className="-mr-2 ml-auto flex max-w-full flex-wrap items-center justify-end gap-x-1">
          <DiscreetToggle />
          {actions}
        </div>
      </div>
      {below && <p className="mt-1 text-ink-muted">{below}</p>}
    </header>
  );
}
