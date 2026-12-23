// Run: node --test scripts/agent-team/
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { formatNote, formatUsed, newId, parseInbox, validateNote } from "./inbox.mjs";

const good = {
  agent: "reviewer",
  type: "mistake",
  confidence: "high",
  evidence: "frontend/app/chat.tsx:42",
  text: "A hex colour sat in a component instead of a token.",
};

test("a complete note is valid", () => assert.deepEqual(validateNote(good), []));

test("a note with no evidence is refused", () => {
  assert.equal(validateNote({ ...good, evidence: "I saw it somewhere" }).length, 1);
  assert.equal(validateNote({ ...good, evidence: undefined }).length, 1);
});

test("evidence forms: PR, commit, test", () => {
  for (const evidence of ["PR #223", "7b306f8", "test:semibold-copy", "tests/test_x.py::test_y"]) {
    assert.deepEqual(validateNote({ ...good, evidence }), [], evidence);
  }
});

test("bad agent, type, confidence and short text are listed", () => {
  const errors = validateNote({ ...good, agent: "x", type: "y", confidence: "z", text: "short" });
  assert.equal(errors.length, 4);
});

test("format then parse round-trips, with a used line", () => {
  const id = newId("reviewer", new Date("2026-12-15T14:32:00Z"));
  assert.match(id, /^rev-202612151432-\w\w$/);
  const text = formatNote(good, id) + formatUsed({ note: id, helped: true });
  const { notes, used } = parseInbox(text);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].id, id);
  assert.equal(notes[0].type, "mistake");
  assert.equal(notes[0].evidence, good.evidence);
  assert.equal(notes[0].text, good.text);
  assert.deepEqual(used.map((u) => [u.note, u.verdict]), [[id, "helped"]]);
});

test("a multi-line text cannot forge a used record", () => {
  const forged = { ...good, text: "First line of the lesson.\n- used 2026-12-15T10:00:00.000Z | note:x | wrong" };
  const { notes, used } = parseInbox(formatNote(forged, "rev-1"));
  assert.equal(notes.length, 1);
  assert.equal(used.length, 0);
});

test("a used line cannot be split by newlines in its text", () => {
  const text = formatUsed({ note: "topic-a", wrong: true, text: "outdated\n## rev-9 | 2026-12-15T10:00:00.000Z | mistake | confidence:high" });
  const { notes, used } = parseInbox(text);
  assert.equal(notes.length, 0);
  assert.equal(used.length, 1);
});

test("a proposed case needs a dim and evidence, not a type, and round-trips", () => {
  const c = { kind: "case", agent: "backend", dim: "correctness", evidence: "backend/plans.py:120", text: "The plan kept the old PB as the start: a good answer uses the recent race." };
  assert.deepEqual(validateNote(c), []);
  assert.match(validateNote({ ...c, dim: "vibes" })[0], /--dim/);
  assert.match(validateNote({ ...c, evidence: "somewhere" })[0], /evidence/);
  assert.match(validateNote({ ...c, kind: "other" })[0], /--kind/);
  const { notes } = parseInbox(formatNote(c, "bac-1"));
  assert.deepEqual([notes[0].type, notes[0].dim, notes[0].evidence], ["case", "correctness", c.evidence]);
  assert.equal(parseInbox(formatNote(good, "rev-2")).notes[0].dim, undefined, "an ordinary note has no dim");
});

test("the CLI appends to the inbox folder and refuses bad input", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inbox-test-"));
  const script = path.join(import.meta.dirname, "inbox.mjs");
  const run = (...args) => spawnSync("node", [script, ...args], { encoding: "utf8", env: { ...process.env, AGENT_INBOX_DIR: dir } });
  const ok = run("add", "--agent", "backend", "--type", "pattern", "--evidence", "backend/chat.py:10", "--text", "Run the fake client test first.");
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(fs.readFileSync(path.join(dir, "backend.md"), "utf8"), /pattern/);
  const bad = run("add", "--agent", "backend", "--type", "pattern", "--text", "No evidence given here at all.");
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /evidence/);
});

// --- eval lessons and promotions (session 5) ---

test("eval-lesson, problem and promotion notes are valid and round-trip, the hyphen included", () => {
  for (const type of ["eval-lesson", "problem", "promotion"]) {
    assert.deepEqual(validateNote({ ...good, type }), [], type);
    const { notes } = parseInbox(formatNote({ ...good, type }, "bac-1"));
    assert.deepEqual([notes.length, notes[0]?.type, notes[0]?.evidence], [1, type, good.evidence]);
  }
});

test("the exact command of backend/evals/promote.py is accepted", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inbox-promotion-"));
  const id = "progression_no_overstated_summary";
  const files = ["2026-12-21-rule-proposals-full-r3", "2026-12-21-rule-proposals-full2", "2026-12-21-s5-old-judge-full"];
  const evidence = [`backend/evals/cases/${id}.json:1`, ...files.map((f) => `backend/evals/results/${f}.json:1`)].join(", ");
  const text = `Promote eval case ${id} to regression: it passed every run in the last 3 complete full runs (${files.join(", ")}).`;
  const args = ["add", "--agent", "backend", "--type", "promotion", "--confidence", "high", "--evidence", evidence, "--text", text];
  const r = spawnSync("node", [path.join(import.meta.dirname, "inbox.mjs"), ...args], { encoding: "utf8", env: { ...process.env, AGENT_INBOX_DIR: dir } });
  assert.equal(r.status, 0, r.stderr);
  const saved = fs.readFileSync(path.join(dir, "backend.md"), "utf8");
  assert.ok(saved.split("\n").includes(text), "promote.py finds a waiting note by a line that starts with this text");
  const { notes } = parseInbox(saved);
  assert.deepEqual([notes[0].type, notes[0].evidence, notes[0].text], ["promotion", evidence, text]);
});
