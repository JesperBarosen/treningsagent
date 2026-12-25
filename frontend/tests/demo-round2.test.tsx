// D15 to D17: what qa saw after the first fix round.
import { configure, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Goal, PaperSheetData } from "@/lib/api";

configure({ asyncUtilTimeout: 10_000 });
vi.setConfig({ testTimeout: 30_000 });

vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@supabase/ssr", () => ({ createBrowserClient: () => ({ auth: {} }) }));
const claim = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/api")>();
  // The paper sheet's load is replaced where a test sets it; else the real one.
  return { ...real, getResearchClaim: (...args: Parameters<typeof real.getResearchClaim>) => claim(...args) ?? real.getResearchClaim(...args) };
});

const at = (path: string) => window.history.pushState({}, "", path);
beforeEach(() => at("/demo"));

describe("D15: the source sheet opened from Coach", () => {
  it("is not inside Coach's column, whose stacking the tab bar is above", async () => {
    const { Chat } = await import("@/app/chat");
    at("/demo/coach");
    render(<Chat />);
    await userEvent.click(await screen.findByRole("button", { name: "How long should I taper?" }));
    await userEvent.click((await screen.findAllByTestId("citation-chip"))[0]);
    const sheet = await screen.findByRole("dialog");
    expect(screen.getByTestId("coach")).not.toContainElement(sheet);
  });
});

describe("D16: a number of studies is never called people", () => {
  const dir = join(__dirname, "..", "..", "research-library", "papers");
  const claims = Object.values(
    JSON.parse(readFileSync(join(__dirname, "..", "lib", "demo", "data", "research.json"), "utf8")) as Record<string, PaperSheetData>,
  );
  const papers = readdirSync(dir).map((f) => {
    const yaml = readFileSync(join(dir, f), "utf8");
    const size = yaml.match(/^sample_size: (\d+|null)(.*)$/m)!;
    return { key: f.replace(".yaml", ""), size: size[1], countsStudies: size[2].includes("studies, not participants") };
  });

  it.each(papers)("$key", async ({ key, size, countsStudies }) => {
    const paper = claims.find((c) => c.paper_key === key)!;
    expect(paper).toBeDefined();
    claim.mockResolvedValue(paper);
    const { PaperDetails } = await import("@/components/paper-sheet");
    render(<PaperDetails claimId={paper.claim_id} />);
    const text = (await screen.findByTestId("paper-details")).textContent!;
    claim.mockReset();
    if (countsStudies) {
      expect(text).not.toContain(`${size} people`);
      expect(text).toContain(paper.population); // "27 taper studies ..." stays
    } else if (size !== "null") {
      expect(text).toContain(`${size} people`);
    }
  });
});

describe("D17: goals in the demo's memory", () => {
  const api = () => import("@/lib/api");

  it("adds, changes and deletes a grade goal", async () => {
    const { addGoal, changeGoal, deleteGoal, getGoals } = await api();
    const before = await getGoals();
    const added = await addGoal({ kind: "climb_grade", grade: "black", climb_mode: "send", grade_system: "gym", gym_id: 1 });
    expect(added).toMatchObject({ grade: "black", status: "active", progress: { of: 6, reached_on: null } });
    expect((added as Extract<Goal, { kind: "climb_grade" }>).progress.steps).toBeGreaterThan(0);
    expect(await getGoals()).toHaveLength(before.length + 1);
    expect(await changeGoal(added.id, { status: "paused" })).toMatchObject({ status: "paused" });
    await expect(changeGoal(added.id, { target_date: "2020-01-01" })).rejects.toThrow(/past/);
    expect(await changeGoal(added.id, { target_date: "2099-01-01" })).toMatchObject({ target_date: "2099-01-01" });
    await deleteGoal(added.id);
    expect(await getGoals()).toEqual(before);
  });

  it("adds a pace goal that starts from the recent pace", async () => {
    const { addGoal } = await api();
    const added = (await addGoal({ kind: "run_pace", band: "over_15km", target_pace: 5 })) as Extract<Goal, { kind: "run_pace" }>;
    expect(added.progress.now_pace).toBeGreaterThan(5);
    expect(added.progress).toMatchObject({ start_pace: added.progress.now_pace, target_pace: 5, fraction: 0 });
  });

  it("the Dashboard's form ends with the goal on the page", async () => {
    const { GoalsSection } = await import("@/components/goals-panel");
    at("/demo/dashboard");
    render(<GoalsSection />);
    await userEvent.click(await screen.findByRole("button", { name: "Add a goal" }));
    await userEvent.click(screen.getByRole("button", { name: "Add goal" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Add goal" })).not.toBeInTheDocument());
    expect(screen.queryByText("The demo does not do this.")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(4)); // the two sample goals, the pace goal above and this one
  });
});

describe("D17: the coach questions a demo page suggests", () => {
  it("an empty Plan suggests a recorded one", async () => {
    const { getPlans, leavePlan } = await import("@/lib/api");
    const { demoSuggestions } = await import("@/lib/demo/backend");
    await leavePlan((await getPlans()).current!.id);
    const { PlanView } = await import("@/app/plan/plan-view");
    at("/demo/plan");
    render(<PlanView />);
    const link = await screen.findByRole("link", { name: "Ask the coach" });
    const text = link.closest("div")!.parentElement!.textContent!;
    expect(text).not.toContain("send a red");
    expect((await demoSuggestions()).map((q) => q.label).some((label) => text.includes(label))).toBe(true);
  });

  it("the improving answer says which day its numbers are from", async () => {
    const { sendChat } = await import("@/lib/demo/backend").then(async (m) => ({
      sendChat: async (message: string) =>
        (await m.demoRequest<{ reply: string }>("/chat", { method: "POST", body: JSON.stringify({ message }) })).reply,
    }));
    const { DemoAnswerNote } = await import("@/components/demo/demo-chat");
    const { demoSuggestions } = await import("@/lib/demo/backend");
    const questions = await demoSuggestions();
    const ask = (label: string) => sendChat(questions.find((q) => q.label === label)!.send);
    const view = render(<DemoAnswerNote text={await ask("Am I improving?")} />);
    expect(screen.getByText("Based on the log up to Monday.")).toBeInTheDocument();
    view.rerender(<DemoAnswerNote text={await ask("My knee hurts")} />);
    expect(screen.queryByText(/Based on the log/)).not.toBeInTheDocument();
  });
});

describe("D17: Today's sheets", () => {
  beforeEach(() => vi.resetModules()); // the tests above left the plan
  it.each([/^Fri|^Sat|^Sun|^Mon|^Tue|^Wed|^Thu/, /Week load/, /days left/])("%s offers no coach question that has no recorded answer", async (name) => {
    const { default: TodayPage } = await import("@/app/demo/page");
    render(<TodayPage />);
    await userEvent.click((await screen.findAllByRole("button", { name }))[0]);
    await screen.findByRole("dialog");
    expect(screen.queryByText(/Ask the coach/)).toBeNull();
  });
});

it("D17: an empty Coach asks no question about today's session", async () => {
  vi.resetModules();
  at("/demo/coach");
  const { Chat } = await import("@/app/chat");
  render(<Chat />);
  await screen.findByRole("button", { name: "Am I improving?" });
  await new Promise((r) => setTimeout(r, 300)); // the plan and today's log arrive
  expect(screen.queryByText(/How do you feel before|How did the/)).toBeNull();
  expect(screen.getByText("What should we work on today?")).toBeInTheDocument();
});
