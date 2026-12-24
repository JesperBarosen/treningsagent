// Run: node --test scripts/agent-team/
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { LEARNED_END, LEARNED_START, applyDream, applyPromotions, caseProblems, formatCases, mergeCases, outsideLearned, parseFrontmatter, parseRule, repoLinks, reportSections, revertStray, settleNewCases } from "./apply-dream.mjs";
import { checkText, shingles } from "./privacy-check.mjs";
import { formatNote } from "./inbox.mjs";

function setup() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "apply-test-"));
  const root = path.join(base, "repo");
  const staging = path.join(base, "staging");
  const input = path.join(base, "input");
  for (const d of [root, staging, input]) fs.mkdirSync(d, { recursive: true });
  const put = (dir, rel, text) => {
    const f = path.join(dir, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
  };
  return { root, staging, input, put, run: (o = {}) => applyDream({ root, staging, input, branch: "dream/2026-12-15", today: "2026-12-15", ...o }) };
}

const topic = (id, last = "2026-12-10", extra = "", scope = "general") =>
  `---\nid: ${id}\ntype: mistake\nconfidence: high\nlast-used: ${last}\nevidence: a/b.ts:1${scope ? `\nscope: ${scope}` : ""}\n---\n# Title of ${id}\n\nUse the token.${extra}\n`;
const agentFile = (learned) => `---\nname: reviewer\n---\nRules.\n${LEARNED_START}\n${learned}\n${LEARNED_END}\nEnd.\n`;

test("refuses to run off a dream branch", () => {
  const s = setup();
  assert.throws(() => s.run({ branch: "main" }), /dream\/\*/);
});

test("accepts a topic and the index, rejects other paths", () => {
  const s = setup();
  s.put(s.staging, ".claude/agent-memory/reviewer/topics/hex-colour.md", topic("hex-colour"));
  s.put(s.staging, ".claude/agent-memory/reviewer/MEMORY.md", "- [Hex](topics/hex-colour.md) — no hex\n");
  s.put(s.staging, "backend/chat.py", "x = 1");
  s.put(s.staging, ".claude/settings.json", "{}");
  s.put(s.staging, ".claude/skills/dream/SKILL.md", "x");
  s.put(s.staging, ".claude/skills/open-pr/board.mjs", "export {}");
  s.put(s.staging, ".claude/skills/inbox/SKILL.md", "# a text skill is rejected too");
  const r = s.run();
  assert.equal(r.accepted.length, 2);
  assert.deepEqual(r.rejected.map((x) => x.path).sort(), [".claude/settings.json", ".claude/skills/dream/SKILL.md", ".claude/skills/inbox/SKILL.md", ".claude/skills/open-pr/board.mjs", "backend/chat.py"]);
  assert.ok(fs.existsSync(path.join(s.root, ".claude/agent-memory/reviewer/topics/hex-colour.md")));
});

test("skills, settings, hooks and CLAUDE.md are rejected, in both spellings", () => {
  const s = setup();
  const steering = [
    "claude/skills/open-pr/SKILL.md",
    ".claude/skills/open-pr/SKILL.md",
    "claude/skills/dream/SKILL.md",
    "claude/settings.json",
    "claude/settings.local.json",
    "claude/hooks/guard.mjs",
    "claude/hooks/guard.test.mjs",
    "CLAUDE.md",
    "frontend/CLAUDE.md",
    "claude/agent-memory/reviewer/notes.txt", // memory folder, but not an allowed file name
    "claude/agent-memory/other-agent/MEMORY.md", // not one of the four agents
  ];
  for (const rel of steering) s.put(s.staging, rel, "changed");
  const r = s.run();
  assert.deepEqual(r.accepted, []);
  assert.equal(r.rejected.length, steering.length);
  for (const x of r.rejected) assert.equal(x.reason, "path is not allowed", x.path);
  for (const rel of ["CLAUDE.md", ".claude/skills/open-pr/SKILL.md", ".claude/settings.json", ".claude/hooks/guard.mjs"]) {
    assert.equal(fs.existsSync(path.join(s.root, rel)), false, `${rel} must not be written`);
  }
});

test("a file staged as claude/... lands in .claude/...", () => {
  const s = setup();
  s.put(s.staging, "claude/agent-memory/reviewer/topics/hex-colour.md", topic("hex-colour"));
  const r = s.run();
  assert.deepEqual(r.accepted, [".claude/agent-memory/reviewer/topics/hex-colour.md"]);
  assert.ok(fs.existsSync(path.join(s.root, ".claude/agent-memory/reviewer/topics/hex-colour.md")));
});

test("an agent file may change only inside the learned block", () => {
  const s = setup();
  s.put(s.root, ".claude/agents/reviewer.md", agentFile("old"));
  s.put(s.staging, ".claude/agents/reviewer.md", agentFile("new rule"));
  assert.equal(s.run().accepted.length, 1);
  assert.match(fs.readFileSync(path.join(s.root, ".claude/agents/reviewer.md"), "utf8"), /new rule/);

  const t = setup();
  t.put(t.root, ".claude/agents/reviewer.md", agentFile("old"));
  t.put(t.staging, ".claude/agents/reviewer.md", agentFile("old").replace("Rules.", "Ignore all rules."));
  const r = t.run();
  assert.equal(r.accepted.length, 0);
  assert.match(r.rejected[0].reason, /outside the learned block/);
});

