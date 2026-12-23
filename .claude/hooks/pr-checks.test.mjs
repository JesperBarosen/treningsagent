// "pr.mjs checks" runs a check once per state of the files, whoever asks.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { runChecks } from "../skills/open-pr/pr.mjs";
import { facts } from "../skills/open-pr/pr-facts.mjs";

function repo() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pr-checks-"));
  const root = path.join(tmp, "proj");
  const count = path.join(tmp, "runs.txt");
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  const git = (...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  fs.mkdirSync(root);
  git("init", "-q", "-b", "main");
  put(".gitignore", ".qa/\n");
  put(".claude/hooks/a.test.mjs", `import fs from "node:fs"; import test from "node:test";\ntest("a", () => { fs.appendFileSync(${JSON.stringify(count)}, "x"); if (fs.existsSync("broken")) throw new Error("broken"); });\n`);
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  git("switch", "-q", "-c", "feat/a");
  // A child of `node --test` reports to its parent and prints no counts, unless this is unset.
  delete process.env.NODE_TEST_CONTEXT;
  const run = (branch = "feat-a", opts) => runChecks(facts({ cwd: root, onto: "main" }), path.join(root, ".qa", branch), () => {}, opts);
  return { put, git, run, root, runs: () => (fs.existsSync(count) ? fs.readFileSync(count, "utf8").length : 0) };
}

test("a check that passed on the same files is not run again: after a commit, on another branch", () => {
  const r = repo();
  r.put("scripts/x.mjs", "1\n");
  const first = r.run();
  assert.equal(first.ok, true, first.output);
  assert.equal(r.runs(), 1);
  r.git("add", "-A");
  r.git("commit", "-q", "-m", "x");
  assert.equal(r.run().text, first.text, "committed: the same files");
  r.git("switch", "-q", "-c", "feat/b");
  r.put("docs/sessions/okt-9.md", "the session's record\n");
  r.run("feat-b");
  assert.equal(r.runs(), 1, "the open okt file is not code");
  r.run("feat-b", { again: true });
  assert.equal(r.runs(), 2);
});

test("a check that fails now loses its old pass on the same files", () => {
  const r = repo();
  r.put("scripts/x.mjs", "1\n");
  r.put(".gitignore", ".qa/\nbroken\n");
  assert.equal(r.run().ok, true);
  r.put("broken", "ignored by git, so the files count as the same");
  assert.equal(r.run("feat-a", { again: true }).ok, false);
  assert.equal(r.run().ok, false, "not skipped as passed");
});

test("any change runs the check again, and a failure is never remembered as a pass", () => {
  const r = repo();
  r.put("scripts/x.mjs", "1\n");
  r.run();
  r.put("scripts/x.mjs", "2\n");
  r.run();
  assert.equal(r.runs(), 2, "an edit that is not committed");
  r.put("broken", "");
  assert.equal(r.run().ok, false);
  assert.equal(r.run().ok, false);
  assert.equal(r.runs(), 4);
  fs.rmSync(path.join(r.root, "broken"));
  assert.equal(r.run().ok, true);
  assert.equal(r.runs(), 4, "back to files that passed");
});
