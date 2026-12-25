import { expect, test, type Locator, type Page } from "@playwright/test";
import { API, CHANGES, DATA, LOAD_PROPOSAL, PLAN, RULE_APPROVED, RULE_PROPOSAL, RULE_SOURCES, mockApi } from "../mock-api";
import { AUTH_URL, sessionCookie } from "./mock-auth";

// #110: no page may be wider than a phone screen (375 and 390 px). A page that
// is wider can be dragged sideways. The check fails on the real cause; the app
// never hides overflow on <html> or <body>.

test.beforeEach(async ({ page, context, baseURL }) => {
  const { name, value } = sessionCookie();
  await context.addCookies([{ name, value, url: baseURL! }]);
  await mockApi(page);
});

/** Fails with the elements that stick out past the screen's right edge. */
async function expectFits(page: Page, where: string) {
  await page.waitForTimeout(300); // let entry animations and late data settle
  const result = await page.evaluate(() => {
    const root = document.documentElement;
    const width = root.clientWidth;
    const culprits: string[] = [];
    if (root.scrollWidth > width) {
      for (const el of Array.from(document.body.querySelectorAll<HTMLElement>("*"))) {
        const r = el.getBoundingClientRect();
        // Report the outermost elements that stick out, not every child of them.
        if (r.width > 0 && r.right > width + 0.5 && !(el.parentElement && el.parentElement.getBoundingClientRect().right > width + 0.5)) {
          const name = el.tagName.toLowerCase() + (el.getAttribute("aria-label") ? `[${el.getAttribute("aria-label")}]` : "");
          culprits.push(`${name} right=${Math.round(r.right)} "${(el.textContent ?? "").trim().slice(0, 40)}" class="${el.className}"`.slice(0, 240));
        }
      }
    }
    return { scrollWidth: root.scrollWidth, clientWidth: width, culprits: culprits.slice(0, 6) };
  });
  expect(result.scrollWidth, `${where} is wider than the screen:\n${result.culprits.join("\n")}`).toBeLessThanOrEqual(result.clientWidth);
}

/** Waits until nothing that moves the element is animating, so its box is where it
 *  stays. Only its own and its ancestors' animations: its children's, such as a
 *  countdown bar, can run for minutes without moving it. */
async function atRest(target: Locator) {
  await target.evaluate(async (el) => {
    const moving: Animation[] = [];
    for (let e: Element | null = el; e; e = e.parentElement) moving.push(...e.getAnimations());
    await Promise.allSettled(moving.map((a) => a.finished));
  });
}

async function open(page: Page, url: string) {
  await page.goto(url);
  await expect(page).toHaveURL(new RegExp(`${url === "/" ? "/$" : url}`)); // still signed in
}

test("Today, the start page (#183)", async ({ page }) => {
  await open(page, "/");
  await expectFits(page, "Today");
});

test("Coach", async ({ page }) => {
  await open(page, "/coach");
  await expectFits(page, "Coach");
});

test("Coach while typing: opaque composer, no tab bar (#138)", async ({ page }) => {
  await open(page, "/coach");
  const composer = page.getByTestId("composer");
  // Nothing scrolls behind the composer: the messages end where it starts
  // (the bar is the column's last child, not laid over the messages).
  const clear = async () => {
    const [m, c] = await Promise.all([page.getByTestId("messages").boundingBox(), composer.boundingBox()]);
    return Math.round(m!.y + m!.height) <= Math.round(c!.y) + 1;
  };
  expect(await clear()).toBe(true);
  await page.getByLabel("Message").focus();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeHidden();
  expect(await clear()).toBe(true);
  // The column ends at the visible part's bottom (Chromium has no on-screen
  // keyboard: the window's bottom), with the composer as its last child (#144).
  const box = await composer.boundingBox();
  const bottom = await page.evaluate(() => Math.round((visualViewport?.offsetTop ?? 0) + (visualViewport?.height ?? innerHeight)));
  expect(Math.abs(Math.round(box!.y + box!.height) - bottom)).toBeLessThanOrEqual(1);
  await expectFits(page, "Coach while typing");
});

test("Coach: the document never scrolls, only the messages do (#144)", async ({ page }) => {
  await open(page, "/coach");
  const docScrolls = () => page.evaluate(() => document.documentElement.scrollHeight > document.documentElement.clientHeight);
  expect(await docScrolls()).toBe(false);
  const messages = page.getByTestId("messages");
  expect(await messages.evaluate((el) => getComputedStyle(el).overflowY)).toBe("auto");
  expect(await messages.evaluate((el) => getComputedStyle(el).overscrollBehaviorY)).toBe("contain");
  // The composer is in the column, not fixed on its own.
  expect(await page.getByTestId("composer").evaluate((el) => getComputedStyle(el).position)).toBe("static");
  await page.getByLabel("Message").focus();
  expect(await docScrolls()).toBe(false);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expectFits(page, "Coach column while typing");
});