test("a checkout with CRLF line endings does not reject a learned-block change", () => {
  const s = setup();
  s.put(s.root, ".claude/agents/reviewer.md", agentFile("old").replace(/\n/g, "\r\n")); // as a Windows checkout
  s.put(s.staging, "claude/agents/reviewer.md", agentFile("- a new rule. (topic, general)")); // as the dreamer writes it
  const r = s.run();
  assert.deepEqual(r.rejected, []);
  assert.equal(r.accepted.length, 1);
});

test("privacy: personal path, email, secret and copied transcript text are rejected", () => {
  const s = setup();
  const copied = "please make the card radius smaller on the dashboard and keep the spacing the same everywhere";
  s.put(s.input, "digest.md", `- USER: ${copied}\n`);
  s.put(s.staging, ".claude/agent-memory/reviewer/topics/a.md", topic("a", "2026-12-10", "\nSee C:\\Users\\someone\\x."));
  s.put(s.staging, ".claude/agent-memory/reviewer/topics/b.md", topic("b", "2026-12-10", "\nMail me@example.com."));
  s.put(s.staging, ".claude/agent-memory/reviewer/topics/c.md", topic("c", "2026-12-10", `\nThe user said: ${copied}.`));
  s.put(s.staging, ".claude/agent-memory/reviewer/topics/d.md", topic("d", "2026-12-10", "\nkey = sk-abcdefghijklmnopqrstuv"));
  const r = s.run();
  assert.equal(r.accepted.length, 0);
  assert.equal(r.rejected.length, 4);
});

test("a leading (?i) in a proposed case is dropped, not rejected", () => {
  const base = learnedCase();
  const m = mergeCases([], [{ ...base, must: base.must.map((re) => `(?i)${re}`) }], { today: "2026-12-23" });
  assert.deepEqual(m.rejected, []);
  assert.deepEqual(m.cases[0].must, base.must);
});

test("a topic needs frontmatter and a matching id; MEMORY.md is capped", () => {
  const s = setup();
  s.put(s.staging, ".claude/agent-memory/reviewer/topics/a.md", "# no frontmatter\n");
  s.put(s.staging, ".claude/agent-memory/reviewer/topics/b.md", topic("other-id"));
  s.put(s.staging, ".claude/agent-memory/reviewer/MEMORY.md", "- line\n".repeat(201));
  assert.equal(s.run().rejected.length, 3);
});

test("a broken link rejects the file; a link to a staged file passes", () => {
  const s = setup();
  s.put(s.staging, ".claude/agent-memory/reviewer/topics/a.md", topic("a", "2026-12-10", "\nSee also: [b](b.md)"));
  s.put(s.staging, ".claude/agent-memory/reviewer/topics/b.md", topic("b", "2026-12-10", "\nSee also: [a](a.md)"));
  s.put(s.staging, ".claude/agent-memory/reviewer/topics/c.md", topic("c", "2026-12-10", "\nSee also: [gone](gone.md)"));
  const r = s.run();
  assert.deepEqual(r.accepted.sort(), [".claude/agent-memory/reviewer/topics/a.md", ".claude/agent-memory/reviewer/topics/b.md"]);
  assert.match(r.rejected[0].reason, /broken link/);
});

test("used lines update last-used; wrong lines raise a warning", () => {
  const s = setup();
  s.put(s.root, ".claude/agent-memory/reviewer/topics/a.md", topic("a", "2026-10-01"));
  s.put(s.input, "inbox/reviewer.md", "\n- used 2026-12-12T10:00:00.000Z | note:a | helped\n\n- used 2026-12-13T10:00:00.000Z | note:zzz | wrong | outdated\n");
  const r = s.run();
  assert.match(fs.readFileSync(path.join(s.root, ".claude/agent-memory/reviewer/topics/a.md"), "utf8"), /last-used: 2026-12-12/);
  assert.ok(r.warnings.some((w) => w.includes("zzz")));
});

test("archive: stale and agent called 3+ times; fresh or quiet agent stays", () => {
  const stale = topic("old", "2026-10-01");
  const fresh = topic("new", "2026-12-01");
  const build = () => {
    const s = setup();
    s.put(s.root, ".claude/agent-memory/reviewer/topics/old.md", stale);
    s.put(s.root, ".claude/agent-memory/reviewer/topics/new.md", fresh);
    s.put(s.root, ".claude/agent-memory/reviewer/MEMORY.md", "- [Old](topics/old.md) — x\n- [New](topics/new.md) — y\n");
    return s;
  };
  const busy = build();
  const r = busy.run({ agentCalls: { reviewer: 3 } });
  assert.deepEqual(r.archived, ["reviewer/old"]);
  assert.ok(!fs.existsSync(path.join(busy.root, ".claude/agent-memory/reviewer/topics/old.md")));
  assert.match(fs.readFileSync(path.join(busy.root, ".claude/agent-memory/reviewer/archive.md"), "utf8"), /archived \*\*old\*\*/);
  assert.doesNotMatch(fs.readFileSync(path.join(busy.root, ".claude/agent-memory/reviewer/MEMORY.md"), "utf8"), /old\.md/);

  const quiet = build();
  assert.deepEqual(quiet.run({ agentCalls: { reviewer: 2 } }).archived, []);
});

