// What "Import my plan" shows for a pasted text, and what Accept sends. All of it follows from the
// answer of POST /plans/read (backend/plan_import.py), the start that the user confirmed, and the
// user's corrections. The rule that everything here serves: every piece of the text is on the page,
// beside a session or as "Not used". So a session that the reading lost, moved or changed stands
// beside the user's own words, and no code has to guess that it is wrong.

import type { ImportInput, PlanReading, ReadPiece, ReadSession, RunType, Sport } from "./api";

/** One session as it will be saved. `at`: days from the start (0 is that Monday); null has no day yet. */
export type Fields = { at: number | null; sport: Sport; kind: RunType | "race" | null; title: string; km: number | null; min: number | null; text: string };
/** `changed`: by the id of a session of the reading; null is deleted. `added`: by the user, `from` the pieces that were not used. */
export type Edits = { changed: Record<string, Fields | null>; /** What a deleted one was changed to, for "Put it back". */ was?: Record<string, Fields>; added: { id: string; from: number[]; fields: Fields }[] };
export const NO_EDITS: Edits = { changed: {}, added: [] };

export type SessionRow = {
  row: "session";
  id: string;
  /** The user's own words, with the titles of the row and the column in a table; empty for one they added. */
  words: string[];
  /** A description that stands in another place of the text. */
  about: string[];
  /** The text that is saved with it, when that is not `about`: the user changed it, or it was too long. */
  saves: string | null;
  fields: Fields;
  date: string | null;
  /** Why it is worth a look, in a sentence. */
  marks: string[];
  /** Why it is not saved; null when it is. */
  not: "past" | "done" | "no_day" | null;
  edited: boolean;
};
export type UnusedRow = { row: "unused"; n: number; /** Its pieces: `n` and the ones after it in the same line. */ ns: number[]; line: number; own: string; /** With the titles of its row and column. */ words: string; why: string; mark: string | null };
export type OffRow = { row: "off"; words: string[]; day: string };
export type DeletedRow = { row: "deleted"; id: string; words: string[]; title: string };
export type Row = SessionRow | UnusedRow | OffRow | DeletedRow;
export type Week = { place: number; name: string; monday: string; sunday: string; rows: Row[]; sessions: number; km: number; min: number };
export type ImportPage = { before: UnusedRow[]; weeks: Week[]; after: UnusedRow[]; saved: SessionRow[]; noDay: SessionRow[]; marks: number };

const DAY_MS = 86_400_000;
export const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
export const addDays = (iso: string, days: number) => new Date(Date.parse(iso) + days * DAY_MS).toISOString().slice(0, 10);
export const mondayOf = (iso: string) => addDays(iso, -((new Date(Date.parse(iso)).getUTCDay() + 6) % 7));
const daysFrom = (start: string, iso: string) => Math.round((Date.parse(iso) - Date.parse(start)) / DAY_MS);

/** What the app takes (backend/plans.py, SIZES["user"]). */
export const MOST = { weeks: 24, sessions: 168, perDay: 3, text: 3000, title: 60, km: 200, min: 600 };

const RUN_TITLE: Record<string, string> = {
  easy: "Easy run", long: "Long run", recovery: "Recovery run", strides: "Run with strides", intervals: "Intervals", tempo: "Tempo run", race: "Race",
};
const SPORT_TITLE: Record<Sport, string> = { running: "Run", climbing: "Climbing", strength: "Strength", other: "Training" };
export const titleOf = (sport: Sport, kind: Fields["kind"]) => (sport === "running" && kind ? RUN_TITLE[kind] : SPORT_TITLE[sport]);

