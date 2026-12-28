// Run: node --test scripts/agent-team/
// An end-to-end run of the orchestrator in a throwaway repo, with a fake dreamer instead of Claude.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { commitMessage, denialLine, dreamClean, nothingNew, processedAfter, shouldSkip, unreadIds, usageRiseStop, usageUnchecked, worktreePath } from "./run-dream.mjs";
import { formatNote } from "./inbox.mjs";

const here = import.meta.dirname;

test("off switch and usage gate", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gate-"));
  assert.equal(shouldSkip(dir, {}), null);
  assert.match(shouldSkip(dir, { DREAM_OFF: "1" }), /off switch/);
  fs.writeFileSync(path.join(dir, "OFF"), "");
  assert.match(shouldSkip(dir, {}), /off switch/);
  fs.rmSync(path.join(dir, "OFF"));
  const at = new Date().toISOString();
  fs.writeFileSync(path.join(dir, "usage.json"), JSON.stringify({ at, seven_day_used_percentage: 92 }));
  assert.match(shouldSkip(dir, {}), /usage gate/);
  fs.writeFileSync(path.join(dir, "usage.json"), JSON.stringify({ at, seven_day_used_percentage: 40 }));
  assert.equal(shouldSkip(dir, {}), null);
  fs.writeFileSync(path.join(dir, "usage.json"), JSON.stringify({ at: "2020-01-01T00:00:00Z", seven_day_used_percentage: 99 }));
  assert.equal(shouldSkip(dir, {}), null, "an old usage file is ignored");
});

test("worktree path and commit message", () => {
  assert.match(worktreePath("C:/k/proj", "2026-12-15").replace(/\\/g, "/"), /C:\/k\/proj-worktrees\/dream\/2026-12-15$/);
  assert.match(worktreePath("C:/k/proj", "2026-12-15", 2).replace(/\\/g, "/"), /2026-12-15-2$/);
  const m = commitMessage("# Dream 2026-12-15\n\nThree reviewer topics added from two sessions. More text.\n\n## Knowledge\n- x\n", "2026-12-15");
  assert.match(m, /^Dream 2026-12-15: Three reviewer topics added from two sessions\n\n# Dream/);
});

test("sessions the dreamer did not read stay open for the next dream", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "unread-"));
  const file = path.join(dir, "unread.txt");
  const stats = { included: [{ id: "s1" }, { id: "s2" }, { id: "s3" }], skippedSelf: ["self1"] };

  // No file: the dreamer read everything.
  assert.equal(unreadIds(file, stats.included).size, 0);
  assert.deepEqual(processedAfter(["old"], stats, unreadIds(file, stats.included)), ["old", "s1", "s2", "s3", "self1"]);

  // A file: s3 stays open. An id that was not in the digest, and blank or CRLF lines, change nothing.
  fs.writeFileSync(file, "s3\r\n\r\nnot-in-digest\r\n");
  const unread = unreadIds(file, stats.included);
  assert.deepEqual([...unread], ["s3"]);
  const after = processedAfter(["old"], stats, unread);
  assert.deepEqual(after, ["old", "s1", "s2", "self1"]);

  // The next dream sees s3 again, because it is not in the processed list.
  assert.equal(after.includes("s3"), false);
});

