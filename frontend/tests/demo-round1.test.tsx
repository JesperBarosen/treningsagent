// D11 to D14, and the smaller points from the first review.
import { configure, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlannedSession } from "@/lib/api";

configure({ asyncUtilTimeout: 10_000 });
vi.setConfig({ testTimeout: 30_000 });

vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@supabase/ssr", () => ({ createBrowserClient: () => ({ auth: {} }) }));
const rules = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  getResearchRules: rules,
}));

const root = join(__dirname, "..");
const source = (f: string) => readFileSync(join(root, f), "utf8");
const at = (path: string) => window.history.pushState({}, "", path);

beforeEach(() => at("/demo"));
afterEach(() => vi.useRealTimers());

describe("D11: main buttons lead to a demo page", () => {
  it.each(["session", "log", "review"])("/demo/%s is a real page", (page) => {
    expect(existsSync(join(root, "app", "demo", page, "page.tsx"))).toBe(true);
  });

  it("the Dashboard's back button goes to Today", async () => {
    const { PageHeader } = await import("@/components/page-header");
    at("/demo/dashboard");
    render(<PageHeader title="Dashboard" back="/you" />);
    expect(screen.getByRole("link", { name: "Back" })).toHaveAttribute("href", "/demo");
  });
});

describe("D12: the line says what does not change", () => {
  it.each(["/demo", "/demo/dashboard"])("on %s", async (path) => {
    const { DemoBar } = await import("@/components/demo/demo-bar");
    at(path);
    render(<DemoBar />);
    expect(screen.getByTestId("demo-bar")).toHaveTextContent(
      "Sample athlete. Changes disappear when you reload. Charts and load stay the same.",
    );
  });
});

describe("D13", () => {
  it("offers all four questions again once each was asked", async () => {
    const { useDemoReplies } = await import("@/components/demo/demo-chat");
    const { demoSuggestions } = await import("@/lib/demo/backend");
    const questions = await demoSuggestions();
    function Chips({ asked }: { asked: number }) {
      const items = questions.slice(0, asked).map((q, i) => ({ id: String(i), role: "user" as const, text: q.send }));
      return <p data-testid="chips">{useDemoReplies(items)!.map((q) => q.label).join("|")}</p>;
    }
    at("/demo/coach");
    const view = render(<Chips asked={3} />);
    await waitFor(() => expect(screen.getByTestId("chips")).toHaveTextContent("My knee hurts"));
    expect(screen.getByTestId("chips").textContent!.split("|")).toHaveLength(1);
    view.rerender(<Chips asked={4} />);
    expect(screen.getByTestId("chips").textContent!.split("|")).toHaveLength(4);
  });

  it("shows one day after midnight: the data follows the date the screens use", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 23, 23, 50));
    const { demoRequest } = await import("@/lib/demo/backend");
    type Plans = { current: { today: string; sessions: { date: string; state: string }[] } };
    expect((await demoRequest<Plans>("/plans")).current.today).toBe("2026-12-23");
    vi.setSystemTime(new Date(2026, 11, 24, 0, 10));
    const { current } = await demoRequest<Plans>("/plans");
    expect(current.today).toBe("2026-12-24");
    expect(current.sessions.filter((s) => s.state === "today").map((s) => s.date)).toEqual(["2026-12-24"]);
  });
});

describe("D14: nothing another page left in memory", () => {
  it("the Why sheet asks again in the demo", async () => {
    const { WhySessionSheet } = await import("@/components/why-session-sheet");
    const session = { id: 1, date: "2026-12-23", sport: "running", title: "Run", target: {}, week: 1 } as PlannedSession;
    const rule = (text: string) => ({ rules: { L1a: { text, sources: [] } } });
    rules.mockResolvedValueOnce(rule("the signed-in user's own rule")).mockResolvedValue(rule("the demo's rule"));
    at("/plan");
    const real = render(<WhySessionSheet session={session} kind="build" onClose={() => {}} />);
    await waitFor(() => expect(rules).toHaveBeenCalledTimes(1));
    real.unmount();
    at("/demo/plan");
    render(<WhySessionSheet session={session} kind="build" onClose={() => {}} />);
    await waitFor(() => expect(rules).toHaveBeenCalledTimes(2));
  });

  it("the way into the demo loads the page anew, so no memory comes along", () => {
    expect(source("components/demo/try-demo.tsx")).not.toMatch(/from "next\/link"/);
  });
});

describe("smaller points", () => {
  it("supabaseBrowser throws in the demo", async () => {
    const { supabaseBrowser } = await import("@/lib/supabase/client");
    expect(() => supabaseBrowser()).toThrow(/demo/);
    at("/plan");
    expect(() => supabaseBrowser()).not.toThrow();
  });

  it("a skipped week stays skipped, in memory", async () => {
    const { getWeekReview, saveWeekReview } = await import("@/lib/week-review");
    expect(await getWeekReview("2026-12-14")).toBeNull();
    await saveWeekReview("2026-12-14", { status: "skipped", note: null });
    expect(await getWeekReview("2026-12-14")).toEqual({ status: "skipped", note: null });
  });

  it("a recorded plan says that its dates were moved, and an answer without dates does not", async () => {
    const { DemoAnswerNote } = await import("@/components/demo/demo-chat");
    const { demoNotes } = await import("@/lib/demo/chat-store");
    demoNotes.set("reply", { kind: "recorded", recordedOn: "2026-12-23", movedDates: true, steps: [] });
    demoNotes.set("no dates", { kind: "recorded", recordedOn: "2026-12-23", movedDates: false, steps: [] });
    const { rerender } = render(<DemoAnswerNote text="reply" />);
    expect(screen.getByText(/dates are moved/)).toBeInTheDocument();
    rerender(<DemoAnswerNote text="no dates" />);
    expect(screen.getByText(/Recorded answer/)).toBeInTheDocument();
    expect(screen.queryByText(/dates are moved/)).toBeNull();
  });

  // The redesign may change test ids, tags and inline styles: the demo's CSS
  // hangs only on attributes made for it.
  it("demo.css selects only data-demo attributes, and the screens set them", async () => {
    const selectors = source("app/demo/demo.css").replace(/\/\*[\s\S]*?\*\//g, "").match(/[^{}]+(?=\{)/g)!;
    for (const s of selectors) expect(s.trim()).toMatch(/^(\[data-demo(-[a-z]+)?(="[a-z]+")?\]\s*)+$/);
    expect(source("app/chat.tsx")).toMatch(/data-demo-column=\{keyboard\.height !== null \? "typing" : "rest"\}/);
    const { PageHeader } = await import("@/components/page-header");
    const { container } = render(<PageHeader title="Plan" />);
    expect(container.querySelector("header")).toHaveAttribute("data-demo-header");
  });
});

describe("the chat after all four", () => {
  it("can ask the first question again without typing", async () => {
    const { Chat } = await import("@/app/chat");
    at("/demo/coach");
    render(<Chat />);
    const labels = ["How long should I taper?", "Am I improving?", "My knee hurts", "Plan my half marathon"];
    for (const [i, name] of labels.entries()) {
      await userEvent.click(await screen.findByRole("button", { name }));
      await waitFor(() => expect(screen.getAllByText(/^Recorded answer/)).toHaveLength(i + 1));
    }
    for (const name of labels) expect(screen.getByRole("button", { name })).toBeEnabled();
  });
});
