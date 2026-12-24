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
  it("has a big title with the first name under it, and leaves the name out when unknown", async () => {
    meta.value = { full_name: "Ada Lovelace" };
    const { unmount } = render(<YouView />);
    expect(screen.getByRole("heading", { level: 1, name: "You" })).toHaveClass("text-[2rem]", "font-extrabold");
    expect(await screen.findByText("Ada")).toHaveClass("text-ink-muted");
    unmount();
    meta.value = {};
    render(<YouView />);
    await act(async () => {});
    expect(screen.getByRole("heading", { level: 1, name: "You" }).parentElement!.querySelector("p")).toBeNull();
  });

  it("lists settings as plain 56 px rows under two labels: muted line icons, no tinted squares, no card", () => {
    render(<YouView />);
    const training = screen.getByRole("region", { name: "Training" });
    const account = screen.getByRole("region", { name: "Account" });
    expect(within(training).getAllByRole("link").map((l) => l.textContent)).toEqual([
      "Training profile",
      "Dashboard",
      "Log forms",
      "Exercises",
      "Gyms",
      "Plan rules",
      "What the coach remembers",
      "Colours", // feat/palette-picker
    ]);
    expect(within(account).getByRole("link", { name: "Account" })).toHaveAttribute("href", "/account");
    for (const link of [...within(training).getAllByRole("link"), ...within(account).getAllByRole("link")]) {
      expect(link).toHaveClass("min-h-14");
      const icon = link.querySelector("svg")!;
      expect(icon).toHaveClass("text-ink-muted");
      expect(icon.parentElement).toBe(link); // straight in the row, not in a tinted square
    }
    const list = within(training).getByRole("list");
    expect(list).toHaveClass("divide-y");
    expect(list.className).not.toMatch(/rounded|bg-/);
  });

  it("puts Sign out alone at the bottom as plain muted text, not pink", () => {
    render(<YouView />);
    const signOut = screen.getByRole("button", { name: "Sign out" });
    expect(signOut).toHaveClass("text-ink-muted", "min-h-11");
    expect(signOut.className).not.toMatch(/danger/);
    expect(signOut.closest("ul")).toBeNull();
  });

  it("explains a break in plain words, with a full-width 48 px secondary button", async () => {
    render(<YouView />);
    const button = await screen.findByRole("button", { name: "Take a break" });
    expect(button).toHaveClass("w-full", "min-h-12", "rounded-md", "bg-elevated");
    const section = screen.getByRole("region", { name: "A break from training" });
    expect(section).toHaveTextContent("For injury, illness or travel.");
    expect(section.textContent).not.toMatch(/\?/);
  });
});

describe("the discreet eye in each tab screen's header", () => {
  it("is in You and Plan, top right, as a 44 px rounded rectangle at every width (there is no top bar)", async () => {
    for (const View of [YouView, PlanView]) {
      const { unmount } = render(<View />);
      const eye = await screen.findByRole("button", { name: /discreet mode/i });
      expect(eye).toHaveClass("min-h-11", "min-w-11", "rounded-md");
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

  it("has 48 px inputs on elevated, one small uppercase label style, and the pace big in tabular figures", () => {
    render(<SessionForm onSubmit={vi.fn()} stickySubmit />);
    pick("Run");
    for (const label of ["Duration (min)", "Distance (km)"]) {
      expect(screen.getByLabelText(label)).toHaveClass("min-h-12", "rounded-md", "bg-elevated");
      expect(screen.getByText(label)).toHaveClass("label-caps");
    }
    fireEvent.change(screen.getByLabelText("Duration (min)"), { target: { value: "50" } });
    fireEvent.change(screen.getByLabelText("Distance (km)"), { target: { value: "10" } });
    const pace = screen.getByLabelText("Pace");
    expect(pace).toHaveTextContent("5:00 /km");
    expect(pace).toHaveClass("text-[1.75rem]", "font-bold", "tabular-nums");
    // The colon at its own width, so "5:00" never reads "5 : 00".
    expect(pace.querySelector("[data-separator]")).toHaveTextContent(":");
  });

  it("has solid feel chips that turn apricot-tinted with a check when picked", () => {
    render(<SessionForm onSubmit={vi.fn()} />);
    pick("Run");
    const chip = screen.getByRole("button", { name: /Felt strong/ });
    expect(chip).toHaveClass("rounded-md", "bg-elevated", "aria-pressed:bg-accent-soft");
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
    expect(within(bar).getByRole("button", { name: "Log session" })).toHaveClass("min-h-14", "flex-1", "rounded-md");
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
    fireEvent.change(screen.getByLabelText("Duration (min)"), { target: { value: "50" } });
    fireEvent.click(screen.getByRole("button", { name: "Log session" }));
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
    fireEvent.focus(screen.getByLabelText("Duration (min)"));
    expect(scroll).not.toHaveBeenCalled();
    fireEvent.focus(screen.getByLabelText("Notes"));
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
    for (const rule of ["Warm black, one accent", "Glass only on things that float", "Fewer cards", "rounded rectangles", "Schibsted Grotesk", "Motion only when it means something", "Edge cases"]) {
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
