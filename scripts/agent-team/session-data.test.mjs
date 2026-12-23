// Run: node --test "scripts/agent-team/**/*.test.mjs". Every transcript here is made up.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { checkText } from "./privacy-check.mjs";
import { activeMinutes, branchRows, findingRows, findingsIn, readSession, recorded, sessionRow } from "./session-data.mjs";

const usage = (output, extra = {}) => ({ input_tokens: 1000, output_tokens: output, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, ...extra });
const say = (id, branch, minute, u, model = "claude-opus-5-6", content = []) =>
  ({ type: "assistant", timestamp: `2026-12-01T10:${String(minute).padStart(2, "0")}:00Z`, gitBranch: branch, message: { id, model, usage: u, content } });
const handback = (id, branch, minute, message) =>
  say(id, branch, minute, usage(10), "claude-opus-5-6", [{ type: "tool_use", id: `t${id}`, name: "SubagentHandback", input: { message } }]);
const SECRET = "the private sentence that a person typed in this chat and that must never leave the computer";

function project() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "session-data-"));
  const dir = path.join(root, "x-okt-9");
  const sub = path.join(dir, "main", "subagents");
  fs.mkdirSync(sub, { recursive: true });
  const write = (file, entries) => fs.writeFileSync(file, entries.map((e) => (typeof e === "string" ? e : JSON.stringify(e))).join("\n"));
  write(path.join(dir, "main.jsonl"), [
    { type: "user", timestamp: "2026-12-01T10:00:00Z", gitBranch: "feat/a", message: { content: SECRET } },
    { type: "user", timestamp: "2026-12-01T10:00:00Z", gitBranch: "feat/a", message: { content: [{ type: "tool_result", content: '{"at":"2026-12-01T10:00:00.000Z","seven_day_used_percentage":7,"five_hour_used_percentage":1}' }] } },
    say("m1", "feat/a", 1, usage(5)),
    say("m1", "feat/a", 1, usage(100)), // the same message, finished
    "{ this line is broken",
    say("m2", "feat/b", 40, usage(100)),
    { type: "cost-state", totalCostUSD: 0.0141 },
  ]);
  const agent = (name, type, entries) => {
    write(path.join(sub, `agent-${name}.jsonl`), entries);
    fs.writeFileSync(path.join(sub, `agent-${name}.meta.json`), JSON.stringify({ agentType: type }));
  };
  const inherited = (branch) => ({ type: "attachment", timestamp: "2026-12-01T09:00:00Z", gitBranch: branch });
  // One builder that worked on two branches, and a model without a price.
  agent("b1", "backend", [inherited("feat/b"), say("b1", "feat/a", 5, usage(0, { cache_creation_input_tokens: 1000, cache_creation: { ephemeral_5m_input_tokens: 400, ephemeral_1h_input_tokens: 600 } })), say("b2", "feat/b", 45, usage(50), "claude-new-model")]);
  agent("rev1111", "reviewer", [handback("r1", "feat/a", 6, `C1 PASS — a.py:1: fine\nR1 must fix — backend/a.py:12: ${SECRET}\nC2 FAIL — could not check: no key\nTotals: 1 must fix, 3 consider`)]);
  agent("rev2222", "reviewer", [handback("r2", "feat/a", 9, "R1 fixed — backend/a.py:14\nTotals: 0 must fix, 2 consider")]);
  return { root, dir };
}

test("splits tokens by branch, agent and model, and counts a message once", () => {
  const { dir } = project();
  const files = readSession(dir);
  const rows = branchRows(9, files);
  assert.deepEqual(rows.map((r) => r.branch), ["feat/a", "feat/b"]);
  const [a, b] = rows;
  assert.equal(a.agents.main.models["claude-opus-5-6"].tokens.output, 100);
  assert.equal(a.agents.main.models["claude-opus-5-6"].list_usd, 0.006); // 1000 x $4 + 100 x $20, per million
  assert.deepEqual(a.agents.backend.models["claude-opus-5-6"].tokens, { input: 1000, write_5m: 400, write_1h: 600, read: 0, output: 0 });
  assert.equal(a.agents.reviewer.runs, 2);
  assert.equal(b.agents.backend.models["claude-new-model"].tokens.output, 50);
  const sum = rows.reduce((s, r) => s + r.tokens.output, 0);
  assert.equal(sum, 100 + 100 + 50 + 20); // nothing lost between the branches
});

