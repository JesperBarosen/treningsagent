// Run: node --test ".claude/hooks/**/*.test.mjs"
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const hook = path.join(import.meta.dirname, "evidence-guard.mjs");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "evidence-test-"));

function exitCode(file_path, tool_name = "Write") {
  const file = path.join(tmp, `in-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(file, JSON.stringify({ tool_name, cwd: tmp, tool_input: { file_path } }));
  return spawnSync("node", [hook, file], { encoding: "utf8" }).status;
}

test("writes inside a .qa folder pass", () => {
  for (const f of [path.join(tmp, "frontend", ".qa", "feat-x", "qa.md"), "frontend/.qa/feat-x/flow.qa.ts"]) {
    assert.equal(exitCode(f), 0, f);
  }
});

test("writes anywhere else are blocked", () => {
  for (const f of ["frontend/app/page.tsx", "frontend/.qa/../app/page.tsx", "notes.qa", ".qa", ""]) {
    assert.equal(exitCode(f), 2, f);
  }
});

test("edits are blocked even inside .qa", () => {
  assert.equal(exitCode("frontend/.qa/x/qa.md", "Edit"), 2);
});

test("other tools are not its business", () => {
  assert.equal(exitCode("frontend/app/page.tsx", "Read"), 0);
});