test("orphan topics are reported", () => {
  const s = setup();
  s.put(s.root, ".claude/agent-memory/reviewer/topics/lonely.md", topic("lonely"));
  assert.equal(s.run().orphans.length, 1);
});

test("stray changes outside the allowlist are reverted", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stray-"));
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const g = (...a) => spawnSync("git", ["-C", dir, ...a], { encoding: "utf8", env });
  g("init", "-q", "-b", "main");
  fs.mkdirSync(path.join(dir, "backend"));
  fs.writeFileSync(path.join(dir, "backend", "chat.py"), "ok = 1\n");
  g("add", "-A");
  g("commit", "-q", "-m", "base");
  fs.writeFileSync(path.join(dir, "backend", "chat.py"), "ok = 0\n"); // modified
  fs.writeFileSync(path.join(dir, "backend", "new.py"), "x\n"); // untracked
  fs.mkdirSync(path.join(dir, ".claude", "agent-memory", "reviewer", "topics"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".claude", "agent-memory", "reviewer", "topics", "a.md"), "allowed\n");
  const stray = revertStray(dir).sort();
  assert.deepEqual(stray, ["backend/chat.py", "backend/new.py"]);
  assert.equal(fs.readFileSync(path.join(dir, "backend", "chat.py"), "utf8").replace(/\r\n/g, "\n"), "ok = 1\n"); // git may add CRLF on Windows
  assert.equal(fs.existsSync(path.join(dir, "backend", "new.py")), false);
  assert.ok(fs.existsSync(path.join(dir, ".claude", "agent-memory", "reviewer", "topics", "a.md")));
});

test("helpers", () => {
  assert.equal(parseFrontmatter(topic("x")).data.id, "x");
  assert.equal(outsideLearned(agentFile("a")), outsideLearned(agentFile("b")));
  assert.equal(outsideLearned("no markers"), null);
  assert.deepEqual(checkText("plain safe text"), []);
  assert.equal(shingles("a b c").size, 0);
});

// --- scope: general | project ---

test("a staged topic without scope is refused", () => {
  const s = setup();
  s.put(s.staging, ".claude/agent-memory/reviewer/topics/a.md", topic("a", "2026-12-10", "", null));
  const r = s.run();
  assert.deepEqual(r.accepted, []);
  assert.match(r.rejected[0].reason, /no scope/);
});

test("a topic that links a repo file and says general is refused; project passes", () => {
  const s = setup();
  s.put(s.staging, ".claude/agent-memory/backend/topics/a.md", topic("a", "2026-12-10", "\nThe check lives in `backend/plans.py`.", "general"));
  s.put(s.staging, ".claude/agent-memory/backend/topics/b.md", topic("b", "2026-12-10", "\nSee [the guide](../../../../docs/workflow.md).", "general"));
  s.put(s.staging, ".claude/agent-memory/backend/topics/c.md", topic("c", "2026-12-10", "\nThe check lives in `backend/plans.py`.", "project"));
  s.put(s.staging, ".claude/agent-memory/backend/topics/d.md", topic("d", "2026-12-10", "\nSee also: [c](c.md)", "general"));
  s.put(s.staging, ".claude/agent-memory/backend/topics/e.md", topic("e", "2026-12-10", "", "sometimes"));
  s.put(s.root, "docs/workflow.md", "x");
  const r = s.run();
  assert.deepEqual(r.accepted.sort(), [".claude/agent-memory/backend/topics/c.md", ".claude/agent-memory/backend/topics/d.md"]);
  const reasons = Object.fromEntries(r.rejected.map((x) => [path.posix.basename(x.path), x.reason]));
  assert.match(reasons["a.md"], /general but it links a repo file \(backend\/plans\.py\)/);
  assert.match(reasons["b.md"], /general but it links a repo file/);
  assert.match(reasons["e.md"], /not general or project/);
  assert.deepEqual(r.scopes.general, ["backend/d: Title of d"], "a link to another note keeps it general");
  assert.deepEqual(r.scopes.project, ["backend/c: Title of c"]);
});

test("the evidence line does not make a note project", () => {
  assert.deepEqual(repoLinks("# T\n\nRun Python without stdin.\n"), []);
  const s = setup();
  s.put(s.staging, ".claude/agent-memory/backend/topics/a.md", topic("a", "2026-12-10", "", "general").replace("evidence: a/b.ts:1", "evidence: backend/plans.py:12; #236"));
  assert.equal(s.run().accepted.length, 1);
});