test("a value without a source is null, never a guess", () => {
  const { dir } = project();
  const files = readSession(dir);
  const [a, b] = branchRows(9, files);
  assert.equal(b.agents.backend.models["claude-new-model"].list_usd, null);
  assert.equal(b.list_usd, null);
  assert.equal(a.fix_rounds, null);
  assert.deepEqual([a.usage_before, a.usage_after], [null, null]); // read before, never after
  assert.equal(sessionRow(9, files, [a, b]).difference_pct, null);
  const table = "| 9 | `feat/a` | no | 0 | 2 | not recorded | not recorded | not recorded | not recorded | 0 | 7 % to 8 % | 5 min |\n";
  assert.deepEqual(recorded(table, 9, "feat/a"), { fix_rounds: 2, usage: [7, 8] });
  assert.deepEqual(recorded(table, 8, "feat/a"), { fix_rounds: null, usage: null });
});

test("a branch starts at its own work, not at the time that an agent file inherits", () => {
  const { dir } = project();
  assert.deepEqual(branchRows(9, readSession(dir)).map((r) => r.first.slice(11, 16)), ["10:00", "10:40"]);
});

test("a hand-written usage range that a reading contradicts is not used", () => {
  const { dir } = project();
  const table = (u) => `| 9 | \`feat/a\` | no | 0 | 2 | - | - | - | - | 0 | ${u} | 5 min |\n`;
  const usageOf = (u) => { const r = branchRows(9, readSession(dir), table(u))[0]; return [r.usage_before, r.usage_after]; };
  assert.deepEqual(usageOf("7 % to 8 %"), [7, 8]);
  assert.deepEqual(usageOf("20 % to 21 %"), [null, null]);
});

test("a FAIL that only mentions a check keeps its place, and a wrong total is reported", () => {
  const r = findingsIn("C3 FAIL — x.py:9: the role is not checked\nC4 FAIL — x.py:9: work in progress is lost");
  assert.deepEqual(r.found.map((f) => [f.severity, f.place]), [["fail", "x.py:9"], ["fail", "x.py:9"]]);
  assert.equal(findingsIn("R1 must fix — C:/Users/someone/x.py:12: y").found[0].place, null);
  const warnings = [];
  const file = (text) => [{ id: "agent-z", role: "reviewer", main: false, entries: [handback("z", "feat/a", 1, text)] }];
  findingRows(9, file("R1 must fix — x.py:1: a\nAnother fault without an id\nTotals: 2 must fix, 0 consider"), {}, (w) => warnings.push(w));
  findingRows(9, file("All good"), {}, (w) => warnings.push(w));
  findingRows(9, file("Totals: 0 must fix, 1 consider"), {}, (w) => warnings.push(w));
  assert.equal(findingsIn("R1 must fix — /c/Users/someone/x.py:12: y").found[0].place, null);
  const qa = [{ ...file("C1 PASS\nAlso seen: a menu is see-through")[0], role: "qa" }];
  findingRows(9, qa, {}, (w) => assert.match(w, /Also seen/));
  assert.equal(findingRows(9, qa, { "9-z.1-A1": { note: "x" } }, () => assert.fail()).length, 1);
  assert.deepEqual(warnings, ["9-z.1: the report says 2 must fix, 1 read", "9-z.1: no totals line, 0 read"]);
});

