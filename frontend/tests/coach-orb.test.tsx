import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanChangeProposal, Session } from "@/lib/api";
import { AMP_ACTIVE, AMP_CALM, contours, ORB_BOX, ORB_POINTS, ORB_R, orbPath, patches } from "@/lib/orb";
import { pendingFromChat, pendingLabel } from "@/lib/coach-pending";
import { firstName } from "@/lib/user-name";
import { css, THEMES, tokens } from "./token-utils";

// The coach orb and the new Coach empty state (#182, redesign 2026-11-30).

const meta = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({
    auth: { getSession: async () => ({ data: { session: { user: { user_metadata: meta.value } } } }) },
  }),
  accessToken: async () => "tok",
  currentUserId: async () => "user-1",
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: vi.fn() }) }));
const api = vi.hoisted(() => ({ sendChat: vi.fn(), applyPlanChange: vi.fn(), getSessions: vi.fn(), getPlans: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  sendChat: api.sendChat,
  applyPlanChange: api.applyPlanChange,
  getSessions: api.getSessions,
  getPlans: api.getPlans,
  getTrainingLoad: () => Promise.reject(new Error("not under test")),
  getGoals: () => Promise.reject(new Error("not under test")),
  getProfile: () => Promise.reject(new Error("not under test")),
}));

const { CoachOrb, CoachOrbMark } = await import("@/components/coach-orb");
const { Chat, carryOver } = await import("@/app/chat");
const { TabBar } = await import("@/components/nav");
const { saveChat } = await import("@/lib/chat-storage");
const { todayIso } = await import("@/lib/format");

const CHANGE: PlanChangeProposal = {
  change_proposal: true,
  stored: false,
  plan: { id: 7, name: "6 weeks to a red", start_date: "2026-11-23", weeks: 6, end_date: "2027-01-03" },
  version: "abc123",
  reason: "A calmer end to the week.",
  changes: [
    { index: 0, type: "move", label: "Move", description: "Move Thursday's Easy run to Friday" },
    { index: 1, type: "remove", label: "Skip", description: "Skip Saturday's Hangboard" },
  ],
  warnings: [],
  accept: { version: "abc123", changes: [{ type: "move" }, { type: "remove" }], context: {} },
};

/** The radius of each point of a path, from the box's centre. */
function radii(d: string): number[] {
  return [...d.matchAll(/[ML]([\d.]+) ([\d.]+)/g)].map((m) => Math.hypot(Number(m[1]) - ORB_BOX / 2, Number(m[2]) - ORB_BOX / 2));
}

describe("the orb's maths (ported from coach-orb-standalone.html)", () => {
  it("draws a closed path of 120 points around the centre", () => {
    const d = orbPath(2.3, AMP_ACTIVE);
    expect(d.endsWith("Z")).toBe(true);
    expect(radii(d)).toHaveLength(ORB_POINTS + 1); // the first point again, to close it
  });

  it("keeps the radius to R × (1 + amp × the four sines), and calms down at amp 0.4", () => {
    const spread = (amp: number) => {
      const r = radii(orbPath(5, amp));
      return Math.max(...r) - Math.min(...r);
    };
    const max = ORB_R * (1 + 0.129) * 1.012; // the four amplitudes add up to 0.129
    for (const r of radii(orbPath(5, AMP_ACTIVE))) expect(r).toBeLessThanOrEqual(max + 0.1);
    expect(AMP_CALM).toBeCloseTo(0.4);
    expect(spread(AMP_CALM)).toBeLessThan(spread(AMP_ACTIVE) * 0.5);
  });

  it("moves with time", () => {
    expect(orbPath(1, AMP_ACTIVE)).not.toBe(orbPath(2, AMP_ACTIVE));
  });

  it("has 16 inner contours, smaller and fainter inward, every third in the rim colour", () => {
    const lines = contours(2.3, AMP_ACTIVE);
    expect(lines).toHaveLength(16);
    expect(lines.filter((l) => l.hi)).toHaveLength(5);
    expect(lines[0].opacity).toBeGreaterThan(lines[15].opacity);
    expect(Math.max(...radii(lines[15].d))).toBeLessThan(Math.min(...radii(lines[0].d)));
  });

  it("has 6 drifting patches: dark, apricot and one fainter dark one (no violet)", () => {
    const tones = patches(2.3).map((p) => p.tone);
    expect(tones.filter((t) => t === "deep")).toHaveLength(3);
    expect(tones.filter((t) => t === "orb")).toHaveLength(2);
    expect(tones.filter((t) => t === "shade")).toHaveLength(1);
    expect(patches(1)[0].cx).not.toBe(patches(2)[0].cx);
  });
});