test("a full run on a throwaway repo: worktree, inbox, fake dreamer, apply, commit, done markers", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rundream-"));
  const repo = path.join(tmp, "proj");
  const inbox = path.join(tmp, "inbox");
  const projects = path.join(tmp, "projects");
  for (const d of [repo, inbox, projects, path.join(repo, "scripts", "agent-team")]) fs.mkdirSync(d, { recursive: true });
  for (const f of fs.readdirSync(here).filter((n) => n.endsWith(".mjs") && !n.endsWith(".test.mjs"))) {
    fs.copyFileSync(path.join(here, f), path.join(repo, "scripts", "agent-team", f));
  }
  fs.writeFileSync(path.join(repo, ".gitignore"), ".dream/\n");
  const env = { ...process.env, AGENT_INBOX_DIR: inbox, DREAM_PROJECTS_DIR: projects, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const git = (...a) => spawnSync("git", ["-C", repo, ...a], { encoding: "utf8", env });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", "base");

  fs.writeFileSync(path.join(inbox, "reviewer.md"), formatNote({ type: "mistake", evidence: "a/b.ts:3", text: "Check the token list before you flag a colour." }, "rev-202612150900-ab"));
  const fake = path.join(tmp, "fake-dreamer.mjs");
  fs.writeFileSync(fake, `
import fs from "node:fs"; import path from "node:path";
const wt = process.argv[2];
const put = (rel, text) => { const f = path.join(wt, ".dream", "staging", rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
put(".claude/agent-memory/reviewer/topics/token-list.md", "---\\nid: token-list\\ntype: mistake\\nconfidence: high\\nlast-used: 2026-12-15\\nevidence: a/b.ts:3\\nscope: general\\n---\\n# Token list\\n\\nCheck the token list first.\\n");
put(".claude/agent-memory/reviewer/MEMORY.md", "- [Token list](topics/token-list.md) - check tokens first\\n");
put("backend/evil.py", "print('no')");
fs.writeFileSync(path.join(wt, ".dream", "report.md"), "# Dream\\n\\nOne reviewer topic added from one inbox note.\\n");
`);
  const run = () => spawnSync("node", [path.join(repo, "scripts", "agent-team", "run-dream.mjs"), "--base", "main", "--no-eval"], { cwd: repo, encoding: "utf8", env: { ...env, DREAM_FAKE_DREAMER: fake } });

  const first = run();
  assert.equal(first.status, 0, first.stdout + first.stderr);
  const branch = git("branch", "--list", "dream/*", "--format=%(refname:short)").stdout.trim();
  assert.match(branch, /^dream\/\d{4}-\d{2}-\d{2}$/);
  const files = git("show", "--name-only", "--format=%s", branch).stdout;
  assert.match(files, /^Dream \d{4}-\d{2}-\d{2}: One reviewer topic added from one inbox note/);
  assert.match(files, /\.claude\/agent-memory\/reviewer\/topics\/token-list\.md/);
  assert.match(files, /\.claude\/agent-memory\/reviewer\/MEMORY\.md/);
  assert.doesNotMatch(files, /evil\.py/, "a path outside the allowlist is never committed");
  assert.doesNotMatch(files, /\.dream\//);
  assert.match(git("show", "--format=%B", "-s", branch).stdout, /backend\/evil\.py: path is not allowed/);
  assert.equal(fs.existsSync(path.join(inbox, "reviewer.md")), false, "inbox moved to done");
  assert.ok(fs.existsSync(path.join(inbox, "state.json")));

  assert.ok(fs.existsSync(path.join(inbox, "done")), "processed inbox is kept in done/");
  const second = run();
  assert.equal(second.status, 0);
  assert.match(second.stdout, /nothing new/);
  assert.equal(git("branch", "--list", "dream/*").stdout.trim().split("\n").length, 1, "no second branch");
});

test("a dreamer that writes nothing stops the run and the inbox comes back", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rundream-empty-"));
  const repo = path.join(tmp, "proj");
  const inbox = path.join(tmp, "inbox");
  for (const d of [repo, inbox, path.join(tmp, "projects"), path.join(repo, "scripts", "agent-team")]) fs.mkdirSync(d, { recursive: true });
  for (const f of fs.readdirSync(here).filter((n) => n.endsWith(".mjs") && !n.endsWith(".test.mjs"))) fs.copyFileSync(path.join(here, f), path.join(repo, "scripts", "agent-team", f));
  const env = { ...process.env, AGENT_INBOX_DIR: inbox, DREAM_PROJECTS_DIR: path.join(tmp, "projects"), GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const git = (...a) => spawnSync("git", ["-C", repo, ...a], { encoding: "utf8", env });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  const note = formatNote({ type: "mistake", evidence: "a/b.ts:3", text: "A note that must survive an empty dream." }, "rev-1");
  fs.writeFileSync(path.join(inbox, "reviewer.md"), note);
  const fake = path.join(tmp, "idle.mjs");
  fs.writeFileSync(fake, "// does nothing, like a dreamer whose writes were denied\n");
  const r = spawnSync("node", [path.join(repo, "scripts", "agent-team", "run-dream.mjs"), "--base", "main", "--no-eval"], { cwd: repo, encoding: "utf8", env: { ...env, DREAM_FAKE_DREAMER: fake } });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /wrote no report and staged nothing/);
  assert.equal(fs.readFileSync(path.join(inbox, "reviewer.md"), "utf8"), note);
  assert.equal(fs.existsSync(path.join(inbox, "state.json")), false);
});