const cut = (text: string, most: number) => (text.length <= most ? text : `${text.slice(0, most - 1).replace(/\s+\S*$/, "")}…`);
/** Without the signs of Markdown and tables. "3*10 min" keeps its sign. */
const bare = (text: string) => text.replace(/^\s*#+\s|[*_]{2,}|\||(?<![\p{L}\d)])[*_]|[*_](?![\p{L}\d(])/gu, " ").replace(/\s+/g, " ").trim();
const tidy = (text: string) => bare(text).replace(/^[\s\-–•:.,;]+|[\s\-–:,;]+$/g, "");
const upper = (text: string) => text.slice(0, 1).toUpperCase() + text.slice(1);

// --- The words of a session ----------------------------------------------------------------

const DAY_WORD = "mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|man(?:dag)?|tir(?:s(?:dag)?)?|ons(?:dag)?|tor(?:s(?:dag)?)?|fre(?:dag)?|lør(?:dag)?|søn(?:dag)?";
const HAS_DAY = new RegExp(`(?<![\\p{L}])(?:${DAY_WORD})(?![\\p{L}])`, "iu");
const HAS_AMOUNT = /\d\s*(?:km|k|mi|miles?|mil|m|min|minutt(?:er)?|minutes?|mins|h|hours?|t|timer?|x|×)(?![\p{L}])|\d\s*[x×]\s*\d|(?<!\p{L})(?:an?|en) (?:hour|time)(?!\p{L})/iu;
/** Words that say no more than the day, the title and the numbers beside them. */
const PLAIN = new RegExp(`(?<![\\p{L}])(?:${DAY_WORD}|week|uke|run|running|løp|løpetur|tur|easy|rolig|long|langtur|recovery|km|k|mi|miles?|mil|min|minutes?|minutter|h|hours?|timer?|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec|januar|februar|mars|mai|juni|juli|oktober|desember|okt|des|in|all|total)(?![\\p{L}])`, "giu");

const DATES = /\d{4}-\d\d-\d\d|(?<!\d)\d{1,2}[./]\d{1,2}(?:[./]\d{2,4})?(?!\d|\s*(?:km|mil?|min))|(?:week|uke)\s*\d+|\d{1,2}(?:st|nd|rd|th|\.)?\s+(?:jan|feb|mar|apr|may|mai|jun|jul|aug|sep|oct|okt|nov|dec|des)\p{L}*(?:\s+\d{4})?|(?<!\p{L})(?:jan|feb|mar|apr|may|mai|jun|jul|aug|sep|oct|okt|nov|dec|des)\p{L}*\.?\s+\d{1,2}(?:,?\s+\d{4})?(?!\d|\s*(?:km|mil?|min))/giu;

function fieldsOf(s: ReadSession, words: string[], about: string[]): Fields {
  const own = tidy(s.name);
  const title = s.sport === "running" ? titleOf("running", s.kind) : own ? cut(upper(own), MOST.title) : SPORT_TITLE[s.sport];
  const line = words.map(tidy).join(" · ");
  const km = s.sport === "running" ? (s.km ?? raceKm(s, line)) : null;
  const more = line.replace(PLAIN, "").replace(new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu"), "").replace(/[\d\W_]+/gu, "");
  // A pace, a pulse or "1 km, 2 km, 1 km": a number that is not in the fields is in the words.
  const numbers = (line.replace(DATES, " ").match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => Number(n.replace(",", ".")));
  const kept = about.length || more || numbers.length > new Set(numbers).size || numbers.some((n) => n !== km && n !== s.min) ? [line, ...about].join("\n") : "";
  return { at: s.at, sport: s.sport, kind: s.kind, title, km, min: s.min, text: cut(kept, MOST.text) };
}

/** A race that is only called a half marathon has a known distance. */
const raceKm = (s: ReadSession, line: string) =>
  s.kind !== "race" ? null : /\b(?:half|halv)/i.test(line) ? 21.1 : /\bmarat(?:h)?on\b/i.test(line) ? 42.2 : null;

const MARKS: Partial<Record<string, string>> = {
  range: "Your text gives a range. The app took the higher number.",
  choice: "Your text gives a choice. The app took the first one.",
  condition: "Your text has a condition for this one.",
  optional: "Your text says that this one is optional.",
};
const FULL_DAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function marksOf(s: ReadSession, fields: Fields): string[] {
  const out = s.flags.flatMap((f) => MARKS[f] ?? []);
  if (!s.p.length) out.unshift("The app found no words for this in your text.");
  if (fields.text.length > MOST.text - 60 && fields.text.endsWith("…")) out.push("The words for this are longer than the app can save. The end is left out.");
  if (s.flags.includes("weekday") && s.date) out.unshift(`Your text says ${s.day}, and that date is a ${FULL_DAY[new Date(Date.parse(s.date)).getUTCDay()]}.`);
  if (s.kind === "race" && s.km === null && fields.km !== null) out.push(`The app counts this race as ${fields.km} km.`);
  return out;
}

// --- The page ------------------------------------------------------------------------------

/** A plan that says "10 weeks" and stops after 8 gets weeks 9 and 10, empty. */
function lastPlace(read: PlanReading): number {
  const first = read.weeks[0];
  const last = Math.max(...read.weeks.map((w) => w.place));
  const claimed = (read.count === "up" || read.count === "none") && read.said <= 60 ? read.said - Math.max(first.number, 1) : 0;
  return Math.max(last, claimed);
}

const LATE = new Set(["start", "note", "title", "total", "order", "condition"]);

export function importPage(read: PlanReading, start: string, edits: Edits, today: string): ImportPage {
  const piece = new Map(read.pieces.map((p) => [p.n, p]));
  const text = (n: number) => bare(piece.get(n)?.text ?? "") || (piece.get(n)?.text ?? "");
  /** With the titles of its row and column, once each. */
  const withTitles = (ns: number[], skip: Set<number>) => {
    const titles = new Set(ns.flatMap((n) => [piece.get(n)?.row ?? 0, piece.get(n)?.col ?? 0]).filter((n) => n && !ns.includes(n) && !skip.has(n)));
    return [...[...titles].sort((a, b) => a - b), ...ns].map(text);
  };

  /** A description in the lines it has, not clause by clause. */
  const byLine = (ns: number[]) => {
    const lines = new Map<number, number[]>();
    for (const n of [...ns].sort((a, b) => a - b)) lines.set(piece.get(n)!.line, [...(lines.get(piece.get(n)!.line) ?? []), n]);
    return [...lines.values()];
  };

  const weeks: Week[] = [];
  const at = new Map<number, Week>();
  // A correction can need a week that the reading lost, before the first or after the last.
  const needed = [...Object.values(edits.changed).map((f) => f?.at), ...edits.added.map((a) => a.fields.at)].flatMap((d) => (d == null ? [] : Math.floor(d / 7)));
  for (let place = Math.min(0, ...needed); read.weeks.length && place <= Math.max(lastPlace(read), ...needed); place++) {
    const monday = addDays(start, 7 * place);
    const week = { place, name: unnamed(read, place, monday), monday, sunday: addDays(monday, 6), rows: [], sessions: 0, km: 0, min: 0 } as Week;
    weeks.push(week);
    at.set(place, week);
  }
  // A date in the text can lie far outside its week.
  const weekOf = (day: number, other?: Week) => at.get(Math.floor(day / 7)) ?? other;

  /** Where a piece belongs: the one week that names it. One that several weeks share says nothing about its place. */
  const owner = new Map<number, number | null>();
  const own = (n: number, place: number) => owner.set(n, owner.has(n) && owner.get(n) !== place ? null : place);
  const taken = new Set(edits.added.flatMap((a) => a.from));
  /** The first piece of each row, to put what is not used where it stood. */
  const anchor = new Map<Row, number>();
  const sortAt = new Map<Row, number>();

  const add = (week: Week | undefined, row: Row, day: number | null, first: number) => {
    week?.rows.push(row);
    anchor.set(row, first);
    sortAt.set(row, day ?? Infinity);
  };
  const rowOf = (id: string, fields: Fields, words: string[], about: string[], marks: string[], done: boolean, edited: boolean, plain: string, week?: Week): SessionRow => {
    const date = fields.at === null ? null : addDays(start, fields.at);
    const whole = [...words, ...about].join("").length;
    const saves = fields.text === plain && whole <= MOST.text ? null : fields.text;
    // With no day, a week that has ended is past all the same.
    const past = date === null ? !!week && week.sunday < today : date < today;
    return { row: "session", id, words, about, saves, fields, date, marks, edited, not: past ? "past" : date === null ? "no_day" : done ? "done" : null };
  };

  for (const w of read.weeks) {
    const week = at.get(w.place);
    if (!week) continue;
    const head = new Set(w.head);
    const name = w.head.map(text).join(" ");
    week.name = /^\d+$/.test(name) ? `Week ${name}` : name || numbered(read, w.number) || week.name;
    w.head.forEach((n) => own(n, w.place));
    for (const o of w.off) {
      o.p.forEach((n) => own(n, w.place));
      add(week, { row: "off", words: withTitles(o.p, new Set()), day: o.day }, w.place * 7 + (DAY_NAMES as readonly string[]).indexOf(o.day), Math.min(...o.p, Infinity));
    }
    w.sessions.forEach((s, i) => {
      const id = `${w.place}.${i}`;
      [...s.p, ...s.about].forEach((n) => own(n, w.place));
      const words = withTitles(s.p, head);
      const about = byLine(s.about).map((ns) => withTitles(ns, new Set(s.p)).join(" · "));
      const change = edits.changed[id];
      const mine = s.p.filter((n) => !w.head.includes(n));
      const first = Math.min(...(mine.length ? mine : s.p), Infinity);
      if (change === null) return add(week, { row: "deleted", id, words: [...words, ...about], title: fieldsOf(s, words, about).title }, s.at, first);
      const plain = fieldsOf(s, words, about);
      const fields = change ?? plain;
      const row = rowOf(id, fields, words, about, change ? [] : marksOf(s, fields), !change && s.flags.includes("done"), !!change, plain.text, week);
      add(fields.at === null ? week : weekOf(fields.at, week), row, fields.at, first);
    });
  }
  for (const a of edits.added) add(weekOf(a.fields.at ?? 0), rowOf(a.id, a.fields, a.from.map(text), [], [], false, true, tidy(a.from.map(text).join(" · "))), a.fields.at, a.from[0] ?? Infinity);

  for (const w of weeks) {
    w.rows.sort((a, b) => sortAt.get(a)! - sortAt.get(b)! || anchor.get(a)! - anchor.get(b)!);
    for (const r of w.rows) {
      if (r.row !== "session" || r.not === "done" || r.not === "no_day") continue;
      w.sessions += 1;
      w.km += r.fields.sport === "running" ? (r.fields.km ?? 0) : 0;
      w.min += r.fields.min ?? 0;
    }
    w.km = Math.round(w.km * 10) / 10;
  }

  // What is not used, in the place it had in the text.
  const before: UnusedRow[] = [];
  const after: UnusedRow[] = [];
  const placed = [...owner].filter((e): e is [number, number] => e[1] !== null).sort((a, b) => a[0] - b[0]);
  const lastLine = Math.max(0, ...placed.map(([n]) => piece.get(n)!.line));
  // The name of a week is shown without the titles of its columns ("Dates"), so they stand here.
  const headTitles = new Set(read.weeks.flatMap((w) => w.head.flatMap((n) => [piece.get(n)?.row, piece.get(n)?.col])).filter((n) => n && !owner.has(n)));
  const whyOf = (n: number) => read.unused[n] ?? (headTitles.has(n) ? "title" : undefined);
  const free = read.pieces.filter((p) => whyOf(p.n) && !taken.has(p.n));
  for (let i = 0; i < free.length; i++) {
    const p = free[i];
    const why = whyOf(p.n)!;
    // "The long one is on Sunday, 14 km" is two pieces and one line to the user.
    const ns = [p.n];
    if (!p.row && !p.col) while (free[i + 1]?.n === ns.at(-1)! + 1 && free[i + 1].line === p.line && whyOf(free[i + 1].n) === why) ns.push(free[++i].n);
    const own = ns.map(text).join(" · ");
    const titles = [p.row, p.col].filter(Boolean);
    const inTable = titles.map((n) => owner.get(n)).find((o) => o != null);
    const above = placed.filter(([n]) => n < p.n).length;
    // "Marathon 16 May" in the first line is the last week, and the lines under it are not.
    const early = above === 1 && placed[1]?.[1] < placed[0][1];
    const place = inTable ?? (early ? undefined : placed[above - 1]?.[1]);
    const week = place == null ? undefined : at.get(place);
    const words = [...titles.filter((n) => !read.weeks.some((w) => w.head.includes(n))).map(text), own].join(" · ");
    const row: UnusedRow = { row: "unused", n: p.n, ns, line: p.line, own, words, why, mark: (week && totalMark(why, own, words, week)) ?? lookMark(why, own, words) };
    if (!week) before.push(row);
    else if (inTable == null && LATE.has(why) && p.line > lastLine) after.push(row);
    else {
      let last = -1;
      week.rows.forEach((r, k) => {
        if ((r.row === "unused" ? r.n : anchor.get(r)!) < p.n) last = k;
      });
      week.rows.splice(last + 1, 0, row);
    }
  }

  const rows = weeks.flatMap((w) => w.rows);
  const sessions = rows.filter((r): r is SessionRow => r.row === "session");
  const marks = [...rows, ...before, ...after].filter((r) => (r.row === "session" ? r.marks.length > 0 && r.not !== "past" : r.row === "unused" && r.mark)).length;
  return { before, weeks, after, saved: sessions.filter((r) => !r.not), noDay: sessions.filter((r) => r.not === "no_day"), marks };
}

/** A line that looks like a session and is none. */
function lookMark(why: string, own: string, words: string): string | null {
  if (why === "order" || why === "total" || why === "title") return null;
  const day = HAS_DAY.test(words);
  if (why === "start" && !HAS_AMOUNT.test(own)) return null;
  const amount = HAS_AMOUNT.test(own);
  const open = why === "missed" || why === "unclear";
  return (day && amount) || (open && (day || amount)) ? "This looks like a session, and it is not in the plan." : null;
}

/** "Total: 25 km", when the runs of that week are not 25 km. */
function totalMark(why: string, own: string, words: string, week: Week): string | null {
  if (why !== "total") return null;
  const found = own.match(/(\d+(?:[.,]\d+)?)\s*(km|k|mi|miles?|mil)?(?![\p{L}\d])/iu);
  if (!found || (!found[2] && !/km|mil/i.test(words)) || /[-–]\s*\d/.test(own)) return null;
  const unit = (found[2] ?? (/mile/i.test(words) ? "mi" : "km")).toLowerCase();
  const km = Number(found[1].replace(",", ".")) * (unit === "mil" ? 10 : unit.startsWith("mi") ? 1.609 : 1);
  return Math.abs(km - week.km) > Math.max(0.6, 0.03 * km) ? `Your text says ${Math.round(km * 10) / 10} km, and the runs here are ${week.km} km.` : null;
}

export type Shown = Row | { row: "group"; rows: UnusedRow[] } | { row: "fold"; rows: UnusedRow[] };

/** Lines that are not used and stand together are one row, except one with a mark. Only a long run
 *  of lines with no day and no number may fold: a line that can be a session never does. */
export const FOLD_FROM = 6;
export function folded(rows: Row[]): Shown[] {
  const out: Shown[] = [];
  let run: UnusedRow[] = [];
  let plain = true;
  const isPlain = (r: UnusedRow) => !/\d/.test(r.words) && !HAS_DAY.test(r.words);
  const end = () => {
    if (run.length) out.push(run.length === 1 ? run[0] : { row: plain && run.length >= FOLD_FROM ? "fold" : "group", rows: run });
    run = [];
  };
  rows.forEach((r, i) => {
    if (r.row !== "unused" || r.mark) {
      end();
      out.push(r);
      return;
    }
    // A long plain run is a part of its own, so a day or a number beside it does not open it.
    const next = rows.slice(i, i + FOLD_FROM);
    const starts = next.length === FOLD_FROM && next.every((n) => n.row === "unused" && !n.mark && isPlain(n));
    if (run.length && (plain ? !isPlain(r) && run.length >= FOLD_FROM : starts)) end();
    if (!run.length) plain = true;
    plain &&= isPlain(r);
    run.push(r);
  });
  end();
  return out;
}

/** The words of lines that stand together, each line of the text on its own line. */
export function linesOf(rows: UnusedRow[]): string {
  if (rows.length === 1) return rows[0].words;
  const lines = new Map<number, string[]>();
  for (const r of rows) lines.set(r.line, [...(lines.get(r.line) ?? []), r.own]);
  return [...lines.values()].map((l) => l.join(" · ")).join("\n");
}

const FIRST_LETTERS: [RegExp, number][] = [[/^(?:mo|ma)/i, 0], [/^t(?:ue|ir)/i, 1], [/^(?:we|on)/i, 2], [/^t(?:h|or)/i, 3], [/^fr/i, 4], [/^(?:sa|lø)/i, 5], [/^(?:su|sø)/i, 6]];

/** What the form starts with for a line that was not used. The user sees every field before it is added. */
export function guessOf(words: string, at: number): Fields {
  const day = words.match(HAS_DAY)?.[0];
  const on = day ? FIRST_LETTERS.find(([letters]) => letters.test(day))?.[1] : undefined;
  const km = words.match(/(\d+(?:[.,]\d+)?)\s*km(?!\p{L})/iu)?.[1];
  const min = words.match(/(?<![\d.,x×]\s*)(\d+)\s*(?:min|minutter|minutes)(?!\p{L})/iu)?.[1];
  const sport: Sport = /climb|boulder|klatr|buldr|hang/i.test(words) ? "climbing" : /gym|strength|styrke|core|weights/i.test(words) ? "strength" : km || /run|løp|jog/i.test(words) || !words ? "running" : "other";
  return {
    at: on === undefined ? null : at + on, sport, kind: null, title: titleOf(sport, null),
    km: km && sport === "running" ? Number(km.replace(",", ".")) : null, min: min ? Number(min) : null, text: cut(tidy(words), MOST.text),
  };
}

// --- Accept ----------------------------------------------------------------------------------

export type Accept = { plan: ImportInput; problem: null } | { plan: null; problem: string };

/** The title of the plan in the user's words, when the text begins with one. */
function nameOf(read: PlanReading): string {
  const first = read.pieces.find((p) => read.unused[p.n] === "title" && !p.col && !p.row && p.line <= 3);
  return first && !/^\W*(?:day|week|uke|date|dag)\W*$/i.test(first.text) ? cut(tidy(first.text), MOST.title) || "My plan" : "My plan";
}

const many = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The body of POST /plans, or a sentence that says what stands in the way. */
export function acceptOf(read: PlanReading, page: ImportPage, today: string): Accept {
  const no = (problem: string): Accept => ({ plan: null, problem });
  if (page.noDay.length) return no(`${many(page.noDay.length, "session")} ${page.noDay.length === 1 ? "has" : "have"} no day. Tap ${page.noDay.length === 1 ? "it" : "each"} and choose a day, or delete it.`);
  const saved = [...page.saved].sort((a, b) => a.date!.localeCompare(b.date!));
  if (!saved.length) return no("No session from today on is in the plan, so there is nothing to save. Check the start date.");
  const first = mondayOf(saved[0].date!);
  const weeks = Math.floor(daysFrom(first, saved.at(-1)!.date!) / 7) + 1;
  if (weeks > MOST.weeks) return no(`The plan has ${weeks} weeks from now on, and the app takes at most ${MOST.weeks}. Paste a part of it.`);
  if (saved.length > MOST.sessions) return no(`The plan has ${saved.length} sessions, and the app takes at most ${MOST.sessions}. Paste a part of it.`);
  const perDay = new Map<string, number>();
  for (const s of saved) perDay.set(s.date!, (perDay.get(s.date!) ?? 0) + 1);
  const full = [...perDay].find(([, n]) => n > MOST.perDay);
  if (full) return no(`${dayWords(full[0])} has ${full[1]} sessions, and the app takes at most ${MOST.perDay} a day. Move or delete one.`);
  const large = saved.find((s) => (s.fields.km ?? 0) > MOST.km || (s.fields.min ?? 0) > MOST.min);
  if (large) return no(`The session on ${dayWords(large.date!)} is larger than the app can keep: at most ${MOST.km} km and ${MOST.min} minutes.`);
  const race = saved.filter((s) => s.fields.kind === "race" && s.fields.sport === "running").sort((a, b) => (a.fields.km ?? 0) - (b.fields.km ?? 0)).at(-1);
  const week_meta = page.weeks.flatMap((w) => {
    const index = daysFrom(first, w.monday) / 7 + 1;
    const named = w.name !== EXTRA && !new RegExp(`^\\D*${index}\\D*$`).test(w.name) ? cut(`${w.name} in your text`, 60) : null;
    return named && index >= 1 && index <= weeks ? [{ index, kind: "build" as const, note: named }] : [];
  });
  return {
    problem: null,
    plan: {
      name: nameOf(read), start_date: first, weeks, goal_id: null, rationale: null, source: "user", week_meta,
      sessions: saved.map(({ date, fields: f }) => ({
        date: date!, sport: f.sport, template_id: null, title: f.title || titleOf(f.sport, f.kind),
        target: {
          ...(f.km && f.sport === "running" ? { distance_km: f.km } : {}),
          ...(f.min ? { duration_min: Math.max(1, Math.round(f.min)) } : {}),
          // A race is a hard run, and the app has no kind for it.
          ...(f.kind && f.sport === "running" ? { session_type: f.kind === "race" ? "tempo" : f.kind } : {}),
          ...(f.text.trim() ? { workout: f.text.trim() } : {}),
        },
      })),
      context: { checked_on: today, ...(race ? { race: race.date! } : {}) },
    },
  };
}

export const dayWords = (iso: string) => new Date(Date.parse(iso)).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

/** A week whose name stands in the line of its first session has only its number. */
const numbered = (read: PlanReading, n: number) => (n < 1 ? null : read.count === "down" ? `${n} ${n === 1 ? "week" : "weeks"} to go` : `Week ${n}`);

const EXTRA = "An extra week";

/** The name of a week that the text leaves out: it goes on from the first one. */
function unnamed(read: PlanReading, place: number, monday: string): string {
  const first = Math.max(read.weeks[0].number, read.count === "down" ? 0 : 1);
  if (read.count !== "down" && read.count !== "calendar" && first + place < 1) return EXTRA;
  if (read.count === "down") return numbered(read, first - place) ?? "Race week";
  if (read.count !== "calendar") return `Week ${first + place}`;
  const thursday = addDays(monday, 3);
  return `Week ${Math.floor(daysFrom(`${thursday.slice(0, 4)}-01-01`, thursday) / 7) + 1}`;
}

/** The words of the text about its start, for the question. */
export const startWords = (read: PlanReading) => {
  const words = new Map(read.pieces.map((p: ReadPiece) => [p.n, p.text]));
  return read.start.p.map((n) => tidy(words.get(n) ?? "")).filter(Boolean).join(", ");
};
/** "Week 1", as the text names its first week. */
export function firstWeek(read: PlanReading): string {
  const words = new Map(read.pieces.map((p) => [p.n, p.text]));
  const w = read.weeks[0];
  const name = tidy((w?.head ?? []).map((n) => words.get(n) ?? "").join(" "));
  return name && name.length <= 40 ? (/^\d+$/.test(name) ? `Week ${name}` : name) : ((w && numbered(read, w.number)) ?? "The first week");
}
