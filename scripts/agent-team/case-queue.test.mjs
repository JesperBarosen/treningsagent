import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { INBOX_ID } from "./apply-dream.mjs";
import { applyPlan, openCases, planLine, planNotes, writeCaseInput } from "./case-queue.mjs";
import { formatNote, formatUsed, parseInbox } from "./inbox.mjs";

const now = new Date("2026-12-27T20:00:00Z");
const caseNote = (id, dim, at, text = "A fault that gives a wrong number on the card.") => formatNote({ kind: "case", dim, evidence: "a/b.ts:3", text }, id, new Date(at));
const ids = (file) => parseInbox(fs.readFileSync(file, "utf8")).notes.map((n) => n.id);

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "case-queue-"));
  const dir = path.join(root, "processing");
  const dream = path.join(root, ".dream");
  const inbox = path.join(root, "inbox");
  for (const d of [dir, inbox, path.join(dream, "input", "inbox")]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(dir, "backend.md"),
    caseNote("bac-old", "security", "2026-11-28T19:59:00Z") +
    caseNote("bac-tests", "tests", "2026-12-26T10:00:00Z") +
    caseNote("bac-correct", "correctness", "2026-12-23T10:00:00Z") +
    formatUsed({ note: "x", helped: true }, now) +
    formatNote({ type: "mistake", evidence: "a/b.py:3", text: "A lesson that is long enough." }, "bac-lesson", now));
  fs.writeFileSync(path.join(dir, "frontend.md"),
    caseNote("fro-twice", "correctness", "2026-12-20T10:00:00Z", "The draft can be saved twice after a reload.") +
    caseNote("fro-security", "security", "2026-12-22T10:00:00Z"));
  return { dir, dream, inbox };
}

test("the dreamer reads safety and security first, then newest first; its inbox copy keeps the other notes", () => {
  const { dir, dream } = setup();
  const { open, expired } = openCases(dir, now);
  assert.deepEqual(open.map((x) => x.note.id), ["fro-security", "fro-twice", "bac-correct", "bac-tests"]);
  assert.deepEqual([...expired], ["bac-old"], "28 days by the note's own date");
  const input = path.join(dream, "input");
  for (const f of fs.readdirSync(dir)) fs.copyFileSync(path.join(dir, f), path.join(input, "inbox", f));
  writeCaseInput(input, open);
  assert.deepEqual(ids(path.join(input, "cases.md")), ["fro-security", "fro-twice", "bac-correct", "bac-tests"]);
  const left = parseInbox(fs.readFileSync(path.join(input, "inbox", "backend.md"), "utf8"));
  assert.deepEqual([left.notes.map((n) => n.id), left.used.length], [["bac-lesson"], 1]);
});

test("a case note closes only when the dreamer names it; duplicates and old ones are archived with the reason", () => {
  const { dir, dream, inbox } = setup();
  const { expired } = openCases(dir, now);
  fs.writeFileSync(path.join(dream, "cases-done.txt"), "fro-security checked\r\nfro-twice duplicate of bac-correct\r\n");
  fs.writeFileSync(path.join(inbox, "backend.md"), caseNote("bac-newer", "tests", "2026-12-27T20:05:00Z"));
  const plan = planNotes(dir, dream, expired);
  assert.match(planLine(plan), /1 checked, 1 duplicates and 1 older than 28 days archived, 2 stay open\. Other notes that stay open: 0/);
  applyPlan(plan, inbox, "2026-12-27");
  assert.deepEqual(ids(path.join(inbox, "backend.md")), ["bac-newer", "bac-tests", "bac-correct"]);
  assert.equal(parseInbox(fs.readFileSync(path.join(inbox, "backend.md"), "utf8")).notes[1].at, "2026-12-26T10:00:00.000Z", "the note keeps its own date");
  assert.equal(fs.existsSync(path.join(inbox, "frontend.md")), false);
  const archive = fs.readFileSync(path.join(inbox, "archive", "cases.md"), "utf8");
  assert.match(archive, /bac-old[^]*Closed 2026-12-27: older than 28 days/);
  assert.match(archive, /fro-twice[^]*Closed 2026-12-27: duplicate of bac-correct/);
});

test("only the exact words close a case note, and at most six close as checked", () => {
  const { dir, dream } = setup();
  fs.writeFileSync(path.join(dream, "cases-done.txt"), "bac-tests not checked, out of turns\nbac-correct\nfro-twice duplicate\n");
  assert.equal(planNotes(dir, dream).back.length, 5);
  const many = Array.from({ length: 9 }, (_, i) => `qa-${i}`);
  fs.writeFileSync(path.join(dir, "qa.md"), many.map((id) => caseNote(id, "tests", "2026-12-26T10:00:00Z")).join("") + caseNote("qa-0", "tests", "2026-12-26T10:00:00Z"));
  fs.writeFileSync(path.join(dream, "cases-done.txt"), many.map((id) => `${id} checked`).join("\n"));
  const plan = planNotes(dir, dream);
  assert.deepEqual([plan.checked.length, plan.back.filter((x) => x.agent === "qa").length], [6, 3]);
});

test("two different case notes with one id are both read, and one word closes only one of them", () => {
  const { dir, dream } = setup();
  const at = "2026-12-26T10:00:00Z";
  const id = "qa-202612261000-0l";
  const two = caseNote(id, "tests", at, "The first fault, in the sum of the week.") + caseNote(id, "tests", at, "The second fault, in the colour of the card.");
  fs.writeFileSync(path.join(dir, "qa.md"), two + two);
  const qa = openCases(dir, now).open.filter((x) => x.agent === "qa");
  assert.deepEqual(qa.map((x) => x.note.id), [id, `${id}2`]);
  assert.ok(qa.every((x) => INBOX_ID.test(x.note.id)), "apply-dream accepts an eval case from either note");
  assert.deepEqual(qa.map((x) => parseInbox(x.record).notes[0].id), [id, `${id}2`], "the dreamer sees the new id");
  fs.writeFileSync(path.join(dream, "cases-done.txt"), `${id} checked\n`);
  const plan = planNotes(dir, dream);
  const back = plan.back.filter((x) => x.agent === "qa");
  assert.deepEqual(back.map((x) => x.note.text), ["The second fault, in the colour of the card."]);
  fs.appendFileSync(path.join(dir, "backend.md"), `\n${back[0].record.trim()}\n`);
  assert.equal(openCases(dir, now).open.filter((x) => x.note.text.startsWith("The second fault")).length, 1, "a renamed note that is there twice is read once");
});

test("with no list from the dreamer, no case note is closed; unread.txt keeps another note open", () => {
  const { dir, dream } = setup();
  assert.deepEqual(planNotes(dir, dream).back.map((x) => x.note.id), ["bac-old", "bac-tests", "bac-correct", "fro-twice", "fro-security"]);
  fs.writeFileSync(path.join(dream, "unread.txt"), "some-session\nbac-lesson\n");
  assert.ok(planNotes(dir, dream).back.some((x) => x.note.id === "bac-lesson"));
});
