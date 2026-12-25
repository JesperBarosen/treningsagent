// C2: the pull up for a new chat (lib/pull.ts, components/pull-new-chat.tsx).
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PullNewChat } from "@/components/pull-new-chat";
import { PULL_PX, pullMove, pullStart, STILL_MS } from "@/lib/pull";

const at = (x: number, y: number) => ({ x, y });
const ready = { atEnd: true, stillFor: 1000, free: true };

describe("the rule", () => {
  it("starts only at the end of a list that lies still, with nothing in the way", () => {
    expect(pullStart(at(100, 400), ready)).not.toBeNull();
    expect(pullStart(at(100, 400), { ...ready, atEnd: false })).toBeNull();
    expect(pullStart(at(100, 400), { ...ready, stillFor: STILL_MS - 1 })).toBeNull(); // momentum
    expect(pullStart(at(100, 400), { ...ready, free: false })).toBeNull();
  });

  it("fills with the way up, and is full at the threshold", () => {
    const start = pullStart(at(100, 400), ready)!;
    expect(pullMove(start, at(100, 400 - PULL_PX / 2))!.progress).toBeCloseTo(0.5);
    expect(pullMove(start, at(100, 400 - PULL_PX + 1))!.progress).toBeLessThan(1);
    expect(pullMove(start, at(100, 400 - PULL_PX))!.progress).toBe(1);
    expect(pullMove(start, at(100, 0))!.progress).toBe(1);
  });

  it("goes back with the finger", () => {
    const full = pullMove(pullStart(at(100, 400), ready)!, at(100, 400 - PULL_PX))!;
    expect(pullMove(full, at(100, 380))!.progress).toBeLessThan(1);
    expect(pullMove(full, at(100, 420))!.progress).toBe(0);
  });

  it("is over for good when the first move is down or sideways", () => {
    const start = pullStart(at(100, 400), ready)!;
    expect(pullMove(start, at(100, 410))).toBeNull();
    expect(pullMove(start, at(130, 390))).toBeNull();
    // Too small to say which way: it waits.
    expect(pullMove(start, at(101, 401))!.progress).toBe(0);
  });
});

