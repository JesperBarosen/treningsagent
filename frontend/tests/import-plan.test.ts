import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { PlanReading, ReadSession } from "@/lib/api";
import { acceptOf, addDays, firstWeek, grouped, guessOf, importPage, labelOf, mondayOf, NO_EDITS, startWords, type Edits, type ImportPage, type Row, type SessionRow } from "@/lib/import-plan";

// The page for saved readings of made-up plans (backend/tests/fixtures/plans_shown, which a test of
// the backend keeps equal to its own code), and what it shows when a reading is wrong. Each fault
// that sessions 10 to 12 found is put in by hand here, as the model would make it.

const DIR = join(__dirname, "../../backend/tests/fixtures");
const NAMES = readdirSync(join(DIR, "plans_shown")).map((f) => f.replace(".json", ""));
const load = (name: string): PlanReading => JSON.parse(readFileSync(join(DIR, "plans_shown", `${name}.json`), "utf-8"));
const answer = (name: string): { today: string; start_date?: string; sessions: { date: string; sport: string; km: number | null; min: number | null }[] } =>
  JSON.parse(readFileSync(["plans", "plans_page", "plans_unread"].map((d) => join(DIR, d, `${name}.json`)).find((f) => { try { return readFileSync(f); } catch { return false; } })!, "utf-8"));

