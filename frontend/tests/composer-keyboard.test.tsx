// Coach on a phone with the on-screen keyboard (#138, #144): a fixed-height
// column whose messages area is the only scroll container and whose last child
// is the composer. While typing, the tab bar steps aside and the column ends at
// the keyboard (lib/keyboard.ts). jsdom has no keyboard, so
// window.visualViewport, matchMedia and requestAnimationFrame are stubbed.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import tailwindcss from "@tailwindcss/postcss";
import postcss from "postcss";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({ auth: {} }),
  accessToken: async () => "tok",
  currentUserId: async () => "user-1",
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  sendChat: vi.fn(),
  getTrainingLoad: () => Promise.reject(new Error("not under test")),
  getGoals: () => Promise.reject(new Error("not under test")),
  getProfile: () => Promise.reject(new Error("not under test")),
}));

const { Chat } = await import("@/app/chat");
const { BLUR_GRACE_MS, KEYBOARD_ATTR, resetDocumentScroll, visibleHeight } = await import("@/lib/keyboard");

/** A visualViewport stand-in: a layout viewport of 800 px with `height` visible. */
class FakeViewport extends EventTarget {
  height = 800;
  offsetTop = 0;
  /** The keyboard opens (or closes, with 0) and iOS fires resize. */
  keyboard(px: number) {
    this.height = 800 - px;
    this.dispatchEvent(new Event("resize"));
  }
}

let viewport: FakeViewport;
let frames: number;
function phone(isPhone: boolean) {
  window.matchMedia = vi.fn().mockReturnValue({ matches: isPhone }) as unknown as typeof window.matchMedia;
}

beforeEach(() => {
  localStorage.clear();
  viewport = new FakeViewport();
  Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true });
  Object.defineProperty(window, "innerHeight", { value: 800, configurable: true });
  Object.defineProperty(window, "scrollY", { value: 0, configurable: true, writable: true });
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  frames = 0;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    frames += 1;
    return setTimeout(() => cb(0), 0) as unknown as number;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  phone(true);
});

afterEach(() => {
  document.documentElement.removeAttribute(KEYBOARD_ATTR);
  vi.unstubAllGlobals();
});

const wait = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)));
const nextFrame = () => wait(5);

describe("the helpers", () => {
  it("visibleHeight is the visual viewport's height, or the window's without one", () => {
    expect(visibleHeight()).toBe(800);
    viewport.height = 480.4;
    expect(visibleHeight()).toBe(480);
    Object.defineProperty(window, "visualViewport", { value: undefined, configurable: true });
    expect(visibleHeight()).toBe(800);
  });

  it("resetDocumentScroll puts the document back at the top only when iOS moved it", () => {
    resetDocumentScroll();
    expect(window.scrollTo).not.toHaveBeenCalled();
    Object.defineProperty(window, "scrollY", { value: 140, configurable: true });
    resetDocumentScroll();
    expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
  });
});

