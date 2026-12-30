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
  /** The user's own words, with what stands at the head of the row and the column in a table; empty for one they added. */
  words: string[];
  /** The pieces of its words. */
  ps: number[];
  /** The numbers and the days in its own words that are not in its day, distance or time. */
  loose: { numbers: string[]; days: string[] };
  /** The description that another session with its name has, and this one does not. */
  lacks: string[];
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
export type OffRow = { row: "off"; words: string[]; loose: SessionRow["loose"]; day: string };
export type DeletedRow = { row: "deleted"; id: string; words: string[]; title: string };
export type Row = SessionRow | UnusedRow | OffRow | DeletedRow;
export type Week = { place: number; name: string; monday: string; sunday: string; rows: Row[]; sessions: number; km: number; min: number };
export type ImportPage = { before: UnusedRow[]; weeks: Week[]; after: UnusedRow[]; saved: SessionRow[]; noDay: SessionRow[]; marks: number; /** The names of weeks that the text has or names, and that nothing was found for. */ empty: string[] };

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

const DAY_WORD = "mon(?:day)?|tue(?:s(?:day)?)?|wed(?:s|nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|man(?:dag)?|tir(?:s(?:dag)?)?|ons(?:dag)?|tor(?:s(?:dag)?)?|fre(?:dag)?|lør(?:dag)?|søn(?:dag)?";
const HAS_DAY = new RegExp(`(?<![\\p{L}])(?:${DAY_WORD})(?![\\p{L}])`, "iu");
const HAS_AMOUNT = /\d\s*(?:km|k|mi|miles?|mil|m|min|minutt(?:er)?|minutes?|mins|h|hours?|t|timer?|x|×)(?![\p{L}])|\d\s*[x×]\s*\d|(?<!\p{L})(?:an?|en) (?:hour|time)(?!\p{L})/iu;
const FIRST_LETTERS: [RegExp, number][] = [[/^(?:mo|ma)/i, 0], [/^t(?:ue|ir)/i, 1], [/^(?:we|on)/i, 2], [/^t(?:h|or)/i, 3], [/^fr/i, 4], [/^(?:sa|lø)/i, 5], [/^(?:su|sø)/i, 6]];
const dayOf = (word: string) => FIRST_LETTERS.find(([letters]) => letters.test(word))?.[1];
/** "W 5k", "Mo am: jog", "Sa core". A letter can be one of two days. */
const SHORT: Record<string, number[]> = { m: [0], t: [1, 3], w: [2], f: [4], s: [5, 6], mo: [0], tu: [1], we: [2], th: [3], fr: [4], sa: [5], su: [6], ma: [0], ti: [1], on: [2], to: [3], lø: [5], sø: [6] };
const SHORT_DAY = /^[^\p{L}\d]*((?:M|T|W|F|S|Mo|Tu|Th|Fr|Sa|Su|Ma|Ti|Lø|Sø)(?=[\s:.])|(?:We|On|To)(?=\s*(?:[:.\d]|am|pm)))/u;
/** Words that say no more than the day, the title and the numbers beside them. */
const PLAIN = new RegExp(`(?<![\\p{L}])(?:${DAY_WORD}|week|uke|run|running|løp|løpetur|tur|easy|rolig|long|langtur|recovery|km|k|mi|miles?|mil|min|minutes?|minutter|h|hours?|timer?|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec|januar|februar|mars|mai|juni|juli|oktober|desember|okt|des|in|all|total)(?![\\p{L}])`, "giu");