test("a wait does not count as work", () => {
  const at = (m) => m * 60_000;
  assert.equal(activeMinutes([at(0), at(4), at(9), at(60), at(62)]), 11);
});

test("reads must fix, FAIL and could not check apart", () => {
  const r = findingsIn("C1 PASS — a.py:1: the test must fix FAIL words\nC3 FAIL — .qa/x.png: box y=702\nC4 FAIL — could not check: no key\n**R2 must fix** — app/x.tsx:88: hex\nR1 CLOSED — y.py:3\n2 must fix, 4 consider");
  assert.deepEqual(r.found, [{ local: "C3", severity: "fail", place: null }, { local: "C4", severity: "could not check", place: null }, { local: "R2", severity: "must fix", place: "app/x.tsx:88" }]);
  assert.deepEqual(r.closed, ["R1"]);
  assert.equal(r.consider, 4);
});

test("the command writes the rows, replaces its own session only, and copies no transcript text", () => {
  const { root } = project();
  const out = path.join(root, "out");
  fs.mkdirSync(out);
  fs.writeFileSync(path.join(out, "branches.jsonl"), '{"session":8,"branch":"feat/old"}\n{"session":9,"branch":"feat/gone"}\n');
  fs.writeFileSync(path.join(out, "finding-labels.json"), JSON.stringify({ "9-rev1111.1-R1": { type: "correctness", note: "A made-up fault" } }));
  const run = () => execFileSync(process.execPath, [path.join(import.meta.dirname, "session-data.mjs"), "--session", "9", "--projects", root, "--prefix", "x-okt-", "--out", out], { encoding: "utf8" });
  run();
  run(); // a second run gives the same files
  const read = (f) => fs.readFileSync(path.join(out, f), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(read("branches.jsonl").map((r) => r.branch), ["feat/old", "feat/a", "feat/b"]);
  const findings = read("findings.jsonl");
  const r1 = findings.find((f) => f.id === "9-rev1111.1-R1");
  assert.deepEqual([r1.type, r1.place, r1.real, r1.fixed, r1.proof], ["correctness", "backend/a.py:12", true, true, "review rev2222.1"]);
  assert.equal(findings.find((f) => f.severity === "could not check").real, null);
  assert.deepEqual(findings.filter((f) => f.severity === "consider").map((f) => f.count), [3, 2]);
  for (const f of ["branches.jsonl", "sessions.jsonl", "findings.jsonl"]) {
    const text = fs.readFileSync(path.join(out, f), "utf8");
    assert.doesNotMatch(text, /private sentence/);
    assert.deepEqual(checkText(text), []);
  }
  const inRepo = path.join(import.meta.dirname, "transcript-text.txt");
  assert.throws(() => execFileSync(process.execPath, [path.join(import.meta.dirname, "session-data.mjs"), "--session", "9", "--projects", root, "--prefix", "x-okt-", "--out", out, "--source", inRepo], { encoding: "utf8", stdio: "pipe" }), /outside the repo/);
  assert.equal(fs.existsSync(inRepo), false);
  // Broken labels, or transcripts that are gone: stop and keep the rows.
  const before = fs.readFileSync(path.join(out, "findings.jsonl"), "utf8");
  fs.renameSync(path.join(root, "x-okt-9"), path.join(root, "gone"));
  assert.throws(run, /0 transcripts/);
  fs.renameSync(path.join(root, "gone"), path.join(root, "x-okt-9"));
  fs.writeFileSync(path.join(out, "finding-labels.json"), "{ broken");
  assert.throws(run, /not valid JSON/);
  assert.equal(fs.readFileSync(path.join(out, "findings.jsonl"), "utf8"), before);
});

test("the privacy check stops when its source file is not there", () => {
  const check = path.join(import.meta.dirname, "privacy-check.mjs");
  assert.throws(() => execFileSync(process.execPath, [check, "--source", "no-such-file.txt", check], { encoding: "utf8", stdio: "pipe" }), (e) => e.status === 2);
});