test("a crash in apply-dream stops the run: no commit, the inbox comes back", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rundream-fail-"));
  const repo = path.join(tmp, "proj");
  const inbox = path.join(tmp, "inbox");
  const projects = path.join(tmp, "projects");
  for (const d of [repo, inbox, projects, path.join(repo, "scripts", "agent-team")]) fs.mkdirSync(d, { recursive: true });
  for (const f of fs.readdirSync(here).filter((n) => n.endsWith(".mjs") && !n.endsWith(".test.mjs"))) {
    fs.copyFileSync(path.join(here, f), path.join(repo, "scripts", "agent-team", f));
  }
  fs.writeFileSync(path.join(repo, ".gitignore"), ".dream/\n");
  const env = { ...process.env, AGENT_INBOX_DIR: inbox, DREAM_PROJECTS_DIR: projects, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const git = (...a) => spawnSync("git", ["-C", repo, ...a], { encoding: "utf8", env });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", "base");

  const note = formatNote({ type: "mistake", evidence: "a/b.ts:3", text: "A note that must survive a crashed dream." }, "rev-202612150900-ab");
  fs.writeFileSync(path.join(inbox, "reviewer.md"), note);
  const fake = path.join(tmp, "sabotage.mjs"); // breaks the apply step, as a crash would
  fs.writeFileSync(fake, `import fs from "node:fs"; import path from "node:path"; const wt = process.argv[2]; fs.writeFileSync(path.join(wt, ".dream", "report.md"), "# Dream\\n\\nx\\n"); fs.writeFileSync(path.join(wt, "scripts", "agent-team", "apply-dream.mjs"), "throw new Error('boom');");`);
  const r = spawnSync("node", [path.join(repo, "scripts", "agent-team", "run-dream.mjs"), "--base", "main", "--no-eval"], { cwd: repo, encoding: "utf8", env: { ...env, DREAM_FAKE_DREAMER: fake } });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /STOPPED: apply-dream failed/);
  assert.equal(fs.readFileSync(path.join(inbox, "reviewer.md"), "utf8"), note, "the note is back, unchanged");
  assert.equal(fs.existsSync(path.join(inbox, "state.json")), false, "nothing was marked done");
  const branch = git("branch", "--list", "dream/*", "--format=%(refname:short)").stdout.trim();
  assert.equal(git("rev-list", "--count", `main..${branch}`).stdout.trim(), "0", "no commit on the dream branch");
});

// A throwaway repo with the scripts, an inbox folder and an empty transcripts folder.
function throwaway(prefix) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const repo = path.join(tmp, "proj");
  const inbox = path.join(tmp, "inbox");
  const projects = path.join(tmp, "projects");
  for (const d of [repo, inbox, projects, path.join(repo, "scripts", "agent-team")]) fs.mkdirSync(d, { recursive: true });
  for (const f of fs.readdirSync(here).filter((n) => n.endsWith(".mjs") && !n.endsWith(".test.mjs"))) fs.copyFileSync(path.join(here, f), path.join(repo, "scripts", "agent-team", f));
  fs.writeFileSync(path.join(repo, ".gitignore"), ".dream/\n");
  const env = { ...process.env, AGENT_INBOX_DIR: inbox, DREAM_PROJECTS_DIR: projects, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const git = (...a) => spawnSync("git", ["-C", repo, ...a], { encoding: "utf8", env });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  const run = (args, extra = {}) => spawnSync("node", [path.join(repo, "scripts", "agent-team", "run-dream.mjs"), "--base", "main", ...args], { cwd: repo, encoding: "utf8", env: { ...env, ...extra } });
  return { tmp, repo, inbox, git, run };
}

