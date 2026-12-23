// The queue of case notes (a reviewer must-fix or a qa FAIL that may become an eval case).
// One dream can check only a few, so the rest must stay open and the queue must still empty:
//   - the dreamer gets the open ones in .dream/input/cases.md, the most serious first
//   - it lists the ones it handled in .dream/cases-done.txt; every other one goes back to the inbox
//   - a duplicate, and a note older than CASE_MAX_DAYS by its own date, goes to archive/cases.md
//     in the inbox folder with the reason. Nothing is deleted: done/ keeps the original too.
import fs from "node:fs";
import path from "node:path";
import { parseInbox } from "./inbox.mjs";

export const CASES_PER_DREAM = 6;
export const CASE_MAX_DAYS = 28;

// An inbox file as records: a note with its lines, or a "used" line.
export const records = (text) => text.split(/^(?=## |- used )/m).filter((r) => r.trim());
const noteOf = (record) => parseInbox(record).notes[0] ?? null;

// 0: security, or a fault that can hurt the user or lose data. 1: a wrong result. 2: the rest.
const HARM = /\b(safety|injur\w*|pain|secrets?|privacy|private|RLS|saved? twice|lost|loses?|deleted?)\b/i;
export const rank = (n) => (n.dim === "security" || HARM.test(n.text) ? 0 : n.dim === "correctness" ? 1 : 2);

function* notesIn(dir) {
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.endsWith(".md")) : []) {
    for (const record of records(fs.readFileSync(path.join(dir, f), "utf8"))) {
      yield { file: f, agent: f.replace(/\.md$/, ""), record, note: noteOf(record) };
    }
  }
}

// The open case notes in reading order, and the ids that are too old.
export function openCases(dir, now = new Date()) {
  const oldest = now.getTime() - CASE_MAX_DAYS * 24 * 3600 * 1000;
  const open = [];
  const expired = new Set();
  for (const x of notesIn(dir)) {
    if (x.note?.type !== "case") continue;
    if (Date.parse(x.note.at) < oldest) expired.add(x.note.id);
    else open.push(x);
  }
  open.sort((a, b) => rank(a.note) - rank(b.note) || b.note.at.localeCompare(a.note.at));
  return { open, expired };
}

// Splits the dreamer's copy of the inbox: the case notes go to cases.md, in reading order.
export function writeCaseInput(inputDir, open) {
  const dir = path.join(inputDir, "inbox");
  for (const f of fs.readdirSync(dir)) {
    const text = fs.readFileSync(path.join(dir, f), "utf8");
    fs.writeFileSync(path.join(dir, f), records(text).filter((r) => noteOf(r)?.type !== "case").join(""));
  }
  fs.writeFileSync(path.join(inputDir, "cases.md"), open.map((x) => `${x.record.trim()}\nAgent: ${x.agent}\n`).join("\n"));
}

const lines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : []);

// What happens to each note of a clean run. A case note the dreamer does not name stays open:
// forgetting the file costs a second read, never a note. Other notes are read in full every time,
// so they close unless unread.txt names them.
export function planNotes(dir, dreamDir, expired = new Set()) {
  const handled = new Map(lines(path.join(dreamDir, "cases-done.txt")).map((l) => [l.split(/\s+/)[0], l.split(/\s+/).slice(1).join(" ")]));
  const unread = new Set(lines(path.join(dreamDir, "unread.txt")));
  const plan = { back: [], archive: [], checked: [] };
  for (const x of notesIn(dir)) {
    if (!x.note) continue;
    const { id, type } = x.note;
    if (type !== "case") {
      if (unread.has(id)) plan.back.push(x);
    } else if (expired.has(id)) plan.archive.push({ ...x, reason: `older than ${CASE_MAX_DAYS} days` });
    else if (!handled.has(id)) plan.back.push(x);
    else if (/^duplicate/i.test(handled.get(id))) plan.archive.push({ ...x, reason: handled.get(id) });
    else plan.checked.push(x);
  }
  return plan;
}

export function applyPlan(plan, dir, today) {
  for (const f of new Set(plan.back.map((x) => x.file))) {
    const target = path.join(dir, f);
    const newer = fs.existsSync(target) ? fs.readFileSync(target, "utf8") : "";
    fs.writeFileSync(target, plan.back.filter((x) => x.file === f).map((x) => `\n${x.record.trim()}\n`).join("") + newer);
  }
  if (!plan.archive.length) return;
  fs.mkdirSync(path.join(dir, "archive"), { recursive: true });
  fs.appendFileSync(path.join(dir, "archive", "cases.md"), plan.archive.map((x) => `\n${x.record.trim()}\nAgent: ${x.agent}\nClosed ${today}: ${x.reason}\n`).join(""));
}

export function planLine(plan) {
  const dup = plan.archive.filter((x) => /^duplicate/i.test(x.reason)).length;
  const open = plan.back.filter((x) => x.note.type === "case").length;
  return `Case notes: ${plan.checked.length} checked, ${dup} duplicates and ${plan.archive.length - dup} older than ${CASE_MAX_DAYS} days archived, ${open} stay open. Other notes that stay open: ${plan.back.length - open}`;
}
