"use client";

import { usePathname } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { useAppRouter } from "@/components/app-link";
import { BigTitle } from "@/components/big-number";
import { sheetBehind } from "@/components/bottom-sheet";
import { DateInput } from "@/components/date-input";
import { HELP, LABEL, TEXTAREA } from "@/components/field";
import { FormError } from "@/components/form-error";
import { PageHeader } from "@/components/page-header";
import { PAIN_LINE } from "@/components/pain-line";
import { Button, ButtonLink } from "@/components/states";
import { ApiError, createPlan, getPlans, type Plans } from "@/lib/api";
import { isDemoPath } from "@/lib/demo/mode";
import { SENSITIVE } from "@/lib/discreet";
import { forgetDraft, sayAccepted, parseDraft, peekDraft, saveDraft, subscribeDraft, type Draft } from "@/lib/import-draft";
import { acceptOf, dayWords, firstWeek, importPage, mondayOf, NO_EDITS, startWords, type Fields } from "@/lib/import-plan";
import { IDLE, readingStatus, readPasted, type Failure } from "@/lib/plan-reading";
import { plainRules } from "@/lib/rule-words";
import { SUPPORT_LABEL } from "@/lib/limits";
import { sessionUserId } from "@/lib/supabase/session-cookie";
import { useToday } from "@/lib/use-today";
import { Weeks, type Open } from "./import-weeks";
import { SessionSheet } from "./session-sheet";

export function ImportView() {
  return isDemoPath(usePathname() ?? "") ? <Closed title="The demo does not read plans" text="With an account you paste a plan that you already follow, check it against your own words, and accept it." /> : <Import />;
}

function Closed({ title, text }: { title: string; text: string }) {
  return (
    <div className="mx-auto max-w-content pb-8">
      <PageHeader title="Import my plan" titleAs="p" back="/plan" />
      <div className="mt-2 space-y-4">
        <BigTitle>{title}</BigTitle>
        <p className="text-ink-muted">{text}</p>
        <ButtonLink variant="outline" href="/plan">
          Back to the plan
        </ButtonLink>
      </div>
    </div>
  );
}

/** The person sees that this is new, and has a way to say what was read wrong. The plan does not go with it. */
function BeingTested() {
  return (
    <div className="flex flex-wrap items-center gap-x-4">
      <p className="text-meta text-ink-muted">New and being tested. Check each week against your own plan before you accept.</p>
      <ButtonLink variant="text" href="/you/feedback?from=import" className="-ml-3">
        Send feedback
      </ButtonLink>
    </div>
  );
}

/** "Week 8", or the first ones of many. */
const NBSP = String.fromCharCode(160); // "Week 8" stays on one line
const named = (all: string[]) => {
  const weeks = all.map((w) => w.replaceAll(" ", NBSP));
  return weeks.length > 4 ? `${weeks.slice(0, 3).join(", ")} and ${weeks.length - 3} more` : weeks.length > 1 ? `${weeks.slice(0, -1).join(", ")} and ${weeks.at(-1)}` : weeks[0];
};

const LONG_DATE = (iso: string) => `${dayWords(iso)} ${iso.slice(0, 4)}`;

