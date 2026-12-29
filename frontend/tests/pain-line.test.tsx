import { readFileSync } from "node:fs";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PAIN_LINE, PainLine } from "@/components/pain-line";
import type { PlannedSession } from "@/lib/api";

const session = (sport: string, state = "planned") => ({ sport, state }) as PlannedSession;

describe("the fixed line about pain", () => {
  it("says what a plan is not, and what to do about the chest, the breath and the heart", () => {
    render(<PainLine />);
    const said = screen.getByRole("note").textContent!;
    for (const words of [/in pain/i, /ill/i, /no go-ahead/, /chest pain/i, /trouble breathing/i, /racing heart/i, /stop/, /medical help/, /113/]) expect(said).toMatch(words);
  });

  it("has nothing to tap: it can't be removed", () => {
    const { container } = render(<PainLine />);
    expect(container.querySelector("button, a, input, [role=button]")).toBeNull();
  });

  it("stands with sessions when one of them is a run, in any state", () => {
    const { rerender } = render(<PainLine sessions={[session("climbing"), session("running")]} />);
    expect(screen.getByText(PAIN_LINE)).toBeInTheDocument();
    for (const state of ["done", "skipped", "paused", "today"]) {
      rerender(<PainLine sessions={[session("running", state)]} />);
      expect(screen.getByText(PAIN_LINE)).toBeInTheDocument();
    }
    rerender(<PainLine sessions={[session("climbing"), session("strength")]} />);
    expect(screen.queryByText(PAIN_LINE)).toBeNull();
  });

  it("in Coach, no code decides if it shows: it stands alone in the composer, before everything else", () => {
    const chat = readFileSync("app/chat.tsx", "utf8").replace(/\r/g, "");
    const composer = chat.slice(chat.indexOf('data-testid="composer"'));
    expect(composer.slice(composer.indexOf("\n      >\n") + 9)).toMatch(/^\s*<PainLine \/>\n/);
  });
});