describe("CoachOrb", () => {
  let raf: ReturnType<typeof vi.fn>;
  let cancel: ReturnType<typeof vi.fn>;
  let observed: ((entries: { isIntersecting: boolean }[]) => void) | null;

  beforeEach(() => {
    raf = vi.fn(() => 1);
    cancel = vi.fn();
    observed = null;
    vi.stubGlobal("requestAnimationFrame", raf);
    vi.stubGlobal("cancelAnimationFrame", cancel);
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
          observed = cb;
        }
        observe() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  });

  it("is decorative, with the blob, 16 contours, 6 patches and its colours from tokens", () => {
    render(<CoachOrb size={200} reducedMotion />);
    const svg = screen.getByTestId("coach-orb");
    expect(svg).toHaveAttribute("aria-hidden", "true");
    expect(svg.querySelectorAll("[data-orb-line]")).toHaveLength(16);
    expect(svg.querySelectorAll("[data-orb-patch]")).toHaveLength(6);
    expect(svg.querySelectorAll("[data-orb-blob]")).toHaveLength(5); // clip, glow, fill, soft rim, sharp rim
    expect(svg.innerHTML).not.toMatch(/#[0-9a-f]{6}/i); // tokens only
    // A deep ember heart, not violet; the violet token is gone.
    expect(svg.innerHTML).toContain("var(--orb-ember)");
    expect(svg.innerHTML).not.toContain("orb-tint");
  });

  it("frames the blob itself and lets its glow spill over the edge", () => {
    render(<CoachOrb size={200} reducedMotion />);
    const svg = screen.getByTestId("coach-orb");
    expect(svg.getAttribute("viewBox")).toBe("56 56 288 288");
    expect(svg.style.overflow).toBe("visible");
  });

  it("with reduced motion draws one still frame and never starts a loop", () => {
    render(<CoachOrb reducedMotion />);
    expect(screen.getByTestId("coach-orb")).toHaveAttribute("data-still");
    expect(raf).not.toHaveBeenCalled();
  });

  it("animates with requestAnimationFrame, and pauses off screen and in a hidden tab", () => {
    const { unmount } = render(<CoachOrb reducedMotion={false} />);
    expect(raf).toHaveBeenCalledTimes(1);

    act(() => observed?.([{ isIntersecting: false }]));
    expect(cancel).toHaveBeenCalledTimes(1);
    act(() => observed?.([{ isIntersecting: true }]));
    expect(raf).toHaveBeenCalledTimes(2);

    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    expect(cancel).toHaveBeenCalledTimes(2);

    unmount();
    expect(cancel).toHaveBeenCalledTimes(3);
  });

  it("is calmer when not active", () => {
    const spread = (active: boolean) => {
      const { unmount } = render(<CoachOrb reducedMotion active={active} />);
      const r = radii(screen.getByTestId("coach-orb").querySelector("[data-orb-blob]")!.getAttribute("d")!);
      unmount();
      return Math.max(...r) - Math.min(...r);
    };
    expect(spread(false)).toBeLessThan(spread(true));
  });

  it("has a small still mark for the Coach tab and suggestion cards", () => {
    render(<CoachOrbMark />);
    const mark = screen.getByTestId("coach-orb-mark");
    expect(mark).toHaveAttribute("width", "32");
    expect(mark).toHaveAttribute("aria-hidden", "true");
  });
});

