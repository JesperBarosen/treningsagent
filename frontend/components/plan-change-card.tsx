"use client";

import Link from "@/components/app-link";
import { useEffect, useRef, useState } from "react";
import { ApiError, type Citation, type PlanChangeProposal } from "@/lib/api";
import { chipFor, liveChips, sourcesFor } from "@/lib/citations";
import { SENSITIVE } from "@/lib/discreet";
import { patternLine } from "@/lib/notes";
import { plainLine } from "@/lib/rule-words";
import { ruleSentence } from "@/lib/why-session";
import { AnswerBar, ChatCard, useFocusAfter } from "./chat-card";
import { CheckIcon } from "./icons";
import { LoadNotes } from "./load-notes";
import { SourceChips } from "./paper-sheet";
import { Button } from "./states";

/** Changes that carry targets (minutes, km, effort) blur in discreet mode; moves,
 *  skips and shifts only name days and titles, which stay visible. */
const HAS_NUMBERS = new Set(["add", "edit", "lighter"]);

export type ChangeStatus = "open" | "accepted" | "dismissed";

/** Changes the coach proposed to the current plan (#131, mockup 4). Only what
 *  changes, each in one line, with the coach's reason and any warnings.
 *  Accept applies all of it; Review lets the user tick the ones they want;
 *  Dismiss leaves nothing behind. Nothing is applied before a tap (Q5). */