test("Coach: a change proposal, and its Review (#131)", async ({ page }) => {
  await open(page, "/coach");
  await page.getByLabel("Message").fill("I was ill last week, can you adjust my plan?");
  await page.getByLabel("Message").press("Enter");
  const card = page.getByRole("region", { name: /Proposed change/ });
  await expect(card).toBeVisible();
  // Opaque: nothing of the conversation shows through behind it.
  expect(await card.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toMatch(/rgba\(.*, 0\)|transparent/);
  for (const name of ["Accept", "Review", "Dismiss"]) {
    const box = await card.getByRole("button", { name }).boundingBox();
    expect(box!.height, name).toBeGreaterThanOrEqual(44);
  }
  await expectFits(page, "Coach, change proposal");
  await card.getByRole("button", { name: "Review" }).click();
  await expect(card.getByRole("checkbox")).toHaveCount(3);
  await expectFits(page, "Coach, change proposal in Review");
});

test("Sessions, every filter", async ({ page }) => {
  await open(page, "/sessions");
  await expect(page.getByRole("radio", { name: "Other" })).toBeVisible();
  await expectFits(page, "Sessions");
  for (const sport of ["Running", "Climbing", "Strength", "Other", "All"]) {
    await page.getByRole("radio", { name: sport }).click();
    await expectFits(page, `Sessions, ${sport}`);
  }
});

test("Sessions and Dashboard: only <main> scrolls, so the bars stay at the screen edges", async ({ page }) => {
  for (const path of ["/sessions", "/dashboard"]) {
    await open(page, path);
    const main = page.locator("main#main");
    expect(await main.evaluate((el) => getComputedStyle(el).overflowY), path).toBe("auto");
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= document.documentElement.clientHeight), path).toBe(true);
    await main.evaluate((el) => el.scrollTo(0, el.scrollHeight));
    expect(await page.evaluate(() => window.scrollY), path).toBe(0);
    const height = page.viewportSize()!.height;
    const tabs = await page.locator("[data-tab-bar]").boundingBox();
    expect(Math.round(tabs!.y + tabs!.height), `${path}: tab bar at the bottom`).toBe(height);
    // There is no top bar (fix/you-subpages-style): the page header scrolls with the page.
    await expect(page.getByTestId("top-bar"), path).toHaveCount(0);
  }
});

test("Dashboard, every filter", async ({ page }) => {
  await open(page, "/dashboard");
  const filter = page.getByRole("radiogroup", { name: "Show sport" });
  await expect(filter).toBeVisible();
  await expectFits(page, "Dashboard");
  for (const sport of ["Running", "Climbing", "Strength", "Other", "All"]) {
    await filter.getByRole("radio", { name: sport }).click();
    await expectFits(page, `Dashboard, ${sport}`);
  }
});

test("Plan, every week and the leave confirm", async ({ page }) => {
  await open(page, "/plan");
  await expect(page.getByRole("slider")).toBeVisible();
  for (let week = 1; week <= 12; week++) {
    await page.getByRole("slider").fill(String(week - 1));
    await expect(page.getByRole("list", { name: `Week ${week}`, exact: true })).toBeVisible();
    await expectFits(page, `Plan, week ${week}`);
  }
  await page.getByRole("button", { name: "Leave plan" }).click();
  await expectFits(page, "Plan, leave confirm");
});

test("You and Account", async ({ page }) => {
  await open(page, "/you");
  await expectFits(page, "You");
  await open(page, "/account");
  await expectFits(page, "Account");
});

test("Gyms and the gym editor", async ({ page }) => {
  await open(page, "/gyms");
  await page.getByRole("button", { name: /Fontainebleau Boulders Centre/ }).click();
  await expect(page.getByRole("heading", { name: "Edit gym" })).toBeVisible();
  await expectFits(page, "Gym editor");
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Add gym" }).click();
  await expectFits(page, "New gym");
});

test("Log forms and the template editor", async ({ page }) => {
  await open(page, "/templates");
  await expect(page.getByRole("button", { name: /^Fingerboard/ })).toBeVisible();
  await expectFits(page, "Log forms");
  await page.getByRole("button", { name: /^Fingerboard/ }).click();
  await page.getByRole("button", { name: /^Hangs/ }).click(); // open the sets field's settings
  await expectFits(page, "Template editor");
  await page.getByRole("button", { name: "Add field" }).click();
  await expectFits(page, "Add field sheet");
});

test("Log, every sport and template", async ({ page }) => {
  await open(page, "/log");
  await expect(page.getByRole("radio", { name: "Fingerboard" })).toBeVisible();
  await expectFits(page, "Log");
  for (const sport of ["Run", "Intervals", "Mobility"]) {
    await page.getByRole("radio", { name: sport, exact: true }).click();
    await expectFits(page, `Log, ${sport}`);
  }
  await page.getByRole("radio", { name: "Climb", exact: true }).click();
  await expect(page.getByRole("button", { name: "Gym" })).toBeVisible();
  await expectFits(page, "Log, Climb, gym colours");
  for (const system of ["V-scale", "Font"]) {
    await page.getByRole("radio", { name: system }).click();
    await expectFits(page, `Log, Climb, ${system}`);
  }
  await page.getByRole("button", { name: "Add 6A+" }).click();
  await page.getByRole("button", { name: "Add 7A+" }).click();
  await expectFits(page, "Log, Climb, Font climbs added");
  await page.getByRole("button", { name: "Gym" }).click();
  await expectFits(page, "Log, gym sheet");
  await page.getByRole("button", { name: /Outdoors or a board/ }).click();
  await page.getByRole("radio", { name: "Fingerboard" }).click();
  await page.getByRole("button", { name: "Add hangs" }).click();
  await page.getByRole("button", { name: "Add group" }).click();
  await expectFits(page, "Log, Fingerboard with two groups");
});

