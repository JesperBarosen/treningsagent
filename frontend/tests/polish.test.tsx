import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

// fix/redesign-polish: You, the Log form, the discreet eye in every tab
// screen's header, and the "Defaults we avoid" rules in DESIGN.md.

const meta = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({
    auth: {
      getSession: async () => ({ data: { session: { user: { user_metadata: meta.value } } } }),
      signOut: vi.fn(async () => ({})),
    },
  }),
  accessToken: async () => "tok",
  currentUserId: async () => "user-1",
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/you",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));
const api = vi.hoisted(() => ({ getPause: vi.fn(), getPlans: vi.fn(), getGoals: vi.fn(), updateSession: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), ...api }));

const { YouView } = await import("@/app/you/you-view");
const { PlanView } = await import("@/app/plan/plan-view");
const { SessionForm } = await import("@/components/session-form");
const { SessionSheet } = await import("@/app/sessions/session-sheet");
const { keyboardInset } = await import("@/lib/keyboard-inset");

const root = join(__dirname, "..");

beforeEach(() => {
  vi.clearAllMocks();
  meta.value = {};
  api.getPause.mockResolvedValue({ active: null, recent: null });
  api.getPlans.mockResolvedValue({ current: null, plans: [] });
  api.getGoals.mockResolvedValue([]);
});

describe("You", () => {
  it("has the first name as its small title, or You when there is none", async () => {
    meta.value = { full_name: "Ada Lovelace" };
    const { unmount } = render(<YouView />);
    expect(await screen.findByRole("heading", { level: 1, name: "You, Ada" })).toHaveClass("text-[1.0625rem]", "font-medium");
    unmount();
    meta.value = {};
    render(<YouView />);
    await act(async () => {});
    expect(screen.getByRole("heading", { level: 1, name: "You" })).toBeInTheDocument();
  });

  it("lists what the user sets as plain 54 px rows in three sections, with no card", () => {
    render(<YouView />);
    const rows = (name: string) => within(screen.getByRole("region", { name })).getAllByRole("link");
    expect(rows("Training").map((l) => l.textContent!.trim())).toEqual(["Dashboard", "Your week", "Training profile", "Plan rules", "What the coach remembers"]);
    expect(rows("Logging").map((l) => l.textContent!.trim())).toEqual(["Gyms", "Exercises", "Log forms"]);
    expect(rows("App").map((l) => l.textContent!.trim())).toEqual(["Colours Mist", "Account", "Take a break", "Send feedback", "Privacy"]);
    for (const link of ["Training", "Logging", "App"].flatMap(rows)) expect(link).toHaveClass("min-h-13.5");
    const list = within(screen.getByRole("region", { name: "Training" })).getByRole("list");
    expect(list).toHaveClass("divide-y");
    expect(list.className).not.toMatch(/rounded|bg-/);
  });

  it("has Sign out last on Account, outlined and not red", async () => {
    const { AccountView } = await import("@/app/account/account-view");
    render(<AccountView />);
    const signOut = screen.getByRole("button", { name: "Sign out" });
    expect(signOut).toHaveClass("border-control", "min-h-12");
    expect(signOut.className).not.toMatch(/danger|bg-accent/);
    expect(screen.getAllByRole("button").at(-1)).toBe(signOut);
  });
});

describe("the discreet eye in each tab screen's header", () => {
  it("is in You and Plan, top right, as a 44 px rounded rectangle at every width (there is no top bar)", async () => {
    for (const View of [YouView, PlanView]) {
      const { unmount } = render(<View />);
      const eye = await screen.findByRole("button", { name: /discreet mode/i });
      expect(eye).toHaveClass("min-h-[44px]", "min-w-[44px]", "rounded-md");
      expect(eye.parentElement?.className ?? "").not.toMatch(/md:hidden/);
      expect(eye.closest("header")).not.toBeNull();
      unmount();
    }
  });

  it("is in every tab screen's code, through the one PageHeader component", () => {
    for (const file of ["app/today/today-view.tsx", "app/plan/plan-view.tsx", "app/chat.tsx", "app/sessions/sessions-view.tsx", "app/you/you-view.tsx"]) {
      expect(readFileSync(join(root, file), "utf8"), file).toContain("<PageHeader");
    }
  });
});

