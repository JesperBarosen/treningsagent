import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BottomSheet, SHEET_CLOSE_MS, sheetBehind } from "@/components/bottom-sheet";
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
    expect(screen.getByRole("dialog")).toHaveClass("starting:translate-y-[115%]");
    expect(screen.getByTestId("sheet-backdrop")).toHaveClass("starting:opacity-0");
  });

  it("opens in 340 ms and closes in 220 ms on the drawer curve, sheet, backdrop and page behind alike", () => {
    const sheet = (open: boolean) => (
      <BottomSheet open={open} onClose={() => {}} title="Sheet">
        <p>Body</p>
      </BottomSheet>
    );
    const { rerender } = render(sheet(true));
    const dialog = screen.getByRole("dialog");
    const backdrop = screen.getByTestId("sheet-backdrop");
    for (const el of [dialog, backdrop]) expect(el).toHaveClass("ease-drawer", "duration-[340ms]");
    expect(sheetBehind(true)).toMatch(/ease-drawer duration-\[340ms\]/);

    rerender(sheet(false));
    for (const el of [dialog, backdrop]) expect(el).toHaveClass("ease-drawer", "duration-[220ms]");
    expect(sheetBehind(false)).toMatch(/ease-drawer duration-\[220ms\]/);
    expect(SHEET_CLOSE_MS).toBe(220);
  });

  it("transitions the properties Tailwind v4 actually sets: translate for the sheet, scale for the page behind", () => {
    // translate-y-* and scale-* set `translate` and `scale`, not `transform`.
    render(
      <BottomSheet open onClose={() => {}} title="Sheet">
        <p>Body</p>
      </BottomSheet>,
    );
    expect(screen.getByRole("dialog")).toHaveClass("transition-[translate,visibility]");
    expect(sheetBehind(true).split(" ")).toContain("transition-[opacity,scale]");
  });

  it("moves the sheet with transform only, and never blurs the page behind", () => {
    render(
      <BottomSheet open={false} onClose={() => {}} title="Sheet">
        <p>Body</p>
      </BottomSheet>,
    );
    const sheet = screen.getByRole("dialog", { hidden: true });
    // Opacity only under reduced motion, where it fades instead of moving.
    const fades = sheet.className.split(/\s+/).filter((c) => c.includes("opacity"));
    expect(fades).toEqual(["motion-reduce:opacity-0"]);
    expect(sheetBehind(true)).not.toMatch(/blur|filter/);
  });

  it("opts the sheet, backdrop and page behind into the reduced-motion fade", () => {
    render(
      <BottomSheet open onClose={() => {}} title="Sheet">
        <p>Body</p>
      </BottomSheet>,
    );
    expect(screen.getByRole("dialog")).toHaveClass("motion-fade", "motion-reduce:starting:opacity-0");
    expect(screen.getByTestId("sheet-backdrop")).toHaveClass("motion-fade");
    expect(sheetBehind(true).split(" ")).toContain("motion-fade");
  });
});

describe("the bottom sheet's content and focus", () => {
  it("keeps what it shows while it closes, so it does not shrink on its way out", () => {
    const { rerender } = render(
      <BottomSheet open onClose={() => {}} title="Easy run">
        <p>Ten km</p>
      </BottomSheet>,
    );
    rerender(
      <BottomSheet open={false} onClose={() => {}} title="">
        {null}
      </BottomSheet>,
    );
    expect(screen.getByRole("dialog", { hidden: true })).toHaveTextContent("Easy runTen km");
  });

  it("returns focus to the page when one sheet opens another", () => {
    // Opening the first sheet takes focus off the page (it is inert), and the second starts from no focus.
    const both = (first: boolean, second: boolean) => (
      <>
        <button type="button">Details</button>
        <BottomSheet open={first} onClose={() => {}} title="First">
          <button type="button">Why</button>
        </BottomSheet>
        {second && (
          <BottomSheet open onClose={() => {}} title="Second">
            <p>Body</p>
          </BottomSheet>
        )}
      </>
    );
    const { rerender } = render(both(false, false));
    const details = screen.getByRole("button", { name: "Details" });
    details.focus();
    rerender(both(true, false));
    // What a browser does when the page behind is inert: it takes no focus.
    const focus = vi.spyOn(details, "focus").mockImplementation(() => (document.activeElement as HTMLElement).blur());
    rerender(both(false, true));
    focus.mockRestore();
    rerender(both(false, false));
    expect(details).toHaveFocus();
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
