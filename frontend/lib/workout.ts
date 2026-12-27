// A planned session as steps for the screen during a session. The coach
// writes the workout as text ("6 x 800 m at 10 km pace, 90 s jog rest",
// "20 min at tempo effort between 10 min easy"); this reads the shapes it
// uses and falls back to one step for the whole session. Nothing here
// measures pace or distance: a step by time counts down, a step by distance
// (or with no length) runs as a stopwatch until the user taps Done.

import type { PlannedSession } from "./api";

export type StepKind = "warmup" | "work" | "rest" | "cooldown" | "steady";

export type Step = {
  kind: StepKind;
  /** "Rep 3 of 6", "Rest", "Warm-up": the big label. */
  label: string;
  /** "800 m at 10 km pace", "Jog easy": what to do. */
  detail: string;
  /** Counts down from this; null runs as a stopwatch until Done. */
  seconds: number | null;
  /** Rep number and count, on work steps of a set of reps. */
  rep?: { n: number; of: number };
};

const UNIT_S: Record<string, number> = { s: 1, sec: 1, secs: 1, min: 60, mins: 60 };

function seconds(n: string, unit: string): number {
  return Math.round(Number(n) * (UNIT_S[unit] ?? 60));
}

/** "6 x 800 m at 10 km pace" -> 6 reps of "800 m at 10 km pace". */
const REPS = /(\d+)\s*[x×]\s*(\d+(?:\.\d+)?)\s*(m|km|s|sec|secs|min|mins)\b([^,;]*)/i;
/** "90 s jog rest", "2 min walk recovery", "jog 90 s". */
const REST = /(\d+(?:\.\d+)?)\s*(s|sec|secs|min|mins)\b\s*(jog|walk|easy|standing)?\s*(rest|recovery|jog|walk)|(jog|walk)\s*(\d+(?:\.\d+)?)\s*(s|sec|min)\b/i;
/** "20 min at tempo effort between 10 min easy". */
const BETWEEN = /(\d+)\s*min\s+(at [^,;]+?)\s+between\s+(\d+)\s*min\s+(easy|jog)/i;
/** "10 min easy" or "20 min at tempo effort", one part of a list. */
const PART = /^\s*(\d+)\s*min\s+(.+?)\s*$/i;

function capital(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function easy(kind: "warmup" | "cooldown", min: number | null): Step {
  return {
    kind,
    label: kind === "warmup" ? "Warm-up" : "Cool-down",
    detail: min ? `${min} min easy` : "Easy, as long as feels right",
    seconds: min ? min * 60 : null,
  };
}

function reps(m: RegExpMatchArray, workout: string): Step[] {
  const count = Number(m[1]);
  const unit = m[3].toLowerCase();
  const byTime = unit in UNIT_S;
  const what = (m[4] ?? "").replace(/^\s*(strides?)?\s*/i, "").trim();
  const size = `${m[2]} ${unit === "secs" ? "s" : unit === "mins" ? "min" : unit}`;
  const strides = /strides?/i.test(workout);
  const rest = workout.match(REST);
  const restSeconds = rest ? (rest[1] ? seconds(rest[1], rest[2].toLowerCase()) : seconds(rest[6], rest[7].toLowerCase())) : null;
  const restWord = /walk/i.test(rest?.[0] ?? workout) ? "Walk back" : "Jog easy";
  const out: Step[] = [];
  for (let n = 1; n <= count; n++) {
    out.push({
      kind: "work",
      label: `${strides ? "Stride" : "Rep"} ${n} of ${count}`,
      detail: [size, what].filter(Boolean).join(" ") || size,
      seconds: byTime ? seconds(m[2], unit) : null,
      rep: { n, of: count },
    });
    if (n < count) out.push({ kind: "rest", label: "Rest", detail: restWord, seconds: restSeconds });
  }
  return out;
}

/** The steps for a planned session, warm-up and cool-down included where the
 *  workout has reps. Never empty. */
export function stepsFor(p: Pick<PlannedSession, "title" | "sport" | "target">): Step[] {
  const t = p.target ?? {};
  // Steps are read from one line, as the coach writes it. The lines of a user's own plan hold more than the steps.
  const text = (t.workout ?? "").trim();
  const workout = text.length > 160 || text.includes("\n") ? "" : text;
  const total = t.duration_min ?? null;

  const between = workout.match(BETWEEN);
  if (between) {
    const [, work, at, around] = between;
    return [
      easy("warmup", Number(around)),
      { kind: "work", label: capital(at.replace(/^at\s+/i, "")), detail: `${work} min ${at}`, seconds: Number(work) * 60 },
      easy("cooldown", Number(around)),
    ];
  }

  const parts = workout.split(/\s*,\s*/).filter(Boolean);
  if (parts.length > 1 && parts.every((x) => PART.test(x))) {
    return parts.map((x, i) => {
      const [, min, what] = x.match(PART)!;
      const isEasy = /^(easy|jog)/i.test(what);
      const kind: StepKind = isEasy ? (i === 0 ? "warmup" : i === parts.length - 1 ? "cooldown" : "rest") : "work";
      const label = kind === "warmup" ? "Warm-up" : kind === "cooldown" ? "Cool-down" : capital(what.replace(/^at\s+/i, ""));
      return { kind, label, detail: `${min} min ${what}`, seconds: Number(min) * 60 };
    });
  }

  const m = workout.match(REPS);
  if (m && Number(m[1]) >= 2 && Number(m[1]) <= 30) {
    const set = reps(m, workout);
    if (/strides?/i.test(workout)) {
      // An easy run, then the strides at its end.
      const strideTime = set.reduce((s, x) => s + (x.seconds ?? 30), 0);
      const easyMin = total ? Math.max(1, Math.round(total - strideTime / 60)) : null;
      return [
        { kind: "steady", label: "Easy run", detail: easyMin ? `${easyMin} min easy` : "Easy, then the strides", seconds: easyMin ? easyMin * 60 : null },
        ...set,
      ];
    }
    return [easy("warmup", 10), ...set, easy("cooldown", 10)];
  }

  return [
    {
      kind: "steady",
      label: p.title,
      detail: workout || (total ? `${total} min` : "At your own pace"),
      seconds: total ? total * 60 : null,
    },
  ];
}

/** "4:05", "1:02:30": a clock for the big timer, in whole seconds passed.
 *  A countdown passes `up` so it shows 0:01 until the last second is over. */
export function clock(ms: number, up = false): string {
  const total = Math.max(0, up ? Math.ceil(ms / 1000) : Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}