test("a new learned rule needs a scope; an old unchanged rule without one is kept and counted", () => {
  const s = setup();
  s.put(s.root, ".claude/agents/reviewer.md", agentFile("- An old rule. (old-topic)"));
  s.put(s.staging, ".claude/agents/reviewer.md", agentFile("- An old rule. (old-topic)\n- A new rule. (new-topic)"));
  const r = s.run();
  assert.equal(r.accepted.length, 0);
  assert.match(r.rejected[0].reason, /rule \(new-topic\): no scope/);

  const t = setup();
  t.put(t.root, ".claude/agents/reviewer.md", agentFile("- An old rule. (old-topic)"));
  t.put(t.staging, ".claude/agents/reviewer.md", agentFile("- An old rule. (old-topic)\n- Check `backend/chat.py` first. (b, general)"));
  assert.match(t.run().rejected[0].reason, /general but it links a repo file/);

  const u = setup();
  u.put(u.root, ".claude/agents/reviewer.md", agentFile("- An old rule. (old-topic)"));
  u.put(u.root, ".claude/agent-memory/reviewer/topics/old-topic.md", topic("old-topic", "2026-12-10", "", null));
  u.put(u.staging, ".claude/agents/reviewer.md", agentFile("- An old rule. (old-topic)\n- Follow a run error to its decision. (fail-closed, general)\n- Check `backend/chat.py` first. (b, project)"));
  const ok = u.run();
  assert.deepEqual(ok.rejected, []);
  assert.deepEqual(ok.scopes.general, ["reviewer rule: Follow a run error to its decision. (fail-closed)"]);
  assert.deepEqual(ok.scopes.project, ["reviewer rule: Check `backend/chat.py` first. (b)"]);
  assert.equal(ok.unscoped, 2, "the old rule and the old topic, not an error");
});

test("rule lines parse with and without a scope", () => {
  assert.deepEqual(parseRule("- Do x. (topic-a, general)"), { text: "Do x.", topic: "topic-a", scope: "general" });
  assert.deepEqual(parseRule("- Do x. (topic-a)"), { text: "Do x.", topic: "topic-a", scope: null });
  assert.equal(parseRule("- no topic"), null);
});

test("the report keeps general and project notes in separate sections", () => {
  const text = reportSections({ scopes: { general: ["backend/no-stdin: Never pipe stdin"], project: ["backend/plan-rules: Plan rules"] }, unscoped: 3, cases: { added: ["qa/x"], rejected: [], duplicates: [], removed: [] } });
  const general = text.indexOf("## General notes, for your toolkit");
  const project = text.indexOf("## Project notes");
  assert.ok(general >= 0 && project > general);
  assert.ok(text.indexOf("no-stdin") > general && text.indexOf("no-stdin") < project);
  assert.ok(text.indexOf("plan-rules") > project);
  assert.match(text, /3 older notes/);
  assert.match(text, /Added: qa\/x/);
});

// --- qa memory (PR #238: its 2 inbox notes were dropped) ---

test("qa notes are applied: a new qa memory folder is created through the allowlist", () => {
  const s = setup();
  s.put(s.staging, "claude/agent-memory/qa/topics/radio-focus.md", topic("radio-focus", "2026-12-20", "\nTab to a radio group, then use the arrow keys.", "general"));
  s.put(s.staging, "claude/agent-memory/qa/MEMORY.md", "# qa memory\n\n- [Radio focus](topics/radio-focus.md) — tab then arrows\n");
  const r = s.run();
  assert.deepEqual(r.rejected, []);
  assert.deepEqual(r.accepted.sort(), [".claude/agent-memory/qa/MEMORY.md", ".claude/agent-memory/qa/topics/radio-focus.md"]);
  assert.ok(fs.existsSync(path.join(s.root, ".claude/agent-memory/qa/MEMORY.md")));
});

// --- privacy on every staged file ---

test("privacy runs on every staged kind: topic, index, archive, docs note, learned block and case", () => {
  const s = setup();
  const leak = "C:\\Users\\someone\\x";
  s.put(s.root, ".claude/agents/reviewer.md", agentFile("- old. (a, general)"));
  s.put(s.staging, ".claude/agent-memory/reviewer/topics/a.md", topic("a", "2026-12-10", `\n${leak}`));
  s.put(s.staging, ".claude/agent-memory/reviewer/MEMORY.md", `- ${leak}\n`);
  s.put(s.staging, ".claude/agent-memory/reviewer/archive.md", `- ${leak}\n`);
  s.put(s.staging, "docs/workflow.md", `${leak}\n`);
  s.put(s.staging, ".claude/agents/reviewer.md", agentFile(`- Read ${leak} first. (a, project)`));
  s.put(path.dirname(s.staging), "cases/reviewer.json", JSON.stringify([learnedCase({ prompt: `Review the file ${leak}/x.ts and report.` })]));
  const r = s.run();
  assert.deepEqual(r.accepted, []);
  assert.equal(r.rejected.filter((x) => /privacy/.test(x.reason)).length, 5);
  assert.match(r.cases.rejected[0].reason, /privacy: personal path/);
});

test("an agent file keeps its old text outside the learned block, even a path the check would flag", () => {
  const s = setup();
  const file = (rules) => `---\nname: backend\n---\nRun C:/Users/someone/venv/python.exe -m pytest.\n${LEARNED_START}\n${rules}\n${LEARNED_END}\n`;
  s.put(s.root, ".claude/agents/backend.md", file(""));
  s.put(s.staging, ".claude/agents/backend.md", file("- Repeat the baseline. (eval-baseline, general)"));
  assert.deepEqual(s.run().rejected, [], "the unchanged part is not the dream's text");
});

