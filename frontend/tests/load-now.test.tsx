import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createDemoBackend } from "@/lib/demo/backend";
import type { Plan } from "@/lib/api";

// fix/missed-weeks: after weeks with little running the Plan page says, once and
// neutrally, that the next week is too long now. Otherwise it says nothing.

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/plan" }));
const api = vi.hoisted(() => ({ getPlans: vi.fn(), getGoals: vi.fn(async () => []) }));
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), ...api }));
const { PlanView } = await import("@/app/plan/plan-view");

const TEXT = "Week 3 has 21.3 km of running. Going by your recent running, up to 9.9 km fits better now.";

async function show(load_now: Plan["load_now"]) {
  const { current } = (await createDemoBackend("2026-12-26").request("/plans")) as { current: Plan };
  api.getPlans.mockResolvedValue({ current: { ...current, load_now }, plans: [] });
  render(<PlanView />);
  await screen.findByRole("heading", { level: 1 });
}

describe("a week that is too long after missed weeks", () => {
  it("is one line with a way to the coach", async () => {
    await show({ week: 3, text: TEXT });
    const line = await screen.findByTestId("load-now");
    expect(line).toHaveTextContent(TEXT);
    expect(line).toHaveTextContent("stays as it is");
    expect(line.textContent).not.toMatch(/missed|behind|failed/i);
    expect(within(line).getByRole("link", { name: "Ask the coach for a shorter week" })).toHaveAttribute("href", "/coach");
  });

  it("is not there when the week fits", async () => {
    await show(null);
    expect(screen.queryByTestId("load-now")).toBeNull();
  });
});