export function PlanChangeCard({
  proposal,
  status,
  applied,
  onAccept,
  onDismiss,
  onAskMore,
  onCite,
  onSlower,
  slowerDisabled,
}: {
  proposal: PlanChangeProposal;
  status: ChangeStatus;
  /** After Accept: the indexes of the changes that were applied. */
  applied?: number[];
  /** Apply the changes with these indexes. Resolves when applied; throws to show an error. */
  onAccept: (indexes: number[]) => Promise<void>;
  onDismiss: () => void;
  /** Say in the message field what should be different. */
  onAskMore?: () => void;
  /** Open the paper behind a warning's source chip (#171). Without it, no chips. */
  onCite?: (c: Citation) => void;
  /** Ask the coach for the slower version of a faster change, as a new chat turn. */
  onSlower?: () => void;
  slowerDisabled?: boolean;
}) {
  const all = proposal.changes.map((c) => c.index);
  const [reviewing, setReviewing] = useState(false);
  const [picked, setPicked] = useState<number[]>(all);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function accept(indexes: number[]) {
    setBusy(true);
    setError(null);
    try {
      await onAccept(indexes);
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 409
          ? "Your plan has changed since this proposal. Ask the coach again."
          : e instanceof ApiError
            ? plainLine(e.message)
            : "Couldn't change the plan. Try again.",
      );
      setBusy(false);
    }
  }

  const done = status === "accepted";
  const planRef = useFocusAfter(done && busy);
  // Review goes away with its own tap: the first change takes its focus.
  const reviewRef = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    if (reviewing) reviewRef.current?.querySelector("input")?.focus();
  }, [reviewing]);
  if (status === "dismissed") return null;
  const shown = done ? proposal.changes.filter((c) => (applied ?? all).includes(c.index)) : proposal.changes;
  const n = picked.length;

  return (
    // Opaque surface, so nothing of the conversation shows through behind it.
    <ChatCard
      label={`Proposed change: ${proposal.plan.name}`}
      open={!done}
      state={done ? "Plan updated" : "Proposed change · not saved yet"}
    >
      <p className="mt-1 text-lg font-medium text-balance">{proposal.plan.name}</p>

      {reviewing && !done ? (
        <fieldset ref={reviewRef} className="mt-3 min-w-0">
          <legend className="sr-only">Changes to apply</legend>
          <ul className="space-y-1">
            {proposal.changes.map((c) => (
              <li key={c.index}>
                <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md py-2">
                  <input
                    type="checkbox"
                    checked={picked.includes(c.index)}
                    disabled={busy}
                    onChange={(e) =>
                      setPicked((p) => (e.target.checked ? [...p, c.index].sort((a, b) => a - b) : p.filter((i) => i !== c.index)))
                    }
                    className="mt-0.5 size-5 shrink-0 accent-accent"
                  />
                  <ChangeLine change={c} />
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      ) : (
        <ul className="mt-3 space-y-2" aria-label="Changes">
          {shown.map((c) => (
            <li key={c.index} className="flex items-start gap-2">
              {done && <CheckIcon size={16} className="mt-1 shrink-0" />}
              <ChangeLine change={c} />
            </li>
          ))}
        </ul>
      )}

      {proposal.reason && (
        <p {...SENSITIVE} className="mt-3">
          {plainLine(proposal.reason)}
        </p>
      )}
      {proposal.because === "pattern" && proposal.pattern && (
        <div className="mt-2 text-ink-muted" data-testid="change-pattern">
          <p {...SENSITIVE}>{patternLine(proposal.pattern)}</p>
          {onCite && <SourceChips citations={proposal.claims ?? []} onOpen={onCite} />}
        </div>
      )}
      {!!proposal.note_ids?.length && (
        <p className="mt-2 text-ink-muted" data-testid="change-note-based">
          Based on a note you saved
        </p>
      )}
      {!done && (
        <LoadNotes
          advice={proposal.load_advice}
          limit={proposal.load_limit}
          className="mt-2"
          onSlower={onSlower}
          disabled={busy || slowerDisabled}
        />
      )}
      {!done && proposal.warnings.length > 0 && (
        <ul className="mt-2 space-y-2 text-ink-muted" aria-label="Notes">
          {proposal.warnings.map((w) => {
            const ids = sourcesFor(w, proposal.rule_sources);
            return (
              <li key={w}>
                <span {...SENSITIVE}>{ruleSentence(plainLine(w))}</span>
                {onCite && ids.length > 0 && <SourceChips citations={ids.map((id) => chipFor(id, liveChips(proposal.rule_live)))} onOpen={onCite} />}
              </li>
            );
          })}
        </ul>
      )}

      {done ? (
        <Link ref={planRef} href="/plan" className="inline-flex min-h-11 items-center font-medium underline decoration-control underline-offset-[5px]">
          Open the plan
        </Link>
      ) : (
        <>
          {/* 12 px: the hit area of a source chip above reaches 10 px down. */}
          <div className="mt-3 -ml-3 flex flex-wrap">
            {!reviewing && all.length > 1 && (
              <Button variant="text" onClick={() => setReviewing(true)} disabled={busy}>
                Review
              </Button>
            )}
            {onAskMore && (
              <Button variant="text" onClick={onAskMore} disabled={busy}>
                Ask for something else
              </Button>
            )}
          </div>
          <AnswerBar error={error}>
            <Button onClick={() => accept(reviewing ? picked : all)} disabled={busy || (reviewing && n === 0)} className="flex-1">
              {busy ? "Saving…" : !reviewing ? "Accept" : n === all.length ? "Accept all" : `Accept ${n} of ${all.length}`}
            </Button>
            <Button variant="text" onClick={onDismiss} disabled={busy}>
              Dismiss
            </Button>
          </AnswerBar>
        </>
      )}
    </ChatCard>
  );
}

/** One change as a sentence. The server's text starts with the verb, which stands out as the label did. */
function ChangeLine({ change }: { change: PlanChangeProposal["changes"][number] }) {
  const [, verb, rest] = /^(\S+)\s*([\s\S]*)$/.exec(plainLine(change.description)) ?? ["", "", ""];
  return (
    <span className="min-w-0 flex-1">
      <span className="font-semibold">{verb}</span>{" "}
      <span {...(HAS_NUMBERS.has(change.type) ? SENSITIVE : {})}>{rest}</span>
    </span>
  );
}
