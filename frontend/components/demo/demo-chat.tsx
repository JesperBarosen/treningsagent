"use client";

// What the Coach screen shows in the demo and nowhere else: the recorded
// questions as suggestions, the steps while an answer plays, and the note that
// says an answer is recorded.

import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { CheckIcon, CloseIcon } from "@/components/icons";
import type { Item } from "@/lib/chat-model";
import { demoNotes, playingSteps, subscribeSteps, type DemoStep } from "@/lib/demo/chat-store";
import { isDemoPath } from "@/lib/demo/mode";
import { parseDay } from "@/lib/format";

/** The recorded questions not asked yet, or all of them once each was asked;
 *  null outside the demo. */
export function useDemoReplies(items: Item[]): { label: string; send: string }[] | null {
  const demo = isDemoPath(usePathname() ?? "");
  const [all, setAll] = useState<{ label: string; send: string }[]>([]);
  useEffect(() => {
    if (!demo) return;
    let cancelled = false;
    import("@/lib/demo/backend")
      .then((m) => m.demoSuggestions())
      .then((questions) => {
        if (!cancelled) setAll(questions);
      })
      .catch(() => {}); // no chips: the field still answers
    return () => {
      cancelled = true;
    };
  }, [demo]);
  if (!demo) return null;
  const asked = new Set(items.flatMap((i) => (i.role === "user" ? [i.text] : [])));
  const left = all.filter((q) => !asked.has(q.send));
  return left.length ? left : all;
}

function Steps({ steps }: { steps: DemoStep[] }) {
  return (
    <ul aria-label="The coach's steps" className="space-y-1 text-meta text-ink-muted">
      {steps.map((step, i) => (
        <li key={i} className="flex items-start gap-2">
          {step.refused ? <CloseIcon size={16} className="shrink-0" /> : <CheckIcon size={16} className="shrink-0" />}
          <span className="min-w-0">{step.label}</span>
        </li>
      ))}
    </ul>
  );
}

const none: DemoStep[] = [];

/** While a recorded answer plays. */
export function DemoSteps() {
  const steps = useSyncExternalStore(subscribeSteps, playingSteps, () => none);
  return (
    <div className="space-y-2">
      <Steps steps={steps} />
      <p className="flex h-8 items-center text-sm text-ink-muted" aria-hidden="true">
        Writing a reply
      </p>
    </div>
  );
}

const longDate = (iso: string) =>
  parseDay(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

/** Above a demo answer. Outside the demo there are no notes, so nothing shows. */
export function DemoAnswerNote({ text }: { text: string }) {
  const note = demoNotes.get(text);
  if (!note) return null;
  if (note.kind === "demo") return <p className="text-meta font-semibold text-ink-muted">Demo message, not from the coach</p>;
  return (
    <div className="space-y-2">
      <div>
        <p className="text-meta font-semibold text-ink-muted">Recorded answer · {longDate(note.recordedOn)}</p>
        {note.movedDates && <p className="text-meta text-ink-muted">The plan&apos;s dates are moved to today&apos;s calendar.</p>}
        {note.logUpTo && <p className="text-meta text-ink-muted">Based on the log up to {note.logUpTo}.</p>}
      </div>
      {note.steps.length > 0 && <Steps steps={note.steps} />}
    </div>
  );
}