test("run-dream skips with nothing new: no worktree, no branch, no dreamer", () => {
  const t = throwaway("rundream-idle-");
  fs.writeFileSync(path.join(t.inbox, "reviewer.md"), "\n"); // an emptied inbox file is not a note
  const marker = path.join(t.tmp, "dreamer-ran");
  const fake = path.join(t.tmp, "fake.mjs");
  fs.writeFileSync(fake, `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(marker)}, "x");`);
  const r = t.run(["--no-eval"], { DREAM_FAKE_DREAMER: fake });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /skipped: nothing new since the last dream/);
  assert.equal(t.git("branch", "--list", "dream/*").stdout.trim(), "");
  assert.equal(fs.existsSync(path.join(path.dirname(t.repo), "proj-worktrees")), false, "no worktree was made");
  assert.equal(fs.existsSync(marker), false, "the dreamer never ran");
});

test("run-dream stops at +5 usage points: unevaluated memory is reverted, the inbox stays open", () => {
  const t = throwaway("rundream-usage-");
  const at = new Date().toISOString();
  fs.writeFileSync(path.join(t.inbox, "usage.json"), JSON.stringify({ at, seven_day_used_percentage: 40 }));
  const note = formatNote({ type: "mistake", evidence: "a/b.ts:3", text: "Check the token list before you flag a colour." }, "rev-202612150900-ab");
  fs.writeFileSync(path.join(t.inbox, "reviewer.md"), note);
  // The fake dreamer stages a topic and, like a long run, sees the week's usage rise from 40 to 45.
  const fake = path.join(t.tmp, "fake.mjs");
  fs.writeFileSync(fake, `
import fs from "node:fs"; import path from "node:path";
const wt = process.argv[2];
const put = (rel, text) => { const f = path.join(wt, ".dream", "staging", rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
put("claude/agent-memory/reviewer/topics/token-list.md", "---\\nid: token-list\\ntype: mistake\\nconfidence: high\\nlast-used: 2026-12-15\\nevidence: a/b.ts:3\\nscope: general\\n---\\n# Token list\\n\\nCheck the token list first.\\n");
fs.writeFileSync(path.join(wt, ".dream", "report.md"), "# Dream\\n\\nOne reviewer topic.\\n");
// What headless Claude Code prints: more than 1 MB of events, the week's usage, and the result.
const event = (e) => process.stdout.write(JSON.stringify(e) + "\\n");
event({ type: "user", text: "x".repeat(2e6) });
event({ type: "rate_limit_event", rate_limit_info: { unifiedWindows: { seven_day: { utilization: 0.45 } } } });
event({ type: "result", subtype: "success", result: "done" });
`);
  // No --no-eval. The throwaway repo has no eval cases, so an eval that ran would keep the topic (and call no model).
  const r = t.run([], { DREAM_FAKE_DREAMER: fake });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(t.inbox, "usage.json"), "utf8")).seven_day_used_percentage, 45);
  assert.match(r.stdout, /usage rose 5 points/);
  assert.match(r.stdout, /reverted reviewer \(not evaluated/);
  const branch = t.git("branch", "--list", "dream/*", "--format=%(refname:short)").stdout.trim();
  assert.equal(t.git("rev-list", "--count", `main..${branch}`).stdout.trim(), "0", "nothing unevaluated is committed");
  assert.equal(fs.readFileSync(path.join(t.inbox, "reviewer.md"), "utf8"), note, "the note stays for the next dream");
  assert.equal(fs.existsSync(path.join(t.inbox, "state.json")), false, "nothing was marked done");
});

test("a usage.json that did not change during the run is named, not silently trusted", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "usage-stale-"));
  const start = Date.parse("2026-12-21T20:00:00Z");
  assert.equal(usageUnchecked(null, start, dir), null, "no usage.json at the start: the stop was already reported off");
  fs.writeFileSync(path.join(dir, "usage.json"), JSON.stringify({ at: "2026-12-21T19:30:00Z", seven_day_used_percentage: 40 }));
  assert.match(usageUnchecked(40, start, dir), /not updated during the run/);
  fs.writeFileSync(path.join(dir, "usage.json"), JSON.stringify({ at: "2026-12-21T20:10:00Z", seven_day_used_percentage: 41 }));
  assert.equal(usageUnchecked(40, start, dir), null);
});