/** `own`: the words of the pieces that the reading named for it. `words` has the titles too, and those are never saved. */
function fieldsOf(s: ReadSession, ownWords: string[], words: string[], about: string[], loose: SessionRow["loose"]): Fields {
  const own = tidy(s.name);
  const title = s.sport === "running" ? titleOf("running", s.kind) : own ? cut(upper(own), MOST.title) : SPORT_TITLE[s.sport];
  const line = ownWords.map(tidy).join(" · ");
  const km = s.sport === "running" ? (s.km ?? raceKm(s, words.join(" "))) : null;
  const more = line.replace(PLAIN, "").replace(new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu"), "").replace(/[\d\W_]+/gu, "");
  const kept = about.length || more || loose.numbers.length || loose.days.length ? [line, ...about].join("\n") : "";
  return { at: s.at, sport: s.sport, kind: s.kind, title, km, min: s.min, text: cut(kept, MOST.text) };
}

// Every number and every day in the words of a session is in its fields, or stands beside it as not
// used. Nothing here guesses what a number means: it is compared with what is saved.

const UNIT = "km|k|miles?|mil|mi|m|min(?:utt(?:er)?|utes?|s)?|hours?|hrs?|h|timer?|t";
const NUMBER = new RegExp(`(\\d+)\\s*(?:hours?|hrs?|h|timer?|t)\\s*(\\d{1,2})(?:\\s*(?:min\\p{L}*|m))?(?![\\p{L}\\d])|(\\d+):(\\d\\d)(?::\\d\\d)?|(\\d+(?:[.,]\\d+)?)(?:\\s*(${UNIT})(?![\\p{L}\\d]))?`, "giu");
/** "6 x 800 m" and "12-14 km" are one thing to the user, and "5.30/km" too. */
const ONE = `(?:\\d+\\s*[ht]\\s*\\d{1,2}(?!\\d)|\\d(?:[\\d.,:]*\\d)?(?:\\s*(?:${UNIT}|sec\\p{L}*|sek\\p{L}*|s)(?![\\p{L}\\d])|\\s*%)?)`;
const CHUNK = new RegExp(`${ONE}(?:\\s*[-–x×*/]\\s*(?:${ONE}|(?:km|mi|h|t)(?!\\p{L})))*`, "giu");
const COUNTED = ["", "one", "two|to", "three|tre", "four|fire", "five|fem", "six|seks", "seven|sju|syv"];
const COUNT = new RegExp(`(?<![\\p{L}\\d.,:])(\\d|${COUNTED.slice(2).join("|")})(?:\\s+(?!(?:x|${UNIT})(?!\\p{L}))\\p{L}+)?\\s+(?:runs|sessions|times|økter|(?:løpe)?turer|ganger)(?!\\p{L})|(?<!\\p{L})twice(?!\\p{L})`, "giu");
const MONTHS = ["jan", "feb", "mar", "apr", "ma[yi]", "jun", "jul", "aug", "sep", "o[ck]t", "nov", "de[cs]"];

/** The words without the names of weeks: "Week 3", "as week 5", "weeks (1, 3, 5)", "3 weeks to go". */
const NO_AMOUNT = `(?!\\d|[.,:]\\d|\\s*(?:${UNIT}|x|×|\\*)(?!\\p{L}))`;
const WEEKS = new RegExp(`(?<!\\p{L})(?:(?:weeks|uker|uke|week)\\s*\\(\\d{1,2}(?:(?:\\s*,\\s*|\\s*(?:and|og|&)\\s*)\\d{1,2})+\\)|(?:weeks?|uker?)\\s*\\d{1,2}(?:(?:\\s+(?:and|og|to|til|&)\\s+|[-–])\\d{1,2})+${NO_AMOUNT})`, "giu");
const unnumbered = (text: string, weeks: Set<number>) =>
  text
    .replace(WEEKS, (all) => (all.match(/\d+/g)!.every((n) => weeks.has(Number(n))) ? all.replace(/\d/g, " ") : all))
    .replace(/((?:^|[^\p{L}])(?:week|uke|wk|w|u)\.?\s*)(\d{1,2})(?!\d|[.,:]\d|\s*[-–x×*]\s*\d)/giu, (all, name: string, n: string) => (weeks.has(Number(n)) ? name : all))
    .replace(/^(\W*)(\d{1,2})(?=\s*(?:weeks?|uker?)(?!\p{L}))/iu, (all, front: string, n: string) => (weeks.has(Number(n)) ? front : all));

/** The words without the date that the page shows for them already. */
function undated(text: string, date: string): string {
  let out = text;
  const [y, m, d] = date.split("-").map(Number);
  const year = `(?:,?\\s*(?:${y}|${y % 100})(?!\\d))?`;
  const month = `(?:${MONTHS[m - 1]})\\p{L}*\\.?`;
  out = out.replace(date, " ").replace(new RegExp(`(?<!\\d)0?${d}(?:st|nd|rd|th|\\.)?\\s*${month}${year}|(?<!\\p{L})${month}\\s*0?${d}(?:st|nd|rd|th)?(?!\\d)${year}`, "iu"), " ");
  // "5/1" only where a date stands: at the front, or after the day. "7/10" at the end is an effort.
  return out.replace(new RegExp(`^([^\\d]{0,3}(?:(?:${DAY_WORD})[^\\p{L}\\d]{1,3})?)(?:0?${d}[./]0?${m}|0?${m}/0?${d})(?:[./](?:${y}|${y % 100}))?\\.?(?![\\d]|\\s*(?:${UNIT})(?!\\p{L}))`, "iu"), "$1");
}

/** How the text writes distances. A number with no unit can be any of them, and it is only compared with what is saved. */
type Plan = { weeks: Set<number>; miles: boolean; mil: boolean };
type Part = { from: number; to: number; km: number[]; min: number[]; unit: boolean };
function partsOf(text: string, plan: Plan): Part[] {
  return [...text.matchAll(NUMBER)].map((m) => {
    const at = { from: m.index, to: m.index + m[0].length };
    if (m[1]) return { ...at, km: [], min: [Number(m[1]) * 60 + Number(m[2])], unit: true };
    if (m[3]) return { ...at, km: [], min: [Number(m[3]) * 60 + Number(m[4]), Number(m[3]) + Number(m[4]) / 60], unit: false };
    const n = Number(m[5].replace(",", "."));
    const unit = m[6]?.toLowerCase();
    if (!unit) return { ...at, km: [n, ...(plan.miles ? [n * 1.609344] : []), ...(plan.mil ? [n * 10] : [])], min: [n], unit: false };
    if (/^h|^t/.test(unit)) return { ...at, km: [], min: [n * 60], unit: true };
    if (/^min/.test(unit)) return { ...at, km: [], min: [n], unit: true };
    return { ...at, km: [unit === "m" ? n / 1000 : unit === "mil" ? n * 10 : unit.startsWith("mi") ? n * 1.609344 : n], min: [], unit: true };
  });
}

/** A session, or what stands for one: `p` are its own pieces, `titles` the heads of its row and column. */
type User = { p: number[]; titles: number[]; day: number | null; date: string | null; km: number | null; min: number | null };
type Loose = SessionRow["loose"];

/** The days that a text names. "Mon-Fri" names five, and "every day" seven. */
function daysIn(words: string): { word: string; day: number }[] {
  const all = [...words.matchAll(new RegExp(HAS_DAY.source, "giu"))].map((m) => ({ word: m[0], day: dayOf(m[0])!, from: m.index, to: m.index + m[0].length }));
  const between = all.flatMap((d, i) => {
    const next = all[i + 1];
    if (!next || !/^\s*(?:[-–]|to|til|through|thru)\s*$/i.test(words.slice(d.to, next.from))) return [];
    return DAY_NAMES.map((word, day) => ({ word, day })).filter((x) => (d.day < next.day ? x.day > d.day && x.day < next.day : x.day > d.day || x.day < next.day));
  });
  const whole = /(?<!\p{L})(?:every ?day|each day|daily|hver dag|daglig)(?!\p{L})/iu.test(words) ? 7 : /(?<!\p{L})(?:(?:every|each) weekday|weekdays|(?:hver|alle) (?:ukedag|hverdag)(?:er)?|hverdager|ukedager)(?!\p{L})/iu.test(words) ? 5 : 0;
  return [...all, ...between, ...DAY_NAMES.slice(0, whole).map((word, day) => ({ word: word as string, day }))];
}

/** What the pieces say that none of the sessions of the week has. A distance and a time answer once, over all the pieces of a session: in a row with
 *  5 km and effort 5, one of the two fives is not used. */
function looseIn(users: User[], text: (n: number) => string, plan: Plan): Map<number, Loose> {
  const open = users.map((u) => ({ km: u.km, min: u.min }));
  const out = new Map<number, Loose>();
  const read = (n: number, which: "p" | "titles") => {
    const who = users.flatMap((u, i) => (u[which].includes(n) ? [i] : []));
    const counts: string[] = [];
    // "3 runs" says no more when three of them are there.
    const words = who.reduce((t, i) => (users[i].date ? undated(t, users[i].date!) : t), unnumbered(text(n), plan.weeks)).replace(COUNT, (all, digits: string | undefined) => {
      const said = digits ? Number(digits) || COUNTED.findIndex((w) => w.split("|").includes(digits.toLowerCase())) : 2;
      if (said !== who.length) counts.push(all.trim());
      return " ".repeat(all.length);
    });
    return { n, who, counts, words, parts: partsOf(words, plan), used: new Set<Part>() };
  };
  // The words of the sessions first, and what stands over them only for what is left.
  for (const which of ["p", "titles"] as const) {
    const pieces = [...new Set(users.flatMap((u) => u[which]))].filter((n) => !out.has(n)).sort((a, b) => a - b).map((n) => read(n, which));
    // "5 km, effort 5": a number with its unit comes first.
    for (const unit of [true, false])
      for (const piece of pieces)
        for (const p of piece.parts) {
          if (p.unit !== unit) continue;
          for (const [key, slack] of [["km", 0.051], ["min", 0.5]] as const) {
            // "5:30/km" and "5 min/km" are no time, also when the session takes that long.
            if (/^\s*\/\s*(?:km|mi|h|t)/i.test(piece.words.slice(p.to))) continue;
            const fits = (v: number | null, q: Part) => v !== null && q[key].some((n) => Math.abs(n - v) <= slack);
            const hits = piece.who.filter((i) => fits(open[i][key], p));
            if (!hits.length) continue;
            // "Tue and Thu 5 km" answers for both. "Tue 5 km and Thu 5 km" has one for each.
            const later = piece.parts.filter((q) => q.unit === unit && q.from > p.from && q[key].some((n) => p[key].includes(n))).length;
            for (const i of later ? hits.slice(0, 1) : hits) open[i][key] = null;
            piece.used.add(p);
            break;
          }
        }
    for (const { n, who, counts, words, parts, used } of pieces) {
      const missed = parts.filter((p) => !used.has(p));
      const numbers = [...counts, ...[...words.matchAll(CHUNK)].filter((c) => missed.some((p) => p.from < c.index + c[0].length && p.to > c.index)).map((c) => c[0].trim())];
      const at = new Set(who.map((i) => users[i].day));
      const full = daysIn(words);
      const letters = full.length ? null : words.match(SHORT_DAY);
      const days = letters ? (SHORT[letters[1].toLowerCase()].some((d) => at.has(d)) ? [] : [letters[1]]) : full.filter((d) => !at.has(d.day)).map((d) => d.word);
      out.set(n, { numbers, days });
    }
  }
  return out;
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

const NUMBERS = ["", "one|en|ei", "two|to", "three|tre", "four|fire", "five|fem", "six|seks", "seven|sju|syv", "eight|åtte", "nine|ni", "ten|ti", "eleven|elleve", "twelve|tolv", "", "", "", "sixteen|seksten"];
const NAMED = new RegExp(`(?<!\\p{L})(?:(?:weeks?|uker?|wks?)\\.?\\s*\\(?|[wu](?=\\d))(\\d{1,2}(?:(?:\\s*(?:[-–,+&/]|to|til|and|og|through))+\\s*\\d{1,2})*)${NO_AMOUNT}`, "giu");
const TO_GO = /(?<![\d.,\p{L}])(\d{1,2})\s*(?:weeks?|wks?|uker?)\s*(?:to go|out|left|igjen|before|før)(?!\p{L})/giu;
/** The weeks that a text names, by number. "As week 2" points at another one, and is left out. */
function weeksIn(text: string, down = false): number[] {
  const words = text.replace(/(?<!\p{L})(?:as|like|som|from|see|se|repeat|gjenta|not|ikke)(?: (?:in|i|the))?\s+(?:weeks?|uker?)\s*\d{1,2}(?:\s*(?:[-–,+&]|to|til|and|og)\s*\d{1,2}(?!\d))*/giu, " ");
  if (down) return [...words.matchAll(TO_GO)].map((m) => Number(m[1]));
  return [...words.matchAll(NAMED)].flatMap((m) => {
    const out: number[] = [];
    for (const part of m[1].matchAll(/(\d{1,2})(?:\s*(?:[-–]|to|til|through)\s*(\d{1,2}))?/giu)) {
      const [from, to] = [Number(part[1]), Number(part[2] ?? part[1])];
      for (let n = from; n <= Math.min(Math.max(to, from), from + 60); n++) out.push(n);
    }
    return out;
  });
}

/** The name of a week at the front of a line. */
const BEGINS = /^\W*(?:(?:weeks?|uker?|wks?)\.?\s*\(?|[wu])\d|^\W*\d{1,2}\s*(?:weeks?|wks?|uker?)\s*(?:to go|out|left|igjen)/iu;

/** How far the text goes, in its own words: a plan of 10 weeks that stops after 8 gets weeks 9 and 10, empty. The page has at most a year of them. */
function spanOf(read: PlanReading, start: string, heads: Set<number>): { first: number; last: number; placeOf: (n: number) => number | null } {
  const [w0] = read.weeks;
  const places = read.weeks.map((w) => w.place);
  const [low, high] = [Math.min(...places), Math.max(...places)];
  const known = read.weeks.filter((w) => w.number > 0 || (read.count === "down" && w.number === 0));
  const sign = read.count === "down" ? -1 : 1;
  // When the numbers begin again, only the text beside a week says which one it is.
  const even = known.length > 0 && known.every((w) => w.place - sign * w.number === known[0].place - sign * known[0].number);
  const placeOf = (n: number): number | null => {
    const same = known.filter((w) => w.number === n);
    if (same.length) return same.length === 1 ? same[0].place : null;
    if (read.count === "calendar") {
      for (let place = low; place <= high + 30; place++) if (isoWeek(addDays(start, 7 * place)) === n) return place;
      return null;
    }
    return even ? known[0].place + sign * (n - known[0].number) : null;
  };
  const named = read.pieces.flatMap((p) => {
    const why = read.unused[p.n];
    // "4 January - 31 January" over the weeks, and "until 24 January" at the start.
    const until = heads.has(p.n) || (why && /(?<!\p{L})(?:until|till?|to|through|ends?|ending|slutter|frem til)(?!\p{L})|\d\S*\s*\p{L}*\s*[-–]\s*\d/iu.test(p.text)) ? datesIn(p.text, start).map((d) => Math.floor(daysFrom(start, d) / 7)) : [];
    if (why && why !== "missed" && why !== "unclear" && why !== "title") return until;
    const alone = heads.has(p.n) && bare(p.text).match(/^(\d{1,2})\s*[-–]\s*(\d{1,2})$/);
    const all = alone ? [Number(alone[1]), Number(alone[2])] : weeksIn(p.text, read.count === "down");
    // "Gym week 4" beside week 16 counts something else, and so does "see week 6 in the gym table".
    const by = read.weeks.filter((w) => w.head.includes(p.n) || w.sessions.some((s) => s.p.includes(p.n)));
    if (why ? !BEGINS.test(p.text) : !by.some((w) => all.includes(w.number)) || (heads.has(p.n) && !by.every((w) => all.includes(w.number)))) return until;
    // Where the numbers begin again, "Week 1-2" is counted from the week that it stands over.
    const beside = by.find((w) => all.includes(w.number));
    return [...all.map((n) => placeOf(n) ?? (beside && !even && read.count === "up" ? beside.place + n - beside.number : null)), ...until];
  }).filter((p): p is number => p !== null && p > low - 30 && p < high + 30);
  const begins = Math.max(w0.number, 1);
  // "I have been running for 10 weeks" is no length of a plan.
  const says = read.pieces.filter((p) => !/(?<!\p{L})(?:been|had|hadde|did|(?:have|has) (?:run|trained)|har (?:løpt|trent|hatt|vært))(?!\p{L})/iu.test(p.text)).flatMap((p) => [...p.text.matchAll(HOW_MANY)].map((m) => Number(m[1]) || NUMBERS.findIndex((w) => w && w.split("|").includes(m[1].toLowerCase()))));
  const claimed = read.count === "up" || read.count === "none" ? [read.said, ...says].filter((n) => n > 0 && n <= 60).map((n) => n - begins) : [];
  return { first: Math.min(low, ...named), last: Math.max(high, ...claimed, ...named), placeOf };
}
/** "8 weeks", "an eight-week plan", "6 uker": the length of the plan, and not a pause or what is left. */
const HOW_MANY = new RegExp(`(?<![\\p{L}\\d.,]|(?:last|first|next|every|siste|første|neste|hver|after|etter)\\s)(\\d{1,2}|${NUMBERS.filter(Boolean).join("|")})[- ]?(?:weeks?|uker?s?)(?!\\p{L}|\\s*(?:to go|out|left|igjen|before|før|ago|siden|off|fri|pause|break|\\d))`, "giu");

/** The first and the last date that a text writes, such as "4 January - 31 January". */
function datesIn(text: string, start: string): string[] {
  const dates = [...text.matchAll(/(\d{4})-(\d\d)-(\d\d)/g)].map((m) => m[0]);
  MONTHS.forEach((month, i) => {
    const name = `(?<!\\p{L})(?:${month})\\p{L}*\\.?`;
    for (const m of text.matchAll(new RegExp(`(\\d{1,2})(?:st|nd|rd|th|\\.)?\\s*${name}|${name}\\s*(\\d{1,2})(?!\\d)`, "giu"))) {
      const day = `${String(i + 1).padStart(2, "0")}-${String(m[1] ?? m[2]).padStart(2, "0")}`;
      const year = Number(start.slice(0, 4));
      const near = [year - 1, year, year + 1].map((y) => `${y}-${day}`).filter((d) => !Number.isNaN(Date.parse(d))).sort((a, b) => Math.abs(daysFrom(start, a)) - Math.abs(daysFrom(start, b)));
      if (near.length) dates.push(near[0]);
    }
  });
  dates.sort();
  return dates.length > 1 ? [dates[0], dates.at(-1)!] : dates;
}

const isoWeek = (monday: string) => {
  const thursday = addDays(monday, 3);
  return Math.floor(daysFrom(`${thursday.slice(0, 4)}-01-01`, thursday) / 7) + 1;
};

/** Words that hold in more weeks than the one they stand in. */
const RULE = new RegExp(`(?<!\\p{L})(?:(?:every|each|hver|alle|all)\\s+(?:${DAY_WORD}|weeks?|uker?)|weekly|ukentlig|(?:mon|tues|wednes|thurs|fri|satur|sun)days|(?:man|tirs|ons|tors|fre|lør|søn)dager|(?:from|fra|fom|starting|until|to|til)(?: (?:and|og) (?:with|med|including))?(?: (?:in|i))?\\s+(?:week|uke)\\s*\\d)(?!\\p{L})`, "iu");

const LATE = new Set(["start", "note", "title", "total", "order", "condition"]);

export function importPage(read: PlanReading, start: string, edits: Edits, today: string): ImportPage {
  const piece = new Map(read.pieces.map((p) => [p.n, p]));
  const text = (n: number) => bare(piece.get(n)?.text ?? "") || (piece.get(n)?.text ?? "");
  // What the reading names for a session, and the names of the weeks. Nothing else counts as used.
  const heads = new Set(read.weeks.flatMap((w) => w.head));
  const planned = new Set(read.weeks.flatMap((w) => w.sessions.flatMap((s) => [...s.p, ...s.about])));
  const plannedLines = new Set([...planned].map((n) => piece.get(n)?.line));
  /** The head of its row and of its column, to read it by. One that is a session of its own is none, and neither is any other in its line. They also
   *  stand in their own place on the page, and they are never saved with it. */
  const titlesOf = (n: number) => {
    const { row = 0, col = 0 } = piece.get(n) ?? {};
    return [row && !planned.has(row) ? row : 0, col && !plannedLines.has(piece.get(col)!.line) ? col : 0].filter((t) => t && !heads.has(t));
  };
  const withTitles = (ns: number[]) => {
    const titles = new Set(ns.flatMap(titlesOf).filter((n) => !ns.includes(n)));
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
  const span = read.weeks.length ? spanOf(read, start, heads) : { first: 0, last: -1, placeOf: () => null };
  for (let place = Math.min(0, span.first, ...needed); read.weeks.length && place <= Math.max(span.last, ...needed); place++) {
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
  const rowOf = (id: string, fields: Fields, words: string[], ps: number[], loose: SessionRow["loose"], about: string[], marks: string[], done: boolean, edited: boolean, plain: string, week?: Week): SessionRow => {
    const date = fields.at === null ? null : addDays(start, fields.at);
    const whole = [...words, ...about].join("").length;
    const saves = fields.text === plain && whole <= MOST.text ? null : fields.text;
    // With no day, a week that has ended is past all the same.
    const past = date === null ? !!week && week.sunday < today : date < today;
    return { row: "session", id, words, ps, loose, lacks: [], about, saves, fields, date, marks, edited, not: past ? "past" : date === null ? "no_day" : done ? "done" : null };
  };

  const whole = read.pieces.map((p) => p.text).join("\n");
  const plan: Plan = {
    weeks: new Set(read.weeks.map((w) => w.number)), miles: /(?<!\p{L})(?:mi|miles?)(?!\p{L})/iu.test(whole), mil: /(?<!\p{L})mil(?!\p{L})/iu.test(whole),
  };
  const user = (p: number[], day: number | null, km: number | null, min: number | null, date?: string | null): User => ({
    p, titles: [...new Set(p.flatMap(titlesOf))].filter((t) => !p.includes(t)), day: day === null ? null : (day + 7e3) % 7, date: date ?? (day === null ? null : addDays(start, day)), km, min,
  });
  const ofFields = (p: number[], f: Fields) => user(p, f.at, f.sport === "running" ? f.km : null, f.min);
  const dayNo = (name: string) => (DAY_NAMES as readonly string[]).indexOf(name);
  /** The sessions of a week as they are now, for what their words say more. */
  const usersOf = (w: PlanReading["weeks"][number], corrected: Edits["changed"] = {}) =>
    w.sessions.flatMap((s, i) => {
      const change = corrected[`${w.place}.${i}`];
      if (change === null) return [];
      if (change) return [ofFields(s.p, change)];
      const u = user(s.p, s.at, s.sport === "running" ? (s.km ?? raceKm(s, withTitles(s.p).join(" "))) : null, s.min, s.date);
      return [s.at === null && dayNo(s.day) >= 0 ? { ...u, day: dayNo(s.day) } : u];
    });
  const sum = (parts: (Loose | undefined)[]): Loose => ({ numbers: [...new Set(parts.flatMap((l) => l?.numbers ?? []))], days: [...new Set(parts.flatMap((l) => l?.days ?? []))] });
  /** `own`: what its own words say more. `beside`: with the heads of its row and column. */
  const looseOf = (s: ReadSession, users: User[], found: Map<number, Loose>) => {
    // "Monday: hangboard 20 min, bouldering 90 min": the day of the second one stands before it in the line.
    const said = withTitles(s.p).some((t) => HAS_DAY.test(t));
    const line = piece.get(s.p[0])?.line;
    const before = said ? undefined : read.pieces.filter((p) => p.line === line && p.n < s.p[0]).flatMap((p) => daysIn(p.text)).at(-1);
    const far = before && !users.some((u) => u.p.includes(s.p[0]) && u.day === before.day) ? [{ numbers: [], days: [before.word] }] : [];
    return { own: sum(s.p.map((n) => found.get(n))), beside: sum([...s.p, ...s.p.flatMap(titlesOf)].map((n) => found.get(n)).concat(far)) };
  };
  const looseAdded = ({ from, fields }: Edits["added"][number]) => {
    const found = looseIn([{ ...ofFields(from, fields), titles: [] }], text, plan);
    return sum(from.map((n) => found.get(n)));
  };

  // "Workout A" is described once and done many times.
  const nameOfOne = (s: ReadSession) => tidy(s.name).toLowerCase();
  const described = new Map(read.weeks.flatMap((w) => w.sessions.filter((s) => s.about.length && nameOfOne(s)).map((s) => [nameOfOne(s), s.about] as const)));

  for (const w of read.weeks) {
    const week = at.get(w.place);
    if (!week) continue;
    // A table says "1" in each row of week 1. "Weeks 1-4" stands over four weeks, so each has its number too.
    const name = [...new Set(w.head.map(text))].join(" ");
    const one = numbered(read, w.number) || week.name;
    const many = w.head.length > 0 && read.weeks.some((o) => o !== w && w.head.every((h) => o.head.includes(h)));
    week.name = /^\d+$/.test(name) ? `Week ${name}` : many ? `${one} (${name})` : name || one;
    w.head.forEach((n) => own(n, w.place));
    const was = usersOf(w);
    const wasLoose = looseIn(was, text, plan);
    const now = usersOf(w, edits.changed);
    const nowLoose = looseIn(now, text, plan);
    for (const o of w.off) {
      o.p.forEach((n) => own(n, w.place));
      // "Sun 11 km, no gym" has more than the day that it takes away.
      const off = looseIn([user(o.p, w.place * 7 + dayNo(o.day), null, null), ...was], text, plan);
      add(week, { row: "off", words: withTitles(o.p), loose: sum(o.p.map((n) => off.get(n))), day: o.day }, w.place * 7 + (DAY_NAMES as readonly string[]).indexOf(o.day), Math.min(...o.p, Infinity));
    }
    w.sessions.forEach((s, i) => {
      const id = `${w.place}.${i}`;
      [...s.p, ...s.about].forEach((n) => own(n, w.place));
      const words = withTitles(s.p);
      const about = byLine(s.about).map((ns) => ns.map(text).join(" · "));
      const loose = looseOf(s, was, wasLoose);
      const change = edits.changed[id];
      const mine = s.p.filter((n) => !w.head.includes(n));
      const first = Math.min(...(mine.length ? mine : s.p), Infinity);
      if (change === null) return add(week, { row: "deleted", id, words: [...words, ...about], title: fieldsOf(s, s.p.map(text), words, about, loose.own).title }, s.at, first);
      const plain = fieldsOf(s, s.p.map(text), words, about, loose.own);
      const fields = change ?? plain;
      const row = rowOf(id, fields, words, s.p, looseOf(s, now, nowLoose).beside, about, change ? [] : marksOf(s, fields), !change && s.flags.includes("done"), !!change, plain.text, week);
      if (!s.about.length && !change) row.lacks = byLine(described.get(nameOfOne(s)) ?? []).map((ns) => ns.map(text).join(" · "));
      add(fields.at === null ? week : weekOf(fields.at, week), row, fields.at, first);
    });
  }
  for (const a of edits.added) add(weekOf(a.fields.at ?? 0), rowOf(a.id, a.fields, a.from.map(text), a.from, looseAdded(a), [], [], false, true, tidy(a.from.map(text).join(" · "))), a.fields.at, a.from[0] ?? Infinity);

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

  // "Week 8" that the reading left out: what stands under it is not used in week 8, and not in week 7.
  for (const p of read.pieces) {
    const n = read.unused[p.n] && Number(p.text.match(/^\W*(?:week|uke|wk)\.?\s*(\d{1,2})(?!\d|[.,:]\d)/iu)?.[1]);
    const place = n ? span.placeOf(n) : null;
    if (place !== null && at.has(place) && !read.weeks.some((w) => w.place === place)) owner.set(p.n, place);
  }

  // What is not used, in the place it had in the text.
  const before: UnusedRow[] = [];
  const after: UnusedRow[] = [];
  const placed = [...owner].filter((e): e is [number, number] => e[1] !== null).sort((a, b) => a[0] - b[0]);
  const lastLine = Math.max(0, ...placed.map(([n]) => piece.get(n)!.line));
  const whyOf = (n: number) => read.unused[n];
  const free = read.pieces.filter((p) => whyOf(p.n) && !taken.has(p.n));
  for (let i = 0; i < free.length; i++) {
    const p = free[i];
    const why = whyOf(p.n)!;
    // "The long one is on Sunday, 14 km" is two pieces and one line to the user.
    const ns = [p.n];
    if (!p.row && !p.col) while (free[i + 1]?.n === ns.at(-1)! + 1 && free[i + 1].line === p.line && whyOf(free[i + 1].n) === why) ns.push(free[++i].n);
    const own = ns.map(text).join(" · ");
    // Its row says the week, or the name of a week above it.
    const inTable = (p.row ? owner.get(p.row) : null) ?? (heads.has(p.col) && !planned.has(p.col) ? owner.get(p.col) : null);
    const above = placed.filter(([n]) => n < p.n).length;
    // "Marathon 16 May" in the first line is the last week, and the lines under it are not.
    const early = above === 1 && placed[1]?.[1] < placed[0][1];
    // "Week 2: Tue 5 km" stands in week 2, also when the reading lost it and nothing else names that week.
    const said = Number(p.text.match(/^\W*(?:week|uke|wk)\.?\s*(\d{1,2})(?!\d|[.,:]\d)/iu)?.[1] ?? -1);
    const named = said < 0 ? null : span.placeOf(said);
    const sameLine = placed.some(([n]) => n < p.n && piece.get(n)!.line === p.line) ? undefined : placed.find(([n]) => n > p.n && piece.get(n)!.line === p.line)?.[1];
    const place = inTable ?? (named !== null && at.has(named) ? named : undefined) ?? sameLine ?? (early ? undefined : placed[above - 1]?.[1]);
    const week = place == null ? undefined : at.get(place);
    const words = [...titlesOf(p.n).map(text), own].join(" · ");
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

  // "Every Monday" and "same as week 5" plan sessions in several weeks. In each week that they count for and that does not use them, they are said to
  // be not used: else a session that the reading lost in one week would leave no trace.
  const usedIn = new Map(read.weeks.map((w) => [w.place, new Set(w.sessions.flatMap((s) => s.p))]));
  const headed = [...heads].sort((a, b) => a - b);
  const dated = new Set(read.weeks.flatMap((w) => w.sessions.flatMap((s) => (s.date ? s.p : []))));
  const lineOf = new Map<number, ReadPiece[]>();
  for (const p of read.pieces) lineOf.set(p.line, [...(lineOf.get(p.line) ?? []), p]);
  /** The weeks that the words name for it: in its line, above it, or at the head of its column. None for a rule above the weeks. */
  const homeOf = new Map<number, number[]>();
  const ruleOf = new Set<number>();
  for (const n of planned) {
    const { col, line } = piece.get(n)!;
    const before = lineOf.get(line)!.filter((p) => p.n <= n);
    const all = [...usedIn].filter(([, ns]) => ns.has(n)).map(([p]) => p);
    const inLine = before.map((p) => ({ text: p.text, weeks: weeksIn(p.text, read.count === "down").flatMap((w) => span.placeOf(w) ?? []) })).filter((p) => p.weeks.some((w) => all.includes(w)) || (p.weeks.length && BEGINS.test(p.text))).at(-1)?.weeks;
    const by = heads.has(col) ? col : (headed.filter((h) => h <= n).at(-1) ?? 0);
    const home = inLine ?? read.weeks.filter((w) => w.head.includes(by)).map((w) => w.place);
    homeOf.set(n, home);
    if (!all.length || (home.length > 1 && all.every((p) => home.includes(p)))) continue;
    const outside = all.length > 1 && (!home.length || Math.min(...all) < Math.min(...home));
    if (outside || before.some((p) => RULE.test(p.text)) || (!home.length && headed.length > 0 && n < headed[0] && !dated.has(n))) ruleOf.add(n);
  }
  // "Every week:" and the lines under it are one rule, also when the reading has only one session left of one of them.
  for (const n of planned) if (!homeOf.get(n)!.length && !dated.has(n) && [n - 1, n + 1].some((m) => ruleOf.has(m) && !homeOf.get(m)!.length)) ruleOf.add(n);
  for (const w of read.weeks) {
    const here = usedIn.get(w.place)!;
    const missing = new Set<number>([...planned].filter((n) => !here.has(n) && (ruleOf.has(n) || homeOf.get(n)!.includes(w.place)) && [...usedIn.values()].some((ns) => ns.has(n))));
    for (const [other, there] of usedIn) {
      if (other === w.place) continue;
      const shared = [...there].filter((m) => here.has(m));
      const others = [...there].filter((m) => !here.has(m));
      for (const n of others) {
        const home = homeOf.get(n)!;
        // Some words of the other week plan sessions here too, and these stood with them.
        const own = (m: number) => !ruleOf.has(m) && home.includes(other) && homeOf.get(m)!.includes(other);
        if (shared.some((m) => own(m) || (!home.length && piece.get(m)!.line === piece.get(n)!.line))) missing.add(n);
        // With no names of weeks: "the week after the same".
        if (!home.length && shared.length >= others.length) missing.add(n);
      }
    }
    const added = new Set(edits.added.filter((a) => a.fields.at !== null && Math.floor(a.fields.at / 7) === w.place).flatMap((a) => a.from));
    const named = new Set([...w.head, ...w.off.flatMap((o) => o.p), ...w.sessions.flatMap((s) => s.about), ...added]);
    for (const n of [...missing].filter((m) => !named.has(m)).sort((a, b) => a - b))
      at.get(w.place)?.rows.push({ row: "unused", n, ns: [n], line: piece.get(n)!.line, own: text(n), words: [...titlesOf(n).map(text), text(n)].join(" · "), why: "elsewhere", mark: null });
  }

  // A week with a name of its own and no training, such as a holiday, was read. One that shares its name with others was not.
  const told = new Set(read.weeks.filter((w) => w.sessions.length || w.off.length || w.head.some((h) => owner.get(h) === w.place)).map((w) => w.place));
  const empty = weeks.filter((w) => !told.has(w.place) && !w.rows.some((r) => r.row === "session")).map((w) => w.name);

  const rows = weeks.flatMap((w) => w.rows);
  const sessions = rows.filter((r): r is SessionRow => r.row === "session");
  const marks = [...rows, ...before, ...after].filter((r) => (r.row === "session" ? r.marks.length > 0 && r.not !== "past" : r.row === "unused" && r.mark)).length;
  return { before, weeks, after, saved: sessions.filter((r) => !r.not), noDay: sessions.filter((r) => r.not === "no_day"), marks, empty };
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

export type Shown = Row | { row: "group"; rows: UnusedRow[] };

/** Lines that are not used and stand together are one row, except one with a mark. None is folded away. */
export function grouped(rows: Row[]): Shown[] {
  const out: Shown[] = [];
  let run: UnusedRow[] = [];
  const end = () => {
    if (run.length) out.push(run.length === 1 ? run[0] : { row: "group", rows: run });
    run = [];
  };
  for (const r of rows) {
    if (r.row === "unused" && !r.mark && (!run.length || labelOf([r]) === labelOf(run))) run.push(r);
    else {
      end();
      if (r.row === "unused" && !r.mark) run.push(r);
      else out.push(r);
    }
  }
  end();
  return out;
}

/** What stands beside lines that plan no session. Only the reading says that one is a title, and one with a number or a day may still be a session. */
export function labelOf(rows: UnusedRow[]): string {
  const all = (why: string) => rows.every((r) => r.why === why);
  if (all("elsewhere")) return "Not used this week";
  if (all("start")) return "The start";
  if (all("rest")) return "Rest";
  return rows.every((r) => r.why === "title" && !/\d/.test(r.own) && !HAS_DAY.test(r.own)) ? "Title, not a session" : "Not used";
}

/** The words of lines that stand together, each line of the text on its own line. */
export function linesOf(rows: UnusedRow[]): string {
  if (rows.length === 1) return rows[0].words;
  const lines = new Map<number, string[]>();
  for (const r of rows) lines.set(r.line, [...(lines.get(r.line) ?? []), r.own]);
  return [...lines.values()].map((l) => l.join(" · ")).join("\n");
}

/** What the form starts with for a line that was not used. The user sees every field before it is added. */
export function guessOf(words: string, at: number): Fields {
  const day = words.match(HAS_DAY)?.[0];
  const on = day ? dayOf(day) : undefined;
  const km = words.match(/(\d+(?:[.,]\d+)?)\s*km(?!\p{L})/iu)?.[1];
  const min = words.match(/(?<![\d.,x×]\s*)(\d+)\s*(?:min|minutter|minutes)(?!\p{L})/iu)?.[1];
  const sport: Sport = /climb|boulder|klatr|buldr|hang/i.test(words) ? "climbing" : /gym|strength|styrke|core|weights/i.test(words) ? "strength" : km || /run|løp|jog|easy|rolig|long|lang|tempo|interval/i.test(words) || !words ? "running" : "other";
  return {
    at: on === undefined ? null : at + on, sport, kind: null, title: titleOf(sport, null),
    km: km && sport === "running" ? Number(km.replace(",", ".")) : null, min: min ? Number(min) : null, text: cut(tidy(words), MOST.text),
  };
}

// --- Accept ----------------------------------------------------------------------------------

export type Accept = { plan: ImportInput; problem: null } | { plan: null; problem: string };

/** The title of the plan in the user's words, when the text begins with one. */
function nameOf(read: PlanReading): string {
  const first = read.pieces.find((p) => read.unused[p.n] === "title" && !p.col && !p.row && p.line <= 3 && !read.pieces.some((o) => o.col === p.n));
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
  if (read.count === "down") return numbered(read, first - place) ?? (first === place ? "Race week" : EXTRA);
  if (read.count !== "calendar") return `Week ${first + place}`;
  return `Week ${isoWeek(monday)}`;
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
  const name = tidy([...new Set((w?.head ?? []).map((n) => words.get(n) ?? ""))].join(" "));
  const many = w && read.weeks.some((o) => o !== w && w.head.length && w.head.every((h) => o.head.includes(h)));
  return name && !many && name.length <= 40 ? (/^\d+$/.test(name) ? `Week ${name}` : name) : ((w && numbered(read, w.number)) ?? "The first week");
}