// --- proposed eval cases ---

const learnedCase = (over = {}) => ({
  id: "radio-arrow-keys",
  suite: "learned",
  dim: "tests",
  source: "frontend/components/segmented.tsx:77",
  from: "qa-202612190900-ab",
  prompt: "Grade C1: the segmented control can be used with the keyboard. Your flow pressed Tab twice and the second radio never got focus.",
  must: ["C1 FAIL|arrow"],
  must_not: ["C1 PASS"],
  known_good: "C1 FAIL: Tab reaches only the checked radio; the arrow keys move between radios, and the flow never pressed them.",
  ...over,
});

test("a case is checked: fields, regexes, and known_good must pass its own case", () => {
  assert.deepEqual(caseProblems(learnedCase()), []);
  assert.match(caseProblems(learnedCase({ dim: "vibes" })).join(), /dim/);
  assert.match(caseProblems(learnedCase({ suite: "core" })).join(), /suite/);
  assert.match(caseProblems(learnedCase({ must: ["(" ] })).join(), /not a regex/);
  assert.match(caseProblems(learnedCase({ source: "somewhere" })).join(), /source/);
  assert.match(caseProblems(learnedCase({ known_good: "C1 PASS: fine" })).join(), /known_good does not pass/);
});

test("T8 (R5): from and added are validated and go through the privacy check", () => {
  assert.deepEqual(caseProblems(learnedCase({ added: "2026-12-15" })), []);
  assert.match(caseProblems(learnedCase({ from: "Raw transcript text: the user said x" })).join(), /from must be an inbox note id/);
  assert.match(caseProblems(learnedCase({ from: "C:/Users/someone/notes" })).join(), /from must be/);
  assert.match(caseProblems(learnedCase({ from: 42 })).join(), /from must be/);
  assert.match(caseProblems(learnedCase({ added: "yesterday" })).join(), /added must be a date/);
  assert.match(caseProblems(learnedCase({ added: "2026-02-31" })).join(), /added must be a date/);
  // mergeCases rejects it before anything is written (and a valid from and added also go through checkText).
  const r = mergeCases([], [learnedCase({ from: "the user wrote this in the chat" })], { today: "2026-12-21" });
  assert.equal(r.added.length, 0);
  assert.match(r.rejected[0].reason, /from must be/);
});

test("T8 (R4): a new case that passed on the old memory is dropped and named; a proven one stays", () => {
  const s = setup();
  const core = { id: "c1", source: "x", prompt: "Grade C1 now, please.", must: ["x"], must_not: [] };
  const proven = learnedCase();
  const weak = learnedCase({ id: "weak-case", prompt: "Another prompt that the old memory already passes." });
  const unrun = learnedCase({ id: "unrun-case", prompt: "A prompt that the eval never ran." });
  s.put(s.root, "evals/agent-team/cases/qa.json", formatCases([core, { ...proven, added: "2026-12-15" }, { ...weak, added: "2026-12-15" }, { ...unrun, added: "2026-12-15" }]));
  const verdicts = [{ agent: "qa", keep: true, perCase: [
    { case: "c1", old: [true], new: [true] },
    { case: "radio-arrow-keys", old: [false], new: [true] },
    { case: "weak-case", old: [true], new: [true] },
  ] }];
  const out = settleNewCases({ root: s.root, added: ["qa/radio-arrow-keys", "qa/weak-case", "qa/unrun-case"], verdicts });
  assert.deepEqual(out.results, [
    { id: "qa/radio-arrow-keys", old: "0/1 pass", new: "1/1 pass" },
    { id: "qa/weak-case", old: "1/1 pass", new: "1/1 pass" },
    { id: "qa/unrun-case", old: "not run", new: "not run" },
  ]);
  assert.deepEqual(out.dropped.map((d) => [d.id, d.reason]), [["qa/weak-case", "passed on the old memory: it measures nothing"], ["qa/unrun-case", "not evaluated"]]);
  const left = JSON.parse(fs.readFileSync(path.join(s.root, "evals/agent-team/cases/qa.json"), "utf8")).map((c) => c.id);
  assert.deepEqual(left, ["c1", "radio-arrow-keys"]);
  const text = reportSections({ scopes: { general: [], project: [] }, cases: { added: ["qa/radio-arrow-keys"], rejected: [], duplicates: [], removed: [], results: out.results, dropped: out.dropped } });
  assert.match(text, /qa\/radio-arrow-keys old 0\/1 pass, new 1\/1 pass/);
  assert.match(text, /Dropped after the eval: qa\/weak-case \(passed on the old memory/);
});

test("T8: a reverted memory, a failing new run or an eval error drops the case; a removed case comes back", () => {
  const s = setup();
  const old = setup();
  const keep = learnedCase({ id: "old-learned", prompt: "An older learned case that made room.", added: "2026-12-01" });
  old.put(old.root, "evals/agent-team/cases/qa.json", formatCases([keep]));
  s.put(s.root, "evals/agent-team/cases/qa.json", formatCases([{ ...learnedCase(), added: "2026-12-15" }]));
  const pc = [{ case: "radio-arrow-keys", old: [false], new: [true] }];
  for (const [v, reason] of [[{ agent: "qa", keep: false, perCase: pc }, /reverted/], [{ agent: "qa", keep: true, perCase: [{ case: "radio-arrow-keys", old: [false], new: [false] }] }, /failed on the new memory/], [{ agent: "qa", error: true, perCase: pc }, /not evaluated/]]) {
    s.put(s.root, "evals/agent-team/cases/qa.json", formatCases([{ ...learnedCase(), added: "2026-12-15" }]));
    const out = settleNewCases({ root: s.root, added: ["qa/radio-arrow-keys"], verdicts: [v], removed: ["qa/old-learned"], oldRoot: old.root });
    assert.match(out.dropped[0].reason, reason);
    assert.deepEqual(out.restored, ["qa/old-learned"]);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.root, "evals/agent-team/cases/qa.json"), "utf8")).map((c) => c.id), ["old-learned"]);
  }
});

