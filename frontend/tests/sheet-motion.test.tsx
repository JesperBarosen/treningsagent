import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BottomSheet, SHEET_CLOSE_MS } from "@/components/bottom-sheet";
import { PaperSheet } from "@/components/paper-sheet";
import type { Citation } from "@/lib/api";

const LIVE: Citation = { claim_id: "pmid:123", cite: "Saunders 2019", paper_key: "pmid:123", evidence: null, live: true };

// jsdom runs no transitions, so these check the classes that make them run.

describe("the bottom sheet's motion", () => {
  it("keeps visibility in the transition, so closing slides out before it hides", () => {
    const { rerender } = render(
      <BottomSheet open onClose={() => {}} title="Sheet">
        <p>Body</p>
      </BottomSheet>,
    );
    rerender(
      <BottomSheet open={false} onClose={() => {}} title="Sheet">
        <p>Body</p>
      </BottomSheet>,
    );
    const sheet = screen.getByRole("dialog", { hidden: true });
    expect(sheet).toHaveClass("invisible");
    expect(sheet.className).toMatch(/transition-\[[^\]]*visibility/);
  });

  it("slides in a sheet that mounts already open", () => {
    render(
      <BottomSheet open onClose={() => {}} title="Sheet">
        <p>Body</p>
      </BottomSheet>,
    );
    expect(screen.getByRole("dialog")).toHaveClass("starting:translate-y-[115%]", "starting:opacity-0");
    expect(screen.getByTestId("sheet-backdrop")).toHaveClass("starting:opacity-0");
  });
});

describe("the paper sheet", () => {
  it("stays mounted, closed, while it slides out, then unmounts", () => {
    vi.useFakeTimers();
    try {
      const { rerender } = render(<PaperSheet citation={LIVE} onClose={() => {}} />);
      expect(screen.getByRole("dialog", { name: "Saunders 2019" })).toBeInTheDocument();

      rerender(<PaperSheet citation={null} onClose={() => {}} />);
      // Closed for assistive tech at once, but still there for the slide.
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.getByRole("dialog", { hidden: true })).toHaveAttribute("aria-hidden", "true");
      expect(screen.getByTestId("live-paper-details")).toBeInTheDocument();

      act(() => vi.advanceTimersByTime(SHEET_CLOSE_MS));
      expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("renders nothing until a chip is opened", () => {
    render(<PaperSheet citation={null} onClose={() => {}} />);
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
  });
});