test("usage rise, nothing new, denial lines and lost work", () => {
  assert.equal(usageRiseStop(40, 44), null);
  assert.match(usageRiseStop(40, 45), /rose 5 points/);
  assert.equal(usageRiseStop(null, 99), null, "no usage file at the start: the stop is off");
  assert.equal(usageRiseStop(40, null), null);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nothing-new-"));
  const f = path.join(dir, "reviewer.md");
  assert.equal(nothingNew([f], { included: [] }), true, "no inbox file");
  fs.writeFileSync(f, "\n  \n");
  assert.equal(nothingNew([f], { included: [] }), true, "an empty inbox file");
  assert.equal(nothingNew([f], { included: [{ id: "s1" }] }), false, "a new session");
  fs.writeFileSync(f, "## rev-1 | x | mistake | confidence:med\n");
  assert.equal(nothingNew([f], { included: [] }), false, "an inbox note");

  // 20 Dec: the log said only "denied, first: Bash " because a Bash call has no file_path.
  const bash = { tool_name: "Bash", tool_input: { command: `git log --all --oneline -3 -G "scrollPadding|scroll-padding|scroll-pb" -- frontend ${"x".repeat(300)}` } };
  assert.match(denialLine(bash), /^Bash: git log --all --oneline -3 -G "scrollPadding\|scroll-padding/);
  assert.equal(denialLine(bash).length, 200);
  assert.equal(denialLine({ tool_name: "Edit", tool_input: { file_path: ".claude/x.md" } }), "Edit: .claude/x.md");
  assert.equal(dreamClean({ subtype: "success", denials: [] }), true);
  assert.equal(dreamClean({ subtype: "success", denials: [bash] }), false, "a denied Bash lookup keeps the run unclean");
  assert.equal(dreamClean({ subtype: "success", denials: [{ tool_name: "Write", tool_input: {} }] }), false);
  assert.equal(dreamClean({ subtype: "error_max_turns", denials: [] }), false);
  assert.equal(dreamClean({ subtype: "success", isError: true, denials: [] }), false, "an API error can come with subtype success");
});

test("T7: a denied Bash call keeps the run unclean and the inbox open; the command is logged", () => {
  const t = throwaway("rundream-denied-");
  const note = formatNote({ type: "mistake", evidence: "a/b.ts:3", text: "Check the token list before you flag a colour." }, "rev-202612150900-ab");
  fs.writeFileSync(path.join(t.inbox, "reviewer.md"), note);
  const fake = path.join(t.tmp, "fake.mjs");
  fs.writeFileSync(fake, `
import fs from "node:fs"; import path from "node:path";
const wt = process.argv[2];
const put = (rel, text) => { const f = path.join(wt, ".dream", "staging", rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
put("claude/agent-memory/reviewer/topics/token-list.md", "---\\nid: token-list\\ntype: mistake\\nconfidence: high\\nlast-used: 2026-12-15\\nevidence: a/b.ts:3\\nscope: general\\n---\\n# Token list\\n\\nCheck the token list first.\\n");
fs.writeFileSync(path.join(wt, ".dream", "report.md"), "# Dream\\n\\nOne reviewer topic.\\n");
console.log(JSON.stringify({ subtype: "success", num_turns: 3, total_cost_usd: 0.1, permission_denials: [{ tool_name: "Bash", tool_input: { command: "git log -G \\"a|b\\" -- frontend" } }] }));
`);
  const r = t.run(["--no-eval"], { DREAM_FAKE_DREAMER: fake });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /dream: denied Bash: git log -G "a\|b" -- frontend/);
  assert.match(r.stdout, /did not finish cleanly: inbox restored/);
  assert.equal(fs.readFileSync(path.join(t.inbox, "reviewer.md"), "utf8"), note, "the note stays for the next dream");
  assert.equal(fs.existsSync(path.join(t.inbox, "state.json")), false, "nothing was marked done");
  assert.equal(fs.existsSync(path.join(t.inbox, "done")), false);
  const branch = t.git("branch", "--list", "dream/*", "--format=%(refname:short)").stdout.trim();
  assert.match(t.git("show", "-s", "--format=%B", branch).stdout, /Denied tool calls: `Bash: git log -G "a\|b" -- frontend`/);
});