// --- fix/redesign-polish: the projects are 375×667 (iPhone SE) and 390×844 (iPhone 14/15/16) ---

/** The safe areas of the iPhones these sizes stand for: the status bar on top and,
 *  on 844, the home indicator. Chromium has no notch, so the Coach check takes
 *  them off the viewport instead. */
const INSETS: Record<number, { top: number; bottom: number }> = { 667: { top: 20, bottom: 0 }, 844: { top: 47, bottom: 34 } };

/** "YYYY-MM-DD" on the test machine's calendar, as the app computes it. */
const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** A 60-character session name, the longest a Log form name tends to get. */
const LONG_NAME = "Limit bouldering on the steep wall, then core and stretching";

test("Coach, new chat: the logo, the question and both starters are whole above the menu, with the safe areas taken off", async ({ page }) => {
  const size = page.viewportSize()!;
  const inset = INSETS[size.height] ?? { top: 0, bottom: 0 };
  await page.setViewportSize({ width: size.width, height: size.height - inset.top - inset.bottom });
  await open(page, "/coach");
  const question = page.locator("#coach-question");
  const logo = page.getByTestId("messages").getByTestId("logo");
  const [log, improving] = [/Log a session/, /Am I improving/].map((name) => page.getByRole("button", { name }));
  const field = page.getByLabel("Message");
  for (const el of [question, logo, log, improving, field]) await expect(el).toBeInViewport({ ratio: 1 });
  const [q, o, l, i, f] = await Promise.all([question, logo, log, improving, field].map((el) => el.boundingBox()));
  expect(o!.height, "the logo is 64 px").toBeCloseTo(64, 0);
  expect(o!.y + o!.height, "the question is under the logo").toBeLessThanOrEqual(q!.y + 1);
  expect(q!.y + q!.height, "the starters are under the question").toBeLessThanOrEqual(l!.y + 1);
  expect(l!.y, "the starters stand side by side").toBe(i!.y);
  expect(l!.y + l!.height, "the field is under them").toBeLessThanOrEqual(f!.y + 1);
  // Nothing else above the logo: no week glance, no goal line, no greeting.
  await expect(page.getByText(/This week so far|Your week|Hi there/)).toHaveCount(0);
  await expectFits(page, "Coach, new chat");
});

test("Today, with last week's review as a row", async ({ page }) => {
  const monday = new Date();
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7) - 7);
  const load = { ...DATA.training_load, weekly: [...DATA.training_load.weekly, { week_start: iso(monday), load: 900, sessions: 3, load_by_sport: {} }] };
  await page.route(`${API}/training-load*`, (route) =>
    route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: load }),
  );
  // Last week isn't reviewed yet: Supabase answers no row (the mock auth server's "{}" reads as a stored review).
  await page.route(`${AUTH_URL}/rest/v1/week_reviews*`, (route) =>
    route.fulfill({ headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, json: [] }),
  );
  await open(page, "/");
  await expect(page.getByRole("region", { name: /Your week/ })).toBeVisible();
  await expectFits(page, "Today");
});

test("Sessions: the calendar fits, no filter chip is cut off at rest, a long name wraps to two lines", async ({ page }) => {
  const today = iso(new Date());
  const long = { id: 9001, sport: "climbing", date: today, duration_min: 95, effort: 8, template: LONG_NAME, load: 760 };
  await page.route(`${API}/sessions*`, (route) =>
    route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: [...DATA.sessions, long] }),
  );
  await open(page, "/sessions");
  await expect(page.getByTestId("month-calendar")).toBeVisible();
  await expectFits(page, "Sessions");

  // Every chip whole inside its row at rest.
  const row = page.getByTestId("sport-filter");
  const box = (await row.boundingBox())!;
  for (const chip of await row.getByRole("radio").all()) {
    const c = (await chip.boundingBox())!;
    expect(c.x, (await chip.textContent()) ?? "").toBeGreaterThanOrEqual(box.x - 0.5);
    expect(c.x + c.width, (await chip.textContent()) ?? "").toBeLessThanOrEqual(box.x + box.width + 0.5);
  }

  // The long name: two lines at most, never wider than the screen.
  const title = page.getByText(LONG_NAME).first();
  await expect(title).toBeVisible();
  const lines = await title.evaluate((el) => {
    const style = getComputedStyle(el);
    return Math.round(el.getBoundingClientRect().height / parseFloat(style.lineHeight));
  });
  expect(lines).toBeLessThanOrEqual(2);
});

test("You: every row is at least 44 px tall", async ({ page }) => {
  await open(page, "/you");
  await expect(page.getByRole("heading", { level: 1, name: "You" })).toBeVisible();
  for (const el of await page.locator("main a, main button").all()) {
    if (!(await el.isVisible())) continue;
    const b = (await el.boundingBox())!;
    expect(b.height, (await el.textContent()) ?? "").toBeGreaterThanOrEqual(44);
  }
  await expectFits(page, "You");
});

// --- fix/you-subpages-style: every page under You, the editors and sign in ---

/** Fails with the controls under 44 px. Checkboxes and radios count by their
 *  label row, links inside running text are left out (they are text), and a
 *  40 px chip with the 48 px hit area (HIT_AREA_Y) counts as its hit area. */