describe("orb colours", () => {
  const root = tokens(":root");

  it("live in globals.css, once, the same in both themes", () => {
    for (const name of ["orb", "orb-hi", "orb-ember", "orb-deep"]) {
      expect(root[name], `--${name}`).toMatch(/^#[0-9a-f]{6}$/);
      expect(tokens(THEMES.dark)[name], `--${name} in dark`).toBeUndefined();
    }
  });

  it("have a deep ember heart (a dark, desaturated apricot) and no violet, pill gradient or heading gradient", () => {
    expect(root["orb-ember"]).toBe("#3a1a10");
    for (const gone of ["--orb-tint", "--on-orb", "--orb-heading-end", "--orb-ring", "orb-pill", "orb-heading"]) {
      expect(css, gone).not.toContain(gone);
    }
  });
});

describe("coach helpers", () => {
  it("take the first name from account metadata, and nothing else", () => {
    expect(firstName({ full_name: "Ada Lovelace" })).toBe("Ada");
    expect(firstName({ email: "ada@example.com" })).toBeNull();
    expect(firstName(undefined)).toBeNull();
  });

  it("find open proposals in a saved chat and name the first", () => {
    const saved = {
      items: [{ id: "a", role: "agent", changes: [{ status: "accepted", proposal: CHANGE }] }],
      waiting: [{ id: "b", role: "agent", changes: [{ status: "open", proposal: CHANGE }] }],
    };
    const pending = pendingFromChat(saved);
    expect(pending).toHaveLength(1);
    expect(pendingLabel(pending[0])).toBe("Change waiting: move Thursday's Easy run to Friday (+1 more)");
    expect(pendingFromChat(null)).toEqual([]);
  });

  it("carry only open proposals into a new chat", () => {
    const waiting = carryOver({
      history: [],
      conversationId: "c1",
      items: [
        { id: "u", role: "user", text: "hi" },
        { id: "a", role: "agent", text: "Here", logged: [], changes: [{ key: "k", proposal: CHANGE, status: "open" }] },
        { id: "b", role: "agent", text: "Done", logged: [], changes: [{ key: "j", proposal: CHANGE, status: "dismissed" }] },
      ],
    });
    expect(waiting.map((w) => w.id)).toEqual(["a"]);
    expect(waiting[0].text).toBe("");
  });
});

describe("the Coach empty state", () => {
  const today = (): Session => ({ id: 1, sport: "running", date: todayIso(), duration_min: 30, effort: 4 });

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    meta.value = {};
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    api.getSessions.mockResolvedValue([]);
    api.getPlans.mockResolvedValue({ current: null, plans: [] });
  });

  it("shows only the question, the orb and the button: no greeting, no week glance, no goal line", async () => {
    meta.value = { full_name: "Ada Lovelace" };
    render(<Chat />);
    expect(await screen.findByRole("heading", { name: "What should we work on today?" })).toBeInTheDocument();
    expect(screen.getByTestId("coach-orb")).toBeInTheDocument();
    expect(screen.queryByText(/Hi Ada|Hi there/)).toBeNull();
    expect(screen.queryByText(/This week so far|Your week/)).toBeNull();
    const quick = within(screen.getByRole("group", { name: "Quick replies" })).getAllByRole("button");
    expect(quick).toHaveLength(2); // at most two in a new chat
    for (const q of quick) expect(q).toHaveClass("min-h-10", "rounded-md", "bg-elevated");
  });

  it("asks about today's planned session: before it, and how it felt once something is logged", async () => {
    const easy = {
      id: 3, plan_id: 9, date: todayIso(), slot: 0, sport: "running", template_id: null, title: "Easy run",
      target: { distance_km: 8 }, status: "planned", skip_reason: null, session_id: null, week: 1,
      planned_load: null, state: "today", done: null,
    };
    const plan = { id: 9, status: "active", start_date: "2000-01-01", end_date: "2999-12-31", sessions: [easy] };
    api.getPlans.mockResolvedValue({ current: plan, plans: [] });
    const { unmount } = render(<Chat />);
    expect(await screen.findByRole("heading", { name: "How do you feel before the 8 km easy run?" })).toBeInTheDocument();
    unmount();
    api.getSessions.mockResolvedValue([today()]);
    render(<Chat />);
    expect(await screen.findByRole("heading", { name: "How did the 8 km easy run feel?" })).toBeInTheDocument();
  });

  it("has no voice: the mic and the button focus the message field, and nothing says it is listening", async () => {
    const user = userEvent.setup();
    render(<Chat />);
    const mic = await screen.findByRole("button", { name: "Write or dictate to your coach" });
    expect(mic).toHaveClass("size-16"); // 64 px
    expect(mic.className).not.toMatch(/animate-/); // no pulsing ring
    await user.click(mic);
    expect(screen.getByLabelText("Message")).toHaveFocus();
    (document.activeElement as HTMLElement).blur();
    const pill = screen.getByRole("button", { name: "Talk to your coach" });
    expect(pill).toHaveClass("min-h-12", "rounded-md", "bg-accent"); // a solid 12 px button, not a gradient capsule
    await user.click(pill);
    expect(screen.getByLabelText("Message")).toHaveFocus();
    expect(screen.queryByText(/listening/i)).toBeNull();
  });

  it("keeps a waiting change from an earlier chat behind a chip that opens its card", async () => {
    const user = userEvent.setup();
    api.applyPlanChange.mockResolvedValue({ plan: { id: 7 }, applied: [] });
    saveChat("user-1", {
      items: [],
      history: [],
      conversationId: null,
      waiting: [{ id: "w1", role: "agent", text: "", logged: [], changes: [{ key: "k1", proposal: CHANGE, status: "open" }] }],
    });
    render(<Chat />);
    const chip = await screen.findByRole("button", { name: /Change waiting: move Thursday's Easy run to Friday/ });
    expect(chip).toHaveAttribute("aria-expanded", "false");
    expect(chip).toHaveClass("bg-elevated", "min-h-11"); // flat, not glass: it does not float
    await user.click(chip);
    expect(chip).toHaveAttribute("aria-expanded", "true");
    const card = within(screen.getByRole("list", { name: "Waiting for you" })).getByRole("region", {
      name: "Proposed change: 6 weeks to a red",
    });
    expect(within(card).getByTestId("coach-orb-mark")).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: /Accept/ }));
    expect(api.applyPlanChange).toHaveBeenCalledWith(7, expect.objectContaining({ version: "abc123" }));
    // The empty state stays: the waiting list isn't a conversation.
    expect(screen.getByRole("heading", { name: "What should we work on today?" })).toBeInTheDocument();
  });

  it("New chat carries an open change over to the chip", async () => {
    const user = userEvent.setup();
    api.sendChat.mockResolvedValue({
      reply: "Here's what I'd change.",
      history: [{ role: "user", content: "Move it" }],
      conversation_id: "c1",
      logged_sessions: [],
      change_proposals: [CHANGE],
    });
    render(<Chat />);
    await user.type(await screen.findByLabelText("Message"), "Move it{Enter}");
    await screen.findByText("Here's what I'd change.");
    await user.click(screen.getByRole("button", { name: "New chat" }));
    expect(await screen.findByRole("button", { name: /Change waiting/ })).toBeInTheDocument();
    expect(screen.queryByText("Here's what I'd change.")).toBeNull();
  });
});

describe("the Coach tab", () => {
  it("uses the orb mark as its icon", () => {
    render(<TabBar />);
    const coach = screen.getByRole("link", { name: "Coach" });
    expect(within(coach).getByTestId("coach-orb-mark")).toBeInTheDocument();
  });
});
