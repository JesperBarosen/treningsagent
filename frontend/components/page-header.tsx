import type { ReactNode } from "react";
import { BackLink } from "./back-link";
import { DiscreetToggle } from "./discreet-toggle";
import { ChevronIcon } from "./icons";

const BACK = "-ml-3 inline-flex size-11 shrink-0 items-center justify-center rounded-md text-ink";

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
  lead,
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
  /** Where the back button goes when the user came from outside the app (else to the page they came from),
   *  or what it does on a page that lies over another;
   *  no back button without it (the menu's pages). */
  back?: string | (() => void);
  /** The page's tabs, in the place of the small title. The page's heading is then
   *  the large title or number under it. */
  lead?: ReactNode;
}) {
  return (
    <header data-demo-header="" className="pt-[max(0.5rem,env(safe-area-inset-top))]">
      <div className="flex min-h-11 flex-wrap items-center gap-1">
        {typeof back === "string" ? (
          <BackLink href={back} className={BACK}>
            <ChevronIcon size={22} className="rotate-180" />
          </BackLink>
        ) : (
          back && (
            <button type="button" onClick={back} aria-label="Back" className={BACK}>
              <ChevronIcon size={22} className="rotate-180" />
            </button>
          )
        )}
        {lead ? (
          <div className="min-w-[min(100%,10rem)] flex-1 basis-0">{lead}</div>
        ) : (
          <div className="min-w-20 flex-1 basis-0 py-1">
            {above}
            <Title id={titleId} className="text-[1.0625rem] leading-6 font-medium text-balance [overflow-wrap:anywhere]">
              {title}
            </Title>
          </div>
        )}
        <div className="-mr-2 ml-auto flex max-w-full flex-wrap items-center justify-end gap-x-1">
          <DiscreetToggle />
          {actions}
        </div>
      </div>
      {below && <p className="mt-1 text-ink-muted">{below}</p>}
    </header>
  );
}
