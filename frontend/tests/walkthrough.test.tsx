// What a walk through the whole app found: one page at a time these looked right.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity, useRef } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/api";

const at = vi.hoisted(() => ({ path: "/gyms" }));
vi.mock("next/navigation", () => ({ usePathname: () => at.path, useRouter: () => ({}) }));

const { PageHeader } = await import("@/components/page-header");
const { BottomSheet } = await import("@/components/bottom-sheet");
const { ConfirmDelete } = await import("@/components/confirm-delete");
const { isCurrent } = await import("@/components/nav");
const { useModal } = await import("@/lib/use-modal");
const { DashboardView } = await import("@/app/dashboard/dashboard-view");
const { formatPace } = await import("@/lib/format");
const { paceOf } = await import("@/lib/session-numbers");

describe("a dialog on a page that is left", () => {
  // jsdom has no modal dialogs.
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
      this.dispatchEvent(new Event("close"));
    };
  });
  const onClose = vi.fn();
  function Dialog() {
    const ref = useRef<HTMLDialogElement>(null);
    const closed = useModal(ref, true, onClose);
    return <dialog ref={ref} data-testid="dialog" onClose={closed} />;
  }
  const page = (mode: "visible" | "hidden") => (
    <Activity mode={mode}>
      <Dialog />
    </Activity>
  );

  it("closes, so the next page is not dead, and opens again with its page", () => {
    const { rerender } = render(page("visible"));
    const dialog = screen.getByTestId<HTMLDialogElement>("dialog");
    expect(dialog.open).toBe(true);
    rerender(page("hidden"));
    expect(dialog.open).toBe(false);
    expect(onClose).not.toHaveBeenCalled(); // the page still thinks it is open
    rerender(page("visible"));
    expect(dialog.open).toBe(true);
    dialog.close(); // Escape
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe("a link in a bottom sheet", () => {
  it("closes the sheet, so it does not lie over the page on the way back", async () => {
    const onClose = vi.fn();
    render(
      <BottomSheet open onClose={onClose} title="Week load">
        <p>Text</p>
        <a href="#dashboard">Open the Dashboard</a>
        <a href="#paper" target="_blank">
          The paper
        </a>
      </BottomSheet>,
    );
    await userEvent.click(screen.getByText("Text"));
    await userEvent.click(screen.getByRole("link", { name: "The paper" }));
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("link", { name: "Open the Dashboard" }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe("the arrow in the header", () => {
  const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
  const cameFrom = (...paths: string[]) =>
    vi.stubGlobal("navigation", { currentEntry: { index: paths.length }, entries: () => [...paths, "/gyms"].map((p) => ({ url: new URL(p, window.location.origin).href })) });
  beforeEach(() => {
    back.mockClear();
    window.history.replaceState(null, "", "/gyms");
  });
  afterEach(() => vi.unstubAllGlobals());
  /** True when the arrow went back in the history, false when it followed its own link. */
  async function tap() {
    render(<PageHeader title="Gyms" back="/you" />);
    const arrow = screen.getByRole("link", { name: "Back" });
    expect(arrow).toHaveAttribute("href", "/you");
    arrow.parentElement!.addEventListener("click", (e) => e.preventDefault()); // jsdom has no navigation
    await userEvent.click(arrow);
    return back.mock.calls.length > 0;
  }

  it("goes back to the page the user came from", async () => {
    cameFrom("/", "/log");
    expect(await tap()).toBe(true);
  });
  it.each([
    ["the page was opened by its address", []],
    ["the page before is the sign-in page", ["/sign-in"]],
    ["the page before is in the demo", ["/demo/log"]],
    ["the page before is a session that has ended", ["/session"]],
    ["the page before is the same page", ["/gyms?x=1"]],
  ])("goes to its own page when %s", async (_, paths) => {
    cameFrom(...paths);
    expect(await tap()).toBe(false);
  });
  it("goes to its own page in a browser without the Navigation API", async () => {
    expect(await tap()).toBe(false);
  });
});

it("the Dashboard has an arrow, and none in the demo, where it is in the menu: the server draws it right the first time", () => {
  expect(renderToString(<DashboardView />)).toContain('aria-label="Back"');
  at.path = "/demo/dashboard";
  expect(renderToString(<DashboardView />)).not.toContain('aria-label="Back"');
  at.path = "/gyms";
});

it("Your week belongs to You in the menu", () => {
  expect(isCurrent("/you", "/review")).toBe(true);
  expect(isCurrent("/", "/review")).toBe(false);
});

it("gives a run one pace everywhere: 45 min for 8.4 km is 5:21, also when the server rounds it to 5.36", () => {
  expect(formatPace(paceOf({ sport: "running", duration_min: 45, distance_km: 8.4, pace_min_per_km: 5.36 } as Session)!)).toBe("5:21");
});

it("a question about something else than deleting does not say that it deletes", () => {
  const props = { title: "t", question: "q", busy: true, onDelete: () => {}, onKeep: () => {} };
  const { rerender } = render(<ConfirmDelete {...props} />);
  expect(screen.getByRole("button", { name: "Deleting…" })).toBeDisabled();
  rerender(<ConfirmDelete {...props} confirmLabel="Remove" />);
  expect(screen.getByRole("button", { name: "One moment…" })).toBeDisabled();
});
