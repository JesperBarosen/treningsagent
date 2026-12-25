import type { Climb, Grade, LegacyGrade } from "@/lib/api";
import { climbOutcome } from "@/lib/format";
import { climbRank, gradeSwatch, gradeWithGym, inkOn } from "@/lib/grades";
import { BoltIcon, CheckIcon } from "./icons";

// Full class names so Tailwind finds them. Every dot has a ring so white and
// black holds stay visible in both themes.
const DOT: Record<LegacyGrade, string> = {
  yellow: "bg-grade-yellow",
  green: "bg-grade-green",
  blue: "bg-grade-blue",
  purple: "bg-grade-purple",
  red: "bg-grade-red",
  black: "bg-grade-black",
  white: "bg-grade-white",
};

/** The grade's dot: a gym colour's own swatch (`colour`), a "My gym" colour's
 *  token, or nothing for V and Font grades, whose name says it all. */
export function GradeDot({ grade, colour, size = 10 }: { grade: Grade; colour?: string | null; size?: number }) {
  const token = DOT[grade as LegacyGrade];
  if (!colour && !token) return null;
  return (
    <span
      aria-hidden="true"
      className={`${colour ? "" : token} inline-block shrink-0 rounded-full ring-1 ring-grade-ring`}
      style={{ width: size, height: size, ...(colour ? { background: colour } : {}) }}
    />
  );
}

const OUTCOME_LABEL = { flash: "flashed", sent: "sent", tried: "not sent" } as const;

/** The word the app uses for a climb's attempts: "try" for one, "tries" otherwise.
 *  One short word everywhere, so the Log form's counter fits a 375 px row. */
export function triesWord(n: number | null | undefined): string {
  return n === 1 ? "try" : "tries";
}

export function climbLabel(c: Pick<Climb, "grade" | "style" | "sent" | "attempts"> & { gym?: string }): string {
  const attempts = c.attempts && c.attempts > 1 ? `, ${c.attempts} ${triesWord(c.attempts)}` : "";
  return `${gradeWithGym(c)} ${c.style}, ${OUTCOME_LABEL[climbOutcome(c)]}${attempts}`;
}

/** Grade dot + name + outcome: bolt for a flash, check for a send, dashed when not sent. */
export function ClimbChip({ climb }: { climb: Climb }) {
  const outcome = climbOutcome(climb);
  const tried = outcome === "tried";
  return (
    <span
      role="img"
      aria-label={climbLabel(climb)}
      title={climbLabel(climb)}
      className={`inline-flex h-7 items-center gap-1 rounded-full border pr-2 pl-2 text-xs font-medium capitalize ${
        tried
          ? "border-dashed border-grade-ring text-ink-muted"
          : "border-line bg-sunken text-ink"
      }`}
    >
      <GradeDot grade={climb.grade} colour={climb.colour} />
      {climb.grade}
      {outcome === "flash" && <BoltIcon size={12} className="text-accent" />}
      {outcome === "sent" && <CheckIcon size={12} className="text-accent" />}
    </span>
  );
}

/** Climbs as a wrapping row of chips, hardest first, with a "+n" overflow chip. */
export function ClimbChips({ climbs, max }: { climbs: Climb[]; max?: number }) {
  const sorted = [...climbs].sort(
    (a, b) => climbRank(b) - climbRank(a) || Number(b.sent) - Number(a.sent),
  );
  const shown = max ? sorted.slice(0, max) : sorted;
  const hidden = sorted.length - shown.length;
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Climbs">
      {shown.map((c, i) => (
        <li key={i}>
          <ClimbChip climb={c} />
        </li>
      ))}
      {hidden > 0 && (
        <li className="inline-flex h-7 items-center rounded-full px-2 text-xs font-medium text-ink-muted">
          +{hidden} more
        </li>
      )}
    </ul>
  );
}

/** One climb in a session: a circle in the grade's colour with the number of tries
 *  in it, or an open ring when it was not sent. V and Font grades have no colour of
 *  their own, so they get the climbing colour. `label` says it all in words. */
export function ClimbMark({ climb, label }: { climb: Climb; label: string }) {
  const own = gradeSwatch(climb.grade, climb.colour);
  const swatch = own ?? "var(--climb)";
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={`grid size-[2.375rem] shrink-0 place-items-center rounded-full text-base font-semibold ring-1 ring-grade-ring ${climb.sent ? "" : "border-2 text-ink"}`}
      style={climb.sent ? { background: swatch, color: own ? inkOn(own) : "var(--canvas)" } : { borderColor: swatch }}
    >
      {climb.attempts ?? (climb.sent && <CheckIcon size={18} />)}
    </span>
  );
}