const TODAY = "2027-01-04"; // a Monday
const show = (read: PlanReading, edits: Edits = NO_EDITS, start = read.start.date ?? TODAY, today = read.today) => importPage(read, start, edits, today);
const rowsOf = (page: ImportPage): Row[] => [...page.before, ...page.weeks.flatMap((w) => w.rows), ...page.after];
const sessions = (page: ImportPage) => rowsOf(page).filter((r): r is SessionRow => r.row === "session");
/** Every word on the page that comes from the text. */
const words = (page: ImportPage) => [...page.weeks.map((w) => w.name ?? ""), ...rowsOf(page).flatMap((r) => (r.row === "unused" ? [r.words] : r.row === "session" ? [...r.words, ...r.about] : r.words))].join("\n");
const plain = (text: string) => text.replace(/[*_#|\s]+/g, "");

/** A small text, its pieces, and a reading of it. Each line is one piece. */
function reading(lines: string[], weeks: { head?: number; number?: number; sessions?: Partial<ReadSession>[]; place?: number; off?: { p: number[]; day: string }[] }[], more: Partial<PlanReading> = {}): PlanReading {
  const used = new Set(weeks.flatMap((w) => [w.head ?? 0, ...(w.off ?? []).flatMap((o) => o.p), ...(w.sessions ?? []).flatMap((s) => [...(s.p ?? []), ...(s.about ?? [])])]));
  return {
    today: TODAY,
    pieces: lines.map((text, i) => ({ n: i + 1, line: i + 1, text, row: 0, col: 0 })),
    start: { date: TODAY, p: [] },
    count: "up",
    said: 0,
    weeks: weeks.map((w, i) => ({
      place: w.place ?? i, number: w.number ?? i + 1, head: w.head ? [w.head] : [], off: w.off ?? [],
      sessions: (w.sessions ?? []).map((s) => ({ p: [], about: [], at: 0, day: "Mon", date: null, sport: "running", kind: null, name: "", km: null, min: null, flags: [], ...s })),
    })),
    unused: Object.fromEntries(lines.map((_, i) => i + 1).filter((n) => !used.has(n)).map((n) => [String(n), "missed"])),
    ...more,
  };
}

describe("nothing of the text can go missing", () => {
  it.each(NAMES)("%s: every piece is on the page, also after random corrections", (name) => {
    const read = load(name);
    const ids = sessions(show(read)).map((s) => s.id);
    for (let seed = 0; seed < 8; seed++) {
      const edits: Edits = { changed: {}, added: [] };
      if (seed) {
        ids.forEach((id, i) => {
          if ((i * 7 + seed) % 5 === 0) edits.changed[id] = null;
          if ((i * 3 + seed) % 7 === 0) edits.changed[id] = { at: (i * 13) % 40, sport: "other", kind: null, title: "x", km: null, min: null, text: "" };
        });
        Object.keys(read.unused).forEach((n, i) => i % 4 === seed % 4 && edits.added.push({ id: `a${i + 1}`, from: [Number(n)], fields: { at: i, sport: "running", kind: null, title: "Run", km: 5, min: null, text: "" } }));
      }
      const shown = plain(words(show(read, edits, "2027-01-04")));
      expect(read.pieces.filter((p) => !shown.includes(plain(p.text))).map((p) => p.text)).toEqual([]);
    }
  });

  it("a piece that the reading names twice, or that is not there, breaks nothing", () => {
    const read = reading(["Week 1", "Tue 5 km", "Thu 6 km"], [{ head: 1, sessions: [{ p: [2, 3], at: 1 }, { p: [2], at: 3 }, { p: [], at: 4 }] }]);
    expect(words(show(read))).toContain("Thu 6 km");
  });
});

describe("what is saved is what the hand-written answer says", () => {
  it.each(NAMES)("%s", (name) => {
    const read = load(name);
    const want = answer(name);
    const start = want.start_date ? mondayOf(want.start_date) : read.start.date;
    if (!start) return; // the user sets it, as the test of the page does
    const page = show(read, NO_EDITS, start, want.today);
    const accept = acceptOf(read, page, want.today);
    if (page.noDay.length) return expect(accept.problem).toContain("no day");
    if (!want.sessions.length) return;
    expect(accept.problem).toBeNull();
    const key = (s: { date: string; km?: number | null; min?: number | null }) => `${s.date} ${s.km ? Math.round(s.km * 2) / 2 : "-"} ${s.min ? Math.round(s.min) : "-"}`;
    const got = accept.plan!.sessions.map((s) => key({ date: s.date, km: s.target.distance_km, min: s.target.duration_min }));
    expect(got.sort()).toEqual(want.sessions.map((s) => key({ ...s, km: s.sport === "running" ? s.km : null })).sort());
    expect(new Date(accept.plan!.start_date).getUTCDay()).toBe(1);
  });

  it("few right sessions of a clear plan ask to be looked at", () => {
    const clear = NAMES.filter((n) => !["unclear", "h3_ranges", "orders"].includes(n)).map((n) => show(load(n)));
    const all = clear.flatMap(sessions);
    expect(all.length).toBeGreaterThan(400);
    expect(all.filter((s) => s.marks.length).length / all.length).toBeLessThan(0.1);
  });
});

/** The row on whose left side these words stand. */
const beside = (page: ImportPage, text: string) => rowsOf(page).filter((r) => (r.row === "unused" ? r.words : r.row === "session" ? r.words.join(" ") : "").includes(text));

describe("a wrong reading stands beside the user's own words", () => {
  const WEEK = ["Week 1", "Tue 5 km easy", "Thu 8 km tempo", "Sun 12 km long", "Week 2", "Tue 6 km easy", "Sun 14 km long"];
  const right = () => reading(WEEK, [
    { head: 1, sessions: [{ p: [2], at: 1, km: 5 }, { p: [3], at: 3, km: 8 }, { p: [4], at: 6, km: 12 }] },
    { head: 5, sessions: [{ p: [6], at: 8, km: 6 }, { p: [7], at: 13, km: 14 }] },
  ]);
  /** The reading with one thing changed. A piece that no session has any more is missed. */
  function broken(change: (r: PlanReading) => void): PlanReading {
    const read = right();
    change(read);
    const used = new Set(read.weeks.flatMap((w) => [...w.head, ...w.sessions.flatMap((s) => [...s.p, ...s.about])]));
    read.unused = Object.fromEntries(read.pieces.filter((p) => !used.has(p.n)).map((p) => [String(p.n), "missed"]));
    return read;
  }

  it("a session on the wrong day (S10, F, S11-6)", () => {
    const page = show(broken((r) => (r.weeks[0].sessions[1].at = 4)));
    expect(beside(page, "Thu 8 km")).toMatchObject([{ row: "session", date: "2027-01-08" }]);
    expect(page.weeks[0].rows.map((r) => (r as SessionRow).date)).toEqual(["2027-01-05", "2027-01-08", "2027-01-10"]);
  });

  it("a session, a week or all of a day that is missing (S10, R7, T1, T2, T5)", () => {
    const one = show(broken((r) => r.weeks[0].sessions.splice(1, 1)));
    expect(beside(one, "Thu 8 km")).toMatchObject([{ row: "unused", mark: expect.stringContaining("not in the plan") }]);
    expect(one.weeks[0].rows.map((r) => r.row)).toEqual(["session", "unused", "session"]); // in the place it had
    const week = show(broken((r) => (r.weeks[1].sessions = [])));
    expect(week.weeks[1]).toMatchObject({ sessions: 0, rows: [{ row: "unused" }, { row: "unused" }] });
    const gone = show(broken((r) => r.weeks.pop()));
    expect(["Week 2", "Tue 6 km", "Sun 14 km"].every((w) => beside(gone, w)[0].row === "unused")).toBe(true);
    expect(gone.marks).toBe(2);
  });

  it("another amount, and the sum of the week with it (S11-4)", () => {
    const page = show(broken((r) => (r.weeks[0].sessions[2].km = 21)));
    expect(beside(page, "Sun 12 km")).toMatchObject([{ fields: { km: 21 } }]);
    expect(page.weeks[0].km).toBe(34);
    const total = show(reading([...WEEK.slice(0, 4), "Total: 25 km"], [{ ...right().weeks[0], head: 1, sessions: right().weeks[0].sessions.map((s, i) => (i === 2 ? { ...s, km: 21 } : s)) }], { unused: { 5: "total" } }));
    expect(beside(total, "Total")).toMatchObject([{ mark: "Your text says 25 km, and the runs here are 34 km." }]);
  });

  it("a week too early, or a wrong start (S11-1, G, R4, T3, L3)", () => {
    const read = right();
    expect(firstWeek(read)).toBe("Week 1");
    read.start = { date: "2027-01-11", p: [1] };
    expect(startWords(read)).toBe("Week 1");
    const page = show(broken((r) => (r.weeks[1].place = 2)));
    expect(page.weeks.map((w) => [w.name, w.monday])).toEqual([["Week 1", "2027-01-04"], ["Week 2", "2027-01-11"], ["Week 2", "2027-01-18"]]);
  });

  it("a plan that says more weeks than it has (S11-3, D)", () => {
    const page = show({ ...right(), said: 4 });
    expect(page.weeks.map((w) => w.sessions)).toEqual([3, 2, 0, 0]);
    expect(show(load("tenweeks")).weeks.map((w) => [w.name, w.sessions])).toEqual([["Week 5", 3], ["Week 6", 3], ["Week 7", 3], ["Week 8", 2], ["Week 9", 0], ["Week 10", 0]]); // "10 weeks"
  });

  it("a session on a day that the text takes away (S11-5, T4)", () => {
    const page = show(reading(["Week 1", "Runs on Tuesday and Thursday, 5 km", "No run on Thursday 7 January"], [{ head: 1, sessions: [{ p: [2], at: 1, km: 5 }, { p: [2], at: 3, km: 5 }] }]));
    expect(beside(page, "No run on Thursday")).toMatchObject([{ row: "unused", mark: expect.any(String) }]);
    const good = show(reading(["Week 1", "Runs on Tuesday and Thursday, 5 km", "No run on Thursday 7 January"], [{ head: 1, off: [{ p: [3], day: "Thu" }], sessions: [{ p: [2], at: 1, km: 5 }] }]));
    expect(good.weeks[0].rows.at(-1)).toMatchObject({ row: "off", day: "Thu" });
    expect(good.marks).toBe(0);
  });

  it("a session with no day is asked for, and stops Accept (F, S11-6)", () => {
    const read = broken((r) => (r.weeks[0].sessions[1].at = null));
    const page = show(read);
    expect(page.noDay).toHaveLength(1);
    expect(acceptOf(read, page, TODAY).problem).toBe("1 session has no day. Tap it and choose a day, or delete it.");
    const placed = show(read, { changed: { "0.1": { ...page.noDay[0].fields, at: 3 } }, added: [] });
    expect(acceptOf(read, placed, TODAY).plan!.sessions.map((s) => s.date)).toContain("2027-01-07");
  });

  it("the distance of a bike ride, and a description of another day (R1, R2)", () => {
    const read = reading(["Week 1", "Sat ride 40 km", "Gym A", "Squat 3 x 5"], [{ head: 1, sessions: [{ p: [2], at: 5, sport: "other", name: "ride", km: 40, about: [3, 4] }] }]);
    const page = show(read);
    expect(sessions(page)[0].about).toEqual(["Gym A", "Squat 3 x 5"]);
    expect(acceptOf(read, page, TODAY).plan!.sessions[0]).toMatchObject({ title: "Ride", target: { workout: "Sat ride 40 km\nGym A\nSquat 3 x 5" } });
    expect(acceptOf(read, page, TODAY).plan!.sessions[0].target).not.toHaveProperty("distance_km");
  });

  it("a range, a choice, a condition and a date on another weekday are named", () => {
    const read = broken((r) => {
      r.weeks[0].sessions[0].flags = ["range"];
      r.weeks[0].sessions[1] = { ...r.weeks[0].sessions[1], flags: ["weekday"], day: "Thu", date: "2027-01-06", at: 2 };
    });
    const page = show(read);
    expect(sessions(page)[0].marks[0]).toContain("higher number");
    expect(sessions(page)[1].marks[0]).toBe("Your text says Thu, and that date is a Wednesday.");
    expect(page.marks).toBe(2);
  });
});

describe("what the fields can't hold is saved in words", () => {
  const saved = (text: string, more: Partial<ReadSession>) => sessions(show(reading(["Week 1", text], [{ head: 1, sessions: [{ p: [2], at: 1, ...more }] }])))[0].fields.text;
  it.each([
    ["Sun: long run 20 km @ 5:30/km", { km: 20 }], ["Tue: easy 8 km, 140-150", { km: 8 }], ["Thu: 1 km, 2 km, 1 km", { km: 4 }], ["Tue: 1 km, 1 km", { km: 1 }], ["Tue 3*10 min", { min: 30 }], ["Sat 12-14 km", { km: 14 }],
    ["Sun: long run 20 km @ 5.30/km", { km: 20 }], ["Tue: easy 8 km, 7/10", { km: 8 }], ["Tue: easy 5 km, 5", { km: 5 }], ["Tue 5 min/km 5 km", { km: 5 }],
  ])("%s", (text, more) => expect(saved(text, more)).toBe(text));
  it.each([
    ["Tue 5 January: easy run 5 km", { km: 5 }], ["Tue 5/1 easy 5 km", { km: 5 }], ["Week 1 Tue 6,5 km", { km: 6.5 }], ["Jan 5: long run 90 min", { min: 90 }], ["2027-01-05 5 km", { km: 5 }],
  ])("%s says no more than the fields", (text, more) => expect(saved(text, more)).toBe(""));
});

describe("what stands at the head of a row or a column is only a place", () => {
  const twoLines = () => {
    const read = reading(["Week 1: Tue 5.5 km", "Thu 6.5 km", "Week 2: Tue 6.5 km", "Thu 7.5 km"], [
      { sessions: [{ p: [1], at: 1, km: 5.5 }, { p: [2], at: 3, km: 6.5 }] }, { sessions: [{ p: [3], at: 8, km: 6.5 }, { p: [4], at: 10, km: 7.5 }] },
    ]);
    [1, 1, 2, 2].forEach((line, i) => (read.pieces[i].line = line));
    Object.assign(read.pieces[2], { col: 1 });
    Object.assign(read.pieces[3], { row: 3, col: 2 });
    return read;
  };
  it("a session of another week is never shown beside this one or saved with it", () => {
    const rows = sessions(show(twoLines()));
    expect(rows.map((r) => r.words)).toEqual([["Week 1: Tue 5.5 km"], ["Thu 6.5 km"], ["Week 2: Tue 6.5 km"], ["Thu 7.5 km"]]);
    expect(rows.map((r) => r.fields.text)).toEqual(["", "", "", ""]);
  });
  it("one that is lost says so in its own week (M1)", () => {
    const read = twoLines();
    read.weeks[0].sessions.pop();
    read.unused = { 2: "missed" };
    const page = show(read);
    expect(page.weeks[0].rows.map((r) => r.row)).toEqual(["session", "unused"]);
    expect(page.weeks[0].rows[1]).toMatchObject({ own: "Thu 6.5 km", mark: expect.stringContaining("looks like a session") });
  });
  it("a day with a time stands beside the session that is on the wrong day, and its number is not saved (M2)", () => {
    const read = reading(["Week", "Tue 18:00", "Thu 18:00", "1", "5 km", "6x400 m"], [{ head: 4, sessions: [{ p: [5], at: 1, km: 5 }, { p: [6], at: 1 }] }]);
    read.unused = { 1: "title", 2: "title", 3: "title" };
    [1, 1, 1, 2, 2, 2].forEach((line, i) => (read.pieces[i].line = line));
    Object.assign(read.pieces[4], { row: 4, col: 2 });
    Object.assign(read.pieces[5], { row: 4, col: 3 });
    const [five, fast] = sessions(show(read));
    expect(five).toMatchObject({ words: ["Tue 18:00", "5 km"], loose: { numbers: ["18:00"], days: [] }, fields: { text: "" } });
    expect(fast).toMatchObject({ words: ["Thu 18:00", "6x400 m"], loose: { numbers: ["6x400 m", "18:00"], days: ["Thu"] }, fields: { text: "6x400 m" } });
    expect(show(read).before.map((r) => labelOf([r]))).toEqual(["Not used"]); // "Week · Tue 18:00 · Thu 18:00"
  });
  it.each([["Weeks (1, 2): Tue 5 km", []], ["Week 1 to 2: Tue 5 km", []], ["Week 1-2 Tue 5 km", []], ["Week 1 to 2 km", ["2 km"]], ["Week 1, 2, Tue 5 km", ["2"]], ["Week 1 - 2 easy, 5 km", ["1 - 2"]], ["Week 7: 5 km", ["7"]]])("%s: only a number that is a week of this plan is a name", (text, numbers) => {
    const read = reading([text], [{ sessions: [{ p: [1], at: 1, km: 5 }] }, { sessions: [{ p: [1], at: 8, km: 5 }] }]);
    expect(sessions(show(read))[0].loose.numbers).toEqual(numbers);
  });
  it("what is not used follows a correction, and stays beside the others", () => {
    const read = reading(["Tue and Thu, 5 and 7 km"], [{ sessions: [{ p: [1], at: 1, km: 4 }] }]);
    expect(sessions(show(read))[0].loose).toEqual({ numbers: ["5", "7 km"], days: ["Thu"] });
    const fields = { ...sessions(show(read))[0].fields, km: 5 };
    expect(sessions(show(read, { changed: { "0.0": fields }, added: [] }))[0].loose).toEqual({ numbers: ["7 km"], days: ["Thu"] });
  });
  it.each([
    ["Monday: hangboard 20 min, bouldering 90 min", 1, ["Monday"]], ["Monday: hangboard 20 min, bouldering 90 min", 0, []], ["Mo am: jog, bouldering", 0, []],
  ])("the day before it in the line counts: %s on day %i", (text, at, days) => {
    const read = reading(text.split(", "), [{ sessions: [{ p: [1], at: 0 }, { p: [2], at }] }]);
    read.pieces.forEach((p) => (p.line = 1));
    expect(sessions(show(read)).find((r) => r.id === "0.1")!.loose.days).toEqual(days);
  });
  it.each([["W 5k easy", 2, []], ["W 5k easy", 3, ["W"]], ["Sa core + legs 40min", 6, ["Sa"]], ["T 5 km", 3, []], ["We: fartlek", 1, ["We"]], ["We run 5 km", 1, []], ["On Tuesday 5 km", 1, []]])("a short day: %s on day %i", (text, at, days) => {
    expect(sessions(show(reading([text], [{ sessions: [{ p: [1], at, km: 5 }] }])))[0].loose.days).toEqual(days);
  });
  it("a lost first line of a week stands in its own week", () => {
    const read = reading(["Week 1: Tue 5 km", "Week 2: Tue 6 km", "Thu 7 km"], [{ sessions: [{ p: [1], at: 1, km: 5 }] }, { sessions: [{ p: [3], at: 10, km: 7 }] }]);
    expect(show(read).weeks[1].rows.map((r) => r.row)).toEqual(["unused", "session"]);
  });
  it("a distance and a time answer once, so the same number again is not used", () => {
    const row = (pieces: string[], s: Partial<ReadSession>) => {
      const read = reading(pieces, [{ sessions: [{ p: pieces.map((_, i) => i + 1), at: 1, ...s }] }]);
      const found = sessions(show(read))[0];
      return [found.loose.numbers, found.fields.text];
    };
    expect(row(["Tue", "Easy", "5", "5"], { km: 5, kind: "easy" })).toEqual([["5"], "Tue · Easy · 5 · 5"]);
    expect(row(["Tue", "Easy", "5", "4"], { km: 5, kind: "easy" })[0]).toEqual(["4"]);
    expect(row(["Tue: 60 min easy", "60 %"], { min: 60, kind: "easy" })[0]).toEqual(["60 %"]);
    expect(row(["Tue: 5 km", "30 min"], { km: 5, min: 30 })).toEqual([[], ""]);
    expect(row(["Tue 5", "5 km"], { km: 5 })[0]).toEqual(["5"]);
  });
  it("one number answers for two sessions, and two for one each", () => {
    const two = (text: string, a: number, b: number) => sessions(show(reading([text], [{ sessions: [{ p: [1], at: 1, km: a }, { p: [1], at: 3, km: b }] }])))[0].loose.numbers;
    expect(two("Tue and Thu 5 km", 5, 5)).toEqual([]);
    expect(two("Tue 5 km and Thu 5 km", 5, 5)).toEqual([]);
    expect(two("Tue 5 km and Thu 5 km", 5, 6)).toEqual(["5 km"]);
    expect(two("Tue and Thu 5 km, effort 5", 5, 5)).toEqual(["5"]);
  });
  it.each([["Mon-Fri: 5 km", [0, 1, 2, 4], ["Thu"]], ["Every day: 5 km", [0, 1, 2, 3, 4, 5], ["Sun"]], ["Weekdays 5 km", [0, 1, 2, 3], ["Fri"]], ["Mon-Fri: 5 km", [0, 1, 2, 3, 4], []]])("%s: a day of it that has no session", (text, days, left) => {
    expect(sessions(show(reading([text], [{ sessions: days.map((at) => ({ p: [1], at, km: 5 })) }])))[0].loose.days).toEqual(left);
  });

  describe("a rule for several weeks", () => {
    const LINES = ["Week 1", "Tue 5 km", "Week 2", "Tue 6 km", "Week 3", "Tue 7 km", "Every Sunday: long run 12 km"];
    const weeks = (sundays: number[]) => [2, 4, 6].map((p, i) => ({ head: p - 1, sessions: [{ p: [p], at: 7 * i + 1, km: 5 + i }, ...(sundays.includes(i) ? [{ p: [7], at: 7 * i + 6, km: 12 }] : [])] }));
    const without = (read: PlanReading) => show(read).weeks.filter((w) => w.rows.some((r) => r.row === "unused" && r.n === 7)).map((w) => w.place);
    it.each([[[0, 1, 2], []], [[0, 2], [1]], [[0, 1], [2]], [[1, 2], [0]], [[2], [0, 1]], [[], [2]]])("under the last week, with a session in weeks %j", (has, says) => {
      expect(without(reading(LINES, weeks(has)))).toEqual(says);
    });
    it("a session of week 2 that stands in week 3 says so in week 2", () => {
      const read = reading(["Week 2: Tue 5 km", "Fri 6 km", "Week 3: Tue 6 km"], [{ number: 2, sessions: [{ p: [1], at: 1, km: 5 }] }, { number: 3, sessions: [{ p: [3], at: 8, km: 6 }, { p: [2], at: 11, km: 6 }] }]);
      read.pieces[1].line = 1;
      expect(show(read).weeks[0].rows.map((r) => r.row)).toEqual(["session", "unused"]);
    });
  });

  describe("the weeks that the text names", () => {
    const names = (read: PlanReading, start?: string) => show(read, NO_EDITS, start).empty;
    const two = (head: string, more: Partial<PlanReading> = {}) => reading([head, "Tue 5 km"], [0, 1].map((i) => ({ head: 1, number: i + 1, sessions: [{ p: [2], at: 7 * i + 1, km: 5 }] })), more);
    it.each([["Weeks 1-4", ["Week 3", "Week 4"]], ["Weeks 1 to 3", ["Week 3"]], ["Uke 1, 2 og 3", ["Week 3"]], ["Uke 1/2/3", ["Week 3"]], ["Weeks 1-2", []], ["4 January - 24 January", ["Week 3"]], ["4 January - 17 January", []]])("a heading: %s", (head, left) => {
      expect(names(two(head))).toEqual(left);
    });
    it.each([["A three-week plan", ["Week 3"]], ["Plan på 4 uker", ["Week 3", "Week 4"]], ["After 12 weeks off", []], ["I had a pause of 2 weeks", []], ["I have been running for 9 weeks", []], ["This plan has 3 weeks", ["Week 3"]], ["From Monday 4 January until Sunday 24 January", ["Week 3"]]])("a sentence: %s", (text, left) => {
      const read = reading([text, "Tue 5 km"], [0, 1].map((i) => ({ sessions: [{ p: [2], at: 7 * i + 1, km: 5 }] })));
      read.unused["1"] = "start";
      expect(names(read)).toEqual(left);
    });
    it("a week lost in the middle, and one that is a holiday", () => {
      const read = reading(["Week 1", "Tue 5 km", "Week 2", "Tue 6 km", "Week 3: holiday", "Week 4", "Tue 7 km"], [{ head: 1, sessions: [{ p: [2], at: 1, km: 5 }] }, { place: 2, number: 3, head: 5 }, { place: 3, number: 4, head: 6, sessions: [{ p: [7], at: 22, km: 7 }] }]);
      expect(names(read)).toEqual(["Week 2"]);
      expect(show(read).weeks[1].rows.map((r) => r.row)).toEqual(["unused", "unused"]);
    });
    it("a second count of weeks is not the plan's", () => {
      const read = reading(["16, gym week 6", "Tue 5 km", "Sunday: see week 30 in the gym table"], [{ head: 1, number: 16, sessions: [{ p: [2], at: 1, km: 5 }, { p: [3], at: 6 }] }]);
      expect(show(read).weeks).toHaveLength(1);
    });
  });
  it.each([["Week 1 ", " -"], ["Week 1", " , "], ["Weeks (1", ", 2"], ["5 ", "- 5 "], ["4 January", " - "], ["1 and ", "2 and "], ["Week 1", " to"], ["8", " "], ["not in week 1", " - 2"], ["5 x ", "5 x "]])("a long odd line takes no time: %s %s", (front, more) => {
    const began = performance.now();
    show(reading([front + more.repeat(3000) + "x", "Tue 5 km"], [{ head: 1, sessions: [{ p: [2], at: 1, km: 5 }] }]));
    show(reading([front + more.repeat(3000) + "x"], [{ sessions: [{ p: [1], at: 1, km: 5 }] }]));
    expect(performance.now() - began).toBeLessThan(3000);
  });
  it("a workout that is described once says when its description is not saved", () => {
    const read = reading(["Mon workout A", "Thu workout A", "Squat 3x5"], [{ sessions: [{ p: [1], at: 0, sport: "strength", name: "workout A", about: [3] }, { p: [2], at: 3, sport: "strength", name: "Workout A" }] }]);
    expect(sessions(show(read)).map((r) => r.lacks)).toEqual([[], ["Squat 3x5"]]);
  });
  it("only the week of the race is called the race week", () => {
    const read = reading(["1 week to go", "Tue 5 km", "Race week", "Sun 10 km"], [{ head: 1, number: 1, sessions: [{ p: [2], at: 1 }] }, { head: 3, number: 0, sessions: [{ p: [4], at: 13 }] }], { count: "down" });
    const page = show(read, { changed: {}, added: [{ id: "a1", from: [], fields: { at: 15, sport: "running", kind: null, title: "Run", km: 3, min: null, text: "" } }] });
    expect(page.weeks.map((w) => w.name)).toEqual(["1 week to go", "Race week", "An extra week"]);
  });
});

describe("the small print", () => {
  it("no line folds away, and only the reading says that one is a title", () => {
    const lines = ["Week 1", "Tue 5 km", ...Array.from({ length: 7 }, (_, i) => `a note ${"abcdefg"[i]}`), "Weeks to go", "Tue 18:00"];
    const read = reading(lines, [{ head: 1, sessions: [{ p: [2], at: 1, km: 5 }] }]);
    read.unused[10] = read.unused[11] = "title";
    const page = show(read);
    const rows = [...grouped(page.weeks[0].rows), ...grouped(page.after)];
    expect(rows.map((r) => ("rows" in r ? [labelOf(r.rows), r.rows.length] : r.row === "unused" ? labelOf([r]) : r.row))).toEqual(["session", ["Not used", 7], "Title, not a session", "Not used"]);
  });

  it("a session with no day in a week that has ended needs no day", () => {
    const read = reading(["Week 1", "5 km", "Week 2", "Tue 6 km"], [{ head: 1, sessions: [{ p: [2], at: null, km: 5 }] }, { head: 3, sessions: [{ p: [4], at: 8, km: 6 }] }]);
    expect(acceptOf(read, show(read, NO_EDITS, "2027-01-04", "2027-01-11"), "2027-01-11").problem).toBeNull();
    expect(show(read).noDay).toHaveLength(1);
  });

  it("a race in the first line does not take the lines under it to its week", () => {
    const page = show(load("held_table"));
    expect(page.before.map((r) => r.words)).toContain("First week starts 28 December 2026.");
    expect(page.weeks.at(-1)!.rows.filter((r) => r.row === "unused" && r.why !== "rest")).toEqual([]);
  });

  it("the title of a column stands beside a day that the text takes away", () => {
    const read = reading(["Week 1", "Notes", "No run on Tuesday"], [{ head: 1, off: [{ p: [3], day: "Tue" }], sessions: [{ p: [1], at: 3 }] }], { unused: {} });
    read.pieces[2].col = 2;
    expect(words(show(read))).toContain("Notes");
  });

  it("a session before today is shown and not saved, and the plan starts this week", () => {
    const read = reading(["Week 1", "Mon 5 km", "Week 2", "Mon 6 km", "Thu 7 km"], [{ head: 1, sessions: [{ p: [2], at: 0, km: 5 }] }, { head: 3, sessions: [{ p: [4], at: 7, km: 6 }, { p: [5], at: 10, km: 7 }] }]);
    const page = show(read, NO_EDITS, "2026-12-28", "2027-01-05");
    expect(sessions(page).map((s) => s.not)).toEqual(["past", "past", null]);
    expect(acceptOf(read, page, "2027-01-05").plan).toMatchObject({ start_date: "2027-01-04", weeks: 1, sessions: [{ date: "2027-01-07" }], week_meta: [{ index: 1, note: "Week 2 in your text" }] });
  });

  it("another start moves every session, also the changed ones", () => {
    const read = load("short");
    const ids = sessions(show(read)).map((s) => s.id);
    const edits: Edits = { changed: { [ids[0]]: { at: 2, sport: "running", kind: null, title: "Run", km: 5, min: null, text: "" } }, added: [] };
    const [a, b] = [read.start.date!, addDays(read.start.date!, 14)].map((s) => sessions(show(read, edits, s)).map((x) => x.date!));
    expect(a.map((d) => addDays(d, 14)).sort()).toEqual([...b].sort());
  });

  it.each([
    [[...Array(4)].map(() => ({ at: 1 })), "4 sessions"], [[{ at: 1, km: 201 }], "larger"], [[{ at: 1 }, { at: 24 * 7 + 1 }], "25 weeks"], [[{ at: 1, flags: ["done"] }], "nothing to save"],
    [[...Array(169)].map((_, i) => ({ at: i })), "at most"],
  ])("what the app can't keep is said before Accept", (list, words_) => {
    const read = reading(["Week 1"], [{ head: 1, sessions: list }, { place: 25, sessions: [] }]);
    expect(acceptOf(read, show(read), TODAY).problem).toContain(words_);
  });

  it("the signs of Markdown go, and the sign in 3*10 min stays", () => {
    const page = show(reading(["## Week 1", "**Tue** *easy* 3*10 min"], [{ head: 1, sessions: [{ p: [2], at: 1, min: 45 }] }]));
    expect(page.weeks[0].name).toBe("Week 1");
    expect(sessions(page)[0]).toMatchObject({ words: ["Tue easy 3*10 min"], fields: { text: "Tue easy 3*10 min" } });
  });

  it("one line of the text is one row, also when code cut it in pieces", () => {
    const read = reading(["Week 1", "Tue 5 km", "The long one is on Sunday", "14 km"], [{ head: 1, sessions: [{ p: [2], at: 1, km: 5 }] }]);
    read.pieces[3].line = 3;
    const row = show(read).weeks[0].rows[1];
    expect(row).toMatchObject({ row: "unused", ns: [3, 4], words: "The long one is on Sunday · 14 km", mark: expect.stringContaining("not in the plan") });
    expect(guessOf((row as { words: string }).words, 0)).toMatchObject({ at: 6, km: 14, sport: "running" });
  });

  it("the form for a line that was not used starts with what it says", () => {
    expect(guessOf("Thu 6,5 km easy", 7)).toMatchObject({ at: 10, sport: "running", km: 6.5, min: null, text: "Thu 6,5 km easy" });
    expect(guessOf("Lør · klatring 90 min", 0)).toMatchObject({ at: 5, sport: "climbing", km: null, min: 90 });
    expect(guessOf("Core", 7)).toMatchObject({ at: null, sport: "strength" });
    expect(guessOf("6 x 3 min hard", 0).min).toBeNull();
  });
});
