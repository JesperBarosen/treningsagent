import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { tick } from "./clock.mjs";

const HOOK = path.join(import.meta.dirname, "clock.mjs");
const MIN = 60 * 1000;

// Runs the real hook as Claude Code does, with a made-up start time in its state file.
function run({ startMin = 42, usage, raw, agent, env = {}, args = [], stdin } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clock-"));
  const start = Date.now() - startMin * MIN;
  if (startMin !== null) fs.writeFileSync(path.join(dir, `s1-${agent ?? "main"}.json`), JSON.stringify({ start, last: start }));
  const file = path.join(dir, "usage.json");
  if (usage !== undefined) fs.writeFileSync(file, raw ? usage : JSON.stringify(usage));
  const input = stdin ?? JSON.stringify({ session_id: "s1", hook_event_name: "PostToolBatch", tool_calls: [], ...(agent ? { agent_id: agent } : {}) });
  const r = spawnSync("node", [HOOK, "--usage", file, "--stop", "89", ...args], { input, encoding: "utf8", env: { ...process.env, CLOCK_LIMIT_MIN: "", CLOCK_DIR: dir, ...env } });
  const line = r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : null;
  return { status: r.status, stderr: r.stderr, line, dir };
}
const fresh = (pct = 31) => ({ at: new Date().toISOString(), seven_day_used_percentage: pct });

test("the line appears with a made-up start time, and only once in the interval", () => {
  const r = run({ usage: fresh() });
  assert.equal(r.line, "elapsed 42 min · week 31 %, stop at 89 %");
  assert.equal(run({ startMin: 9, usage: fresh() }).line, null);
  assert.equal(run({ startMin: 125, usage: fresh() }).line, "elapsed 2 h 5 min · week 31 %, stop at 89 %");
});

test("a missing, old, broken or odd usage.json never blocks a tool call", () => {
  const old = { at: new Date(Date.now() - 180 * MIN).toISOString(), seven_day_used_percentage: 31 };
  for (const [usage, raw, line] of [
    [undefined, false, "elapsed 42 min"],
    [old, false, "elapsed 42 min · week 31 % (3 h 0 min old), stop at 89 %"],
    ["{ half a fi", true, "elapsed 42 min"],
    [{ at: null, seven_day_used_percentage: "31" }, false, "elapsed 42 min"],
    [{ seven_day_used_percentage: 31 }, false, "elapsed 42 min · week 31 % (age unknown), stop at 89 %"],
  ]) {
    const r = run({ usage, raw });
    assert.deepEqual([r.status, r.stderr, r.line], [0, "", line]);
  }
});

test("no input, broken input or a folder it cannot write: exit 0 and no output", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "clock-")), "a-file");
  fs.writeFileSync(file, "");
  for (const r of [run({ stdin: "" }), run({ stdin: "{ no" }), run({ env: { CLOCK_DIR: file } })]) {
    assert.deepEqual([r.status, r.stderr, r.line], [0, "", null]);
  }
});

test("a subagent has its own clock, and a run with a time limit shows it", () => {
  assert.equal(run({ agent: "a1", startMin: 12, env: { CLOCK_LIMIT_MIN: "45" } }).line, "elapsed 12 min of 45");
  const r = run({ agent: "a1", startMin: null });
  assert.equal(r.line, null, "the first call starts the clock");
  assert.deepEqual(fs.readdirSync(r.dir).filter((f) => f.startsWith("s1-")), ["s1-a1.json"]);
});

test("the clock starts at the prompt that begins the work, not at a message during it", () => {
  const at = (event, state, now, prompt = "go") => tick({ input: { hook_event_name: event, prompt }, state, now: now * MIN }).state;
  let s = at("UserPromptSubmit", null, 0);
  s = at("UserPromptSubmit", s, 20, "one more thing");
  assert.equal(s.start, 0, "a message while Claude works");
  s = at("Stop", s, 30);
  s = at("UserPromptSubmit", s, 40, "<task-notification>\n<task-id>x</task-id>");
  assert.equal(s.start, 0, "a background task that reports back");
  s = at("UserPromptSubmit", at("Stop", s, 50), 60, "next task");
  assert.equal(s.start, 60 * MIN);
  s = at("UserPromptSubmit", s, 600, "after an interrupted turn, which sends no Stop");
  assert.equal(s.start, 600 * MIN);
});

test("the hook holds no path of this project", () => {
  assert.doesNotMatch(fs.readFileSync(HOOK, "utf8"), /treningsagent|agent-inbox/i);
});