describe("Coach as a fixed-height column", () => {
  async function coach() {
    render(<Chat />);
    const input = await screen.findByLabelText("Message");
    return { input, column: screen.getByTestId("coach"), messages: screen.getByTestId("messages"), composer: screen.getByTestId("composer") };
  }

  it("is the full screen tall on a phone and starts under a wide screen's menu, with the messages area as the only scroller and the composer last", async () => {
    const { column, messages, composer } = await coach();
    expect(column).toHaveClass("fixed", "top-(--top-menu-h)", "h-[calc(100dvh-var(--top-menu-h))]", "flex", "flex-col", "pb-tab-bar");
    expect(column.style.height).toBe("");
    expect(messages).toHaveClass("min-h-0", "flex-1", "overflow-y-auto", "overscroll-contain");
    // The composer is in the column's flow, its last child, not fixed on its own.
    expect(composer).not.toHaveClass("fixed");
    expect(composer.parentElement!.lastElementChild).toBe(composer);
    // One outlined bar: it ends the column, so nothing scrolls
    // behind it; the send button sits inside it.
    expect(composer).toHaveClass("flex-none");
    const bar = composer.querySelector("form")!;
    expect(bar).toHaveClass("border-control", "min-h-14", "rounded-md");
    expect(within(bar).getByRole("button", { name: "Send" })).toHaveClass("bg-accent", "rounded-md");
    expect(document.documentElement.hasAttribute(KEYBOARD_ATTR)).toBe(false);
  });

  it("a tapped quick reply takes no focus, so nothing moves before the first tap lands", async () => {
    await coach();
    const chip = screen.getByRole("button", { name: /Log a session/ });
    expect(fireEvent.mouseDown(chip)).toBe(false); // prevented: the chip gets no focus
    expect(document.documentElement.hasAttribute(KEYBOARD_ATTR)).toBe(false);
    fireEvent.click(chip);
    expect(screen.getByLabelText("Message")).toHaveValue("Ran  km in  min today, effort ");
  });

  it("ends at the keyboard while typing, hides the tab bar and resets the document's scroll", async () => {
    const { input, column, composer } = await coach();
    Object.defineProperty(window, "scrollY", { value: 120, configurable: true }); // iOS scrolled on focus
    act(() => input.focus());
    expect(document.documentElement.hasAttribute(KEYBOARD_ATTR)).toBe(true);
    expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
    expect(column.style.height).toBe("800px");
    expect(column.style.paddingBottom).toBe("0px"); // no tab bar room while it's hidden

    act(() => viewport.keyboard(320));
    await nextFrame();
    expect(column.style.height).toBe("480px");
    expect(composer).toHaveClass("pb-2"); // right on the keyboard

    act(() => viewport.keyboard(0)); // keyboard down, still focused (a hardware keyboard)
    await nextFrame();
    expect(column.style.height).toBe("800px");
    expect(composer).toHaveClass("pb-[max(0.75rem,env(safe-area-inset-bottom))]");
  });

  it("follows resize only, at most once a frame, never scroll", async () => {
    const { input, column } = await coach();
    act(() => input.focus());
    await nextFrame();
    const before = frames;
    act(() => {
      viewport.height = 500;
      viewport.dispatchEvent(new Event("resize"));
      viewport.height = 470;
      viewport.dispatchEvent(new Event("resize"));
      viewport.height = 460;
      viewport.dispatchEvent(new Event("resize"));
    });
    expect(frames - before).toBe(1); // three resizes, one frame
    await nextFrame();
    expect(column.style.height).toBe("460px");
    // iOS panning the document fires scroll, not resize: the height stays.
    act(() => {
      viewport.height = 300;
      viewport.dispatchEvent(new Event("scroll"));
    });
    await nextFrame();
    expect(column.style.height).toBe("460px");
  });

  it("keeps the last message right above the composer: the messages area scrolls to its end", async () => {
    const { input, messages } = await coach();
    let top = 0;
    Object.defineProperty(messages, "scrollHeight", { configurable: true, get: () => 1200 });
    Object.defineProperty(messages, "scrollTop", { configurable: true, get: () => top, set: (v: number) => (top = v) });
    act(() => input.focus());
    act(() => viewport.keyboard(300));
    await nextFrame();
    expect(top).toBe(1200);

    // The user scrolled up to a card and presses its button: the keyboard goes away, and nothing jumps.
    top = 300;
    fireEvent.scroll(messages);
    act(() => input.blur());
    act(() => viewport.keyboard(0));
    await nextFrame();
    await wait(BLUR_GRACE_MS + 50);
    expect(top).toBe(300);
  });

  /** jsdom draws nothing: a list of messages with `before` px over the last one, which is `last` px
   *  tall, in a room of 500 px that ends at the keyboard. Its scroll place is kept in range, as a browser does. */
  function drawn(before: number, last: number) {
    let top = 0;
    let lost = 0;
    const area = () => screen.getByTestId("messages");
    const room = () => viewport.height - 300 - lost;
    const range = (v: number) => Math.max(0, Math.min(v, before + last - room()));
    const of = <K extends "scrollHeight" | "clientHeight" | "scrollTop">(name: K, get: () => number, set?: (v: number) => void) => {
      const old = Object.getOwnPropertyDescriptor(Element.prototype, name)!;
      Object.defineProperty(Element.prototype, name, { configurable: true, get, set });
      return () => Object.defineProperty(Element.prototype, name, old);
    };
    const undo = [of("scrollHeight", () => before + last), of("clientHeight", room), of("scrollTop", () => top, (v) => (top = range(v)))];
    const rect = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return { top: this.matches("li") ? before - top : 0 } as DOMRect;
    });
    cleanDrawing = () => (undo.forEach((u) => u()), rect.mockRestore());
    return {
      top: () => top,
      end: () => range(Infinity),
      /** Something else takes room from the list. */
      lose: (px: number) => void (lost += px),
      /** The reader's own finger. */
      scroll: (to: number) => {
        top = range(to);
        fireEvent.scroll(area());
      },
    };
  }
  let cleanDrawing = () => {};
  afterEach(() => cleanDrawing());

  async function ask(input: HTMLElement) {
    const { sendChat } = await import("@/lib/api");
    vi.mocked(sendChat).mockResolvedValue({ reply: "Run 10 km on Sunday.", history: [], conversation_id: "c1", logged_sessions: [] } as unknown as Awaited<ReturnType<typeof sendChat>>);
    fireEvent.change(input, { target: { value: "Can I run?" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await screen.findByText("Run 10 km on Sunday.");
  }
  async function openKeyboard(input: HTMLElement) {
    act(() => input.focus());
    act(() => viewport.keyboard(300));
    await nextFrame();
  }

  it("opens an answer taller than the room where it starts, and a tap in the field keeps that place", async () => {
    const list = drawn(400, 900);
    const { input } = await coach();
    await ask(input);
    expect(list.top()).toBe(400 - 12);
    await openKeyboard(input);
    expect(list.top()).toBe(400 - 12);
  });

  it("keeps the place of a reader who has scrolled up when the keyboard opens", async () => {
    const list = drawn(1400, 100);
    const { input } = await coach();
    await ask(input);
    list.scroll(650);
    await openKeyboard(input);
    expect(list.top()).toBe(650);
  });

  it("puts a short answer right above the field, and keeps it there when the keyboard opens", async () => {
    const list = drawn(1400, 100);
    const { input } = await coach();
    await ask(input);
    expect(list.top()).toBe(1000); // the end, in a room of 500 px
    await openKeyboard(input);
    expect(list.top()).toBe(1300); // the end, in the 200 px that are left
  });

  it("stays at the end when the field loses the focus, but lies still under a finger on a card", async () => {
    const list = drawn(1400, 100);
    const { input, messages } = await coach();
    await ask(input);
    await openKeyboard(input);
    const blur = async () => {
      act(() => input.blur());
      await wait(BLUR_GRACE_MS + 50);
    };
    list.lose(60); // the menu is back
    await blur();
    expect(list.top()).toBe(list.end());

    act(() => input.focus());
    const was = list.top();
    list.lose(60);
    fireEvent.pointerDown(messages);
    await blur();
    expect(list.top()).toBe(was);
  });

  it("follows the end for one who has read a tall answer to its end", async () => {
    const list = drawn(400, 900);
    const { input } = await coach();
    await ask(input);
    list.scroll(list.end());
    await openKeyboard(input);
    expect(list.top()).toBe(list.end());
  });

  it("leaves one who has scrolled up during the wait where they are when the answer comes", async () => {
    const list = drawn(1400, 100);
    const { sendChat } = await import("@/lib/api");
    type Answer = Awaited<ReturnType<typeof sendChat>>;
    let come!: (a: Answer) => void;
    vi.mocked(sendChat).mockReturnValue(new Promise<Answer>((r) => (come = r)));
    const { input } = await coach();
    fireEvent.change(input, { target: { value: "Can I run?" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(list.top()).toBe(1000)); // the end, for what was just sent
    list.scroll(200);
    await act(async () => come({ reply: "Run 10 km on Sunday.", history: [], conversation_id: "c1", logged_sessions: [] } as unknown as Answer));
    await screen.findByText("Run 10 km on Sunday.");
    expect(list.top()).toBe(200);
  });

  it("keeps its place while focus moves inside the composer, e.g. to Send", async () => {
    const { input, column } = await coach();
    act(() => input.focus());
    act(() => viewport.keyboard(300));
    await nextFrame();
    fireEvent.blur(input, { relatedTarget: screen.getByRole("button", { name: "Send" }) });
    await wait(BLUR_GRACE_MS + 50);
    expect(document.documentElement.hasAttribute(KEYBOARD_ATTR)).toBe(true);
    expect(column.style.height).toBe("500px");
  });

  it("looks as before once focus leaves: 100dvh, tab bar back", async () => {
    const { input, column } = await coach();
    act(() => input.focus());
    act(() => viewport.keyboard(300));
    await nextFrame();
    act(() => input.blur());
    expect(document.documentElement.hasAttribute(KEYBOARD_ATTR)).toBe(true); // not yet: a tap lands first
    await wait(BLUR_GRACE_MS + 50);
    expect(document.documentElement.hasAttribute(KEYBOARD_ATTR)).toBe(false);
    expect(column.style.height).toBe("");
    act(() => viewport.keyboard(200)); // a later resize no longer changes anything
    await nextFrame();
    expect(column.style.height).toBe("");
  });

  it("does nothing on a larger screen, where there is no tab bar", async () => {
    phone(false);
    const { input, column } = await coach();
    act(() => input.focus());
    act(() => viewport.keyboard(300));
    await nextFrame();
    expect(document.documentElement.hasAttribute(KEYBOARD_ATTR)).toBe(false);
    expect(column.style.height).toBe("");
  });
});

describe("the CSS", () => {
  async function css() {
    const root = join(__dirname, "..");
    const from = join(root, "app", "globals.css");
    return (await postcss([tailwindcss({ base: root })]).process(readFileSync(from, "utf8"), { from })).css;
  }

  it("hides the tab bar below 768 px while the composer has focus", async () => {
    const out = await css();
    const at = out.indexOf(":root[data-composer-focus] [data-tab-bar] {");
    expect(at).toBeGreaterThan(-1);
    expect(out.slice(at, out.indexOf("}", at))).toMatch(/display:\s*none/);
    const media = [...out.slice(0, at).matchAll(/@media ([^{]+)\{/g)].at(-1)?.[1].trim();
    expect(media).toMatch(/max-width:\s*47\.99rem|width\s*<\s*48rem|width\s*<=\s*47\.99rem/);
  });

  it("has no top bar to start below: the column starts at the top at every width", async () => {
    const out = await css();
    expect(out).not.toMatch(/--top-bar-h|--coach-top/);
    expect(readFileSync(join(__dirname, "..", "components", "nav.tsx"), "utf8")).not.toMatch(/function TopBar/);
  });

  it("marks the tab bar so the rule can find it", () => {
    expect(readFileSync(join(__dirname, "..", "components", "nav.tsx"), "utf8")).toContain("data-tab-bar");
  });
});
