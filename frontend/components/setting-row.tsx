import Link from "next/link";
import { useId, type ReactNode, type Ref } from "react";
import { SENSITIVE } from "@/lib/discreet";
import { ChevronIcon } from "./icons";

const ROW = "flex min-h-13.5 w-full items-center gap-3 py-3 text-left";

/** A row that opens something: its name, what it holds now ("36 km", "Mist") at
 *  the right, and a chevron. With `href` it goes to a page, with `onClick` it
 *  opens in place. In a `<ul>` with dividers, one `<li>` each. */
export function SettingRow({
  label,
  value,
  sensitive = false,
  hint,
  href,
  onClick,
  open,
  ref,
}: {
  label: string;
  value?: ReactNode;
  /** The value is a personal number: the eye hides it. */
  sensitive?: boolean;
  /** Muted, under the name: what happens, before the tap. */
  hint?: string;
  href?: string;
  onClick?: () => void;
  /** What it opens in place is open. */
  open?: boolean;
  ref?: Ref<HTMLButtonElement>;
}) {
  const id = useId();
  const inside = (
    <>
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3 [overflow-wrap:anywhere]">
        <span className="min-w-0">
          <span id={id} className="block text-lg">
            {label}
          </span>
          {hint && (
            <span id={`${id}-hint`} className="block text-meta text-ink-muted">
              {hint}
            </span>
          )}
        </span>{" "}
        {value && (
          <span {...(sensitive ? SENSITIVE : {})} className="min-w-0 text-ink-muted">
            {value}
          </span>
        )}
      </span>
      <ChevronIcon size={18} className={`shrink-0 text-ink-muted ${open ? "rotate-90" : ""}`} />
    </>
  );
  if (href) {
    return (
      <Link href={href} className={ROW}>
        {inside}
      </Link>
    );
  }
  return (
    <button ref={ref} type="button" onClick={onClick} aria-expanded={open} aria-labelledby={id} aria-describedby={hint ? `${id}-hint` : undefined} className={ROW}>
      {inside}
    </button>
  );
}
