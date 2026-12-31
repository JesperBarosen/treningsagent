"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ApiError, sendFeedback, type FeedbackKind } from "@/lib/api";
import { BigTitle } from "./big-number";
import { HELP, LABEL, TEXTAREA } from "./field";
import { FormError } from "./form-error";
import { Segmented } from "./segmented";
import { Button } from "./states";

const MAX = 2000; // feedback.TEXT_MAX
const KINDS: { value: FeedbackKind; label: string }[] = [
  { value: "wrong", label: "Something is wrong" },
  { value: "idea", label: "I have an idea" },
  { value: "other", label: "Something else" },
];

/** What is written and not sent yet, in memory only: "Try again" on the error page draws the form anew.
 *  A sign-out loads the page again, so the next user never sees it. */
let draft = "";

/** What went wrong, in words, and that nothing typed is lost. */
function why(e: unknown): string {
  const status = e instanceof ApiError ? e.status : undefined;
  if (status === null) return "Not sent. Check your connection, then tap Send again. Your text is still here.";
  if (status === 401) return "Not sent. Your session has ended. Copy your text, then sign in again.";
  if (e instanceof ApiError && (status === 422 || status === 429 || status === 503)) return `${e.message} Your text is still here.`;
  return "Not sent. Tap Send again. Your text is still here.";
}

/** A message to the maintainer: under You, and on the page that says something went wrong. */
export function FeedbackForm({ start = null, opened = false }: { start?: FeedbackKind | null; /** By a button that is gone now. */ opened?: boolean }) {
  const [kind, setKind] = useState(start);
  const [text, setText] = useState(draft);
  const length = [...text.trim()].length; // as the server counts: an emoji is one
  const id = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  const again = useRef(opened);
  const [state, setState] = useState<"writing" | "sending" | "sent">("writing");
  const [error, setError] = useState<string | null>(null);
  const thanks = useRef<HTMLDivElement>(null);

  // Next keeps the page that was left: the next visit starts with an empty form, not with "Thank you".
  useEffect(
    () => () => {
      setState((now) => (now === "sent" ? "writing" : now));
      if (draft) return;
      setKind(start);
      setError(null);
    },
    [start],
  );

  // The button that had the focus is gone.
  useEffect(() => {
    if (state === "sent") thanks.current?.focus();
    else if (state === "writing" && again.current) {
      box.current?.focus();
      box.current?.scrollIntoView?.({ block: "center" }); // clear of the menu
    }
    again.current = false;
  }, [state]);

  function write(next: string) {
    draft = next;
    setText(next);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (state !== "writing") return;
    if (!kind) return setError("Choose what it is about first.");
    if (!text.trim()) return setError("Write a few words first.");
    if (length > MAX) return setError(`The most is ${MAX} characters. Take ${length - MAX} away.`);
    setState("sending");
    setError(null);
    try {
      await sendFeedback(kind, text);
      write("");
      setState("sent");
    } catch (reason) {
      setError(why(reason));
      setState("writing");
    }
  }

  if (state === "sent") {
    return (
      <div ref={thanks} tabIndex={-1} role="status" className="flex flex-col items-start gap-2 focus:outline-none">
        <BigTitle as="p">Thank you, it is sent</BigTitle>
        <Button
          variant="text"
          className="-ml-3"
          onClick={() => {
            again.current = true;
            setKind(start);
            setState("writing");
          }}
        >
          Write another one
        </Button>
      </div>
    );
  }
  return (
    <form aria-label="Feedback" onSubmit={submit} noValidate className="flex flex-col gap-4">
      <Segmented
        label="What is it about?"
        options={KINDS}
        room="5.5rem"
        value={kind}
        onChange={(next) => {
          setKind(next);
          setError(null);
        }}
      />
      <div>
        <label htmlFor={id} className={LABEL}>
          Your message
        </label>
        <textarea ref={box} id={id} rows={6} readOnly={state === "sending"} value={text} onChange={(e) => write(e.target.value)} aria-describedby={`${id}-left`} className={TEXTAREA} />
        <p id={`${id}-left`} className={length > MAX - 200 ? HELP : "hidden"}>
          {length > MAX ? `${length - MAX} characters too many` : `${MAX - length} characters left`}
        </p>
      </div>
      {error && <FormError key={error}>{error}</FormError>}
      <Button type="submit" className="w-full" disabled={state === "sending"}>
        {state === "sending" ? "Sending…" : "Send"}
      </Button>
    </form>
  );
}
