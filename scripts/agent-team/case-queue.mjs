// The queue of case notes (a reviewer must-fix or a qa FAIL that may become an eval case).
// One dream can check only a few, so the rest must stay open and the queue must still empty:
//   - the dreamer gets the CASES_SHOWN most serious open ones in .dream/input/cases.md, and a count of the rest
//   - it lists the ones it handled in .dream/cases-done.txt; every other one goes back to the inbox
//   - a duplicate, and a note older than CASE_MAX_DAYS by its own date, goes to archive/cases.md
//     in the inbox folder with the reason. Nothing is deleted: done/ keeps the original too.
// The other notes have a limit too (NOTES_PER_DREAM): the oldest first, so none waits for ever. What the
// dreamer does not get is held: it goes back to the inbox whatever the dreamer's lists say.
import fs from "node:fs";
import path from "node:path";
import { parseInbox } from "./inbox.mjs";

export const CASES_PER_DREAM = 6;
export const CASES_SHOWN = 20;
export const NOTES_PER_DREAM = 30;
export const CASE_MAX_DAYS = 28;

// An inbox file as records: a note with its lines, or a "used" line.
export const records = (text) => text.split(/^(?=## |- used )/m).filter((r) => r.trim());
const noteOf = (record) => parseInbox(record).notes[0] ?? null;

// 0: security, or a fault that can hurt the user or lose data. 1: a wrong result. 2: the rest.
const HARM = /\b(safety|injur\w*|pain|secrets?|privacy|private|RLS|saved? twice|lost|loses?|deleted?)\b/i;
const key = (x) => `${x.file}\n${x.record.trim()}`;
export const rank = (n) => (n.dim === "security" || HARM.test(n.text) ? 0 : n.dim === "correctness" ? 1 : 2);

function* notesIn(dir) {
  const seen = new Set(); // a stopped run can leave a note twice, with the same text
  const used = new Set(); // two notes of one minute can get the same id: the second case note gets a new one
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.endsWith(".md")) : []) {
    for (let record of records(fs.readFileSync(path.join(dir, f), "utf8"))) {
      let note = noteOf(record);
      if (!note || seen.has(record.trim())) continue;
      seen.add(record.trim());
      if (note.type === "case" && used.has(note.id)) {
        // No hyphen: apply-dream takes an eval case only from an id of the form agent-minute-letters.
        const renamed = (n) => record.replace(note.id, `${note.id}${n}`);
        let n = 2;
        while (used.has(`${note.id}${n}`) && !seen.has(renamed(n).trim())) n += 1;
        if (seen.has(renamed(n).trim())) continue; // it already went back once under its new id
        record = renamed(n);
        seen.add(record.trim());
        note = noteOf(record);
      }
      used.add(note.id);
      yield { file: f, agent: f.replace(/\.md$/, ""), record, note };
    }
  }
}

// The open case notes in reading order, and the ids that are too old.
export function openCases(dir, now = new Date()) {
  const oldest = now.getTime() - CASE_MAX_DAYS * 24 * 3600 * 1000;
  const open = [];
  const expired = new Set();
  for (const x of notesIn(dir)) {
    if (x.note.type !== "case") continue;
    if (Date.parse(x.note.at) < oldest) expired.add(x.note.id);
    else open.push(x);
  }
  open.sort((a, b) => rank(a.note) - rank(b.note) || b.note.at.localeCompare(a.note.at));
  return { open, expired };
}

// Splits the dreamer's copy of the inbox: the most serious case notes go to cases.md, in reading order, and
// the oldest other notes stay. Returns what it held back, as records with their file: an id can be there twice.
// A promotion is for apply-dream.mjs, not for the dreamer, so it always goes along.
export function writeCaseInput(inputDir, open) {
  const dir = path.join(inputDir, "inbox");
  const held = new Set(open.slice(CASES_SHOWN).map(key));
  const others = [...notesIn(dir)].filter((x) => !["case", "promotion"].includes(x.note.type));
  others.sort((a, b) => a.note.at.localeCompare(b.note.at));
  for (const x of others.slice(NOTES_PER_DREAM)) held.add(key(x));
  for (const f of fs.readdirSync(dir)) {
    const text = fs.readFileSync(path.join(dir, f), "utf8");
    fs.writeFileSync(path.join(dir, f), records(text).filter((r) => noteOf(r)?.type !== "case" && !held.has(key({ file: f, record: r }))).join(""));
  }
  const more = open.length - CASES_SHOWN;
  const rest = more > 0 ? `${more} more open case notes are not in this list. They stay open for the next dream.\n\n` : "";
  fs.writeFileSync(path.join(inputDir, "cases.md"), rest + open.slice(0, CASES_SHOWN).map((x) => `${x.record.trim()}\nAgent: ${x.agent}\n`).join("\n"));
  return held;
}

// The ids in unread.txt: the first word of each line, whatever stands after it. A missed id would close its note.
export const unreadList = (file) => new Set(lines(file).map((l) => /[\w-]*\w/.exec(l.replace(/^[-*]\s+/, ""))?.[0]).filter(Boolean));

const lines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : []);

// What happens to each note of a clean run. A case note closes only on the exact words "<id> checked" or
// "<id> duplicate of <id>", and at most CASES_PER_DREAM close as checked. Anything else stays open: a
// wrong or missing list costs a second read, never a note. Another note closes unless unread.txt names it
// (not read, or read and not checked). A note in `held` (writeCaseInput) was not in the input: it stays open.
export function planNotes(dir, dreamDir, expired = new Set(), held = new Set()) {
  const handled = new Map(lines(path.join(dreamDir, "cases-done.txt")).map((l) => [l.split(/\s+/)[0], l.split(/\s+/).slice(1).join(" ")]));
  const unread = unreadList(path.join(dreamDir, "unread.txt"));
  const plan = { back: [], archive: [], checked: [] };
  for (const x of notesIn(dir)) {
    const { id, type } = x.note;
    if (held.has(key(x))) plan.back.push(x);
    else if (type !== "case") {
      if (unread.has(id)) plan.back.push(x);
    } else if (expired.has(id)) plan.archive.push({ ...x, reason: `older than ${CASE_MAX_DAYS} days` });
    else if (/^duplicate of \S+$/i.test(handled.get(id) ?? "")) plan.archive.push({ ...x, reason: handled.get(id) });
    else if (/^checked$/i.test(handled.get(id) ?? "") && plan.checked.length < CASES_PER_DREAM) plan.checked.push(x);
    else plan.back.push(x);
  }
  return plan;
}

// Appends, so a note that an agent writes at the same time is never overwritten.
export function applyPlan(plan, dir, today) {
  for (const x of plan.back) fs.appendFileSync(path.join(dir, x.file), `\n${x.record.trim()}\n`);
  if (!plan.archive.length) return;
  fs.mkdirSync(path.join(dir, "archive"), { recursive: true });
  fs.appendFileSync(path.join(dir, "archive", "cases.md"), plan.archive.map((x) => `\n${x.record.trim()}\nAgent: ${x.agent}\nClosed ${today}: ${x.reason}\n`).join(""));
}

export function planLine(plan) {
  const dup = plan.archive.filter((x) => /^duplicate/i.test(x.reason)).length;
  const open = plan.back.filter((x) => x.note.type === "case").length;
  return `Case notes: ${plan.checked.length} checked, ${dup} duplicates and ${plan.archive.length - dup} older than ${CASE_MAX_DAYS} days archived, ${open} stay open. Other notes that stay open: ${plan.back.length - open}`;
}
