import type { Climb, Session } from "./api";

const SPORT_NAMES = { running: "Run", climbing: "Climbing", strength: "Strength", other: "Other" } as const;

/** The session's title: its template's name (#101), else the sport's. */
export function sportName(session: Pick<Session, "sport"> & { template?: string }): string {
  return session.template ?? SPORT_NAMES[session.sport];
}

const SPORT_NOUNS: Record<Session["sport"], string> = {
  running: "runs",
  climbing: "climbing",
  strength: "strength training",
  other: "other training",
};

/** The title of an empty state filtered to one sport, e.g. "No strength training
 *  yet" (#110). One place, so every filter names its own sport. */
export function noneYetTitle(sport: Session["sport"]): string {
  return `No ${SPORT_NOUNS[sport]} yet`;
}

/** "strength training", for sentences about one sport. */
export function sportNoun(sport: Session["sport"]): string {
  return SPORT_NOUNS[sport];
}

/** One line per template value, e.g. "6 × 10 s · 20 mm · +10 kg" (#101). */
export function valueLines(session: Pick<Session, "fields">): string[] {
  return valueParts(session).map((p) => (p.name ? `${p.name} ${p.text}` : p.text));
}

/** The same lines with the field's name apart from its values, so discreet mode
 *  can blur the values and keep the name. A field with several measures (#111)
 *  is named ("Hangboard" + "5 kg · 10 s · 6 sets"); other values read on their own. */
export function valueParts(session: Pick<Session, "fields">): { name: string | null; text: string }[] {
  return (session.fields ?? []).map((f) => ({
    name: (f.measures?.length ?? 0) > 1 ? f.label : null,
    text: f.text,
  }));
}

/** 5.25 min/km -> "5:15". */
export function formatPace(minPerKm: number): string {
  let minutes = Math.floor(minPerKm);
  let seconds = Math.round((minPerKm - minutes) * 60);
  if (seconds === 60) {
    minutes += 1;
    seconds = 0;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** 95 -> "1 h 35 min", 50 -> "50 min". */
export function formatDuration(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function formatKm(km: number): string {
  return `${Number.isInteger(km) ? km : km.toFixed(1)} km`;
}

/** The one-line summary used on logged-session cards: "Run · 10 km · 50 min · effort 6". */
export function sessionSummary(s: Session): string {
  const parts = [sportName(s)];
  if (s.distance_km) parts.push(formatKm(s.distance_km));
  parts.push(formatDuration(s.duration_min), `effort ${s.effort}`);
  return parts.join(" · ");
}

export type ClimbOutcome = "flash" | "sent" | "tried";

export function climbOutcome(c: Pick<Climb, "sent" | "attempts">): ClimbOutcome {
  if (!c.sent) return "tried";
  return c.attempts === 1 ? "flash" : "sent";
}

/** Parse a YYYY-MM-DD date as a local calendar day (not UTC midnight). */
export function parseDay(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function toIso(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Today on the user's own calendar, as YYYY-MM-DD. */
export const todayIso = (): string => toIso(new Date());

/** Monday of the calendar week containing `iso`, as YYYY-MM-DD. */
export function weekStart(iso: string): string {
  const d = parseDay(iso);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return toIso(d);
}

export type WeekGroup = { weekStart: string; sessions: Session[] };

/** Sessions grouped by calendar week (Monday start), newest week and session first. */
export function groupByWeek(sessions: Session[]): WeekGroup[] {
  const groups = new Map<string, Session[]>();
  const sorted = [...sessions].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  for (const s of sorted) {
    const key = weekStart(s.date);
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  return [...groups].map(([weekStart, sessions]) => ({ weekStart, sessions }));
}

/** "This week", "Last week" or "Week of 12 Oct", relative to `today`. */
export function weekLabel(start: string, today: Date = new Date()): string {
  const thisWeek = weekStart(toIso(today));
  if (start === thisWeek) return "This week";
  const last = parseDay(thisWeek);
  last.setDate(last.getDate() - 7);
  if (start === toIso(last)) return "Last week";
  return `Week of ${parseDay(start).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`;
}

/** "Mon 9 Nov", or "Today" / "Yesterday". */
export function dayLabel(iso: string, today: Date = new Date()): string {
  const t = toIso(today);
  if (iso === t) return "Today";
  const y = new Date(today);
  y.setDate(y.getDate() - 1);
  if (iso === toIso(y)) return "Yesterday";
  return parseDay(iso).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

export function fullDate(iso: string): string {
  return parseDay(iso).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export const nf = new Intl.NumberFormat("en-GB");

/** "12 Oct". */
export function shortDate(iso: string): string {
  return parseDay(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/** 0.67 -> "67%". */
export function formatRate(rate: number): string {
  return `${Math.round(rate * 100)}%`;
}
