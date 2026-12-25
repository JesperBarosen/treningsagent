"use client";

import { useEffect, useEffectEvent, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { pullMove, pullStart, type Pull } from "@/lib/pull";
import { PencilIcon } from "./icons";

const RING = 2 * Math.PI * 26;
/** Where a finger selects text or moves a caret: not ours. */
const FIELD = "input, textarea, select, [contenteditable]";

const atEnd = (el: HTMLElement) => el.scrollHeight - el.clientHeight - el.scrollTop <= 1;

/** The messages area, which starts a new chat when a finger pulls it up past its
 *  end and lets go. The rule is in lib/pull.ts. The line at the end says what
 *  will happen before the release. The pencil in the header does the same, so
 *  the line is only for the eye. The pull keeps its own state: the messages are
 *  not drawn again while the finger moves. */
export function PullNewChat({
  scrollRef,
  hint,
  free,
  onPull,
  className,
  children,
}: {
  scrollRef: RefObject<HTMLDivElement | null>;
  /** Show the line at the end: there is a chat to leave. */
  hint: boolean;
  /** Nothing is in the way. Asked when the finger lands and when it lets go. */
  free: () => boolean;
  onPull: () => void;
  className: string;
  children: ReactNode;
}) {
  const [progress, setProgress] = useState(0);
  const pull = useRef<Pull | null>(null);
  /** When the list last moved, or a finger last tried to move it. */
  const moved = useRef(-Infinity);

  const start = useEffectEvent((e: TouchEvent) => {
    const el = e.currentTarget as HTMLElement;
    const inField = e.target instanceof Element && e.target.closest(FIELD);
    const { clientX: x, clientY: y } = e.touches[0];
    pull.current =
      e.touches.length === 1 && !inField
        ? pullStart({ x, y }, { atEnd: atEnd(el), stillFor: performance.now() - moved.current, free: free() })
        : null;
  });

  const move = useEffectEvent((e: TouchEvent) => {
    if (!pull.current) {
      moved.current = performance.now();
      return;
    }
    const { clientX: x, clientY: y } = e.touches[0];
    const next = e.touches.length === 1 ? pullMove(pull.current, { x, y }) : null;
    // Not cancelable: the phone has the finger already. An iPhone does that when
    // the first tiny move was let through, and it is let through so that a tap
    // with a trembling finger stays a tap. The finger landed at the end, so going
    // up can only stretch the list there: it still counts. Away from the end it is a scroll.
    pull.current = next?.pulling && !e.cancelable && !atEnd(e.currentTarget as HTMLElement) ? null : next;
    if (pull.current?.pulling && e.cancelable) e.preventDefault();
    setProgress(pull.current?.progress ?? 0);
  });

  const end = useEffectEvent((e: TouchEvent, letGo: boolean) => {
    const full = pull.current?.progress === 1;
    pull.current = null;
    setProgress(0);
    if (letGo && full && atEnd(e.currentTarget as HTMLElement) && free()) onPull();
  });

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onStart = (e: TouchEvent) => start(e);
    const onMove = (e: TouchEvent) => move(e);
    const onEnd = (e: TouchEvent) => end(e, true);
    const onCancel = (e: TouchEvent) => end(e, false);
    const onScroll = () => {
      moved.current = performance.now();
    };
    el.addEventListener("touchstart", onStart, { passive: true });
    // React's own listener is passive and could not keep the phone from scrolling.
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onCancel);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onCancel);
      el.removeEventListener("scroll", onScroll);
    };
  }, [scrollRef]);

  const full = progress === 1;
  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      {progress > 0 && (
        <div aria-hidden="true" data-testid="pull-ring" className="absolute inset-x-0 bottom-0 grid h-26 place-items-center motion-reduce:hidden" style={{ opacity: Math.min(1, progress * 1.6) }}>
          <span className={`relative grid size-15 place-items-center rounded-full ${full ? "bg-accent text-on-accent" : "text-ink"}`}>
            <svg width="60" height="60" viewBox="0 0 60 60" fill="none" stroke="currentColor" strokeWidth="3" className="absolute inset-0 -rotate-90">
              <circle cx="30" cy="30" r="26" strokeDasharray={RING} strokeDashoffset={RING * (1 - progress)} />
            </svg>
            <PencilIcon size={24} />
          </span>
        </div>
      )}
      <div
        ref={scrollRef}
        data-testid="messages"
        // Where the focus goes when the button that had it is gone.
        tabIndex={-1}
        style={{ "--lift": `${Math.round(progress * -104)}px` } as CSSProperties}
        className={`min-h-0 flex-1 overflow-y-auto overscroll-contain focus:outline-none ${
          progress > 0 ? "motion-safe:translate-y-(--lift)" : "motion-safe:transition-[translate] motion-safe:duration-400"
        } ${className}`}
      >
        {children}
        {hint && (
          <p aria-hidden="true" data-testid="pull-hint" className="mt-auto hidden pt-6 pb-1 text-center text-meta text-ink-muted any-pointer-coarse:block">
            {full ? "Let go for a new chat" : progress > 0 ? "Keep pulling for a new chat" : "Pull up for a new chat"}
          </p>
        )}
      </div>
    </div>
  );
}