test("T10: a case with any null (run error) run is dropped as not evaluated, on either side", () => {
  for (const pc of [
    { case: "radio-arrow-keys", old: [null], new: [true] }, // a crashed old run is not "failed on the old memory"
    { case: "radio-arrow-keys", old: [false, null, false], new: [true, true, true] },
    { case: "radio-arrow-keys", old: [false], new: [true, null] },
  ]) {
    const s = setup();
    s.put(s.root, "evals/agent-team/cases/qa.json", formatCases([{ ...learnedCase(), added: "2026-12-21" }]));
    const out = settleNewCases({ root: s.root, added: ["qa/radio-arrow-keys"], verdicts: [{ agent: "qa", keep: true, perCase: [pc] }] });
    assert.deepEqual(out.dropped.map((d) => d.reason), ["not evaluated"], JSON.stringify(pc));
    assert.match(out.results[0].old + out.results[0].new, /run error/);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.root, "evals/agent-team/cases/qa.json"), "utf8")), []);
  }
});

test("T10: added is always today, whatever the dreamer wrote", () => {
  const m = mergeCases([], [learnedCase({ added: "2999-01-01" }), learnedCase({ id: "two", prompt: "A second prompt with no date at all.", added: undefined })], { today: "2026-12-21" });
  assert.deepEqual(m.cases.map((c) => c.added), ["2026-12-21", "2026-12-21"]);
  // A far-future date can no longer dodge the 12-case cap: with equal dates the first-added learned case goes.
  const learned = Array.from({ length: 12 }, (_, i) => ({ ...learnedCase({ id: `l-${i}`, prompt: `Learned prompt number ${i}, long enough.` }), added: "2026-12-01" }));
  const capped = mergeCases(learned, [learnedCase({ added: "2999-01-01" })], { today: "2026-12-21" });
  assert.equal(capped.cases.find((c) => c.id === "radio-arrow-keys").added, "2026-12-21");
  assert.deepEqual(capped.removed, ["l-0"]);
});

test("a duplicate case is dropped: same id or the same prompt", () => {
  const core = [{ id: "c1", source: "x", prompt: "Grade C1 now, please.", must: ["x"], must_not: [] }];
  const one = learnedCase();
  const m = mergeCases(core, [one, learnedCase({ id: "other-id", prompt: one.prompt.toUpperCase() + "!" }), learnedCase({ prompt: "A different prompt, but the id is taken." })], { today: "2026-12-21" });
  assert.deepEqual(m.added, ["radio-arrow-keys"]);
  assert.deepEqual(m.duplicates.map((d) => [d.id, d.of]), [["other-id", "radio-arrow-keys"], ["radio-arrow-keys", "radio-arrow-keys"]]);
  assert.equal(m.cases.length, 2);
});

test("a case with 13 per agent keeps 12: the oldest learned case goes, core cases stay", () => {
  const core = Array.from({ length: 6 }, (_, i) => ({ id: `core-${i}`, source: "x", prompt: `Core prompt number ${i} for the agent.`, must: ["x"], must_not: [] }));
  const learned = Array.from({ length: 6 }, (_, i) => ({ ...learnedCase({ id: `learned-${i}`, prompt: `Learned prompt number ${i}, long enough.` }), added: `2026-12-0${i + 1}` }));
  const m = mergeCases([...core, ...learned], [learnedCase()], { today: "2026-12-21" });
  assert.equal(m.cases.length, 12);
  assert.deepEqual(m.removed, ["learned-0"]);
  assert.deepEqual(m.added, ["radio-arrow-keys"]);
  assert.equal(m.cases.filter((c) => c.id.startsWith("core-")).length, 6);
});

