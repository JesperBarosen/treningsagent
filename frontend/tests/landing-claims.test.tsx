// L2: every number and every claim on the landing page is read from its source
// in the repo here. A new number or sentence on the page fails until it has one.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { STEPS, TITLE } from "@/app/welcome/words";
import thursday from "@/lib/demo/data/day-3.json";
import answers from "@/lib/demo/data/answers.json";
import type { RunType } from "@/lib/api";
import { whySession } from "@/lib/why-session";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({}) }));
vi.mock("@/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth: {} }), accessToken: async () => null, currentUserId: async () => null }));
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
const { default: Welcome, metadata } = await import("@/app/welcome/page");
const { TABS } = await import("@/components/nav");

const repo = join(__dirname, "..", "..");
const file = (path: string) => readFileSync(join(repo, path), "utf8").replaceAll("\r\n", "\n");
const plan = thursday.responses.plans.current;
const research = answers.answers.find((a) => a.id === "research")!;

/** The page's words, without the picture of the phone. */
function words(): string {
  const { container } = render(<Welcome />);
  container.querySelectorAll("[aria-hidden=true]").forEach((el) => el.remove());
  return container.textContent!;
}

describe("the numbers on the landing page", () => {
  it("are the ones with a test here, and no other", () => {
    const said = words();
    expect([...new Set(said.match(/\d+(?:[.,]\d+)?/g))].sort()).toEqual(["10", "27", "30"]);
    expect(said.match(/\b(two|three|four|five|six|seven|eight|nine|ten|dozens?|hundreds?|thousands?)\b/gi)).toEqual(["three"]);
  });

  it("10% and 30 days are the standard of rule L1a, which the code enforces and Frandsen 2025 is behind", () => {
    expect(STEPS[1].number + STEPS[1].unit).toBe("10%");
    expect(STEPS[1].title).toBe("longer than your longest run in 30 days is the standard limit for a planned run");
    const plans = file("backend/plans.py");
    const rule = /"max_run_vs_longest_30d": \{\s*"value": ([\d.]+), "rule": "L1a"[\s\S]*?"sources": \["([^"]+)"\],\s*"text": "([^"]+)"/.exec(plans)!;
    expect(Math.round((Number(rule[1]) - 1) * 100)).toBe(10);
    expect(rule[2]).toBe("frandsen-2025:c1");
    expect(rule[3]).toBe("no planned run more than 10% longer than the longest run in the 30 days before it");
    // A plan that breaks it goes back to the model.
    expect(plans).toMatch(/elif km and km > max\(window\) \* rule\["value"\] \+ ROUNDING_KM:\s*violations\.append/);
    // "Standard": a user may approve a study that sets another one.
    expect(file("backend/rule_proposals.py")).toMatch(/"max_run_vs_longest_30d": \{\s*"code": "L1a"/);
    const paper = file("research-library/papers/frandsen-2025.yaml");
    expect(paper).toContain("threshold_pct: 10");
    expect(paper).toContain("more than 10% longer than the longest run in the previous 30 days");
  });

  it("27 studies are in the review that the demo's answer about tapering cites", () => {
    expect([STEPS[2].number, STEPS[2].unit]).toEqual(["27", "studies"]);
    expect(STEPS[2].title).toBe("behind one answer about easing off before a race");
    expect(file("research-library/papers/bosquet-2007.yaml")).toMatch(/^sample_size: 27 +# studies/m);
    expect(research.question).toMatch(/taper before a race/);
    const { reply, citations } = research.responses.at(-1)!;
    expect(reply).toMatch(/meta-analysis of 27 taper studies/);
    expect(citations.map((c) => c.paper_key)).toContain("bosquet-2007");
  });

  it("fewer than three sessions never make a trend", () => {
    expect(STEPS[2].text).toBe("Ask about your own training too. It works from the numbers you log, and fewer than three sessions never make a trend.");
    const code = file("backend/progression.py");
    expect(code).toContain("MIN_SESSIONS = 3\n");
    expect(code).toMatch(/if \(recent_n < MIN_SESSIONS or baseline_n < MIN_SESSIONS[^:]*\):\s*return \{\*\*out, "trend": "not enough data"\}/);
  });
});

describe("the sentences on the landing page", () => {
  it("are the ones with a test here, and no other", () => {
    const { container } = render(<Welcome />);
    container.querySelectorAll("[aria-hidden=true]").forEach((el) => el.remove());
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    const said: string[] = [];
    while (walker.nextNode()) said.push(walker.currentNode.textContent!);
    const known = [
      "treningsagent", "Sign in", "Try the demo", "How it is built", // the ways on
      TITLE,
      ...STEPS.flatMap((s) => ["label" in s ? s.label : "", "number" in s ? s.number : "", "unit" in s ? s.unit : "", "title" in s ? s.title : "", "text" in s ? s.text : "", ..."layers" in s ? s.layers.flat() : []]),
    ].filter(Boolean).sort((a, b) => b.length - a.length);
    const rest = known.reduce((text, words) => text.replaceAll(words, ""), said.join(" ").replace(/\s+/g, " "));
    expect(rest.trim()).toBe("");
  });

  it("the three layers are what the phone shows: today's session, the limit with its study, and the week", () => {
    expect(STEPS[1].layers).toEqual([
      ["Your session", "What to do today"],
      ["The research", "The limit, and the study behind it"],
      ["Your plan", "The week it all has to fit into"],
    ]);
    const { container } = render(<Welcome />);
    const layer = (name: string) => container.querySelector(`[data-layer=${name}]`)!.textContent!;
    // The app's own Today has the day's planned session as its first thing, with a way to start it.
    expect(plan.sessions.find((s) => s.date === "2026-12-24")?.title).toBe("Easy run");
    expect(layer("today")).toMatch(/Easy run.*Start session/);
    expect(file("frontend/app/today/today-view.tsx")).toContain("Start session");
    // The app shows a run's limits with their studies under "Why this session?".
    expect(layer("paper")).toMatch(/At most 10% longer than your longest run in the last 30 days.*Frandsen 2025/);
    expect(whySession({ sport: "running", target: { session_type: "long" } }, "build").rules).toContain("L1a");
    expect(file("backend/plans.py")).toMatch(/"rule": "L1a"[\s\S]*?"sources": \["frandsen-2025:c1"\]/);
    // Plan opens on the week, with each of its sessions.
    for (const { title } of plan.sessions.filter((s) => s.date >= "2026-12-21" && s.date <= "2026-12-24")) expect(layer("plan")).toContain(title);
  });

  it("running and climbing are in one plan", () => {
    expect(STEPS[0].text).toBe("Running and climbing in one plan. Every run comes with the why.");
    const sports = new Set(plan.sessions.map((s) => s.sport));
    expect(sports).toContain("running");
    expect(sports).toContain("climbing");
  });

  it("every run comes with the why, also one without a type, from the plan and from Today", () => {
    expect(STEPS[0].text).toContain("Every run comes with the why.");
    const types: (RunType | undefined)[] = ["easy", "long", "strides", "intervals", "tempo", "recovery", undefined];
    for (const session_type of types) {
      const why = whySession({ sport: "running", target: { session_type } }, "build");
      expect(why.purpose, session_type).toBeTruthy();
      expect(why.rules.length, session_type).toBeGreaterThan(0); // each rule has its words and its studies
    }
    for (const path of ["components/planned-sheet.tsx", "app/today/today-view.tsx"]) expect(file(`frontend/${path}`)).toContain("Why this session?");
  });

  it("the coach shows its reasons: its answers name their papers", () => {
    expect(TITLE).toBe("A coach that shows its reasons");
    expect(STEPS[0].label).toBe("An AI coach for running and climbing");
    expect(research.responses.at(-1)!.reply).toMatch(/\[\[bosquet-2007:c1\]\]/);
  });

  it("nothing sounds like open sign-up, and nothing is promised that the app does not have", () => {
    const said = words();
    expect(file("frontend/app/sign-in/sign-in-form.tsx")).toContain("shouldCreateUser: false");
    expect(said).not.toMatch(/sign up|get started|create an account|join|free\b/i);
    expect(said).not.toMatch(/photo|picture|share|GPS|live pace|watch|Strava/i);
  });
});

describe("the phone on the landing page", () => {
  const phone = () => render(<Welcome />).container.querySelector<HTMLElement>("[data-phone]")!;

  it("is a picture: hidden from screen readers, with nothing to tap in it", () => {
    const el = phone();
    expect(el).toHaveAttribute("aria-hidden", "true");
    expect(el.querySelectorAll("a, button, input, select, textarea, [tabindex]")).toHaveLength(0);
  });

  it("shows the demo's own Thursday", () => {
    const el = phone();
    const today = within(el.querySelector<HTMLElement>("[data-layer=today]")!);
    const run = plan.sessions.find((s) => s.date === "2026-12-24")!;
    expect([run.title, run.target.distance_km, run.target.duration_min, run.target.effort]).toEqual(["Easy run", 10, 57, 4]);
    for (const text of ["10", "57", "5:42", "4", "Start session"]) expect(today.getByText(text)).toBeInTheDocument();
    expect(today.getByText(/km, Thursday 24 December/)).toBeInTheDocument();

    const week = within(el.querySelector<HTMLElement>("[data-layer=plan]")!);
    const km = plan.sessions.filter((s) => s.date >= "2026-12-21" && s.date <= "2026-12-27" && s.sport === "running").reduce((n, s) => n + (s.target.distance_km ?? 0), 0);
    expect(week.getByText(String(km))).toBeInTheDocument();
    expect(week.getByText(`Week ${plan.current_week} of ${plan.weeks}`)).toBeInTheDocument();
  });

  it("works the limit out with the rule on the page, and the plan keeps it", () => {
    const paper = within(phone().querySelector<HTMLElement>("[data-layer=paper]")!);
    const sunday = plan.sessions.find((s) => s.date === "2026-12-27")!;
    const before = thursday.responses.sessions.filter((s) => s.sport === "running" && s.date >= "2026-11-27" && s.date < "2026-12-27").map((s) => s.distance_km!);
    const limit = Math.max(...before) * 1.1;
    expect(paper.getByText(limit.toFixed(1))).toBeInTheDocument();
    expect(paper.getByText("is your limit on Sunday")).toBeInTheDocument();
    expect(sunday.target.distance_km!).toBeLessThanOrEqual(limit);
    expect(paper.getByText("Frandsen 2025")).toBeInTheDocument();
  });

  it("shows the answer that the page counts the studies of, word for word", () => {
    const coach = phone().querySelector<HTMLElement>("[data-layer=coach]")!;
    expect(coach.textContent).toContain(research.question);
    expect(coach.textContent).toContain("A meta-analysis of 27 taper studies of trained athletes");
    expect(within(coach).getAllByText("Bosquet 2007").length).toBeGreaterThan(0);
  });

  it("has the menu of the app", () => {
    for (const layer of ["today", "plan", "coach"]) {
      const menu = phone().querySelector(`[data-layer=${layer}] [data-phone-menu]`)!;
      expect([...menu.children].map((c) => c.textContent)).toEqual(TABS.map((t) => t.label));
    }
  });
});

describe("the page", () => {
  it("asks the server again when the browser kept it whole and someone signed in meanwhile", () => {
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload });
    render(<Welcome />);
    const shown = (persisted: boolean) => window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }));
    shown(true);
    expect(reload).not.toHaveBeenCalled(); // still signed out
    document.cookie = "sb-localhost-auth-token.0=x";
    shown(false);
    expect(reload).not.toHaveBeenCalled(); // a page that was just loaded
    shown(true);
    expect(reload).toHaveBeenCalledTimes(1);
    document.cookie = "sb-localhost-auth-token.0=; max-age=0";
  });

  it("has one h1, the three steps in order, and the demo as the main way on", () => {
    const { container } = render(<Welcome />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getAllByRole("heading").map((h) => h.textContent!.replace(/\s+/g, " ").trim())).toEqual([
      TITLE,
      `10% ${STEPS[1].title}`,
      `27 studies ${STEPS[2].title}`,
    ]);
    expect(screen.getByRole("link", { name: "Try the demo" })).toHaveAttribute("href", "/demo");
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/sign-in");
    expect(screen.getByRole("link", { name: "How it is built" })).toHaveAttribute("href", "https://github.com/JesperBarosen/treningsagent");
    expect(file("README.md")).toMatch(/^## How it works$/m);
    expect(container.querySelector("img, video, canvas")).toBeNull();
  });

  it("says in a link preview what the page says, and the demo needs no account", () => {
    expect(metadata.openGraph).toMatchObject({ title: TITLE, url: "/" });
    expect(metadata.alternates).toEqual({ canonical: "/" });
    expect(file("README.md")).toContain(`${metadata.metadataBase}demo`);
    expect(metadata.description).toBe("A coach that shows its reasons. Try the demo with a made-up athlete, with no account.");
    expect(file("README.md")).toContain("No account, and nothing is saved.");
  });
});
