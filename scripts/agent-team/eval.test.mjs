// Run: node --test scripts/agent-team/
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { changedAgents, checkAnswer, compareAgent, loadCases, memoryHash, readHistory, scoreAgent, trendRows } from "./eval.mjs";

function repo(memory) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eval-test-"));
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  };
  put(".claude/agents/reviewer.md", "agent");
  if (memory) put(".claude/agent-memory/reviewer/MEMORY.md", memory);
  return { dir, put };
}

function root(cases) {
  const r = repo("");
  r.put("evals/agent-team/cases/reviewer.json", JSON.stringify(cases));
  return r.dir;
}

// A fake agent: it answers "token" only when its memory mentions the word "token".
const fakeRunner = ({ dir }) => {
  const mem = fs.existsSync(path.join(dir, ".claude/agent-memory/reviewer/MEMORY.md")) ? fs.readFileSync(path.join(dir, ".claude/agent-memory/reviewer/MEMORY.md"), "utf8") : "";
  return { answer: mem.includes("token") ? "use a token" : "use a hex value", isError: false, num_turns: 2, duration_ms: 1500, tokens: 1000, cost: 0.1 };
};
const cases = [
  { id: "c1", prompt: "q1", must: ["token"], must_not: ["hex"] },
  { id: "c2", prompt: "q2", must: ["use"] },
];

test("checkAnswer lists failed checks", () => {
  assert.deepEqual(checkAnswer("use a token", cases[0]), []);
  assert.deepEqual(checkAnswer("use a hex", cases[0]), ["must: token", "must_not: hex"]);
});

test("memory hash changes with memory and ignores line endings", () => {
  assert.notEqual(memoryHash(repo("a").dir, "reviewer"), memoryHash(repo("b").dir, "reviewer"));
  assert.equal(memoryHash(repo("a\nb").dir, "reviewer"), memoryHash(repo("a\r\nb").dir, "reviewer"));
});

test("changedAgents finds only agents whose memory differs", () => {
  assert.deepEqual(changedAgents(repo("a").dir, repo("b").dir), ["reviewer"]);
  assert.deepEqual(changedAgents(repo("a").dir, repo("a").dir), []);
});

test("a fresh result carries its answer for --show, but history never stores it", () => {
  const r = root(cases);
  const res = scoreAgent({ root: r, dir: repo("token").dir, agent: "reviewer", runner: fakeRunner });
  assert.equal(res[0].answer, "use a token");
  assert.equal(readHistory(r).some((h) => "answer" in h), false);
});

test("changedAgents also finds an agent that only got a new eval case", () => {
  const withCase = repo("a");
  withCase.put("evals/agent-team/cases/qa.json", JSON.stringify([{ id: "x", prompt: "p", must: ["y"] }]));
  assert.deepEqual(changedAgents(repo("a").dir, withCase.dir), ["qa"]);
});

test("better memory is kept; the old result is cached on the second run", () => {
  const r = root(cases);
  const oldDir = repo("nothing").dir;
  const newDir = repo("use the token").dir;
  const v = compareAgent({ root: r, oldDir, newDir, agent: "reviewer", runner: fakeRunner });
  assert.equal(v.keep, true);
  assert.equal(v.old, 0.5);
  assert.equal(v.new, 1);
  const again = scoreAgent({ root: r, dir: oldDir, agent: "reviewer", runner: () => assert.fail("must come from the cache") });
  assert.equal(again.every((x) => x.cached), true);
});

test("a cached old result from another model runs again, so both sides use one model", () => {
  const r = root(cases);
  const oldDir = repo("nothing").dir;
  const on = (model) => (opts) => ({ ...fakeRunner(opts), model });
  scoreAgent({ root: r, dir: oldDir, agent: "reviewer", runner: on("model-a") });
  let oldRuns = 0;
  const runner = (opts) => ((oldRuns += opts.dir === oldDir ? 1 : 0), on("model-b")(opts));
  compareAgent({ root: r, oldDir, newDir: repo("use the token").dir, agent: "reviewer", runner });
  assert.equal(oldRuns, 2, "both old cases ran again");
  compareAgent({ root: r, oldDir, newDir: repo("use the token too").dir, agent: "reviewer", runner });
  assert.equal(oldRuns, 2, "the newest cached result is used");
});

test("T8: the verdict records each case's result on the old and the new memory", () => {
  const r = root(cases);
  const v = compareAgent({ root: r, oldDir: repo("nothing").dir, newDir: repo("use the token").dir, agent: "reviewer", runner: fakeRunner });
  assert.deepEqual(v.perCase, [{ case: "c1", old: [false], new: [true] }, { case: "c2", old: [true], new: [true] }]);
  const w = compareAgent({ root: root(cases), oldDir: repo("use the token").dir, newDir: repo("forget it").dir, agent: "reviewer", runner: fakeRunner });
  assert.deepEqual(w.perCase.find((x) => x.case === "c1"), { case: "c1", old: [true, true], new: [false, false] }, "retries are included");
});

// T10 (reviewer-r2 R2): a crash is not a fail.
const crashRunner = (crashDir) => (opts) => (opts.dir === crashDir ? { answer: "", isError: true, num_turns: null, duration_ms: null, tokens: 0, cost: 0 } : fakeRunner(opts));

