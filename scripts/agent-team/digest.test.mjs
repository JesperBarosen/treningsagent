// Run: node --test scripts/agent-team/
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildDigest, digestSession, parseLines, renderSession } from "./digest.mjs";

// All text below is made up for the test.
const user = (text, extra = {}) => ({ type: "user", timestamp: "2026-12-02T10:00:00Z", gitBranch: "feat/x", message: { content: text }, ...extra });
const assistant = (content) => ({ type: "assistant", timestamp: "2026-12-02T10:01:00Z", message: { content } });
const toolResult = (id, content, is_error = false) => ({ type: "user", timestamp: "2026-12-02T10:02:00Z", message: { content: [{ type: "tool_result", tool_use_id: id, content, is_error }] } });

const session = [
  { type: "ai-title", aiTitle: "Fix the card radius" },
  user("Make the card radius smaller please"),
  assistant([{ type: "thinking", thinking: "secret thoughts" }, { type: "tool_use", id: "t1", name: "Agent", input: { subagent_type: "reviewer", description: "review the diff" } }]),
  toolResult("t1", "HUGE TOOL OUTPUT ".repeat(50)),
  assistant([{ type: "text", text: "Done: radius is now 12 px." }]),
  user("no, use the token instead"),
  assistant([{ type: "tool_use", id: "t2", name: "Edit", input: {} }]),
  toolResult("t2", "Blocked: Edit on package-lock.json. CLAUDE.md says no.", true),
  assistant([{ type: "text", text: "Used the token." }]),
  { type: "pr-link", prNumber: 217 },
  { type: "cost-state", totalCostUSD: 1.5 },
  { type: "mystery-future-type", x: 1 },
];

test("keeps prompts, conclusions, blocks, corrections and agent calls; drops tool output and thinking", () => {
  const s = digestSession(session, "abc");
  const text = renderSession(s);
  assert.match(text, /Fix the card radius/);
  assert.match(text, /USER: Make the card radius smaller/);
  assert.match(text, /USER \[correction\?\]: no, use the token/);
  assert.match(text, /AGENT CALL reviewer/);
  assert.match(text, /BLOCKED \(Edit\)/);
  assert.match(text, /ASSISTANT: Done: radius is now 12 px\./);
  assert.match(text, /#217/);
  assert.match(text, /cost \$1\.50/);
  assert.doesNotMatch(text, /HUGE TOOL OUTPUT/);
  assert.doesNotMatch(text, /secret thoughts/);
  assert.equal(s.agentCalls.reviewer, 1);
});

test("system reminders are removed from prompts", () => {
  const s = digestSession([user("<system-reminder>internal</system-reminder>Please fix it"), assistant([{ type: "text", text: "ok" }])]);
  assert.match(renderSession(s), /USER: Please fix it/);
  assert.doesNotMatch(renderSession(s), /internal/);
});

test("a long wrapper with tags inside it is removed as a whole", () => {
  const s = digestSession([user(`<task-notification>\n<task-id>t1</task-id>\n<result>${"long result ".repeat(60)}</result>\n<status>completed</status>\n</task-notification>Please fix it`), assistant([{ type: "text", text: "ok" }])]);
  assert.match(renderSession(s), /USER: Please fix it/);
  assert.doesNotMatch(renderSession(s), /t1|completed/);
});

test("dreamer and eval sessions are skipped", () => {
  assert.equal(digestSession([user("[agent-eval] what is the radius?"), assistant([{ type: "text", text: "x" }])]), null);
  assert.equal(digestSession([user("/dream"), assistant([{ type: "text", text: "x" }])]), null);
  assert.equal(digestSession([user("<command-message>dream</command-message>\n<command-name>/dream</command-name>"), assistant([{ type: "text", text: "x" }])]), null);
});

test("broken lines do not stop the parser", () => {
  assert.equal(parseLines('{"type":"user"}\nnot json\n\n{"type":"x"}').length, 2);
});

test("buildDigest: newest first, budget, processed ids, prefix filter", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "digest-test-"));
  const proj = path.join(dir, "C--x-treningsagent-wt");
  const other = path.join(dir, "C--other-project");
  fs.mkdirSync(proj);
  fs.mkdirSync(other);
  const write = (folder, id, secs, entries) => {
    const f = path.join(folder, `${id}.jsonl`);
    fs.writeFileSync(f, entries.map((e) => JSON.stringify(e)).join("\n"));
    fs.utimesSync(f, secs, secs);
  };
  const small = (t) => [user(t), assistant([{ type: "text", text: "done " + t }])];
  write(proj, "old", 1_700_000_000, small("old task"));
  write(proj, "mid", 1_750_000_000, small("mid task"));
  write(proj, "new", 1_790_000_000, small("new task"));
  write(other, "elsewhere", 1_790_000_000, small("other project"));

  const all = buildDigest({ projectsDir: dir, prefix: "C--x-treningsagent", budget: 100000 });
  assert.deepEqual(all.included.map((i) => i.id), ["new", "mid", "old"]);

  const capped = buildDigest({ projectsDir: dir, prefix: "C--x-treningsagent", budget: 1 });
  assert.deepEqual(capped.included.map((i) => i.id), ["new"]); // always at least the newest
  assert.equal(capped.left, 2);

  const skip = buildDigest({ projectsDir: dir, prefix: "C--x-treningsagent", budget: 100000, processed: new Set(["new"]) });
  assert.deepEqual(skip.included.map((i) => i.id), ["mid", "old"]);

  const since = buildDigest({ projectsDir: dir, prefix: "C--x-treningsagent", budget: 100000, since: "2025-06-01" });
  assert.deepEqual(since.included.map((i) => i.id), ["new", "mid"]); // old is before the date
});

