import { useId, type ReactNode } from "react";

/** A part of a page: a thin line, a small label and the content. No box. The
 *  label is on the left of short content (`side`) and above anything wide. With
 *  large text on a phone there is no room beside it, so it moves above. */
export function LineSection({
  label,
  side = false,
  aside,
  children,
  className = "",
}: {
  label: string;
  /** The label in a column of its own, 84 px, left of the content. */
  side?: boolean;
  /** Muted, at the right end of the label's line: "9 km, 7 sent". Not with `side`. */
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  const heading = (
    <h2 id={id} className="section-label min-w-0 [overflow-wrap:anywhere]">
      {label}
    </h2>
  );
  return (
    <section aria-labelledby={id} className={`@container border-t border-line-strong pt-3 ${className}`}>
      {side ? (
        <div className="grid grid-cols-[5.25rem_minmax(0,1fr)] gap-x-4 gap-y-2 @max-[15rem]:grid-cols-1">
          <div className="pt-1">{heading}</div>
          <div className="min-w-0">{children}</div>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            {heading}
            {aside && <span className="text-meta text-ink-muted">{aside}</span>}
          </div>
          <div className="mt-2">{children}</div>
        </>
      )}
    </section>
  );
}
