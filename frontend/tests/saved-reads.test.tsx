// The copy of the main reads on the device (lib/saved-reads.ts), with the real screens and the
// real API client. Only fetch and the sign-in library are played.
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Activity, type ComponentType } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Plan } from "@/lib/api";

const auth = vi.hoisted(() => ({ token: "tok" as string | null, signOut: vi.fn(async () => ({ error: null })) }));
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({
    auth: { signOut: auth.signOut, getSession: async () => ({ data: { session: null } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
  }),
  accessToken: async () => auth.token,
  currentUserId: async () => "alice",
}));
// "Your week" reads its own table, not the API, and comes when it comes.
vi.mock("@/lib/week-review", async (real) => ({ ...(await real<typeof import("@/lib/week-review")>()), getWeekReview: async () => ({ status: "skipped" }) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: vi.fn() }) }));

const { beginLive, saveLive } = await import("@/lib/live-session");
const { TodayView } = await import("@/app/today/today-view");
const { PlanView } = await import("@/app/plan/plan-view");
const { SessionsView } = await import("@/app/sessions/sessions-view");
const { YouView } = await import("@/app/you/you-view");
const { DashboardView } = await import("@/app/dashboard/dashboard-view");
const { SignInForm } = await import("@/app/sign-in/sign-in-form");
const { createSession, getGoals, getPlans, getSessions, noteFoundTurn, sendChat, TOOLS_WITHOUT_A_WRITE } = await import("@/lib/api");
const { endSession } = await import("@/lib/end-session");
const { clearSavedReads, READS, savedCopy, setDevice } = await import("@/lib/saved-reads");
const { hasSession, sessionUserId } = await import("@/lib/supabase/session-cookie");
const { savedWhen } = await import("@/components/saved-note");
const { SLOW_MS } = await import("@/lib/use-reads");

const day = (n: number) => JSON.parse(readFileSync(join(__dirname, `../lib/demo/data/day-${n}.json`), "utf8")).responses;
const MONDAY = day(0);
const PLAN: Plan = MONDAY.plans.current;
const RUN = PLAN.sessions.find((s) => s.date > "2026-12-21" && s.state === "upcoming")!;
/** A day with an open session, at noon. */
const NOON = new Date(`${RUN.date}T12:00:00`);
const planFor = (today: string) => ({
  ...MONDAY.plans,
  current: { ...PLAN, today, sessions: PLAN.sessions.map((s) => ({ ...s, state: s.state === "done" ? "done" : s.date === today ? "today" : s.date > today ? "upcoming" : "not_done" })) },
});

const COOKIE = "sb-localhost-auth-token";
const base64 = (o: object) => `base64-${btoa(JSON.stringify(o)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "")}`;
const signIn = (id: string) => void (document.cookie = `${COOKIE}=${base64({ user: { id }, access_token: "x", expires_at: 1 })}; path=/`);

type Mode = "answers" | "held" | "offline" | "401";
let mode: Mode;
let plans: unknown;
/** Paths that answer 500. */
let broken: string[];
let release: (() => void)[];
let calls: string[];

function answer(path: string): unknown {
  const { pathname } = new URL(path);
  const at = { "/plans": plans, "/training-load": MONDAY.training_load, "/research/rules": MONDAY.research_rules } as Record<string, unknown>;
  if (pathname in at) return at[pathname];
  return MONDAY[pathname.slice(1)] ?? {};
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  calls.push(`${init?.method ?? "GET"} ${url.replace(/^https?:\/\/[^/]+/, "")}`);
  if (mode === "offline") throw new TypeError("Load failed");
  if (mode === "401") return json({}, 401);
  if (broken.includes(new URL(url).pathname)) return json({ detail: "Down" }, 500);
  const body = JSON.stringify(init?.method ? { id: 999, history: [] } : answer(url));
  if (mode === "held") await new Promise<void>((resolve) => release.push(resolve));
  return new Response(body, { status: 200 });
});

const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));
const letGo = async () => {
  mode = "answers";
  release.splice(0).forEach((r) => r());
  await flush();
};
const copies = () => Object.keys(localStorage).filter((k) => k.startsWith("treningsagent.saved.v1."));
const SCREENS: [string, ComponentType, string | RegExp][] = [
  ["Today", TodayView, "Loading today"],
  ["Plan", PlanView, "Loading the plan"],
  ["Sessions", SessionsView, /Loading/],
  ["You", YouView, "Loading your goal"],
  ["Dashboard", DashboardView, /Loading/],
];