test('/open-pr turns are reduced to their PR numbers; blocks and corrections stay', () => {
  const s = digestSession([
    user('Fix the sticky bar in the session sheet'),
    assistant([{ type: 'text', text: 'Fixed: scroll padding added.' }]),
    user('<command-message>open-pr</command-message>\n<command-name>/open-pr</command-name>'),
    assistant([{ type: 'text', text: 'Proposal: labels type: fix, area: frontend. Milestone MVP. OK?' }, { type: 'tool_use', id: 'g1', name: 'Bash', input: {} }]),
    toolResult('g1', 'fatal: some long gh error output', true),
    user('ok'),
    assistant([{ type: 'tool_use', id: 'g2', name: 'Bash', input: {} }]),
    toolResult('g2', 'https://github.com/o/r/pull/241'),
    assistant([{ type: 'tool_use', id: 'g3', name: 'Edit', input: {} }]),
    toolResult('g3', 'Blocked: git push to main. CLAUDE.md says no.', true),
    user('no, use the milestone Research instead'),
    assistant([{ type: 'text', text: 'Created https://github.com/o/r/pull/241 with milestone Research.' }]),
    { type: 'pr-link', prNumber: 241 },
    user('Now look at the next bug: the chat input jumps when the keyboard opens on the phone, and the send button moves below the fold. Please find the cause and fix it, with a test that fails before the change.'),
    assistant([{ type: 'text', text: 'Found it: the input used 100vh.' }]),
  ], 'pr1');
  const text = renderSession(s);
  assert.match(text, /ASSISTANT: Fixed: scroll padding added\./);
  assert.match(text, /OPEN-PR: 1 run\(s\), reduced to PR numbers: #241/);
  assert.match(text, /BLOCKED \(Edit\)/);
  assert.match(text, /USER \[correction\?\]: no, use the milestone/);
  assert.match(text, /USER: Now look at the next bug/, 'a long new prompt ends the /open-pr turn');
  assert.match(text, /ASSISTANT: Found it/);
  assert.doesNotMatch(text, /Proposal: labels/);
  assert.doesNotMatch(text, /gh error output/);
  assert.doesNotMatch(text, /USER: ok/);
});

test('a session that is only /open-pr keeps one line', () => {
  const s = digestSession([user('/open-pr'), assistant([{ type: 'text', text: 'Proposal text that is long.' }]), { type: 'pr-link', prNumber: 238 }], 'pr2');
  assert.deepEqual(s.events, ['OPEN-PR: 1 run(s), reduced to PR numbers: #238']);
});