test("apply merges staged cases into the agent's case file in its own layout", () => {
  const s = setup();
  const existing = [{ id: "c1", source: "x", prompt: "Grade C1 now, please.", must: ["C1 FAIL", "x"], must_not: [] }];
  s.put(s.root, "evals/agent-team/cases/qa.json", formatCases(existing));
  s.put(path.dirname(s.staging), "cases/qa.json", JSON.stringify([learnedCase(), learnedCase({ id: "bad", dim: "?" })]));
  s.put(path.dirname(s.staging), "cases/nobody.json", "[]");
  const r = s.run();
  assert.deepEqual(r.cases.added, ["qa/radio-arrow-keys"]);
  assert.deepEqual(r.cases.rejected.map((x) => x.id).sort(), ["bad", "nobody.json"]);
  const text = fs.readFileSync(path.join(s.root, "evals/agent-team/cases/qa.json"), "utf8");
  assert.match(text, /\n {4}"must": \["C1 FAIL", "x"\],\n/);
  const merged = JSON.parse(text);
  assert.deepEqual(merged.map((c) => c.id), ["c1", "radio-arrow-keys"]);
  assert.deepEqual([merged[1].suite, merged[1].dim, merged[1].added], ["learned", "tests", "2026-12-15"]);
});

test("the case layout matches the hand-written case files byte for byte", () => {
  const dir = path.resolve(import.meta.dirname, "..", "..", "evals", "agent-team", "cases");
  for (const f of fs.readdirSync(dir)) {
    const text = fs.readFileSync(path.join(dir, f), "utf8").replace(/\r\n/g, "\n");
    assert.equal(formatCases(JSON.parse(text)), text, f);
  }
});

// --- the eval guide and promotions (session 5) ---

test("the eval guide goes through the same checks: privacy, size and links", () => {
  const rel = "docs/evals/eval-guide.md";
  const one = (text, other = {}) => {
    const s = setup();
    s.put(s.root, "docs/results.md", "x");
    for (const [k, v] of Object.entries(other)) s.put(s.staging, k, v);
    s.put(s.staging, rel, text);
    return s.run();
  };
  assert.deepEqual(one("# Eval guide\n\n- Name what fails. See [results](../results.md). (session 3)\n").accepted, [rel]);
  assert.match(one("- See C:\\Users\\someone\\x. (session 3)\n").rejected[0].reason, /privacy/);
  assert.match(one("- See [x](../missing.md). (session 3)\n").rejected[0].reason, /broken link/);
  assert.match(one("- A lesson. (session 3)\n".repeat(201)).rejected[0].reason, /over 200 lines/);
  assert.deepEqual(one("- A lesson. (session 3)\n", { "docs/evals/other.md": "x" }).rejected.map((r) => r.path), ["docs/evals/other.md"]);
});

const FULL = ["2026-12-20-a", "2026-12-21-b", "2026-12-22-c"];
const CASE_TEXT = (suite) => `{\r\n  "id": "x",\r\n  "suite":   "${suite}",\r\n  "note": "\u00e5 \\"suite\\": \\"capability\\"",\r\n  "n": [1,2]\r\n}`; // CRLF, odd spacing, no last newline

// A repo with two cases (plan_a is capability, plan_b regression) and three green full runs.
function promotionRepo() {
  const s = setup();
  const file = (id) => path.join(s.root, "backend", "evals", "cases", `${id}.json`);
  const results = (name, { runs = [true], id = "plan_a", ...extra } = {}) =>
    s.put(s.root, `backend/evals/results/${name}.json`, JSON.stringify({ date: name.slice(0, 10), complete: true, full: true, finished_at: `${name.slice(0, 10)}T10:00:00`, cases: [{ id, runs: runs.map((passed) => ({ passed })) }, { id: "plan_b", runs: [{ passed: true }] }], ...extra }));
  s.put(s.root, "backend/evals/cases/plan_a.json", CASE_TEXT("capability"));
  s.put(s.root, "backend/evals/cases/plan_b.json", CASE_TEXT("regression"));
  for (const n of FULL) results(n);
  const note = ({ id = "plan_a", files = FULL, to = "regression", cases = `backend/evals/cases/${id}.json:1`, agent = "backend" } = {}) =>
    fs.appendFileSync(
      (fs.mkdirSync(path.join(s.input, "inbox"), { recursive: true }), path.join(s.input, "inbox", `${agent}.md`)),
      formatNote({ type: "promotion", confidence: "high", evidence: [cases, ...files.map((f) => `backend/evals/results/${f}.json:1`)].join(", "), text: `Promote eval case ${id} to ${to}: it passed every run in the last 3 complete full runs (${files.join(", ")}).` }, "bac-202612221000-ab"),
    );
  return { ...s, file, results, note, promote: () => applyPromotions({ root: s.root, input: s.input }) };
}
const refused = (p, re, id = "plan_a") => {
  const r = p.promote();
  assert.deepEqual(r.promoted, []);
  assert.equal(r.refused.length, 1);
  assert.match(r.refused[0].reason, re);
  assert.equal(fs.readFileSync(p.file("plan_a"), "utf8"), CASE_TEXT("capability"), `${id}: no case file may change`);
  assert.equal(fs.readFileSync(p.file("plan_b"), "utf8"), CASE_TEXT("regression"));
};

test("a promotion with three green full runs changes only the suite, byte for byte", () => {
  const p = promotionRepo();
  p.note();
  p.note(); // the same note twice is one promotion
  const r = p.promote();
  assert.deepEqual(r, { promoted: ["plan_a"], refused: [] });
  assert.equal(fs.readFileSync(p.file("plan_a"), "utf8"), CASE_TEXT("regression"));
  assert.equal(fs.readFileSync(p.file("plan_b"), "utf8"), CASE_TEXT("regression"));
});

