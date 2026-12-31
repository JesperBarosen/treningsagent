import { useEffect, useEffectEvent, useRef, useState } from "react";

/** The mark on the history entry that a form in the place of its page has for itself. */
const MARK = "treningsagentForm";
const atForm = () => Boolean((window.history.state as Record<string, unknown> | null)?.[MARK]);

/** For a form that takes its page's place without an address of its own: the phone's Back closes
 *  the form and not the page. It gets a history entry for that, and every way out goes back over
 *  it, so none is left behind. With something that is not saved, Back and Cancel ask first
 *  (`asking`, components/leave-question.tsx). */
export function useFormBack({ dirty, onClose }: { dirty: boolean; onClose: () => void }) {
  const [asking, setAsking] = useState(false);
  /** The user has said that it may close. */
  const done = useRef(false);
  /** The page is on the screen. Next keeps it, hidden, when the user goes on to another page. */
  const shown = useRef(false);

  /** What had the focus before the question took it. */
  const from = useRef<HTMLElement | null>(null);

  function ask() {
    if (!asking) from.current = document.activeElement as HTMLElement | null;
    setAsking(true);
  }

  const onPop = useEffectEvent(() => {
    if (atForm()) return;
    if (done.current || !dirty) return onClose();
    window.history.forward(); // the form stays, and so does its entry
    ask();
  });

  useEffect(() => {
    if (!atForm()) window.history.pushState({ [MARK]: true }, "");
    shown.current = true;
    window.addEventListener("popstate", onPop);
    return () => {
      shown.current = false;
      window.removeEventListener("popstate", onPop);
    };
  }, []);

  /** Close it: it is saved, or what is in it may go. */
  function close() {
    if (done.current) return; // a second tap, before the first has gone back
    done.current = true;
    if (shown.current && atForm()) window.history.back();
    else onClose();
  }

  return {
    asking,
    close,
    cancel: () => (dirty ? ask() : close()),
    keep: () => {
      setAsking(false);
      from.current?.focus({ preventScroll: true });
    },
  };
}
