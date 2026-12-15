// Run: node --test scripts/agent-team/
// An end-to-end run of the orchestrator in a throwaway repo, with a fake dreamer instead of Claude.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { commitMessage, processedAfter, shouldSkip, unreadIds, worktreePath } from "./run-dream.mjs";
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
put(".claude/agent-memory/reviewer/topics/token-list.md", "---\\nid: token-list\\ntype: mistake\\nconfidence: high\\nlast-used: 2026-12-15\\nevidence: a/b.ts:3\\n---\\n# Token list\\n\\nCheck the token list first.\\n");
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
