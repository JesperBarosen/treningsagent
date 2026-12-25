import type { LoadAdvice, LoadLimit } from "@/lib/api";
import { SENSITIVE } from "@/lib/discreet";
import { plainRules } from "@/lib/rule-words";

/** What a proposed plan or change says about the weekly increase: that it is
 *  faster than the cautious default, or why it stays there. The words are the
 *  server's. With `onSlower`, a faster one offers the slower version. */
export function LoadNotes({
  advice,
  limit,
  className = "",
  onSlower,
  disabled,
}: {
  advice?: LoadAdvice | null;
  limit?: LoadLimit | null;
  /** Layout from the card or page around it. */
  className?: string;
  onSlower?: () => void;
  disabled?: boolean;
}) {
  if (!advice && !limit) return null;
  return (
    <div className={`text-ink-muted ${className}`}>
      {advice && (
        <p {...SENSITIVE} data-testid="load-advice">
          {plainRules(advice.text)}
        </p>
      )}
      {limit && (
        <p {...SENSITIVE} data-testid="load-limit">
          {plainRules(limit.text)}
        </p>
      )}
      {advice && onSlower && (
        <button
          type="button"
          onClick={onSlower}
          disabled={disabled}
          className="inline-flex min-h-11 items-center font-medium text-ink underline decoration-control underline-offset-[5px] disabled:text-faint disabled:no-underline"
        >
          Ask for the slower version
        </button>
      )}
    </div>
  );
}
