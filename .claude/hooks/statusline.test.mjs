// Tests ../statusline.mjs. Run: node --test ".claude/hooks/**/*.test.mjs"
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const script = path.join(import.meta.dirname, "..", "statusline.mjs");

function run(text) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "status-test-"));
  const file = path.join(dir, "in.json");
  fs.writeFileSync(file, text);
  const r = spawnSync("node", [script, file], { encoding: "utf8", env: { ...process.env, AGENT_INBOX_DIR: dir } });
  const usage = path.join(dir, "usage.json");
  return { ...r, usage: fs.existsSync(usage) ? JSON.parse(fs.readFileSync(usage, "utf8")) : null };
}

test("saves the weekly usage with a time, and prints it", () => {
  const r = run(JSON.stringify({ model: { display_name: "Opus" }, rate_limits: { seven_day: { used_percentage: 41.6 } } }));
  assert.equal(r.status, 0);
  assert.equal(r.usage.seven_day_used_percentage, 41.6);
  assert.ok(!Number.isNaN(Date.parse(r.usage.at)));
  assert.match(r.stdout, /Opus .* week 42%/);
});

test("saves nothing without a number, and does not fail on bad input", () => {
  for (const text of ["{}", "not json"]) {
    const r = run(text);
    assert.equal(r.status, 0, text);
    assert.equal(r.usage, null, text);
  }
});
