import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LongText } from "@/components/long-text";
import { plannedAsSession, workoutNote } from "@/lib/plans";
import type { PlannedSession } from "@/lib/api";
import { stepsFor } from "@/lib/workout";

const LONG = Array.from({ length: 12 }, (_, i) => `${i + 1}. Squat 3 x 5 at 60 kg, two minutes of rest between the sets`).join("\n");
const strength = { title: "Gym A", sport: "strength", target: { duration_min: 70, workout: LONG } } as PlannedSession;

describe("a long text of the user's own plan", () => {
  it("shows its start, and all of it after a tap", () => {
    render(<LongText text={LONG} />);
    const text = screen.getByText(/1\. Squat/);
    expect(text.className).toContain("line-clamp");
    expect(text.textContent).toBe(LONG);
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(text.className).not.toContain("line-clamp");
    expect(screen.getByRole("button", { name: "Show less" })).toHaveAttribute("aria-expanded", "true");
  });

  it("has no button when it is short", () => {
    render(<LongText text="6 x 800 m at 10 km pace" />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("does not go in the note of the logged session, and a short one still does", () => {
    expect(plannedAsSession({ ...strength, date: "2026-12-28" }, "2026-12-28").notes).toBeNull();
    expect(workoutNote({ title: "Tempo", target: { workout: "6 x 800 m" } })).toBe("Tempo: 6 x 800 m");
  });

  it("gives one step for the whole session, and no reps read from its lines", () => {
    expect(stepsFor(strength)).toHaveLength(1);
  });
});
