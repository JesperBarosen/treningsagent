"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { BigNumber } from "@/components/big-number";
import { DateInput } from "@/components/date-input";
import {
  ApiError,
  editPause,
  endPause,
  getPause,
  PAUSE_REASONS,
  startPause,
  type Pause,
  type PauseReason,
} from "@/lib/api";
import { SENSITIVE } from "@/lib/discreet";
import { shortDate } from "@/lib/format";
import { DotSlider } from "./dot-slider";
import { FIELD, LABEL, TEXTAREA } from "./field";
import { LineSection } from "./line-section";
import { Segmented } from "./segmented";
import { Button, ButtonLink } from "./states";

// Pausing tracking on purpose (N5, docs/design-proposals-2.md). Wording stays
// neutral: the app records what the user notes and never diagnoses.

const REASON_LABEL: Record<PauseReason, string> = {
  injury: "Injury",
  illness: "Illness",
  travel: "Travel",
  other: "Other",
};

/** Shown with an injury: a suggestion, not advice about the injury itself. */
export const PHYSIO_HINT = "If the pain persists or gets worse, consider seeing a physiotherapist.";

/** The pain value in words, 0 to 10. The user's own judgement, never a diagnosis. */
const PAIN_WORDS = [
  "no pain",
  "barely there",
  "mild",
  "mild",
  "you notice it",
  "hard to ignore",
  "it changes how you move",
  "strong",
  "strong",
  "very strong",
  "the worst",
];

/** "since 2 Nov · injury · until 23 Nov". */
export function pauseSummary(p: Pause): string {
  const parts = [`since ${shortDate(p.start_date)}`, REASON_LABEL[p.reason].toLowerCase()];
  if (p.planned_end) parts.push(`until ${shortDate(p.planned_end)}`);
  return parts.join(" · ");
}