async function expectTapTargets(page: Page, where: string) {
  const small = await page.evaluate(() => {
    const out: string[] = [];
    const els = document.querySelectorAll<HTMLElement>("main a, main button, main input, main select, main textarea, main [role=radio], main [role=spinbutton]");
    for (const el of Array.from(els)) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) continue;
      if (el.tagName === "A" && el.closest("p")) continue; // a link in a sentence
      if (el.getAttribute("role") === "spinbutton") continue; // the number between − and +
      const hit = el.className.toString().includes("before:-inset-y-1") ? r.height + 8 : r.height;
      if (hit < 43.5) out.push(`${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 30)}" ${Math.round(hit)}px`);
    }
    return out.slice(0, 8);
  });
  expect(small, `${where}: controls under 44 px`).toEqual([]);
}

/** A long name that must truncate or wrap, never push the row wider. */
const LONG_TEMPLATE = "Fingerboardrepeaterslong"; // 24 characters, the most a name may have
const LONG_NOTE =
  "Sore on the outside of the left knee after long downhill runs, better after two rest days, worse on stairs and when I sit for long.";

const PROFILE = {
  longest_run_km: 14, weekly_run_km: 32, climbing_level: "projecting V5", sessions_per_week: 4,
  preferred_days: ["tuesday", "thursday", "saturday"], other_sports: null, goals_note: null, onboarding: "done",
  injuries: [{ body_part: "knee", pain: 3, note: LONG_NOTE }],
};

async function fulfil(page: Page, glob: string, json: unknown) {
  await page.route(`${API}${glob}`, (route) =>
    route.fulfill({ headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, json }),
  );
}

test("Training profile: sections, the steppers and a long injury note", async ({ page }) => {
  await fulfil(page, "/profile*", PROFILE);
  await open(page, "/you/profile");
  await expect(page.getByRole("heading", { level: 1, name: "Training profile" })).toBeVisible();
  const note = page.getByText(LONG_NOTE);
  await expect(note).toBeVisible();
  const lines = await note.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
  expect(lines, "the note shows two lines at most").toBeLessThanOrEqual(2);
  await expectFits(page, "Training profile");
  await expectTapTargets(page, "Training profile");
  await page.getByRole("button", { name: "Edit knee" }).click();
  await expectFits(page, "Training profile, editing an injury");
  await expectTapTargets(page, "Training profile, editing an injury");
});

test("Dashboard, Account and Gyms: no sideways scroll, 44 px controls", async ({ page }) => {
  for (const [path, name] of [["/dashboard", "Dashboard"], ["/account", "Account"], ["/gyms", "Gyms"], ["/review", "Your week"], ["/log", "Log a session"]] as const) {
    await open(page, path);
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    await expectFits(page, name);
    await expectTapTargets(page, name);
  }
});

test("Log: the save button sits right on the tab bar while the form scrolls, with nothing showing under it", async ({ page }) => {
  await open(page, "/log");
  await page.getByRole("radio", { name: "Climb", exact: true }).click();
  await expect(page.getByRole("button", { name: "Gym" })).toBeVisible();
  for (const where of ["top", "middle"]) {
    if (where === "middle") await page.locator("#main").evaluate((m) => m.scrollTo(0, (m.scrollHeight - m.clientHeight) / 2));
    const bar = (await page.getByTestId("form-submit").boundingBox())!;
    const tabs = (await page.locator("[data-tab-bar]").boundingBox())!;
    expect(Math.abs(bar.y + bar.height - tabs.y), `Log, ${where}: gap between the save bar and the tab bar`).toBeLessThanOrEqual(2);
  }
});

test("Log forms: a long template name truncates; the editor's sticky header stays readable", async ({ page }) => {
  const long = { ...DATA.templates.templates[0], id: 991, name: LONG_TEMPLATE, archived: false };
  await fulfil(page, "/templates*", { ...DATA.templates, templates: [...DATA.templates.templates, long] });
  await open(page, "/templates");
  const name = page.getByText(LONG_TEMPLATE).first();
  await expect(name).toBeVisible();
  const box = (await name.boundingBox())!;
  expect(box.x + box.width, "the name stays inside the screen").toBeLessThanOrEqual(page.viewportSize()!.width);
  await expectFits(page, "Log forms with a long name");
  await expectTapTargets(page, "Log forms");

  await page.getByRole("button", { name: new RegExp(`^${LONG_TEMPLATE}`) }).click();
  const header = page.getByTestId("editor-header");
  await expect(header.getByRole("heading", { name: "Edit template" })).toBeVisible();
  await page.locator("main#main").evaluate((el) => el.scrollTo(0, el.scrollHeight));
  const h = (await header.boundingBox())!;
  expect(h.y, "the editor header sticks to the top").toBeGreaterThanOrEqual(-1);
  await expect(header.getByRole("button", { name: "Cancel" })).toBeInViewport();
  await expect(header.getByRole("button", { name: "Save template" })).toBeInViewport();
  await expectFits(page, "Template editor");
  await expectTapTargets(page, "Template editor");
});