describe("the Log form", () => {
  const pick = (name: string) => fireEvent.click(screen.getByRole("radio", { name }));

  it("leads with the distance, large and thin on a line, then the time with the pace under it", () => {
    render(<SessionForm onSubmit={vi.fn()} stickySubmit />);
    pick("Run");
    for (const label of ["Time (min)", "Distance (km)"]) {
      expect(screen.getByLabelText(label)).toHaveClass("border-b", "border-control", "font-light");
      expect(screen.getByRole("button", { name: `More ${label.split(" ")[0].toLowerCase()}` })).toHaveClass("size-14");
    }
    expect(screen.getByText("Time (min)")).toHaveClass("section-label");
    fireEvent.change(screen.getByLabelText("Time (min)"), { target: { value: "50" } });
    fireEvent.change(screen.getByLabelText("Distance (km)"), { target: { value: "10" } });
    expect(screen.getByText("5:00 per km")).toHaveClass("text-meta");
  });

  it("has outlined feel chips that are filled with a check when picked", () => {
    render(<SessionForm onSubmit={vi.fn()} />);
    pick("Run");
    const chip = screen.getByRole("button", { name: /Felt strong/ });
    expect(chip).toHaveClass("rounded-md", "border-control", "aria-pressed:bg-accent");
    expect(chip.querySelector("svg")).toBeNull();
    fireEvent.click(chip);
    expect(chip).toHaveAttribute("aria-pressed", "true");
    expect(chip.querySelector("svg")).not.toBeNull();
  });

  it("keeps a full-width 56 px save button above the tab bar, and above the keyboard while one is up", () => {
    render(<SessionForm onSubmit={vi.fn()} stickySubmit />);
    pick("Run");
    const bar = screen.getByTestId("form-submit");
    // Below md <main> scrolls and its padding clears the tab bar, so bottom-0 there.
    expect(bar).toHaveClass("sticky", "bottom-0", "md:bottom-tab-bar");
    expect(within(bar).getByRole("button", { name: /^Save the/ })).toHaveClass("min-h-14", "flex-1", "rounded-md");
    const win = { innerHeight: 844, visualViewport: { height: 508, offsetTop: 0 } } as unknown as Window;
    expect(keyboardInset(win)).toBe(336);
    expect(keyboardInset({ innerHeight: 844, visualViewport: { height: 844, offsetTop: 0 } } as unknown as Window)).toBe(0);
  });

  const editSheet = () => {
    // jsdom has no modal dialogs.
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.open = true;
    };
    const session = { id: 7, sport: "climbing" as const, date: "2026-11-14", duration_min: 90, effort: 6 };
    return render(<SessionSheet session={session} startEditing onClose={vi.fn()} onChanged={vi.fn()} />);
  };

  it("keeps Save changes at the bottom of the edit sheet (#22), with the sheet's own offsets", () => {
    editSheet();
    const bar = screen.getByTestId("form-submit");
    expect(within(bar).getByRole("button", { name: "Save changes" })).toBeInTheDocument();
    expect(bar).toHaveClass("sticky", "bottom-0", "bg-elevated");
    // There is no tab bar inside the sheet.
    expect(bar).not.toHaveClass("md:bottom-tab-bar");
  });

  it("shows a failed save from the sheet inside the bar, where it is on screen", async () => {
    api.updateSession.mockRejectedValue(new Error("offline"));
    editSheet();
    const bar = screen.getByTestId("form-submit");
    fireEvent.click(within(bar).getByRole("button", { name: "Save changes" }));
    const alert = await within(bar).findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't save the session.");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    // Its own row above the buttons.
    expect(bar).toHaveClass("flex-wrap");
    expect(alert).toHaveClass("w-full");
  });

  it("keeps the Log page's error above the bar, not in it", async () => {
    render(<SessionForm onSubmit={vi.fn().mockRejectedValue(new Error("offline"))} stickySubmit />);
    pick("Run");
    fireEvent.change(screen.getByLabelText("Time (min)"), { target: { value: "50" } });
    fireEvent.click(screen.getByRole("button", { name: /^Save the/ }));
    const alert = await screen.findByRole("alert");
    const bar = screen.getByTestId("form-submit");
    expect(bar).not.toContainElement(alert);
    expect(alert.nextElementSibling).toBe(bar);
  });

  it("tells the sheet how much the bar covers, so a focused control is scrolled clear of it", () => {
    const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(88);
    const { container, unmount } = editSheet();
    const dialog = container.querySelector("dialog")!;
    expect(dialog.style.scrollPaddingBottom).toBe("88px");
    unmount();
    expect(dialog.style.scrollPaddingBottom).toBe("");
    height.mockRestore();
  });

  it("scrolls a whole text box into view in the sheet, not only its caret", () => {
    const scroll = vi.fn();
    HTMLElement.prototype.scrollIntoView = scroll;
    editSheet();
    fireEvent.focus(screen.getByLabelText("Time (min)"));
    expect(scroll).not.toHaveBeenCalled();
    fireEvent.focus(screen.getByLabelText("Anything to remember?"));
    expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
    delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
  });

  it("doesn't stick unless asked to", () => {
    render(<SessionForm onSubmit={vi.fn()} />);
    pick("Run");
    expect(screen.getByTestId("form-submit")).not.toHaveClass("sticky");
  });
});

describe("Defaults we avoid", () => {
  const design = readFileSync(join(root, "DESIGN.md"), "utf8");

  it("are written down in DESIGN.md", () => {
    const section = design.slice(design.indexOf("## Defaults we avoid"));
    expect(design).toContain("## Defaults we avoid");
    for (const rule of ["The number leads", "Lines, not boxes", "No glass, no glow", "Rounded rectangles", "Motion only when it means something", "Edge cases"]) {
      expect(section, rule).toContain(rule);
    }
  });

  function tsxFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return tsxFiles(path);
      return name.endsWith(".tsx") ? [path] : [];
    });
  }

  it("has no solid capsule buttons left: an accent fill is never fully round", () => {
    for (const file of [...tsxFiles(join(root, "app")), ...tsxFiles(join(root, "components"))]) {
      for (const line of readFileSync(file, "utf8").split("\n")) {
        // A solid accent fill (not aria-checked:bg-accent-soft on a filter chip).
        if (/rounded-full/.test(line) && /(?<![\w:-])bg-accent(?![\w-])/.test(line) && /(px-[3-6]|min-h-1[0-4])/.test(line)) {
          throw new Error(`${file}: a capsule button: ${line.trim()}`);
        }
      }
    }
  });

  it("has no blinking dots or staggered entrances left", () => {
    for (const file of [...tsxFiles(join(root, "app")), ...tsxFiles(join(root, "components"))]) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/animate-pulse|animate-pop|animate-rise|animate-orb-ring|animationDelay/);
    }
  });
});
