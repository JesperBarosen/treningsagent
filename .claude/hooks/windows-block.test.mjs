// When Windows blocks a file, eval lint and pytest are "not run here" and the rest goes on. Every other failure stops.
// The texts are from a real block on 27 December 2026.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { runChecks } from "../skills/open-pr/pr.mjs";
import { neverStarted, readReport } from "../skills/open-pr/windows-block.mjs";

const NORWEGIAN = "En programkontrollpolicy har blokkert denne filen.";
const ENGLISH = "An Application Control policy has blocked this file.";
const died = (words) => ["ImportError: no pq wrapper available.", "Attempts made:", "- couldn't import psycopg 'binary' implementation: DLL load failed while importing pq: " + words, "- couldn't import psycopg 'python' implementation: libpq library not found"];
const E = (lines) => lines.map((l) => "E   " + l).join("\n");
const TRACEBACK = "Traceback (most recent call last):\n  File \"lint.py\", line 30, in <module>\n    import psycopg\n";

const escape = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const cantStart = (file, words = NORWEGIAN) => ({ name: "tests." + file, message: "collection failure", text: "api.py:18: in <module>\n    import psycopg\n" + E(died(words)), kind: "error" });
const oneTest = (name, words = NORWEGIAN) => ({ classname: "tests.test_rerank", name, message: died(words).join("\n"), text: ">   import db\n" + E(died(words)) + "\n\npq.py:108: ImportError", kind: "failure" });
const wrong = (name) => ({ classname: "tests.test_plans", name, message: "assert 1 == 2", text: ">   assert 1 == 2\nE   assert 1 == 2\n\ntest_plans.py:2: AssertionError", kind: "failure" });
const report = (cases, counted = cases.length) => '<?xml version="1.0" encoding="utf-8"?><testsuites name="pytest tests"><testsuite name="pytest" errors="0" failures="' + counted + '" skipped="1" tests="9" time="1.0">'
  + '<testcase classname="tests.test_ok" name="test_ok" time="0.1" /><testcase classname="tests.test_ok" name="test_skip" time="0.1"><skipped type="pytest.skip" message="no database">x</skipped></testcase>'
  + cases.map((c) => '<testcase classname="' + (c.classname ?? "") + '" name="' + c.name + '" time="0.1"><' + c.kind + ' message="' + escape(c.message).replaceAll("\n", "&#10;") + '">' + escape(c.text) + "</" + c.kind + "></testcase>").join("") + "</testsuite></testsuites>";

// A repo where every part changed, and a fake shell: results[<check>] is { status, stdout, stderr, xml }.
function setup(results = {}) {
  const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "windows-block-")), "proj");
  const web = path.join(root, "frontend");
  fs.mkdirSync(path.join(root, "backend"), { recursive: true });
  fs.mkdirSync(path.join(web, "node_modules"), { recursive: true });
  execFileSync("git", ["init", "-q", root]);
  fs.writeFileSync(path.join(root, ".gitignore"), ".qa/\nnode_modules/\n");
  fs.writeFileSync(path.join(web, "package-lock.json"), "{}");
  fs.writeFileSync(path.join(web, "node_modules", ".pr-lock-hash"), crypto.createHash("sha256").update("{}").digest("hex"));
  const t = { root, results, ran: [], said: [], store: path.join(root, ".qa", "passed.json") };
  const spawn = (cmd, args) => {
    const name = !Array.isArray(args) ? cmd.replace(/^npm (run )?/, "") : args.includes("evals.lint") ? "eval lint" : args.includes("pytest") ? "pytest" : "script tests";
    t.ran.push(name);
    const r = t.results[name] ?? { status: 0, stdout: "5 passed in 1.0s" };
    const xml = Array.isArray(args) && args.find((a) => a.startsWith("--junitxml="));
    if (xml && r.xml) fs.writeFileSync(xml.slice(11), r.xml);
    return { stdout: "", stderr: "", ...r };
  };
  const f = { checks: { backend: { cwd: path.join(root, "backend"), python: "python" }, frontend: { cwd: web }, scripts: { cwd: root } } };
  t.run = (opts) => runChecks(f, path.join(root, ".qa", "feat-a"), (l) => t.said.push(l), { spawn, ...opts });
  t.passed = () => (fs.existsSync(t.store) ? Object.keys(JSON.parse(fs.readFileSync(t.store, "utf8"))).map((k) => k.replace(/^\S+ /, "")) : []);
  return t;
}
const LINT = { status: 1, stderr: TRACEBACK + died(NORWEGIAN).join("\n") + "\n" };
const PYTEST = { status: 1, stdout: "2 failed, 719 passed, 1 error in 9.0s", xml: report([cantStart("test_api"), oneTest("test_sweep"), oneTest("test_retry")]) };
const REST = ["typecheck", "lint", "test", "build", "script tests"];