/** Three steps on one page: the text, when it starts, and every week beside the user's words. */
function Import() {
  const router = useAppRouter();
  const today = useToday();
  // Null while the page is built on the server; "" with no user, and then nothing is kept.
  const user = useSyncExternalStore(subscribeDraft, () => sessionUserId() ?? "", () => null);
  const raw = useSyncExternalStore(subscribeDraft, () => peekDraft(user ?? ""), () => null);
  const draft = useMemo(() => parseDraft(raw), [raw]);
  const { reading, failed } = useSyncExternalStore(subscribeDraft, () => readingStatus(user ?? ""), () => IDLE);
  const [plans, setPlans] = useState<Plans | null>(null);
  /** The text is open again after a reading. */
  const [writing, setWriting] = useState(false);
  const [open, setOpen] = useState<Open | null>(null);
  /** How often the form was opened: each time it starts from what the row says. */
  const [times, setTimes] = useState(0);
  const openForm = (what: Open) => {
    setTimes(times + 1);
    setOpen(what);
  };
  const [saving, setSaving] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const wasReading = useRef(false);

  useEffect(() => {
    const stop = new AbortController();
    getPlans(stop.signal).then(setPlans, () => {}); // asked again before Accept
    return () => stop.abort();
  }, []);

  const goTop = () =>
    requestAnimationFrame(() => {
      top.current?.focus({ preventScroll: true });
      document.getElementById("import-page")?.scrollIntoView?.({ block: "start" });
    });
  useEffect(() => {
    if (wasReading.current && !reading && !failed) goTop();
    wasReading.current = reading;
  }, [reading, failed]);

  const read = draft.read?.answer;
  const edits = draft.edits ?? NO_EDITS;
  const page = useMemo(() => (read && draft.start && today ? importPage(read, draft.start, edits, today) : null), [read, draft.start, edits, today]);
  const accept = read && page && today ? acceptOf(read, page, today) : null;
  const change = (to: Partial<Draft>) => saveDraft(user ?? "", { ...draft, ...to });

  if (plans && plans.can_import === false) return <Closed title="Not open for you yet" text="Import my plan is being tested with a few people first. The coach can make a plan with you now." />;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (reading || user === null) return;
    setWriting(false);
    setAcceptError(null);
    void readPasted(user);
  }

  /** The row stays where it was, and the focus goes back to it. */
  function done(id: string, next: Draft["edits"]) {
    setAcceptError(null);
    change({ edits: next });
    setOpen(null);
    const place = open && "add" in open ? open.at / 7 : 0;
    // The row, or the end of its week when the line now stands in a group with others.
    setTimeout(() => (document.getElementById(`plan-${id}`) ?? document.getElementById(`plan-week-${place}`))?.focus(), 60);
  }

  function save(fields: Fields) {
    if (!open) return;
    if ("add" in open) {
      const id = `a${edits.added.length ? Math.max(...edits.added.map((a) => Number(a.id.slice(1)))) + 1 : 1}`;
      return done(id, { ...edits, added: [...edits.added, { id, from: open.add.flatMap((u) => u.ns), fields }] });
    }
    const { id } = open.change;
    if (edits.added.some((a) => a.id === id)) return done(id, { ...edits, added: edits.added.map((a) => (a.id === id ? { ...a, fields } : a)) });
    done(id, { ...edits, changed: { ...edits.changed, [id]: fields } });
  }

  function remove() {
    if (!open || !("change" in open)) return;
    const { id } = open.change;
    const added = edits.added.find((a) => a.id === id);
    if (added) return done(added.from.length ? `new-${added.from[0]}` : `week-${Math.floor((added.fields.at ?? 0) / 7)}`, { ...edits, added: edits.added.filter((a) => a.id !== id) });
    const before = edits.changed[id];
    done(id, { ...edits, changed: { ...edits.changed, [id]: null }, ...(before ? { was: { ...edits.was, [id]: before } } : {}) });
  }

  function putBack(id: string) {
    const changed = { ...edits.changed };
    const before = edits.was?.[id];
    if (before) changed[id] = before;
    else delete changed[id];
    done(id, { ...edits, changed });
  }

  async function onAccept() {
    if (!accept?.plan) return;
    setSaving(true);
    setAcceptError(null);
    try {
      const now = await getPlans();
      if ((now.current?.id ?? null) !== (plans?.current?.id ?? null)) {
        setPlans(now);
        return setAcceptError(now.current ? `Your plan now is “${now.current.name}”. It ends when you accept this one. Tap Accept again if that is right.` : "You have no plan now. Tap Accept again to save this one.");
      }
      await createPlan({ ...accept.plan, ...(now.current ? { replaces: now.current.id } : {}) });
      forgetDraft(user ?? "");
      sayAccepted();
      router.push("/plan");
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      setAcceptError(
        status === null
          ? "No answer came. Look at Plan to see if it was saved before you try again."
          : status === 409
            ? "Your plan was changed on another device. Load this page again, then accept."
            : e instanceof ApiError
              ? plainRules(e.message)
              : "Couldn't save the plan. Try again.",
      );
    } finally {
      setSaving(false);
    }
  }

  // The plan on the page is always the one in the box: not an older one when the new reading failed or was cut off.
  const step = reading ? "reading" : !read || writing || failed || draft.text !== draft.read?.text ? "text" : !page ? "start" : "check";
  const none = read && read.weeks.length === 0;
  return (
    <>
      <div id="import-page" inert={open !== null} className={`mx-auto max-w-content pb-8 ${sheetBehind(open !== null)}`}>
        <PageHeader title="Import my plan" titleAs="p" back="/plan" />
        <div ref={top} tabIndex={-1} className="mt-2 outline-none">
          <BigTitle>{step === "text" ? "Paste your plan" : step === "reading" ? "Reading your plan" : none ? "No sessions found" : step === "start" ? "When does it start?" : "Is this your plan?"}</BigTitle>
        </div>
        {(step === "text" || step === "check") && (
          <div className="mt-2">
            <BeingTested />
          </div>
        )}

        {step === "text" && (
          <form onSubmit={submit} className="mt-2 space-y-4">
            <p className="text-ink-muted">The app puts each session next to your own words, and you correct it. Nothing is saved until you accept.</p>
            {failed && <Failed failed={failed} />}
            {!failed && draft.open && <p role="status">A reading was started, and its answer has not come. If another tab is still reading, wait for it. Else read it again: your text is still here.</p>}
            <div>
              <label htmlFor="plan-text" className={LABEL}>
                Your plan
              </label>
              <textarea
                id="plan-text"
                rows={8}
                // Until the page is awake: what is typed before that would be thrown away.
                readOnly={user === null}
                value={draft.text}
                onChange={(e) => change({ text: e.target.value })}
                placeholder={"For example:\nStarts Monday 4 January\nWeek 1\nTue: easy run 5 km\nThu: gym 45 min\nSat: climbing 90 min"}
                className={`${TEXTAREA} field-sizing-content max-h-96 min-h-48`}
                {...SENSITIVE}
              />
              <p className={HELP}>Your text goes to Claude, an AI made by Anthropic, to be read. The coach sees only the plan that you accept.</p>
            </div>
            <Button type="submit" className="w-full" disabled={!draft.text.trim()}>
              {draft.read ? "Read it again" : "Read my plan"}
            </Button>
            {draft.read && (
              <>
                {(draft.edits || draft.start) && <p className="text-meta text-ink-muted">A new reading starts from your text. The corrections you made are gone then.</p>}
                <Button
                  variant="text"
                  onClick={() => {
                    change({ text: draft.read!.text, asked: undefined, open: undefined }); // an old failure goes with it
                    setWriting(false);
                    goTop();
                  }}
                >
                  Keep the last reading
                </Button>
              </>
            )}
          </form>
        )}

        <div aria-live="polite">
          {step === "reading" && (
            <p role="status" aria-label="Reading your plan" className="mt-2 text-ink-muted">
              This takes up to a minute. You can leave this page, and your text is kept.
            </p>
          )}
        </div>

        {step === "start" && read && none && (
          <div className="mt-2 space-y-4">
            <p className="text-ink-muted">The app found no training in your text. Nothing is saved. Paste the part of the plan with the weeks and the sessions.</p>
            <Button className="w-full" onClick={() => setWriting(true)}>
              Change the text
            </Button>
          </div>
        )}
        {step === "start" && read && !none && (
          <StartQuestion
            proposed={read.start.date}
            week={firstWeek(read)}
            words={startWords(read)}
            onStart={(start) => {
              change({ start });
              goTop();
            }}
          />
        )}

        {step === "check" && read && page && (
          <>
            <p className="mt-2 text-ink-muted">Left is your text. Right is what the app saves. Tap a session to change it. Nothing is saved until you accept.</p>
            <p className="mt-4">
              <span className="font-medium">
                {firstWeek(read)} starts {LONG_DATE(draft.start!)}.
              </span>{" "}
              {page.marks > 0 && (
                <span>
                  {page.marks === 1 ? "One line has" : `${page.marks} lines have`} the word <span className="font-semibold">Look</span>.
                </span>
              )}
            </p>
            {page.empty.length > 0 && (
              <p role="status" {...SENSITIVE} className="mt-2 font-medium [overflow-wrap:anywhere]">
                The app found nothing in your text for {named(page.empty)}. Check {page.empty.length === 1 ? "that week" : "those weeks"} in your own plan.
              </p>
            )}
            <div className="-mx-3 flex flex-wrap">
              <Button
                variant="text"
                onClick={() => {
                  change({ start: undefined });
                  goTop();
                }}
              >
                Change the start
              </Button>
              <Button
                variant="text"
                onClick={() => {
                  setWriting(true);
                  goTop();
                }}
              >
                Change the text
              </Button>
              {page.marks > 0 && (
                <Button
                  variant="text"
                  onClick={() => {
                    const first = document.querySelector<HTMLElement>("[data-look]")?.closest("button");
                    first?.focus({ preventScroll: true });
                    first?.scrollIntoView?.({ block: "center" });
                  }}
                >
                  Go to the first one
                </Button>
              )}
            </div>

            <Weeks page={page} onOpen={openForm} onBack={putBack} />

            <div className="mt-8 space-y-4 border-t border-line-strong pt-3">
              <p role="note" className="text-meta">
                {PAIN_LINE}
              </p>
              <BeingTested />
              <p className="[overflow-wrap:anywhere]">
                {plans?.current && (
                  <>
                    Your plan <span {...SENSITIVE}>&ldquo;{plans.current.name}&rdquo;</span> ends when you accept this one.{" "}
                  </>
                )}
                You can undo it on Plan for 7 days.
              </p>
              {accept?.problem && <p role="status">{accept.problem}</p>}
              {acceptError && <FormError key={acceptError}>{acceptError}</FormError>}
              <Button className="w-full" onClick={onAccept} disabled={saving || !accept?.plan}>
                {saving ? "Saving…" : accept?.plan ? `Accept ${count(accept.plan.weeks, "week")}, ${count(accept.plan.sessions.length, "session")}` : "Accept"}
              </Button>
            </div>
          </>
        )}
      </div>
      {draft.start && page && <SessionSheet open={open} times={times} start={draft.start} weeks={page.weeks.length} onClose={() => setOpen(null)} onSave={save} onDelete={remove} />}
    </>
  );
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Every date of the plan follows from this one, so the user says yes to it before a week shows. */
function StartQuestion({ proposed, week, words, onStart }: { proposed: string | null; week: string; words: string; onStart: (monday: string) => void }) {
  const [date, setDate] = useState(proposed ?? "");
  const monday = date ? mondayOf(date) : null;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (monday) onStart(monday);
      }}
      className="mt-4 space-y-4"
    >
      <div>
        <p className="text-lg font-medium [overflow-wrap:anywhere]">
          {proposed ? (
            <>
              <span {...SENSITIVE}>&ldquo;{week}&rdquo;</span> starts {LONG_DATE(proposed)}. Right?
            </>
          ) : (
            <>
              Your text does not say when <span {...SENSITIVE}>&ldquo;{week}&rdquo;</span> starts.
            </>
          )}
        </p>
        {proposed && (
          <p {...SENSITIVE} className="mt-1 text-meta text-ink-muted [overflow-wrap:anywhere]">
            {words ? `Your text says: “${words}”` : "The app took it from the dates or the week numbers in your text."}
          </p>
        )}
      </div>
      <div>
        <label htmlFor="plan-start" className={LABEL}>
          {week} starts
        </label>
        <DateInput id="plan-start" value={date} onChange={setDate} describedBy="plan-start-help" />
        <p id="plan-start-help" aria-live="polite" className={HELP}>
          {monday && monday !== date ? `A week starts on a Monday here: ${LONG_DATE(monday)}.` : "Another date moves the whole plan."}
        </p>
      </div>
      <Button type="submit" className="w-full" disabled={!monday}>
        {!monday ? "Set the date first" : date === proposed ? "Yes, that is right" : `Start on ${LONG_DATE(monday)}`}
      </Button>
    </form>
  );
}

/** Why there is nothing to show. A usage limit is no fault, and is said calmly. */
function Failed({ failed }: { failed: Failure }) {
  if (!failed.title) return <FormError>{failed.text}</FormError>;
  return (
    <div role="alert" className="border-t border-line-strong pt-3">
      <p className="font-semibold">{failed.title}</p>
      <p className="mt-1 text-ink-muted">{failed.text}</p>
      {failed.supportUrl && (
        <a href={failed.supportUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center font-medium underline decoration-control underline-offset-[5px]">
          {SUPPORT_LABEL}
        </a>
      )}
    </div>
  );
}