/** One visit with a server that answers. */
async function visit(Screen: ComponentType): Promise<string> {
  const { container, unmount } = render(<Screen />);
  await flush();
  const html = shape(container);
  unmount();
  return html;
}
/** The page without the ids React counts up. */
const shape = (el: HTMLElement) => el.innerHTML.replace(/_r_[a-z0-9]+_/g, "id");

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOON });
  vi.stubGlobal("fetch", fetchMock);
  mode = "answers";
  plans = planFor(RUN.date);
  release = [];
  broken = [];
  calls = [];
  auth.token = "tok";
  localStorage.clear();
  clearSavedReads();
  localStorage.clear();
  localStorage.setItem("treningsagent.intro", "1");
  signIn("alice");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setDevice(null);
  document.cookie = `${COOKIE}=; path=/; max-age=0`;
});

describe("a screen with a saved copy", () => {
  for (const [name, Screen, loading] of SCREENS) {
    it(`${name} shows placeholders on the first visit, and the same page as the answer after it, while the API is held back`, async () => {
      mode = "held";
      const first = render(<Screen />);
      expect(screen.getAllByLabelText(loading).length).toBeGreaterThan(0);
      first.unmount();
      await letGo();
      const fresh = await visit(Screen);

      mode = "held";
      const { container } = render(<Screen />);
      // No wait: the first render has it. Discreet mode hides the same numbers, because it
      // is the same page, with the same marks.
      expect(screen.queryByLabelText(loading)).toBeNull();
      expect(shape(container)).toBe(fresh);
      expect(container.querySelector("[data-sensitive], [data-reveal-unit]")).not.toBeNull();
      await letGo();
    });
  }

  it("shows new numbers when they come, without a word", async () => {
    await visit(PlanView);
    plans = { ...planFor(RUN.date), current: { ...planFor(RUN.date).current, name: "Another plan" } };
    mode = "held";
    render(<PlanView />);
    expect(screen.queryByText("Another plan")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    await letGo();
    expect(screen.getByText("Another plan")).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("reads a copy from yesterday as today's, and says when it is from", async () => {
    await visit(TodayView);
    await visit(PlanView);
    vi.setSystemTime(NOON.getTime() + 86_400_000);
    mode = "held";
    render(<TodayView />);
    expect(screen.queryByRole("button", { name: `Mark ${RUN.title} as done` })).toBeNull();
    expect(screen.getByText("Saved yesterday 12:00. It may be old.")).toBeInTheDocument();
  });

  it("reads last week's copy as the server would answer now", async () => {
    await visit(PlanView);
    vi.setSystemTime(NOON.getTime() + 7 * 86_400_000);
    mode = "held";
    const { container, unmount } = render(<PlanView />);
    screen.getByText(/It may be old/).remove();
    const moved = shape(container);
    unmount();
    await letGo();
    const now = planFor("2026-12-29");
    plans = { ...now, current: { ...now.current, current_week: PLAN.current_week! + 1 } };
    clearSavedReads();
    expect(moved).toBe(await visit(PlanView));
  });

  it("says its age when no answer comes for a while", async () => {
    await visit(PlanView);
    vi.useFakeTimers({ now: NOON });
    mode = "held";
    render(<PlanView />);
    act(() => void vi.advanceTimersByTime(SLOW_MS - 1));
    expect(screen.queryByRole("status")).toBeNull();
    act(() => void vi.advanceTimersByTime(1));
    expect(screen.getByRole("status")).toHaveTextContent("Saved 12:00. It may be old.");
  });

  it("is ignored when it is broken, has an old shape or is too old", async () => {
    await visit(PlanView);
    const key = copies().find((k) => k.endsWith("/plans"))!;
    const good = localStorage.getItem(key)!;
    const at = JSON.parse(good).at;
    for (const bad of ["{", "null", "7", JSON.stringify({ at, body: [] }), JSON.stringify({ at, body: { current: { id: 1 } } }), JSON.stringify({ ...JSON.parse(good), at: at - 15 * 86_400_000 })]) {
      setDevice(null); // a new start of the app
      localStorage.setItem(key, bad);
      mode = "held";
      const page = render(<PlanView />);
      expect(screen.getByLabelText("Loading the plan")).toBeInTheDocument();
      await letGo();
      expect(screen.getByText(PLAN.name)).toBeInTheDocument();
      page.unmount();
    }
    setDevice(null);
    localStorage.setItem("treningsagent.saved.v0.alice./plans", good);
    savedCopy(READS.plans);
    expect(localStorage.getItem("treningsagent.saved.v0.alice./plans")).toBeNull();
  });
});

describe("after a write", () => {
  const log = () => createSession({ sport: "running", date: RUN.date, duration_min: 30, effort: 4, notes: null });

  it("no screen has an old copy, and the reads are fetched again at once", async () => {
    await visit(TodayView);
    await visit(PlanView);
    const before = copies();
    expect(before.length).toBeGreaterThanOrEqual(4);
    const writing = log();
    await writing;
    expect(copies()).toEqual([]);
    await flush();
    expect(copies().sort()).toEqual(before.sort()); // for the next screen
    expect(calls.filter((c) => c === "GET /plans")).toHaveLength(3);
  });

  it("shows placeholders until then", async () => {
    await visit(PlanView);
    await log();
    mode = "held";
    render(<PlanView />);
    expect(screen.getByLabelText("Loading the plan")).toBeInTheDocument();
    await letGo();
    expect(screen.getByText(PLAN.name)).toBeInTheDocument();
  });

  it("an answer from before the write is never kept", async () => {
    mode = "held";
    const old = getPlans();
    await flush();
    const go = release.splice(0);
    mode = "answers";
    await log();
    go.forEach((r) => r());
    await old;
    await flush();
    expect(savedCopy(READS.plans)).toBeNull();
  });

  it("a page that Next.js kept does not come back with the old version", async () => {
    const page = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <PlanView />
      </Activity>
    );
    const { rerender } = render(page("visible"));
    await flush();
    rerender(page("hidden"));
    await log();
    mode = "held";
    rerender(page("visible"));
    expect(screen.queryByText(PLAN.name)).toBeNull();
    expect(screen.getByLabelText("Loading the plan")).toBeInTheDocument();
    await letGo();
    expect(screen.getByText(PLAN.name)).toBeVisible();
  });

  it("the open page keeps its place, and says that it updates", async () => {
    render(<PlanView />);
    await flush();
    mode = "held";
    const writing = log();
    await flush();
    release.splice(0).forEach((r) => r()); // the write; the reads after it are held
    await act(async () => void (await writing));
    expect(screen.getByRole("status")).toHaveTextContent("Updating…");
    await letGo();
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });

  it("without an answer the copy stays, in doubt", async () => {
    await visit(PlanView);
    mode = "offline";
    await expect(log()).rejects.toMatchObject({ status: null });
    expect(savedCopy(READS.plans)).toMatchObject({ doubt: true });
    mode = "held";
    render(<PlanView />);
    expect(screen.getByText(PLAN.name)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("It may be old.");
    await letGo();
    expect(savedCopy(READS.plans)).toMatchObject({ doubt: false });
  });

  it("an app that was closed in the middle of a write starts in doubt", async () => {
    await visit(PlanView);
    localStorage.setItem("treningsagent.saved.writing", "1");
    setDevice(null);
    expect(savedCopy(READS.plans)).toMatchObject({ doubt: true });
  });

  it("a write that the server refused drops nothing", async () => {
    await visit(PlanView);
    fetchMock.mockImplementationOnce(async () => json({ detail: "no" }, 422));
    await expect(log()).rejects.toMatchObject({ status: 422 });
    expect(savedCopy(READS.plans)).toMatchObject({ doubt: false });
  });

  it("a chat turn counts only when the coach saved something", async () => {
    const turn = (tool: string) => {
      const said = { role: "assistant", content: [{ type: "tool_use", id: "t", name: tool, input: {} }] };
      fetchMock.mockImplementationOnce(async () => json({ reply: "ok", conversation_id: "c", history: [{ role: "user", content: "x" }, said] }));
      return sendChat("x", [], null);
    };
    await visit(PlanView);
    await turn("get_plan");
    expect(copies()).not.toEqual([]);
    await turn("log_session");
    expect(copies()).toEqual([]);
    await flush();
    await turn("a_tool_from_next_year");
    expect(copies()).toEqual([]);
  });

  it("a turn that is found later counts too", async () => {
    await visit(PlanView);
    const turn = (name: string) => ({ history: [{ role: "assistant", content: [{ type: "tool_use", id: "t", name, input: {} }] }] });
    noteFoundTurn(turn("get_plan"));
    expect(copies()).not.toEqual([]);
    noteFoundTurn(turn("log_session"));
    expect(copies()).toEqual([]);
    await flush();
    expect(copies()).not.toEqual([]);
  });

  it("knows every tool of the coach that writes", () => {
    const tools = [...readFileSync(join(__dirname, "../../backend/tools.py"), "utf8").matchAll(/^ {4,8}"name": "([a-z_]+)",/gm)].map((m) => m[1]);
    expect(tools).toContain("log_session");
    expect(tools.filter((t) => !TOOLS_WITHOUT_A_WRITE.includes(t)).sort()).toEqual(["link_planned_session", "log_session", "set_goal"]);
  });
});

/** What this tab hears when another one writes. */
const otherTab = (key: string, value: string | null) => {
  if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, value);
  window.dispatchEvent(new StorageEvent("storage", { key, newValue: value }));
};
const comesBack = () => act(async () => void document.dispatchEvent(new Event("visibilitychange")));

describe("an open screen", () => {
  it("does not take yesterday's plan for today's when only the goals load in the morning", async () => {
    render(<PlanView />);
    await flush();
    vi.setSystemTime(NOON.getTime() + 7 * 86_400_000);
    broken = ["/plans"];
    await comesBack();
    await flush();
    expect(calls.filter((c) => c === "GET /plans")).toHaveLength(2);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(`Week ${PLAN.current_week! + 1} of`);
    expect(screen.getByRole("status")).toHaveTextContent(/^Saved .* 12:00\. It may be old\.$/);
    expect(screen.getByRole("status")).not.toHaveTextContent("Saved 12:00");
  });

  it("hears a write in another tab", async () => {
    render(<PlanView />);
    await flush();
    mode = "held";
    act(() => {
      copies().forEach((k) => localStorage.removeItem(k));
      otherTab("treningsagent.saved.writes", "1");
    });
    expect(screen.getByRole("status")).toHaveTextContent("Updating…");
    plans = { ...planFor(RUN.date), current: { ...planFor(RUN.date).current, name: "Another plan" } };
    release = [];
    mode = "answers";
    act(() => otherTab("treningsagent.saved.writes", "2"));
    await flush();
    expect(screen.getByText("Another plan")).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("fetches again when a write in another tab came during its first load", async () => {
    mode = "held";
    render(<PlanView />);
    await flush();
    localStorage.setItem("treningsagent.saved.writes", "1"); // before the event is here
    await letGo();
    await flush();
    expect(screen.getByText(PLAN.name)).toBeInTheDocument();
    expect(calls.filter((c) => c === "GET /plans")).toHaveLength(2);
  });

  it("shows nothing of the user before, also not beside a part of the new one", async () => {
    render(<PlanView />);
    await flush();
    signIn("bob"); // in another tab, after a session that ended by itself
    mode = "offline";
    await comesBack();
    await flush();
    expect(screen.queryByText(PLAN.name)).toBeNull();
  });

  it("does not give one user the request of another", async () => {
    mode = "held";
    const alice = getPlans();
    await flush();
    signIn("bob");
    const bob = getPlans();
    await flush();
    expect(calls.filter((c) => c === "GET /plans")).toHaveLength(2);
    await letGo();
    await Promise.all([alice, bob]);
  });

  it("does not bring the old version back at a new try after a write and a failed fetch", async () => {
    render(<PlanView />);
    await flush();
    broken = ["/plans"];
    await act(async () => void (await createSession({ sport: "running", date: RUN.date, duration_min: 30, effort: 4, notes: null })));
    await flush();
    expect(screen.queryByText(PLAN.name)).toBeNull();
    mode = "held";
    broken = [];
    vi.setSystemTime(NOON.getTime() + 60_000);
    await comesBack(); // it tries again
    expect(screen.queryByText(PLAN.name)).toBeNull();
    await letGo();
    expect(screen.getByText(PLAN.name)).toBeInTheDocument();
  });

  it("moves to the new day at midnight", async () => {
    vi.useFakeTimers({ now: new Date(`${RUN.date}T23:59:00`) });
    render(<TodayView />);
    await act(async () => void (await vi.advanceTimersByTimeAsync(50)));
    expect(screen.getByRole("button", { name: `Mark ${RUN.title} as done` })).toBeInTheDocument();
    await act(async () => void (await vi.advanceTimersByTimeAsync(62_000)));
    expect(screen.queryByRole("button", { name: `Mark ${RUN.title} as done` })).toBeNull();
  });
});

describe("the end of a visit", () => {
  beforeEach(async () => {
    await visit(TodayView);
    expect(copies()).not.toEqual([]);
  });
  const nothingLeft = () => expect(Object.keys(localStorage).filter((k) => k.startsWith("treningsagent.saved."))).toEqual([]);

  it("sign-out removes everything, also with no network, and a late answer brings nothing back", async () => {
    mode = "held";
    const late = getGoals();
    await flush();
    await endSession("global");
    nothingLeft();
    signIn("alice"); // the page works on until the browser leaves it
    await letGo();
    await late;
    nothingLeft();
  });

  it("a 401 removes everything", async () => {
    vi.stubGlobal("location", { ...window.location, origin: "http://localhost", pathname: "/", replace: vi.fn() });
    mode = "401";
    await expect(getPlans()).rejects.toMatchObject({ status: 401 });
    nothingLeft();
  });

  it("the sign-in page removes it when the session ended by itself", () => {
    document.cookie = `${COOKIE}=; path=/; max-age=0`;
    render(<SignInForm />);
    nothingLeft();
  });

  it("another user on this device sees nothing of it, and it goes", () => {
    signIn("bob");
    setDevice(null); // signing in is a full page load
    mode = "held";
    render(<TodayView />);
    expect(screen.getByLabelText("Loading today")).toBeInTheDocument();
    expect(copies().filter((k) => k.includes("alice"))).toEqual([]);
  });

  it("also when the user changes without a page load", async () => {
    signIn("bob");
    expect(savedCopy(READS.plans)).toBeNull();
    await getPlans();
    await flush();
    expect(JSON.parse(localStorage.getItem("treningsagent.saved.v1.bob./plans")!).body).toEqual(plans);
  });
});

describe("a token that could not be renewed", () => {
  it("counts as no connection: no call without a token, still signed in, the copy stays", async () => {
    await visit(PlanView);
    calls = [];
    auth.signOut.mockClear();
    auth.token = null; // expired, and the network gave no new one
    await expect(getPlans()).rejects.toMatchObject({ status: null });
    await expect(createSession({ sport: "running", date: RUN.date, duration_min: 30, effort: 4, notes: null })).rejects.toMatchObject({ status: null });
    expect(calls).toEqual([]);
    expect(auth.signOut).not.toHaveBeenCalled();
    expect(hasSession()).toBe(true);
    render(<PlanView />);
    await flush();
    expect(screen.getByText(PLAN.name)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("It may be old.");
  });

  it("a session that has really ended still signs out", async () => {
    const replace = vi.fn();
    vi.stubGlobal("location", { ...window.location, origin: "http://localhost", pathname: "/", replace });
    auth.token = null;
    document.cookie = `${COOKIE}=; path=/; max-age=0`; // the library removes it when the server says no
    mode = "401";
    await expect(getPlans()).rejects.toMatchObject({ status: 401 });
    expect(auth.signOut).toHaveBeenCalled();
    expect(replace).toHaveBeenCalledWith("http://localhost/sign-in");
  });
});

describe("Mark as done on the saved copy", () => {
  it("waits for the plan as it is now, and shows that it waits", async () => {
    await visit(TodayView);
    mode = "held";
    render(<TodayView />);
    await userEvent.click(screen.getByRole("button", { name: `Mark ${RUN.title} as done` }));
    const waiting = screen.getByRole("button", { name: "Checking the plan" });
    expect(waiting).toBeDisabled();
    expect(waiting).toHaveTextContent("Checking the plan…");
    expect(calls.some((c) => c.startsWith("POST"))).toBe(false);
    await letGo();
    await flush();
    expect(calls).toContain("POST /sessions");
  });

  it("does not log a session twice that was logged on another device", async () => {
    await visit(TodayView);
    const now = planFor(RUN.date);
    plans = { ...now, current: { ...now.current, sessions: now.current.sessions.map((s: Plan["sessions"][number]) => (s.id === RUN.id ? { ...s, state: "done" } : s)) } };
    mode = "held";
    render(<TodayView />);
    await userEvent.click(screen.getByRole("button", { name: `Mark ${RUN.title} as done` }));
    await letGo();
    await flush();
    expect(calls.some((c) => c.startsWith("POST"))).toBe(false);
    expect(screen.getByRole("status")).toHaveTextContent("already logged");
  });

  it.each([
    ["skipped", { state: "skipped" }],
    ["made shorter", { target: { ...RUN.target, distance_km: 1 } }],
  ])("does not log a session that was %s on another device", async (_, change) => {
    await visit(TodayView);
    const now = planFor(RUN.date);
    plans = { ...now, current: { ...now.current, sessions: now.current.sessions.map((s: Plan["sessions"][number]) => (s.id === RUN.id ? { ...s, ...change } : s)) } };
    mode = "held";
    render(<TodayView />);
    await userEvent.click(screen.getByRole("button", { name: `Mark ${RUN.title} as done` }));
    await letGo();
    await flush();
    expect(calls.some((c) => c.startsWith("POST"))).toBe(false);
    expect(screen.getByRole("status")).toHaveTextContent("the plan has changed");
  });

  it("offline it says why it can't be used, and Start works", async () => {
    await visit(TodayView);
    mode = "offline";
    render(<TodayView />);
    await flush();
    const button = screen.getByRole("button", { name: `Mark ${RUN.title} as done` });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription("You can't mark it as done without a connection. Start session works.");
    expect(screen.getByRole("button", { name: "Start session" })).toBeEnabled();
    expect(screen.getByText("Saved 12:00. It may be old.")).toBeInTheDocument();
  });

  it("offline it says why, also while another session is on pause", async () => {
    await visit(TodayView);
    mode = "offline";
    beginLive({ ...RUN, id: 99, title: "Long run" });
    render(<TodayView />);
    await flush();
    expect(screen.getByRole("button", { name: `Mark ${RUN.title} as done` })).toHaveAccessibleDescription("You can't mark it as done without a connection.");
    saveLive(null);
  });
});

describe("the storage", () => {
  it("can be another app's own", async () => {
    const own = new Map<string, string>();
    setDevice({ get: (k) => own.get(k) ?? null, set: (k, v) => void own.set(k, v), remove: (k) => void own.delete(k), keys: () => [...own.keys()], userId: () => "carol" });
    await getPlans();
    await flush();
    expect(own.has("treningsagent.saved.v1.carol./plans")).toBe(true);
    expect(copies()).toEqual([]);
    expect(savedCopy(READS.plans)?.body).toEqual(plans);
  });

  it("that is full keeps no older copy, and the app works", async () => {
    await getPlans();
    await flush();
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    await getPlans();
    await flush();
    full.mockRestore();
    expect(copies()).toEqual([]);
  });

  it("holds only the reads on the list", async () => {
    await getSessions(1);
    await flush();
    expect(copies()).toEqual([]);
  });

  it("belongs to the user in the cookie, whole or in parts", () => {
    expect(sessionUserId()).toBe("alice");
    const value = base64({ user: { id: "dora" }, pad: "x".repeat(50) });
    document.cookie = `${COOKIE}=; path=/; max-age=0`;
    document.cookie = `${COOKIE}.1=${value.slice(30)}; path=/`;
    document.cookie = `${COOKIE}.0=${value.slice(0, 30)}; path=/`;
    expect(sessionUserId()).toBe("dora");
    document.cookie = `${COOKIE}.1=; path=/; max-age=0`;
    expect(sessionUserId()).toBeNull();
    document.cookie = `${COOKIE}.0=; path=/; max-age=0`;
    expect(sessionUserId()).toBeNull();
  });
});

it("names the day of a copy", () => {
  const now = new Date("2026-12-26T21:00:00");
  expect(savedWhen(new Date("2026-12-26T18:40:00").getTime(), now)).toBe("18:40");
  expect(savedWhen(new Date("2026-12-25T21:40:00").getTime(), now)).toBe("yesterday 21:40");
  expect(savedWhen(new Date("2026-12-21T21:40:00").getTime(), now)).toBe("Mon 21 Dec 21:40");
});