test("Sign in: the two tabs share the width, no sideways scroll, 44 px controls", async ({ page, context }) => {
  await context.clearCookies(); // signed out
  await page.goto("/sign-in");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  const track = page.getByRole("radiogroup", { name: "Sign-in method" });
  const width = (await track.boundingBox())!.width;
  for (const tab of await track.getByRole("radio").all()) {
    expect(Math.abs((await tab.boundingBox())!.width - width / 2)).toBeLessThanOrEqual(1);
  }
  await expectFits(page, "Sign in");
  await expectTapTargets(page, "Sign in");
  await track.getByRole("radio", { name: "Password" }).click();
  await expectFits(page, "Sign in, password");
});

// --- feat/palette-picker: You → Colours ---

test("Colours: eight 64 px rows, no sideways scroll, and every palette applies", async ({ page }) => {
  await open(page, "/you/colours");
  await expect(page.getByRole("heading", { level: 1, name: "Colours" })).toBeVisible();
  const radios = page.getByRole("radiogroup", { name: "Colour palette" }).getByRole("radio");
  await expect(radios).toHaveCount(8);
  for (const box of await radios.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height))) {
    expect(box).toBeGreaterThanOrEqual(64);
  }
  await expectFits(page, "Colours");
  await expectTapTargets(page, "Colours");
  const accent = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim());
  const seen = new Set<string>();
  for (const name of ["Fjord", "Gran", "Myr", "Tjære og rosa", "Is og kobber", "Alpenglød"]) {
    await page.getByRole("radio", { name, exact: true }).click();
    await expect(page.getByRole("radio", { name, exact: true })).toHaveAttribute("aria-checked", "true");
    const value = await accent();
    seen.add(value);
    await expectFits(page, `Colours, ${name}`);
  }
  expect(seen.size, "each palette has its own accent").toBe(6);
  // The choice survives a reload, with no flash: the attribute is there before React.
  await page.getByRole("radio", { name: "Gran", exact: true }).click();
  await page.reload();
  expect(await page.evaluate(() => document.documentElement.getAttribute("data-palette"))).toBe("gran");
});

// --- #171: citation chips, the paper sheet and "Why this session?" ---

const PAPER = {
  claim_id: "bell-2023:c1", claim_evidence: "weak", paper_key: "bell-2023", cite: "Bell 2023",
  claim: "Coaches agreed that a lighter week every three to four weeks is common practice, mostly by cutting volume rather than intensity.",
  title: "Integrating deloading into strength and physique sports training programmes: an international Delphi consensus approach",
  authors: ["Bell L", "Nolan D"], year: 2023, journal: "Sports Medicine - Open", study_type: "consensus", sample_size: 18,
  population: "strength and physique coaches", evidence: "weak",
  evidence_reason: "Expert opinion from a Delphi panel: agreement, not a trial with outcomes.",
  summary: "Eighteen coaches rated statements about lighter weeks over three rounds until they agreed on how and when to plan them.",
  limits: "Strength coaches, not runners, and no outcomes were measured, so it shows common practice rather than what works best.",
  link: "https://pubmed.ncbi.nlm.nih.gov/36829052/",
};

const RULES = {
  L1a: { text: "no planned run more than 10% longer than the longest run in the 30 days before it", sources: ["frandsen-2025:c1"] },
  L1b: { text: "weekly running distance at most 10% above the last full (not lighter) week, a cautious default: the 10% rule itself isn't evidence-based. Up to 30%, over one week or over two, only if you ask to build faster, and never with pain or a recent injury. 30% is the app's own maximum, not a proven limit",
    sources: ["damsted-2018:c1", "damsted-2019:c1", "fredette-2022:c1"] },
  L2: { text: "every 4th week is a lighter week, with less planned load than the week before", sources: ["bell-2023:c1"] },
  L8: { text: "most running is easy: the polarised group trained about 77% of the time easy and 20% hard, with little in between",
    sources: ["munoz-2014:c1"] },
};