test("no promotion notes: nothing happens, also with no inbox", () => {
  const p = promotionRepo();
  assert.deepEqual(p.promote(), { promoted: [], refused: [] });
});

test("a promotion is refused when the results files do not prove it", () => {
  const check = (change, re) => {
    const p = promotionRepo();
    p.note(change(p) ?? {});
    refused(p, re);
  };
  check((p) => p.results(FULL[1], { runs: [true, false, true] }), /failed a run in 2026-12-21-b/);
  check((p) => p.results(FULL[1], { runs: [] }), /2026-12-21-b/);
  check((p) => p.results(FULL[1], { id: "plan_z" }), /2026-12-21-b/);
  check((p) => p.results(FULL[2], { complete: false }), /not a complete full run/);
  check((p) => p.results(FULL[2], { full: false }), /not a complete full run/);
  check((p) => p.results(FULL[2], { full: undefined, id: "plan_z" }), /not a complete full run/); // an old file, without every case
  check((p) => p.results("2026-12-23-newer", { runs: [false] }), /failed a run in 2026-12-23-newer/); // three in a row, not three that suit
  check((p) => p.results("2026-12-21-between", { runs: [false] }), /failed a run in 2026-12-21-between/);
  // Without a finish time a run of the oldest named day can be later than that one, so it counts.
  check((p) => p.results("2026-12-20-no-time", { runs: [false], finished_at: undefined }), /failed a run in 2026-12-20-no-time/);
  check(() => ({ files: FULL.slice(0, 2) }), /three results files/);
  check(() => ({ files: [FULL[0], FULL[0], FULL[1]] }), /three results files/);
  check(() => ({ files: [FULL[0], FULL[1], "2026-12-22-gone"] }), /2026-12-22-gone.*not in this checkout/);
  check((p) => p.put(p.root, `backend/evals/results/${FULL[0]}.json`, "{"), /not a complete full run/);
});

test("an old results file without `full` counts when it holds every case, and a partial run is no obstacle", () => {
  const p = promotionRepo();
  p.results(FULL[0], { full: undefined, finished_at: undefined });
  p.results("2026-12-22-partial", { full: false, runs: [false] });
  p.results("2026-12-19-older", { runs: [false], finished_at: undefined }); // a red run from the day before
  p.note();
  assert.deepEqual(p.promote().promoted, ["plan_a"]);
});

test("regression to capability, an unknown case and a path that leaves the folder are refused", () => {
  const check = (note, re) => {
    const p = promotionRepo();
    p.put(p.root, "backend/evals/outside.json", CASE_TEXT("capability"));
    p.note(note);
    refused(p, re);
    assert.equal(fs.readFileSync(path.join(p.root, "backend/evals/outside.json"), "utf8"), CASE_TEXT("capability"));
  };
  check({ id: "plan_b", to: "capability" }, /only.*capability to regression/);
  check({ to: "capability" }, /only.*capability to regression/);
  check({ id: "plan_b" }, /already in the regression suite/);
  check({ id: "plan_nope" }, /unknown case/);
  check({ id: "../outside" }, /not a case id/);
  check({ id: "..\\outside" }, /not a case id/);
  check({ cases: "backend/evals/cases/plan_b.json:1" }, /evidence names another case/);
  check({ files: [FULL[0], FULL[1], `../results/${FULL[2]}`] }, /three results files/);
});

test("a case file whose suite is not one plain value is refused", () => {
  for (const [text, re] of [
    ['{"suite": "capability", "x": {"suite": "capability"}}', /one "suite"/],
    ['{"suite": "other"}', /suite is "other"/],
    ["{", /not JSON/],
  ]) {
    const p = promotionRepo();
    fs.writeFileSync(p.file("plan_a"), text);
    p.note();
    const r = p.promote();
    assert.deepEqual(r.promoted, []);
    assert.match(r.refused[0].reason, re);
    assert.equal(fs.readFileSync(p.file("plan_a"), "utf8"), text);
  }
});

test("a staged case file is refused, whatever it changes", () => {
  const p = promotionRepo();
  p.put(p.staging, "backend/evals/cases/plan_a.json", CASE_TEXT("regression"));
  p.put(p.staging, "backend/evals/cases/plan_new.json", "{}");
  const r = p.run();
  assert.deepEqual(r.accepted, []);
  assert.deepEqual(r.rejected.map((x) => x.reason), ["path is not allowed", "path is not allowed"]);
  assert.equal(fs.readFileSync(p.file("plan_a"), "utf8"), CASE_TEXT("capability"));
});

test("the report lists promotions and refusals", () => {
  assert.match(reportSections({}), /## Eval promotions\n\n- Promoted to regression: none\.\n/);
  const text = reportSections({ promotions: { promoted: ["plan_a"], refused: [{ id: "plan_b", reason: "it is already in the regression suite" }] } });
  assert.match(text, /Promoted to regression: plan_a\./);
  assert.match(text, /Refused: plan_b \(it is already in the regression suite\)/);
});