/** The two ways back, asked when a break ends. */
function ResumeChoice({ onDone }: { onDone: () => void }) {
  const title = useId();
  const group = useRef<HTMLDivElement>(null);
  // The button that opened it is gone: the keyboard goes on from the question.
  useEffect(() => group.current?.focus(), []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function end(choice: "continue" | "fresh") {
    setBusy(true);
    setError(null);
    try {
      await endPause(choice);
      onDone();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't end the break. Try again.");
      setBusy(false);
    }
  }

  return (
    <div ref={group} role="group" aria-labelledby={title} tabIndex={-1} className="mt-3 outline-none">
      <p id={title} className="text-sm font-medium">
        When the break ends
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button onClick={() => end("continue")} disabled={busy}>
          Pick up where I left off
        </Button>
        <Button variant="outline" onClick={() => end("fresh")} disabled={busy}>
          Start fresh
        </Button>
      </div>
      <p className="mt-2 text-meta text-ink-muted">Start fresh hides the old baseline for 4 weeks. Nothing is deleted.</p>
      {error && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

/** The calm banner while a break is on (Dashboard and You), with Edit and End break. */
export function PauseBanner({
  pause,
  onEnded,
  onEdited,
}: {
  pause: Pause;
  onEnded: () => void;
  /** After an edit (#82), with the updated break. */
  onEdited: (p: Pause) => void;
}) {
  const [ending, setEnding] = useState(false);
  const [editing, setEditing] = useState(false);
  const section = useRef<HTMLElement>(null);
  const was = useRef(false);
  // Edit, Save and Cancel all take their own button away, so the focus goes to what came instead.
  useEffect(() => {
    if (was.current !== editing) section.current?.focus();
    was.current = editing;
  }, [editing]);
  if (editing) {
    return (
      <section ref={section} tabIndex={-1} aria-label="Edit break" className="mb-8 outline-none">
        <PauseForm
          pause={pause}
          onCancel={() => setEditing(false)}
          onStarted={(p) => {
            setEditing(false);
            onEdited(p);
          }}
        />
      </section>
    );
  }
  return (
    <section ref={section} tabIndex={-1} aria-label="On a break" className="mb-8 border-l-2 border-accent pl-3 outline-none">
      <p className="font-semibold">On a break</p>
      <p {...SENSITIVE} className="text-sm text-ink-muted">
        {pauseSummary(pause)}
      </p>
      <p className="mt-1 text-sm">Trends and the ratio leave these days out.</p>
      {pause.reason === "injury" && <p className="mt-1 text-sm text-ink-muted">{PHYSIO_HINT}</p>}
      {ending ? (
        <ResumeChoice onDone={onEnded} />
      ) : (
        <div className="mt-4 flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setEditing(true)}>
            Edit
          </Button>
          <Button variant="outline" onClick={() => setEnding(true)}>
            End break
          </Button>
        </div>
      )}
    </section>
  );
}

/** On the You page: the way to start a break, or the one that is on, to edit or end. */
export function PauseControl() {
  const [state, setState] = useState<{ loaded: boolean; active: Pause | null }>({ loaded: false, active: null });

  const link = useRef<HTMLDivElement>(null);
  const ended = useRef(false);

  function load() {
    getPause()
      .then((p) => setState({ loaded: true, active: p.active }))
      .catch(() => setState({ loaded: true, active: null }));
  }
  useEffect(load, []);
  // The banner with its buttons is gone after the last answer.
  useEffect(() => {
    if (ended.current && !state.active) link.current?.querySelector("a")?.focus();
    ended.current = false;
  }, [state]);

  if (!state.loaded) return null;
  if (state.active) {
    return (
      <PauseBanner
        pause={state.active}
        onEnded={() => {
          ended.current = true;
          load();
        }}
        onEdited={(p) => setState({ loaded: true, active: p })}
      />
    );
  }
  return (
    <div ref={link}>
      <ButtonLink variant="outline" href="/you/break" className="w-full">
        Take a break
      </ButtonLink>
    </div>
  );
}

/** Start a break, or with `pause`, edit the one that is on (#82): the same
 *  form, prefilled. Switching away from Injury drops body part and pain. */
export function PauseForm({
  pause,
  onStarted,
  onCancel,
  planWaits = false,
}: {
  pause?: Pause;
  /** With the started or edited break. */
  onStarted: (p: Pause) => void;
  /** Without it there is no Cancel: a page has its own way back. */
  onCancel?: () => void;
  /** A plan is running, so the break stops it too. Unknown counts as no. */
  planWaits?: boolean;
}) {
  const editing = pause !== undefined;
  const [reason, setReason] = useState<PauseReason | null>(pause?.reason ?? null);
  const [bodyPart, setBodyPart] = useState(pause?.body_part ?? "");
  const [pain, setPain] = useState<number | null>(pause?.pain ?? null);
  const [note, setNote] = useState(pause?.note ?? "");
  const [until, setUntil] = useState(pause?.planned_end ?? "");
  const uid = useId();
  const slider = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function clearPain() {
    setPain(null);
    // The button goes away: the keyboard stays with the answer it cleared.
    slider.current?.querySelector("input")?.focus();
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!reason) return;
    setBusy(true);
    setError(null);
    try {
      const injury = reason === "injury";
      const input = {
        reason,
        body_part: injury ? bodyPart.trim() || null : null,
        pain: injury ? pain : null,
        note: note.trim() || null,
        planned_end: until || null,
      };
      onStarted(await (editing ? editPause(input) : startPause(input)));
    } catch (err) {
      const fallback = editing ? "Couldn't save the break." : "Couldn't start the break.";
      setError(err instanceof ApiError ? err.message : fallback);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <LineSection label="Why">
        <Segmented label="Reason" options={PAUSE_REASONS.map((r) => ({ value: r, label: REASON_LABEL[r] }))} value={reason} onChange={setReason} />
      </LineSection>

      {reason === "injury" && (
        <>
          <LineSection label="How much does it hurt right now?">
            {/* As tall with an answer as without, so the slider stays under the finger. */}
            <div className="flex min-h-34 items-end gap-3">
              <div className="min-w-0 flex-1">
                {pain === null ? (
                  <p className="pb-1 text-xl leading-snug font-light">Slide to answer, or leave it.</p>
                ) : (
                  <BigNumber value={String(pain)} unit={PAIN_WORDS[pain]} />
                )}
              </div>
              {pain !== null && (
                <Button variant="text" className="-mr-3" aria-label="Clear the pain value" onClick={clearPain}>
                  Clear
                </Button>
              )}
            </div>
            <div ref={slider} className="mt-2">
              <DotSlider
                label="Pain from 0 to 10"
                min={0}
                value={pain}
                onChange={setPain}
                valueText={pain === null ? undefined : `${pain} of 10, ${PAIN_WORDS[pain]}`}
                ends={["None", "Some", "Worst"]}
                personal
              />
            </div>
          </LineSection>
          <div>
            <label htmlFor={`${uid}-where`} className={LABEL}>
              Where does it hurt?
            </label>
            <input
              id={`${uid}-where`}
              value={bodyPart}
              onChange={(e) => setBodyPart(e.target.value)}
              maxLength={60}
              placeholder="Left knee"
              className={FIELD}
            />
          </div>
        </>
      )}

      {reason && (
        <>
          <div>
            <label htmlFor={`${uid}-note`} className={LABEL}>
              Note <span className="font-normal text-ink-muted">(optional)</span>
            </label>
            <textarea
              id={`${uid}-note`}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={500}
              rows={2}
              className={TEXTAREA}
            />
          </div>
          <div>
            <label htmlFor={`${uid}-until`} className={LABEL}>
              Back by <span className="font-normal text-ink-muted">(optional)</span>
            </label>
            <DateInput id={`${uid}-until`} value={until} onChange={setUntil} optional min={pause?.start_date} />
          </div>
          <LineSection label="What happens" side>
            <p>
              {planWaits && `Your plan waits${until ? "" : " until you end the break"}. `}
              Trends and the load ratio leave these days out instead of reading them as a drop.
            </p>
            {reason === "injury" && <p className="mt-2">{PHYSIO_HINT}</p>}
          </LineSection>
        </>
      )}

      {error && (
        <p role="alert" className="rounded-md bg-danger-soft px-4 py-3 text-danger">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={!reason || busy} className="flex-1">
          {editing ? (busy ? "Saving…" : "Save break") : busy ? "Starting…" : "Start the break"}
        </Button>
        {onCancel && (
          <Button variant="text" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
