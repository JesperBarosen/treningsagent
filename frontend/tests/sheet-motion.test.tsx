import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BottomSheet } from "@/components/bottom-sheet";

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
});
