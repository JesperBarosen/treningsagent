// #110: an empty state filtered to one sport names that sport, in the title too.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { noneYetTitle, todayIso } from "@/lib/format";

const getSessions = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  getSessions,
}));

const { SessionsView } = await import("@/app/sessions/sessions-view");

describe("empty states name the chosen sport", () => {
  it("has a title for every sport", () => {
    expect(["running", "climbing", "strength", "other"].map((s) => noneYetTitle(s as "running"))).toEqual([
      "No runs yet",
      "No climbing yet",
      "No strength training yet",
      "No other training yet",
    ]);
  });

  // Sessions (fix/redesign-polish): a filter with no matches this month says
  // which filter is on, with a button that clears it.
  it.each([
    ["Climbing", "climbing"],
    ["Strength", "strength"],
    ["Other", "other"],
  ])("Sessions filtered to %s", async (filter, word) => {
    const month = new Date().toLocaleDateString("en-GB", { month: "long" });
    getSessions.mockResolvedValue([{ id: 1, sport: "running", date: todayIso(), duration_min: 30, effort: 5 }]);
    render(<SessionsView />);
    await userEvent.click(await screen.findByRole("radio", { name: filter }));
    expect(screen.getByText(`No ${word} sessions in ${month}. Filter: ${filter}.`)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Clear filter" }));
    expect(screen.getByRole("radio", { name: "All" })).toBeChecked();
  });

  it("says when nothing is logged in the month, with a way to log", async () => {
    getSessions.mockResolvedValue([{ id: 1, sport: "running", date: "2025-12-15", duration_min: 30, effort: 5 }]);
    render(<SessionsView />);
    const month = new Date().toLocaleDateString("en-GB", { month: "long" });
    expect(await screen.findByText(`Nothing logged in ${month}.`)).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Log a session" })[0]).toHaveAttribute("href", "/log");
  });
});
