"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { SENSITIVE } from "@/lib/discreet";
import { FormError } from "./form-error";
import { CheckIcon } from "./icons";
import { Logo } from "./logo";

/** A card in the chat. While it waits for an answer it is a dashed box, the only
 *  kind of box in the app; once answered or logged it is a section with a line.
 *  The coach's mark or a tick stands before the state, which is in words. */
export function ChatCard({
  label,
  state,
  open,
  mark = open ? <Logo size={18} className="shrink-0" /> : <CheckIcon size={18} className="shrink-0" />,
  aside,
  children,
}: {
  /** The card's name for a screen reader. */
  label: string;
  /** "Proposed plan · not saved yet" */
  state: ReactNode;
  open: boolean;
  mark?: ReactNode;
  /** At the right end of the state's line: a draft's dismiss button. */
  aside?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section
      aria-label={label}
      className={`min-w-0 [overflow-wrap:anywhere] ${open ? "rounded-md border border-dashed border-control bg-surface p-4" : "border-t border-line-strong pt-3"}`}
    >
      <div className="flex items-center gap-2 text-ink-muted">
        {mark}
        <p className="min-w-0 flex-1 text-meta">{state}</p>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** The answer to a plan or a change, at the bottom of its card. It sticks to the
 *  end of the messages while the card scrolls, so Accept is in view whenever the
 *  card is. An error stands here too: above the bar it could be out of sight. */
export function AnswerBar({ error, children }: { error: string | null; children: ReactNode }) {
  return (
    <div data-testid="answer-bar" className="sticky -bottom-3 z-10 -mx-4 mt-3 -mb-4 rounded-b-md border-t border-line-strong bg-surface px-4 py-3">
      {error && <FormError className="mb-3 max-h-30 overflow-y-auto"><span {...SENSITIVE}>{error}</span></FormError>}
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

/** For the link that takes the place of Accept or Save: it takes the focus of the
 *  button that is gone. `answered`: it was answered here, not found answered. */
export function useFocusAfter(answered: boolean) {
  const ref = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (answered && document.activeElement === document.body) ref.current?.focus();
  }, [answered]);
  return ref;
}
