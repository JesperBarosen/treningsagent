import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { PlanReading } from "@/lib/api";
import { addDays, importPage, labelOf, NO_EDITS, type ImportPage } from "@/lib/import-plan";

// A reading that loses one session, one amount, one description, a whole week or the end of a right answer: the page must
// say so, in the week that lost it. Tried for each of them in every saved reading.
// PAGES=<folder> tries other readings too (private plans stay out of the repo), and OUT=<file> lists what fails.

const DIRS = [join(__dirname, "../../backend/tests/fixtures/plans_shown"), ...(process.env.PAGES?.split(",") ?? [])];
const FILES = DIRS.flatMap((d) => readdirSync(d).filter((f) => f.endsWith(".json")).map((f) => join(d, f)));

/** The reading without some of it. A piece that nothing names any more is missed, as the backend says it (plan_reading.settle). */
function without(read: PlanReading, change: (r: PlanReading) => void): PlanReading {
  const r = structuredClone(read);
  change(r);
  const used = new Set(r.weeks.flatMap((w) => [...w.head, ...w.off.flatMap((o) => o.p), ...w.sessions.flatMap((s) => [...s.p, ...s.about])]));
  for (const p of r.pieces) if (!used.has(p.n)) r.unused[p.n] ??= "missed";
  return r;
}
/** The first week is place 0, as the backend counts. */
function fromFirst(r: PlanReading): void {
  const shift = r.weeks[0]?.place ?? 0;
  for (const w of r.weeks) {
    w.place -= shift;
    for (const s of w.sessions) if (s.at !== null) s.at -= 7 * shift;
  }
  if (r.start.date) r.start.date = addDays(r.start.date, 7 * shift);
}
const show = (r: PlanReading) => importPage(r, r.start.date ?? "2027-01-04", NO_EDITS, "2020-01-01");

/** Every sign on the page that something is not used: the pieces of lines, and what stands beside a session. */
function signs(page: ImportPage): string[] {
  const out = [page.before, page.after].flat().filter((r) => labelOf([r]) === "Not used").flatMap((r) => r.ns.map((n) => `piece ${n}`));
  out.push(...page.empty.map((name) => `empty ${name}`));
  for (const w of page.weeks)
    for (const r of w.rows) {
      if (r.row === "unused" && labelOf([r]).startsWith("Not used")) out.push(...r.ns.map((n) => (r.why === "elsewhere" ? `week ${w.place} piece ${n}` : `piece ${n}`)));
      // "No distance or time" stands beside it (import-weeks.tsx).
      if (r.row === "session" && !r.fields.km && !r.fields.min) out.push(`week ${w.place} ${r.id} no amount`);
      if (r.row === "session" && r.lacks.length) out.push(`week ${w.place} ${r.id} lacks`);
      if (r.row === "session" || r.row === "off") out.push(...[...r.loose.numbers, ...r.loose.days].map((x) => `week ${w.place} ${x}`));
    }
  return out;
}

const failed: string[] = [];
let tried = 0;
describe("one thing lost from a right reading", () => {
  it.each(FILES)("%s", (file) => {
    const read = JSON.parse(readFileSync(file, "utf-8")) as PlanReading;
    const before = signs(show(read));
    const wrong: string[] = [];
    const more = (r: PlanReading) => {
      const left = [...before];
      return signs(show(r)).filter((s) => (left.includes(s) ? (left.splice(left.indexOf(s), 1), false) : true));
    };
    read.weeks.forEach((w, i) =>
      w.sessions.forEach((s, j) => {
        const words = s.p.map((n) => read.pieces[n - 1].text).join(" · ");
        tried++;
        const lost = without(read, (r) => r.weeks[i].sessions.splice(j, 1));
        const now = more(lost);
        const alone = [...s.p, ...s.about].filter((n) => lost.unused[n] === "missed");
        // Words that other weeks use too say it in this week.
        const rule = alone.length || w.sessions.some((o, k) => k !== j && o.p.some((n) => s.p.includes(n))) ? [] : s.p;
        if (!now.length || alone.some((n) => !now.includes(`piece ${n}`)) || (rule.length && !now.some((x) => x.startsWith(`week ${w.place} `)) && !lost.weeks[i].sessions.every((o) => !o))) wrong.push(`session week ${w.number} ${s.day}: ${words}`);
        if (s.about.length && s.name && (s.about.some((n) => !read.weeks.some((x, a) => x.sessions.some((o, b) => (a !== i || b !== j) && o.about.includes(n)))) || read.weeks.some((x, a) => x.sessions.some((o, b) => (a !== i || b !== j) && o.name === s.name && o.about.length)))) {
          tried++;
          if (!more(without(read, (r) => (r.weeks[i].sessions[j].about = []))).length) wrong.push(`description week ${w.number} ${s.day}: ${words}`);
        }
        for (const key of ["km", "min"] as const) {
          if (!s[key] || (key === "km" && s.sport !== "running")) continue;
          tried++;
          const none = without(read, (r) => (r.weeks[i].sessions[j][key] = null));
          // "Half marathon" gives its distance back.
          const back = show(none).weeks.flatMap((x) => x.rows).some((x) => x.row === "session" && x.id === `${w.place}.${j}` && x.fields[key] !== null && Math.abs(x.fields[key]! - s[key]!) < 0.2);
          if (!back && !more(none).length) wrong.push(`${key} ${s[key]} week ${w.number} ${s.day}: ${words}`);
        }
      }),
    );
    // A whole week, and a reading that stops early.
    read.weeks.forEach((w, i) => {
      const gone = (r: PlanReading, seen: string[], what: string) => {
        tried++;
        const alone = read.pieces.filter((p) => r.unused[p.n] === "missed" && !read.unused[p.n]);
        if (!seen.length || alone.some((p) => !seen.includes(`piece ${p.n}`))) wrong.push(`${what} ${w.number || w.place + 1}`);
      };
      if (read.weeks.length < 2) return;
      const one = without(read, (r) => (r.weeks.splice(i, 1), fromFirst(r)));
      gone(one, more(one), "week");
      if (i === 0) return;
      const end = without(read, (r) => r.weeks.splice(i));
      gone(end, more(end), "from week");
    });
    failed.push(...wrong.map((x) => `${file.split(/[\\/]/).at(-1)}: ${x}`));
    expect(wrong).toEqual([]);
  }, 60_000); // a plan of 20 weeks is drawn 500 times
  it("all", () => {
    if (process.env.OUT) writeFileSync(process.env.OUT, `tried ${tried}, failed ${failed.length}\n${failed.join("\n")}`);
    expect(tried).toBeGreaterThan(500);
  });
});
