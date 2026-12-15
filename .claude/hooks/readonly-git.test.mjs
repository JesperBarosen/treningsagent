// Run: node --test .claude/hooks/
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const hook = path.join(import.meta.dirname, "readonly-git.mjs");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ro-test-"));

function exitCode(command, tool_name = "Bash") {
  const file = path.join(tmp, `in-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(file, JSON.stringify({ tool_name, tool_input: { command } }));
  return spawnSync("node", [hook, file], { encoding: "utf8" }).status;
}

const allowed = [
  "git diff main -- frontend/",
  "git log --oneline -5",
  "git show HEAD",
  "git -C /x/y diff",
  'node scripts/agent-team/inbox.mjs add --agent reviewer --type mistake --evidence "a.ts:3" --text "x y"',
  "node scripts/agent-team/inbox.mjs used --agent reviewer --note r-1 --helped",
];
const blocked = [
  "git commit -m x",
  "git push",
  "git diff > out.txt",
  "git diff | cat",
  "git diff; rm -rf x",
  "git diff --output=x",
  "git -c core.pager=sh diff",
  "git diff $(whoami)",
  "ls",
  "node other.mjs",
  "node scripts/agent-team/inbox.mjs list",
  "node scripts/agent-team/inbox.mjs add --text x && rm y",
  "node scripts/agent-team/run-dream.mjs",
];

for (const c of allowed) test(`allows: ${c}`, () => assert.equal(exitCode(c), 0));
for (const c of blocked) test(`blocks: ${c}`, () => assert.equal(exitCode(c), 2));
test("ignores other tools", () => assert.equal(exitCode("rm -rf x", "Read"), 0));