test("blocked: the rest runs, the PR lists what did not run, and nothing is saved as passed", () => {
  const t = setup({ "eval lint": LINT, pytest: PYTEST });
  const r = t.run();
  assert.equal(r.ok, true, r.output);
  assert.deepEqual(t.ran, ["eval lint", "pytest", ...REST], "typecheck, lint, npm test and next build run after the block");
  assert.deepEqual(r.notRun, ["eval lint", "pytest"]);
  assert.match(r.text, /- eval lint: \*\*not run here\*\*, because Windows blocked a file\. On GitHub: the job backend\./);
  assert.match(r.text, /- pytest: 719 passed here\. \*\*Not run here\*\*, because Windows blocked a file: 1 test file and 2 single tests\. On GitHub: the jobs backend and database\./);
  assert.ok(r.text.includes("tests/test_api.py, tests/test_rerank.py::test_sweep, tests/test_rerank.py::test_retry"));
  assert.deepEqual(t.passed(), ["typecheck", "lint", "npm test", "build", "script tests"]);
  t.run();
  assert.deepEqual(t.ran.slice(7), ["eval lint", "pytest"], "only the blocked ones run again");
  t.results = {};
  t.run();
  assert.deepEqual(t.passed().slice(-2), ["eval lint", "pytest"], "saved when they really pass");
});

test("a real failure stops, as before", () => {
  const t = setup({ pytest: { status: 1, stdout: "1 failed", xml: report([wrong("test_sum")]) } });
  const r = t.run();
  assert.deepEqual([r.ok, r.failed, t.ran.length], [false, "pytest", 2]);
  const lint = setup({ "eval lint": { status: 1, stdout: "case x: no criteria\n" } }).run();
  assert.deepEqual([lint.ok, lint.failed], [false, "eval lint"]);
});

test("both at once: the real failure stops and is named", () => {
  const t = setup({ "eval lint": LINT, pytest: { ...PYTEST, xml: report([cantStart("test_api"), wrong("test_sum"), oneTest("test_sweep")]) } });
  const r = t.run();
  assert.deepEqual([r.ok, r.failed], [false, "pytest"]);
  assert.match(r.output, /failed for another reason:\ntests\/test_plans\.py::test_sum\n/);
  assert.deepEqual(t.ran, ["eval lint", "pytest"]);
  assert.deepEqual(t.passed(), []);
  const lint = setup({ "eval lint": { ...LINT, stdout: "case x: no criteria\n" } }).run();
  assert.deepEqual([lint.ok, lint.failed], [false, "eval lint"], "it said something before the block");
});

test("a block in any other check is a failure", () => {
  for (const name of REST) {
    const r = setup({ [name]: { status: 1, stderr: TRACEBACK + "ImportError: " + ENGLISH } }).run();
    assert.equal(r.ok, false, name);
  }
});

test("what can't be read counts as a real failure", () => {
  const cases = [cantStart("test_api")];
  const bad = { "no report": { ...PYTEST, xml: undefined }, "a failure is missing in it": { ...PYTEST, xml: report(cases, 2) }, "cut off": { ...PYTEST, xml: report(cases).slice(0, -80) }, "pytest was stopped": { ...PYTEST, status: 2 }, "it crashed": { ...PYTEST, status: null } };
  for (const [why, pytest] of Object.entries(bad)) assert.equal(setup({ pytest }).run().ok, false, why);
  const t = setup({ pytest: PYTEST });
  t.run();
  t.results = { pytest: { ...PYTEST, xml: undefined } };
  assert.equal(t.run().ok, false, "the report of the run before does not count");
});

test("only the exception that ended the test counts, in both languages", () => {
  assert.deepEqual(readReport(report([cantStart("test_a", ENGLISH), oneTest("test_b", ENGLISH)])), { real: [], files: ["tests/test_a.py"], tests: ["tests/test_rerank.py::test_b"] });
  const missing = { ...cantStart("test_a"), text: E(["ModuleNotFoundError: No module named 'psycopg'"]) };
  const quoted = { ...wrong("test_text"), text: E(["AssertionError: assert '" + ENGLISH + "' == ''"]) };
  const after = { ...wrong("test_after"), text: E(died(ENGLISH)) + "\n\nDuring handling of the above exception, another exception occurred:\n" + E(["assert 1 == 2"]) };
  assert.deepEqual(readReport(report([missing, quoted, after])).real, ["tests/test_a.py", "tests/test_plans.py::test_text", "tests/test_plans.py::test_after"]);
  assert.equal(neverStarted(TRACEBACK + "ImportError: DLL load failed: " + ENGLISH), true);
  assert.equal(neverStarted(TRACEBACK + "ImportError: " + ENGLISH + "\n\nDuring handling of the above exception, another exception occurred:\n\n" + TRACEBACK + "KeyError: 'x'"), false);
  assert.equal(neverStarted(TRACEBACK + "ImportError: DLL load failed: The specified module could not be found."), false);
});
