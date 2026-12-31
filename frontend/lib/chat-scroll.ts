// Where Coach's messages area stands (#144). A message sits right above the composer,
// but an answer taller than the room opens where it starts. After that the reader's place
// is theirs: only someone who is at the end follows the end, when the keyboard takes room
// or something is added there.

import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

/** This near the end counts as at the end: the line about a new chat under it is not read. */
const NEAR_PX = 48;
/** The keyboard closes this soon after a press that takes the focus from the field. */
const PRESS_MS = 600;
/** The space over an answer that opens where it starts. */
const OVER_PX = 12;

/** To the end, or to the start of the last answer when that is above the room. True at the end. */
function put(el: HTMLElement, to: "end" | "answer"): boolean {
  el.scrollTop = el.scrollHeight;
  const last = to === "answer" ? el.querySelector("ol[aria-label=Conversation] > li:last-child") : null;
  const over = last ? el.getBoundingClientRect().top - last.getBoundingClientRect().top : 0;
  if (over <= 0) return true;
  el.scrollTop -= over + OVER_PX;
  return false;
}

export function useChatScroll(
  area: RefObject<HTMLDivElement | null>,
  { chat, count, busy, ready, saved, room }: {
    /** The chat on the screen, and how many messages it has. */
    chat: string | null;
    count: number;
    /** The coach is thinking. */
    busy: boolean;
    /** The messages are drawn. */
    ready: boolean;
    /** A line about it stands at the end. */
    saved: boolean | undefined;
    /** The height above the phone's keyboard, null while nobody types. */
    room: number | null;
  },
) {
  const atEnd = useRef(true);
  /** The last known place, and the place this hook chose. */
  const top = useRef(0);
  const chosen = useRef<number | null>(null);
  /** When a finger last landed on the messages. */
  const pressed = useRef(-Infinity);
  const was = useRef<{ chat: string | null; count: number } | null>(null);

  const go = useCallback((el: HTMLElement, to: "end" | "answer") => {
    atEnd.current = put(el, to);
    top.current = chosen.current = el.scrollTop;
  }, []);

  useLayoutEffect(() => {
    const el = area.current;
    if (!el || !ready) return;
    const onScroll = () => {
      const near = el.scrollHeight - el.clientHeight - el.scrollTop <= NEAR_PX;
      // Less room under the same place is not the reader's move: only up is.
      atEnd.current = near || (atEnd.current && el.scrollTop >= top.current);
      top.current = el.scrollTop;
    };
    const onPress = () => {
      pressed.current = performance.now();
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("pointerdown", onPress, { passive: true });
    return () => {
      el.removeEventListener("pointerdown", onPress);
      el.removeEventListener("scroll", onScroll);
      was.current = null; // left, or another chat opens: the next time is an opening
    };
  }, [area, ready]);

  useLayoutEffect(() => {
    const el = area.current;
    if (!el || !ready) return;
    const before = was.current;
    was.current = { chat, count };
    if (busy) return go(el, "end"); // what the user just sent
    const opened = !before || !before.count || (before.chat !== null && before.chat !== chat);
    const news = opened || before.count !== count;
    const untouched = chosen.current !== null && Math.abs(top.current - chosen.current) < 2;
    if (news && (opened || atEnd.current || untouched)) go(el, "answer");
    else if (atEnd.current) go(el, "end");
  }, [go, area, chat, count, busy, ready, saved]);

  // The keyboard opens or closes, and the menu goes or comes back with it. A press on a card
  // closes it too, and then the list lies still, or the button would move from under the finger.
  useLayoutEffect(() => {
    const pressing = room === null && performance.now() - pressed.current < PRESS_MS;
    if (area.current && atEnd.current && !pressing) go(area.current, "end");
  }, [go, area, room]);
}
