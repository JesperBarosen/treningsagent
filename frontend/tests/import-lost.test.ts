import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { PlanReading } from "@/lib/api";
import { importPage, labelOf, NO_EDITS, type ImportPage } from "@/lib/import-plan";

// A reading that loses one session, or one amount, of a right answer: the page must say "Not used"
// beside the words of it. Tried for every session and every amount of every saved reading.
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
const show = (r: PlanReading) => importPage(r, r.start.date ?? "2027-01-04", NO_EDITS, "2020-01-01");

/** Every sign on the page that something is not used: the pieces of lines, and what stands beside a session. */
function signs(page: ImportPage): string[] {
  const out = [page.before, page.after].flat().filter((r) => labelOf([r]) === "Not used").flatMap((r) => r.ns.map((n) => `piece ${n}`));
  for (const w of page.weeks)
    for (const r of w.rows) {
      if (r.row === "unused" && labelOf([r]).startsWith("Not used")) out.push(...r.ns.map((n) => (r.why === "elsewhere" ? `week ${w.place} piece ${n}` : `piece ${n}`)));
      // "No distance or time" stands beside it (import-weeks.tsx).
      if (r.row === "session" && !r.fields.km && !r.fields.min) out.push(`week ${w.place} ${r.id} no amount`);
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
        if (!now.length || alone.some((n) => !now.includes(`piece ${n}`))) wrong.push(`session week ${w.number} ${s.day}: ${words}`);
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
    failed.push(...wrong.map((x) => `${file.split(/[\\/]/).at(-1)}: ${x}`));
    expect(wrong).toEqual([]);
  });
  it("all", () => {
    if (process.env.OUT) writeFileSync(process.env.OUT, `tried ${tried}, failed ${failed.length}\n${failed.join("\n")}`);
    expect(tried).toBeGreaterThan(500);
  });
});