describe("a finger on the messages", () => {
  const onPull = vi.fn();
  const free = vi.fn(() => true);
  let top = 0;

  function List() {
    const ref = useRef<HTMLDivElement>(null);
    return (
      <PullNewChat scrollRef={ref} hint free={free} onPull={onPull} className="">
        <p>Last message</p>
        <textarea aria-label="Note text" />
      </PullNewChat>
    );
  }

  function list() {
    const el = screen.getByTestId("messages");
    Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => 1000 });
    Object.defineProperty(el, "clientHeight", { configurable: true, get: () => 400 });
    Object.defineProperty(el, "scrollTop", { configurable: true, get: () => top, set: (v: number) => (top = v) });
    return el;
  }
  const finger = (y: number, x = 100) => ({ touches: [{ clientX: x, clientY: y }], cancelable: true });
  /** `after`: how long the list was left alone before the finger lands. */
  const dragSoon = (after: number, el: Element, ...ys: number[]) => {
    vi.advanceTimersByTime(after);
    fireEvent.touchStart(el, finger(400));
    ys.forEach((y) => fireEvent.touchMove(el, finger(y)));
  };
  const drag = (el: Element, ...ys: number[]) => dragSoon(1000, el, ...ys);
  const letGo = (el: Element) => fireEvent.touchEnd(el, { touches: [] });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "performance"] });
    onPull.mockClear();
    free.mockReset().mockReturnValue(true);
    top = 600; // the end
    render(<List />);
  });
  afterEach(() => vi.useRealTimers());

  it("says what will happen before the release, and starts a new chat on it", () => {
    const el = list();
    expect(screen.getByTestId("pull-hint")).toHaveTextContent("Pull up for a new chat");
    drag(el, 360);
    expect(screen.getByTestId("pull-hint")).toHaveTextContent("Keep pulling for a new chat");
    fireEvent.touchMove(el, finger(400 - PULL_PX - 5));
    expect(screen.getByTestId("pull-hint")).toHaveTextContent("Let go for a new chat");
    expect(onPull).not.toHaveBeenCalled(); // not before the release
    letGo(el);
    expect(onPull).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("pull-hint")).toHaveTextContent("Pull up for a new chat");
  });

  it("does nothing short of the threshold, or after a pull back", () => {
    const el = list();
    drag(el, 400 - PULL_PX + 10);
    letGo(el);
    drag(el, 400 - PULL_PX - 20, 380);
    letGo(el);
    expect(onPull).not.toHaveBeenCalled();
  });

  it("does nothing away from the end, and none for a drag that scrolls to the end", () => {
    const el = list();
    top = 300;
    fireEvent.touchStart(el, finger(400));
    top = 600;
    fireEvent.touchMove(el, finger(100));
    letGo(el);
    expect(onPull).not.toHaveBeenCalled();
  });

  it("does nothing while the list still rolls, also when it has just reached the end", () => {
    const el = list();
    fireEvent.scroll(el);
    dragSoon(STILL_MS - 20, el, 100);
    letGo(el);
    expect(onPull).not.toHaveBeenCalled();
    dragSoon(STILL_MS, el, 100);
    letGo(el);
    expect(onPull).toHaveBeenCalledTimes(1);
  });

  it("does nothing for the last of a row of quick flicks to the end, which moves nothing", () => {
    const el = list();
    top = 500;
    drag(el, 200); // scrolls to the end, and goes on there
    top = 600;
    letGo(el);
    dragSoon(120, el, 200);
    letGo(el);
    dragSoon(120, el, 200);
    letGo(el);
    expect(onPull).not.toHaveBeenCalled();
  });

  it("asks what is in the way at the start and again at the release", () => {
    const el = list();
    free.mockReturnValue(false); // the field has focus or text, or an answer comes
    drag(el, 100);
    letGo(el);
    free.mockReturnValue(true);
    drag(el, 100);
    free.mockReturnValue(false);
    letGo(el);
    expect(onPull).not.toHaveBeenCalled();
  });

  it("lets go of the pull when the phone takes the touch, or a second finger comes", () => {
    const el = list();
    drag(el, 100);
    fireEvent.touchCancel(el);
    letGo(el);
    drag(el, 100);
    fireEvent.touchMove(el, { touches: [{ clientX: 1, clientY: 1 }, { clientX: 9, clientY: 9 }] });
    letGo(el);
    expect(onPull).not.toHaveBeenCalled();
  });

  it("leaves a field inside a card alone", () => {
    list();
    const box = screen.getByLabelText("Note text");
    drag(box, 100);
    letGo(box);
    expect(onPull).not.toHaveBeenCalled();
  });

  it("still fills when the phone has taken the finger, as an iPhone does after a first tiny move", () => {
    const el = list();
    const taken = (y: number) => ({ ...finger(y), cancelable: false });
    vi.advanceTimersByTime(1000);
    fireEvent.touchStart(el, finger(400));
    expect(fireEvent.touchMove(el, finger(398))).toBe(true); // let through: a tap may tremble
    top = 640; // the list stretches past its end
    fireEvent.touchMove(el, taken(300));
    expect(screen.getByTestId("pull-hint")).toHaveTextContent("Keep pulling for a new chat");
    fireEvent.touchMove(el, taken(200));
    letGo(el);
    expect(onPull).toHaveBeenCalledTimes(1);
  });

  it("gives up when the finger that the phone has taken moves the list away from its end", () => {
    const el = list();
    vi.advanceTimersByTime(1000);
    fireEvent.touchStart(el, finger(400));
    top = 500;
    fireEvent.touchMove(el, { ...finger(200), cancelable: false });
    top = 600;
    letGo(el);
    expect(onPull).not.toHaveBeenCalled();
  });

  it("keeps the phone from scrolling only while it pulls", () => {
    const el = list();
    fireEvent.touchStart(el, finger(400));
    expect(fireEvent.touchMove(el, finger(360))).toBe(false); // prevented
    letGo(el);
    fireEvent.touchStart(el, finger(400));
    expect(fireEvent.touchMove(el, finger(440))).toBe(true); // a scroll back up
    act(() => undefined);
  });
});