test("Coach: citation chips in a reply and on a warning, and the paper sheet (#171)", async ({ page }) => {
  const [change] = CHANGES.change_proposals;
  await fulfil(page, "/chat", {
    ...CHANGES,
    reply: "Every fourth week is lighter so the work of the last weeks can settle. [[bell-2023:c1]] Most of your running stays easy. [[munoz-2014:c1]]",
    citations: [
      { claim_id: "bell-2023:c1", cite: "Bell 2023", paper_key: "bell-2023", evidence: "weak" },
      { claim_id: "munoz-2014:c1", cite: "Muñoz 2014", paper_key: "munoz-2014", evidence: "moderate" },
    ],
    change_proposals: [{ ...change, warnings: [...change.warnings, "Week 3 goes 12% above the last full week (L1b)."],
      rule_sources: { L1b: RULES.L1b.sources } }],
  });
  await fulfil(page, "/research/claims/*", PAPER);
  await open(page, "/coach");
  await page.getByLabel("Message").fill("Why is every fourth week lighter?");
  await page.getByLabel("Message").press("Enter");
  const chip = page.getByRole("button", { name: "Source: Bell 2023" });
  await expect(chip).toBeVisible();
  await expect(page.getByTestId("citation-chip")).toHaveCount(2 + 3);
  await expectFits(page, "Coach, reply with chips");
  await chip.click();
  const sheet = page.getByRole("dialog", { name: "Bell 2023" });
  await expect(sheet.getByText(PAPER.evidence_reason)).toBeVisible();
  await expectFits(page, "Coach, paper sheet");
  // The sheet scrolls inside itself; the link at its end is reachable and 44 px tall.
  const link = sheet.getByRole("link", { name: "Read the paper on PubMed" });
  await link.scrollIntoViewIfNeeded();
  expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

test("Coach: a paper found live says it isn't reviewed, and can be suggested (#173)", async ({ page }) => {
  await fulfil(page, "/chat", {
    ...CHANGES,
    change_proposals: [],
    reply: "The library has nothing on altitude. A 2019 review I found in PubMed, not yet checked by us, looked at running economy. [[pmid:90000004]]",
    citations: [{
      claim_id: "pmid:90000004", cite: "Saunders 2019", paper_key: "pmid:90000004", evidence: null, live: true,
      title: "Altitude exposure and running economy in trained distance runners: a systematic review and meta-analysis of controlled studies",
      journal: "Sports Medicine", year: 2019, publication_type: "meta-analysis", grade: "review",
      link: "https://pubmed.ncbi.nlm.nih.gov/90000004/",
    }],
  });
  await fulfil(page, "/research/suggestions", { suggested: true });
  await open(page, "/coach");
  await page.getByLabel("Message").fill("Does altitude training help?");
  await page.getByLabel("Message").press("Enter");
  const chip = page.getByRole("button", { name: "Source, not reviewed: Saunders 2019" });
  await expect(chip).toBeVisible();
  await expectFits(page, "Coach, reply with a live chip");
  await chip.click();
  const sheet = page.getByRole("dialog", { name: "Saunders 2019" });
  await expect(sheet.getByText("Not reviewed yet")).toBeVisible();
  await expectFits(page, "Coach, live paper sheet");
  const suggest = sheet.getByRole("button", { name: "Suggest for the library" });
  await suggest.scrollIntoViewIfNeeded();
  expect((await suggest.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // The dev server's "N" badge sits over the bottom-left corner (it isn't in
  // a real build) and takes a real click, so send the click to the button.
  await suggest.dispatchEvent("click");
  await expect(sheet.getByRole("status")).toContainText("Suggested.");
  await expectFits(page, "Coach, live paper suggested");
});

test("Plan: Why this session? with its rules and a paper (#171)", async ({ page }) => {
  await fulfil(page, "/research/rules", { rules: RULES });
  await fulfil(page, "/research/claims/*", PAPER);
  await open(page, "/plan");
  await page.addStyleTag({ content: "nextjs-portal { display: none }" }); // the dev server's own badge lies over the row
  await page.getByRole("button", { name: /Strides/ }).click();
  await page.getByRole("dialog", { name: "Strides" }).getByRole("button", { name: "Why this session?" }).click();
  const sheet = page.getByRole("dialog", { name: "Why this session?" });
  await expect(sheet.getByText(/^Weekly running distance at most 10%/)).toBeVisible();
  await expectFits(page, "Plan, why this session");
  await sheet.getByRole("button", { name: /^Source: / }).first().click();
  await expect(page.getByTestId("paper-details")).toBeVisible();
  await expectFits(page, "Plan, why this session, paper");
});

test("Plan rules: a proposed source in the chat and in the inbox fits, 44 px buttons", async ({ page }) => {
  await fulfil(page, "/chat", { ...CHANGES, change_proposals: [], reply: "I found a trial. It waits for you.",
    rule_proposals: [RULE_PROPOSAL] });
  await open(page, "/coach");
  await page.getByLabel("Message").fill("Is 10% a week too much for me?");
  await page.getByLabel("Message").press("Enter");
  const card = page.getByRole("region", { name: "Weekly running: proposed source" });
  await expect(card).toBeVisible();
  await expectFits(page, "Coach, rule proposal");
  for (const name of ["Approve", "Not now"]) {
    expect((await card.getByRole("button", { name }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  // P20: the number is marked in the quote, bold, inside the viewport; the check line sits above Approve.
  const mark = card.locator("mark");
  await expect(mark).toHaveText("5%");
  expect(await mark.evaluate((el) => getComputedStyle(el).fontWeight)).toBe("600");
  const markBox = (await mark.boundingBox())!;
  expect(markBox.x).toBeGreaterThanOrEqual(0);
  expect(markBox.x + markBox.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  const check = card.getByText(/Check that the sentence says/);
  await expect(check).toBeVisible();
  expect((await check.boundingBox())!.y).toBeLessThan((await card.getByRole("button", { name: "Approve" }).boundingBox())!.y);

  await fulfil(page, "/rule-proposals", { pending: [RULE_PROPOSAL], approved: [RULE_APPROVED],
    decided: [{ ...RULE_PROPOSAL, id: 3, status: "rejected" }, { ...RULE_APPROVED, id: 4, in_use: false }] });
  await fulfil(page, "/research/rules", { rules: RULE_SOURCES });
  await open(page, "/you/rules");
  await expect(page.getByRole("heading", { name: "Waiting for you (1)" })).toBeVisible();
  await expect(page.getByText("Plan rule · approved by you, not reviewed")).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop using it" })).toBeVisible();
  await expect(page.locator("mark").first()).toBeVisible();
  await expectFits(page, "Plan rules");
  for (const name of ["Approve", "Don't use"]) {
    const box = (await page.getByRole("button", { name }).boundingBox())!;
    expect(box.height, name).toBeGreaterThanOrEqual(44);
    expect(box.x + box.width, name).toBeLessThanOrEqual(page.viewportSize()!.width);
  }
});

// --- The screen during a session ---

test("During a session: the rest countdown, the reps and the buttons fit, all 44 px or more", async ({ page }) => {
  const now = Date.now();
  const planned = { ...PLAN.sessions[3], title: "Intervals on the track by the river",
    target: { session_type: "intervals", workout: "6 x 800 m at 10 km pace, 90 s jog rest", duration_min: 50, effort: 8 } };
  await page.addInitScript(([state]) => localStorage.setItem("treningsagent.live", state), [JSON.stringify({
    planned, index: 4, startedAt: now - 20 * 60_000, stepStartedAt: now - 30_000, pausedAt: null, stepPausedMs: 0,
    pausedMs: 0, addedMs: 0, finishedAt: null,
    steps: [
      { kind: "warmup", label: "Warm-up", detail: "10 min easy", seconds: 600 },
      ...Array.from({ length: 6 }, (_, i) => [
        { kind: "work", label: `Rep ${i + 1} of 6`, detail: "800 m at 10 km pace", seconds: null, rep: { n: i + 1, of: 6 } },
        ...(i < 5 ? [{ kind: "rest", label: "Rest", detail: "Jog easy", seconds: 90 }] : []),
      ]).flat(),
      { kind: "cooldown", label: "Cool-down", detail: "10 min easy", seconds: 600 },
    ],
  })]);
  await open(page, "/session");
  await expect(page.getByTestId("step-label")).toHaveText("Rest · Jog easy");
  await expectFits(page, "During a session");
  // Every control on the live screen, which covers the tab bar.
  for (const name of ["End", "+30 s", "Pause", "Start rep 3 now"]) {
    const box = await page.getByRole("button", { name }).boundingBox();
    expect(box!.height, name).toBeGreaterThanOrEqual(44);
    expect(box!.y + box!.height, `${name} is on the screen`).toBeLessThanOrEqual(page.viewportSize()!.height);
  }
  await page.getByRole("button", { name: "End" }).click();
  await expect(page.getByText("Session over")).toBeVisible();
  await expectFits(page, "After End");
});

test("Log: the workout screen covers the app and every set row fits", async ({ page }) => {
  // Last week's workout, so the Previous column and the PR check have numbers.
  const last = {
    id: 900, sport: "strength", date: iso(new Date(Date.now() - 7 * 86_400_000)), duration_min: 60, effort: 7, template_id: 2, template: "Strength",
    fields: [{ key: "exercises", label: "Exercises", type: "exercises", text: "", value: [
      { exercise: "ex_1", sets: [{ reps: 10, load: 60, kind: "warmup" }, { reps: 5, load: 102.5, rpe: 8 }, { reps: 5, load: 102.5, rpe: 8.5 }] },
      { exercise: "ex_2", sets: [{ reps: 8, load: 80, rpe: 8 }, { reps: 8, load: 80, rpe: 9 }] },
    ] }],
  };
  await page.route(`${API}/sessions**`, (route) =>
    route.request().method() === "OPTIONS"
      ? route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" } })
      : route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: [...DATA.sessions, last] }),
  );
  await open(page, "/log");
  await page.getByRole("radio", { name: "Strength" }).click(); // the Strength starter, with exercises
  const workout = page.getByTestId("workout-screen");
  await expect(workout.getByRole("heading", { name: "Strength" })).toBeVisible();
  // It covers the tab bar: what sits at the bottom of the screen is the workout.
  const covered = await page.evaluate(() => {
    const el = document.elementFromPoint(innerWidth / 2, innerHeight - 20);
    return Boolean(el?.closest("[data-testid=workout-screen]"));
  });
  expect(covered).toBe(true);
  await expectFits(page, "Workout screen");
  // Every column of a set row is on screen: the tick ends inside the right edge.
  const width = page.viewportSize()!.width;
  const tick = (await workout.getByRole("button", { name: "Tick set 1" }).first().boundingBox())!;
  expect(tick.x + tick.width).toBeLessThanOrEqual(width - 12);
  expect(tick.height).toBeGreaterThanOrEqual(44);
  await workout.getByRole("button", { name: "Tick set W" }).first().dispatchEvent("click");
  await workout.getByRole("button", { name: "Tick set 1" }).first().dispatchEvent("click");
  const rest = workout.getByRole("timer", { name: "Rest" });
  await atRest(rest); // it grows and rises into place
  const timer = (await rest.boundingBox())!;
  expect(timer.y + timer.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  await expectFits(page, "Workout screen with the rest timer");
});

test("Log: Run, Climb and Strength on one row, the other log forms as chips, and the exercise search", async ({ page }) => {
  await open(page, "/log");
  await expect(page.getByRole("radio", { name: "Fingerboard" })).toBeVisible();
  const tiles = await Promise.all(["Run", "Climb", "Strength"].map((name) => page.getByRole("radio", { name, exact: true }).boundingBox()));
  expect(new Set(tiles.map((b) => Math.round(b!.y))).size).toBe(1); // one row
  for (const b of tiles) expect(b!.height).toBeGreaterThanOrEqual(44);
  await expect(page.getByRole("radio", { name: "Other", exact: true })).toHaveCount(0);
  await expectFits(page, "Log picker");
  await page.getByRole("radio", { name: "Strength" }).click();
  const workout = page.getByTestId("workout-screen");
  await workout.getByRole("button", { name: "Add exercise" }).dispatchEvent("click");
  await page.getByRole("searchbox", { name: "Search exercises" }).fill("Incline dumbbell press");
  await expect(page.getByRole("button", { name: "Make “Incline dumbbell press”" })).toBeVisible();
  await expectFits(page, "Exercise search");
  // The library's other exercises are offered too.
  await page.getByRole("searchbox", { name: "Search exercises" }).fill("hip");
  await expect(page.getByRole("button", { name: "Hip thrust, add it to this log form" })).toBeVisible();
});

test("Exercises: the library, an exercise's log forms, and Save and − Set in the workout", async ({ page }) => {
  await open(page, "/exercises");
  await expect(page.getByRole("button", { name: /^Hip thrust/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Squat/ })).toContainText("Strength");
  await expectFits(page, "Exercises");
  await page.getByRole("button", { name: /^Squat/ }).click();
  const sheet = page.getByRole("dialog", { name: "Edit exercise" });
  await expect(sheet.getByRole("checkbox", { name: "Strength" })).toBeChecked();
  await expectFits(page, "Exercise sheet");
  const save = (await sheet.getByRole("button", { name: "Save" }).boundingBox())!;
  expect(save.y + save.height).toBeLessThanOrEqual(page.viewportSize()!.height);

  await open(page, "/log");
  await page.getByRole("radio", { name: "Strength" }).click();
  const workout = page.getByTestId("workout-screen");
  // Hide, title, Save and Finish share the header; the title gives way.
  for (const name of ["Save", "Finish"]) {
    const b = (await workout.getByRole("button", { name, exact: true }).boundingBox())!;
    expect(b.x + b.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    expect(b.height).toBeGreaterThanOrEqual(44);
  }
  await expect(workout.getByRole("button", { name: /^Remove the last set of/ }).first()).toBeVisible();
  await expectFits(page, "Workout header with Save");
});

// --- The summary after a session ---

test("After a session: the summary with its numbers, wins and the plan question fits, 44 px buttons", async ({ page }) => {
  const day = iso(new Date());
  const saved = { id: 990, sport: "running", date: day, duration_min: 78, effort: 6, distance_km: 21.1,
    plan_link: { candidates: [{ ...PLAN.sessions[1], title: "Long run along the river and back over the bridge" }] } };
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
  await page.route(`${API}/sessions*`, (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (req.method() === "POST") return route.fulfill({ status: 201, headers: cors, json: saved });
    return route.fulfill({ headers: cors, json: DATA.sessions });
  });
  await open(page, "/log");
  await page.getByRole("radio", { name: "Run", exact: true }).first().click();
  await page.getByLabel("Duration (min)").fill("78");
  await page.getByLabel("Distance (km)").fill("21.1");
  await page.getByRole("button", { name: "Log session" }).click();
  await expect(page.getByTestId("session-summary")).toBeVisible();
  await expect(page.getByText("Longest run in 8 weeks")).toBeVisible();
  await expectFits(page, "Summary after a session");
  for (const name of ["Done", "Log another"]) {
    const box = await page.getByTestId("session-summary").getByRole(name === "Done" ? "link" : "button", { name }).boundingBox();
    expect(box!.height, name).toBeGreaterThanOrEqual(44);
  }
});

// fix/load-advice: a phone (the project's size) and a desktop window.
test("Coach and Plan: a faster plan says so, Accept stays in the card, 44 px buttons (fix/load-advice)", async ({ page }) => {
  const faster = { choice: "faster", max_pct: 20.8, default_pct: 10, limit_pct: 30, chosen_on: "2026-11-18" };
  await fulfil(page, "/plans", { current: { ...PLAN, load_choice: faster }, plans: [] });
  const phone = page.viewportSize()!;
  for (const size of [phone, { width: 1280, height: 800 }]) {
    await page.setViewportSize(size);
    await open(page, "/coach");
    await page.getByLabel("Message").fill("Make me a faster plan");
    // While the latest chat loads the app holds a message back on purpose: Enter would do nothing.
    await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();
    await page.getByLabel("Message").press("Enter");
    const card = page.getByRole("region", { name: `Proposed plan: ${LOAD_PROPOSAL.plan.name}` }).last();
    await expect(card.getByTestId("load-advice")).toHaveText(LOAD_PROPOSAL.load_advice.text);
    await expectFits(page, `Coach, faster plan at ${size.width}`);
    for (const name of ["Ask for the slower version", "Accept", "Dismiss"]) {
      const button = card.getByRole("button", { name });
      await button.scrollIntoViewIfNeeded();
      await expect(button).toBeInViewport({ ratio: 1 });
      const [box, outer] = [(await button.boundingBox())!, (await card.boundingBox())!];
      expect(box.height, name).toBeGreaterThanOrEqual(44);
      expect(box.x >= outer.x && box.x + box.width <= outer.x + outer.width, `${name} inside the card`).toBe(true);
    }
    await open(page, "/plan");
    await expect(page.getByTestId("load-choice")).toContainText("up to 20.8% more running in a week");
    await expectFits(page, `Plan with a stored choice at ${size.width}`);
    await page.evaluate(() => localStorage.clear());
  }
});