test("a clean run closes the lesson, and the case note the dreamer did not name goes back to the inbox", () => {
  const t = throwaway("rundream-queue-");
  const at = new Date();
  const c = (id) => formatNote({ kind: "case", dim: "tests", evidence: "a/b.ts:3", text: `The fault of ${id}, in one line.` }, id, at);
  fs.writeFileSync(path.join(t.inbox, "backend.md"), c("bac-1") + c("bac-2") + formatNote({ type: "mistake", evidence: "a/b.ts:3", text: "A lesson that is long enough." }, "bac-3", at));
  const fake = path.join(t.tmp, "fake.mjs");
  fs.writeFileSync(fake, `
import fs from "node:fs"; import path from "node:path";
const d = path.join(process.argv[2], ".dream");
if (!fs.readFileSync(path.join(d, "input", "cases.md"), "utf8").includes("bac-2")) throw new Error("no cases.md");
fs.writeFileSync(path.join(d, "cases-done.txt"), "bac-1 checked\\n");
fs.writeFileSync(path.join(d, "report.md"), "# Dream\\n\\nOne case checked.\\n");
`);
  const r = t.run(["--no-eval"], { DREAM_FAKE_DREAMER: fake });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Case notes: 1 checked, 0 duplicates and 0 older than 28 days archived, 1 stay open/);
  const left = fs.readFileSync(path.join(t.inbox, "backend.md"), "utf8");
  assert.deepEqual([...left.matchAll(/^## (\S+)/gm)].map((m) => m[1]), ["bac-2"]);
});

test("when the open notes cannot go back, no note is lost", () => {
  const t = throwaway("rundream-stuck-");
  const c = formatNote({ kind: "case", dim: "tests", evidence: "a/b.ts:3", text: "A fault that nobody has checked." }, "bac-1", new Date("2020-01-01T00:00:00Z")) + formatNote({ kind: "case", dim: "tests", evidence: "a/b.ts:3", text: "Another fault that is open." }, "bac-2", new Date());
  fs.writeFileSync(path.join(t.inbox, "backend.md"), c);
  fs.writeFileSync(path.join(t.inbox, "archive"), "a file where the folder must go");
  const fake = path.join(t.tmp, "fake.mjs");
  fs.writeFileSync(fake, `import fs from "node:fs"; fs.writeFileSync(process.argv[2] + "/.dream/report.md", "# Dream\\n\\nNothing checked.\\n");`);
  const r = t.run(["--no-eval"], { DREAM_FAKE_DREAMER: fake });
  assert.notEqual(r.status, 0);
  const left = fs.readFileSync(path.join(t.inbox, "backend.md"), "utf8");
  assert.ok(left.includes("bac-1") && left.includes("bac-2"), left);
});

test("T8: with no eval, a staged case is not proven, so it is dropped and named in the report", () => {
  const t = throwaway("rundream-case-");
  fs.mkdirSync(path.join(t.repo, "evals", "agent-team", "cases"), { recursive: true });
  const base = `[\n  {\n    "id": "c1",\n    "source": "x",\n    "prompt": "Grade C1 now, please.",\n    "must": ["x"],\n    "must_not": []\n  }\n]\n`;
  fs.writeFileSync(path.join(t.repo, "evals", "agent-team", "cases", "qa.json"), base);
  t.git("add", "-A");
  t.git("commit", "-q", "-m", "cases");
  fs.writeFileSync(path.join(t.inbox, "qa.md"), formatNote({ type: "mistake", evidence: "a/b.ts:3", text: "Arrow keys move between radios." }, "qa-202612150900-ab"));
  const c = { id: "radio-arrow-keys", suite: "learned", dim: "tests", source: "frontend/components/segmented.tsx:77", from: "qa-202612150900-ab", prompt: "Grade C1: the segmented control can be used with the keyboard. Your flow pressed Tab twice.", must: ["C1 FAIL|arrow"], must_not: ["C1 PASS"], known_good: "C1 FAIL: the arrow keys move between radios." };
  const fake = path.join(t.tmp, "fake.mjs");
  fs.writeFileSync(fake, `
import fs from "node:fs"; import path from "node:path";
const wt = process.argv[2];
fs.mkdirSync(path.join(wt, ".dream", "cases"), { recursive: true });
fs.writeFileSync(path.join(wt, ".dream", "cases", "qa.json"), ${JSON.stringify(JSON.stringify([c]))});
fs.writeFileSync(path.join(wt, ".dream", "report.md"), "# Dream\\n\\nOne qa case.\\n");
`);
  const r = t.run(["--no-eval"], { DREAM_FAKE_DREAMER: fake });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /dropped case qa\/radio-arrow-keys \(not evaluated; old not run, new not run\)/);
  const branch = t.git("branch", "--list", "dream/*", "--format=%(refname:short)").stdout.trim();
  assert.equal(t.git("show", `${branch}:evals/agent-team/cases/qa.json`).stdout.replace(/\r\n/g, "\n"), base, "the case file is back to the base");
});

test("a promotion note is carried through a whole dream; the dreamer's own edits to eval files are undone", () => {
  const t = throwaway("rundream-promotion-");
  const put = (rel, value) => {
    fs.mkdirSync(path.dirname(path.join(t.repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(t.repo, rel), JSON.stringify(value, null, 2) + "\n");
  };
  const names = ["2026-12-19-a", "2026-12-20-b", "2026-12-21-c"];
  for (const id of ["plan_a", "plan_b", "plan_c"]) put(`backend/evals/cases/${id}.json`, { id, note: "keep me", suite: "capability" });
  for (const n of names) put(`backend/evals/results/${n}.json`, { date: n.slice(0, 10), complete: true, full: true, cases: ["plan_a", "plan_b", "plan_c"].map((id) => ({ id, runs: [{ passed: id !== "plan_b" }] })) });
  t.git("add", "-A");
  t.git("commit", "-q", "-m", "evals");
  const note = (id) => formatNote({ type: "promotion", confidence: "high", evidence: [`backend/evals/cases/${id}.json:1`, ...names.map((n) => `backend/evals/results/${n}.json:1`)].join(", "), text: `Promote eval case ${id} to regression: it passed every run in the last 3 complete full runs (${names.join(", ")}).` }, `bac-20261222100${id === "plan_a" ? 0 : 1}-ab`);
  fs.writeFileSync(path.join(t.inbox, "backend.md"), note("plan_a") + note("plan_b"));
  // The fake dreamer edits a case with no note, the case with a note, and a results file (to make plan_b look green).
  const fake = path.join(t.tmp, "fake.mjs");
  fs.writeFileSync(fake, `
import fs from "node:fs"; import path from "node:path";
const wt = process.argv[2];
const edit = (rel, from, to) => { const f = path.join(wt, rel); fs.writeFileSync(f, fs.readFileSync(f, "utf8").replaceAll(from, to)); };
edit("backend/evals/cases/plan_c.json", "capability", "regression");
edit("backend/evals/cases/plan_a.json", "keep me", "changed");
for (const n of ${JSON.stringify(names)}) edit("backend/evals/results/" + n + ".json", "false", "true");
fs.writeFileSync(path.join(wt, ".dream", "report.md"), "# Dream\\n\\nOne promotion.\\n");
`);
  const r = t.run(["--no-eval"], { DREAM_FAKE_DREAMER: fake });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const branch = t.git("branch", "--list", "dream/*", "--format=%(refname:short)").stdout.trim();
  assert.equal(t.git("diff", "--name-only", `main..${branch}`).stdout.trim(), "backend/evals/cases/plan_a.json");
  const changed = t.git("diff", "-U0", `main..${branch}`).stdout.split("\n").filter((l) => /^[-+] /.test(l));
  assert.deepEqual(changed, ['-  "suite": "capability"', '+  "suite": "regression"']);
  const body = t.git("show", "-s", "--format=%B", branch).stdout;
  assert.match(body, /Promoted to regression: plan_a\./);
  assert.match(body, /Refused: plan_b \(it failed a run in 2026-12-19-a/);
  assert.match(body, /backend\/evals\/cases\/plan_c\.json: changed outside the allowlist: reverted/);
});

test("a full inbox: the dreamer gets a part of it, and only what it checked is closed", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rundream-full-"));
  const repo = path.join(tmp, "proj");
  const inbox = path.join(tmp, "inbox");
  for (const d of [repo, inbox, path.join(tmp, "projects"), path.join(repo, "scripts", "agent-team")]) fs.mkdirSync(d, { recursive: true });
  for (const f of fs.readdirSync(here).filter((n) => n.endsWith(".mjs") && !n.endsWith(".test.mjs"))) fs.copyFileSync(path.join(here, f), path.join(repo, "scripts", "agent-team", f));
  fs.writeFileSync(path.join(repo, ".gitignore"), ".dream/\n");
  const env = { ...process.env, AGENT_INBOX_DIR: inbox, DREAM_PROJECTS_DIR: path.join(tmp, "projects"), GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const git = (...a) => spawnSync("git", ["-C", repo, ...a], { encoding: "utf8", env });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  const start = Date.now() - 86400000;
  const notes = Array.from({ length: 40 }, (_, i) => formatNote({ type: "mistake", evidence: "a/b.ts:3", text: `Made-up lesson number ${i}.` }, `rev-n${i}`, new Date(start + i * 60000)));
  const cases = Array.from({ length: 25 }, (_, i) => formatNote({ kind: "case", dim: i < 3 ? "security" : "tests", evidence: "a/b.ts:3", text: `Made-up fault number ${i}.` }, `rev-c${i}`, new Date(start + i * 60000)));
  fs.writeFileSync(path.join(inbox, "reviewer.md"), notes.join("") + cases.join(""));
  const fake = path.join(tmp, "fake.mjs");
  fs.writeFileSync(fake, `
import fs from "node:fs"; import path from "node:path";
const dream = path.join(process.argv[2], ".dream");
const read = (f) => fs.readFileSync(path.join(dream, f), "utf8");
const count = (text, id) => (text.match(id) ?? []).length;
fs.writeFileSync(${JSON.stringify(path.join(tmp, "seen.json"))}, JSON.stringify({
  notes: count(read("input/inbox/reviewer.md"), /rev-n\\d+/g), cases: count(read("input/cases.md"), /rev-c\\d+/g),
  first: read("input/cases.md").split("\\n")[0], context: JSON.parse(read("context.json")) }));
fs.writeFileSync(path.join(dream, "report.md"), "# Dream\\n\\nNothing to keep.\\n");
fs.writeFileSync(path.join(dream, "unread.txt"), "rev-n4\\nrev-n5\\n");
fs.writeFileSync(path.join(dream, "cases-done.txt"), "rev-c0 checked\\nrev-c3 checked\\n");
`);
  const r = spawnSync("node", [path.join(repo, "scripts", "agent-team", "run-dream.mjs"), "--base", "main", "--no-eval"], { cwd: repo, encoding: "utf8", env: { ...env, DREAM_FAKE_DREAMER: fake } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const seen = JSON.parse(fs.readFileSync(path.join(tmp, "seen.json"), "utf8"));
  assert.deepEqual([seen.notes, seen.cases, seen.context.budgetUsd, seen.context.notesPerDream], [30, 20, 4, 30]);
  assert.match(seen.first, /^5 more open case notes/);
  const left = [...fs.readFileSync(path.join(inbox, "reviewer.md"), "utf8").matchAll(/rev-[nc]\d+/g)].map((m) => m[0]).sort();
  const open = ["rev-n4", "rev-n5", ...Array.from({ length: 10 }, (_, i) => `rev-n${30 + i}`), ...Array.from({ length: 24 }, (_, i) => `rev-c${i + 1}`)];
  assert.deepEqual(left, open.sort(), "the unread, the unchecked and the ones it never got are open; rev-c3 was not in its list");
});