test("T10: a run error is null in perCase, never a fail", () => {
  const oldDir = repo("nothing").dir;
  let calls = 0;
  const runner = (opts) => (opts.dir === oldDir && opts.prompt === "q1" && calls++ === 0 ? { answer: "", isError: true, num_turns: null, duration_ms: null, tokens: 0, cost: 0 } : fakeRunner(opts));
  const v = compareAgent({ root: root(cases), oldDir, newDir: repo("use the token").dir, agent: "reviewer", runner });
  assert.equal(v.error, undefined, "one crashed case is not an eval error");
  assert.deepEqual(v.perCase.find((x) => x.case === "c1"), { case: "c1", old: [null], new: [true] });
  assert.deepEqual(v.perCase.find((x) => x.case === "c2"), { case: "c2", old: [true], new: [true] });
});

test("T10: compareAgent returns an error when every old run errored", () => {
  const oldDir = repo("nothing").dir;
  const v = compareAgent({ root: root(cases), oldDir, newDir: repo("use the token").dir, agent: "reviewer", runner: crashRunner(oldDir) });
  assert.equal(v.error, true);
  assert.equal(v.keep, false);
  assert.match(v.reason, /old memory/);
  assert.deepEqual(v.perCase.map((x) => x.old), [[null], [null]]);
  const newDir = repo("use the token").dir;
  const w = compareAgent({ root: root(cases), oldDir: repo("nothing").dir, newDir, agent: "reviewer", runner: crashRunner(newDir) });
  assert.equal(w.error, true, "and still when every new run errored");
});

test("a run error keeps its cause", () => {
  const newDir = repo("use the token too").dir;
  const runner = (opts) => (opts.dir === newDir && opts.prompt === "q1" ? { answer: "", isError: true, error: "error_max_turns", cost: 0 } : fakeRunner(opts));
  const v = compareAgent({ root: root(cases), oldDir: repo("use the token").dir, newDir, agent: "reviewer", runner });
  assert.deepEqual(v.runErrors, ["new c1: error_max_turns", "new-retry c1: error_max_turns"], "the retry too");
  const all = compareAgent({ root: root(cases), oldDir: repo("use the token").dir, newDir, agent: "reviewer", runner: crashRunner(newDir) });
  assert.deepEqual(all.runErrors, ["new c1: unknown", "new c2: unknown"], "also when every run failed");
});

test("worse memory is dropped only when the drop repeats", () => {
  const r = root(cases);
  const oldDir = repo("use the token").dir;
  const newDir = repo("forget it").dir;
  const v = compareAgent({ root: r, oldDir, newDir, agent: "reviewer", runner: fakeRunner });
  assert.equal(v.keep, false);
  assert.deepEqual(v.retried, ["c1"]);
});

test("a one-off drop is kept", () => {
  const r = root(cases);
  const oldDir = repo("use the token").dir;
  const newDir = repo("use the token too").dir;
  let calls = 0;
  const flaky = (o) => {
    const res = fakeRunner(o);
    if (o.dir === newDir && ++calls === 1) return { ...res, answer: "use a hex value" }; // fails once
    return res;
  };
  const v = compareAgent({ root: r, oldDir, newDir, agent: "reviewer", runner: flaky });
  assert.equal(v.keep, true);
  assert.match(v.reason, /did not repeat/);
});

test("history keeps turns, duration and tokens, and trend shows them", () => {
  const r = root(cases);
  scoreAgent({ root: r, dir: repo("use the token").dir, agent: "reviewer", runner: fakeRunner, ref: "new" });
  const h = readHistory(r);
  assert.equal(h[0].num_turns, 2);
  assert.equal(h[0].duration_ms, 1500);
  assert.equal(h[0].tokens, 1000);
  const rows = trendRows(h);
  assert.equal(rows[0].pass, "100%");
  assert.equal(rows[0].turns, 2);
  assert.equal(rows[0].seconds, 2);
  assert.equal(rows[0].tokens, 1000);
});

test("the real case files are valid: 6 to 8 cases per agent, unique ids, regexes compile, a source each", () => {
  const real = path.resolve(import.meta.dirname, "..", "..");
  for (const agent of ["planner", "frontend", "backend", "reviewer"]) {
    const list = loadCases(real, agent);
    assert.ok(list.length >= 6 && list.length <= 8, `${agent}: ${list.length} cases`);
    assert.equal(new Set(list.map((c) => c.id)).size, list.length, `${agent}: duplicate id`);
    for (const c of list) {
      assert.ok(c.prompt && c.source, `${agent}/${c.id}: prompt and source are required`);
      assert.ok((c.must ?? []).length > 0, `${agent}/${c.id}: at least one must`);
      for (const re of [...(c.must ?? []), ...(c.must_not ?? [])]) new RegExp(re, "i");
      assert.doesNotMatch(JSON.stringify(c), /[A-Za-z]:\\\\Users|@[\w-]+\.\w+/, `${agent}/${c.id}: personal data`);
    }
  }
});

test("when claude cannot run at all, the verdict is drop, not keep", () => {
  const r = root(cases);
  const dead = () => ({ answer: "", isError: true, cost: 0 });
  const v = compareAgent({ root: r, oldDir: repo("a").dir, newDir: repo("b").dir, agent: "reviewer", runner: dead });
  assert.equal(v.keep, false);
  assert.equal(v.error, true, "run-dream stops on an error: it is not a verdict");
  assert.match(v.reason, /did not run/);
});

test("a run error is not cached and counts as a failure", () => {
  const r = root(cases);
  const res = scoreAgent({ root: r, dir: repo("x").dir, agent: "reviewer", runner: () => ({ answer: "", isError: true, cost: 0 }) });
  assert.equal(res[0].pass, false);
  assert.deepEqual(readHistory(r), []);
});
