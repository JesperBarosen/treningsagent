// Run: node --test .claude/hooks/
// Runs guard.mjs as Claude Code does: JSON in a file, exit code 2 means blocked.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const guard = path.join(import.meta.dirname, "guard.mjs");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "guard-test-"));

function repoOn(branch) {
  const dir = fs.mkdtempSync(path.join(tmp, "repo-"));
  const run = (...a) => execFileSync("git", ["-C", dir, ...a], { stdio: "ignore" });
  run("init", "-q", "-b", "main");
  run("-c", "user.name=t", "-c", "user.email=t@t", "commit", "--allow-empty", "-q", "-m", "x");
  if (branch !== "main") run("checkout", "-q", "-b", branch);
  return dir;
}

function exitCode(input) {
  const file = path.join(tmp, `in-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(file, JSON.stringify(input));
  return spawnSync("node", [guard, file], { encoding: "utf8" }).status;
}

const edit = (file_path, tool_name = "Edit") => ({ tool_name, tool_input: { file_path } });
const bash = (command, cwd) => ({ tool_name: "Bash", tool_input: { command }, cwd });

test(".env is blocked, .env.example is not", () => {
  assert.equal(exitCode(edit("/x/.env")), 2);
  assert.equal(exitCode({ tool_name: "Read", tool_input: { file_path: "/x/.env.local" } }), 2);
  assert.equal(exitCode(edit("/x/.env.example")), 0);
});

test("lock files cannot be edited by hand", () => {
  assert.equal(exitCode(edit("/x/frontend/package-lock.json")), 2);
  assert.equal(exitCode(edit("/x/backend/uv.lock", "Write")), 2);
});

test("agent memory: blocked off dream/*, allowed on dream/*", () => {
  const feature = repoOn("feature-x");
  const dream = repoOn("dream/2026-12-15");
  const rel = ".claude/agent-memory/reviewer/MEMORY.md"; // the folder does not exist yet
  assert.equal(exitCode(edit(path.join(feature, rel))), 2);
  assert.equal(exitCode(edit(path.join(feature, rel), "Write")), 2);
  assert.equal(exitCode(edit(path.join(dream, rel))), 0);
  assert.equal(exitCode({ tool_name: "Read", tool_input: { file_path: path.join(feature, rel) } }), 0);
  // A relative path counts from cwd.
  assert.equal(exitCode({ tool_name: "Edit", cwd: feature, tool_input: { file_path: rel } }), 2);
  assert.equal(exitCode({ tool_name: "Edit", cwd: feature, tool_input: { file_path: "frontend/../" + rel } }), 2);
  assert.equal(exitCode({ tool_name: "Edit", cwd: dream, tool_input: { file_path: rel } }), 0);
});

test("a shell command that writes to agent memory is blocked off dream/*", () => {
  const feature = repoOn("feature-x");
  const dream = repoOn("dream/2026-12-15");
  const mem = ".claude/agent-memory/reviewer/MEMORY.md";
  for (const c of [`echo hi >> ${mem}`, `rm -rf .claude/agent-memory/reviewer`, `sed -i s/a/b/ ${mem}`, `mv x ${mem}`, `cp x .claude\\agent-memory\\reviewer\\MEMORY.md`, `Set-Content -Path ${mem} -Value x`, `git checkout main -- .claude/agent-memory`]) {
    assert.equal(exitCode(bash(c, feature)), 2, c);
    assert.equal(exitCode(bash(c, dream)), 0, `${c} on dream/*`);
  }
  for (const c of [`cat ${mem}`, `cat ${mem} 2>&1`, `git log --oneline -- .claude/agent-memory`, `git diff main -- .claude/agent-memory`, `ls .claude/agent-memory`]) {
    assert.equal(exitCode(bash(c, feature)), 0, c);
  }
});

test("a dream is never pushed to a repo that is not the private one", () => {
  const repo = repoOn("dream/2026-12-27");
  const run = (...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  run("remote", "add", "origin", "https://github.com/o/treningsagent.git");
  run("remote", "add", "dreams", "https://github.com/o/treningsagent-dreams.git");
  run("update-ref", "refs/remotes/origin/main", "main");
  run("-c", "user.name=t", "-c", "user.email=t@t", "commit", "--allow-empty", "-q", "-m", "Dream 2026-12-27: one topic");
  const sha = run("rev-parse", "HEAD");
  const no = (c) => assert.equal(exitCode(bash(c, repo)), 2, c);
  const yes = (c) => assert.equal(exitCode(bash(c, repo)), 0, c);
  for (const c of ["git push", "git push -u origin dream/2026-12-27", "git push origin HEAD", "git push origin @", "git push origin HEAD:memory/x", "git push origin +dream/2026-12-27:x", "git push origin base/2026-12-27"]) no(c);
  for (const c of [`git push origin ${sha}:refs/heads/memory/x`, "git push origin HEAD~0:refs/heads/x", "git push --all origin", "git push --mirror", "git push origin 'refs/heads/*:refs/heads/*'", "git push origin :"]) no(c);
  for (const c of ["git push https://github.com/o/treningsagent.git dream/2026-12-27", "git push --repo=origin", "git push -o x origin dream/2026-12-27", "git push --no-verify dreams dream/2026-12-27", "git -c core.hooksPath=/x push dreams dream/2026-12-27", "git send-pack x y"]) no(c);
  yes("git push dreams dream/2026-12-27");
  yes("git push origin main:refs/heads/other");
  for (const c of ["git push origin --delete dream/2026-12-23", "git push origin :dream/2026-12-23"]) yes(c);
  run("remote", "set-url", "--add", "--push", "dreams", "https://github.com/o/treningsagent-dreams.git");
  run("remote", "set-url", "--add", "--push", "dreams", "https://github.com/o/treningsagent.git");
  no("git push dreams dream/2026-12-27"); // it would go to both addresses
  run("checkout", "-q", "-b", "feature-y");
  no("git push -u origin feature-y"); // a branch that was made from the dream
  run("checkout", "-q", "-B", "feature-z", "main");
  yes("git push -u origin feature-z");
  no("git push --all origin");
});

test("only the user publishes a dream", () => {
  const repo = repoOn("feature-p");
  const script = "scripts/agent-team/publish-dream.mjs";
  for (const c of [`node ${script} 2026-12-27`, `echo yes | node ${script} 2026-12-27`, `node -e "import('./${script}').then((m) => m.publishDream({}))"`, `cd scripts/agent-team && node publish-dream.mjs`, `winpty node ${script}`, `bash -c "node ${script} 2026-12-27"`, `node --no-warnings ./${script}`]) assert.equal(exitCode(bash(c, repo)), 2, c);
  for (const c of [`node ${script} 2026-12-27 --dry-run`, `node ${script} --install-hook`, `cat ${script}`, `git diff -- ${script}`, `node --test scripts/agent-team/publish-dream.test.mjs`, `node scripts/agent-team/inbox.mjs add --evidence "${script}:60" --text "x"`, `npx eslint ${script}`, `git commit -F - <<EOF\nFix\n${script} asks first\nEOF`]) assert.equal(exitCode(bash(c, repo)), 0, c);
});

test("git commit and push on main are blocked, on a branch they pass", () => {
  const main = repoOn("main");
  const feature = repoOn("feature-x");
  assert.equal(exitCode(bash("git commit -m x", main)), 2);
  assert.equal(exitCode(bash("git push", main)), 2);
  assert.equal(exitCode(bash("git commit -m x", feature)), 0);
  assert.equal(exitCode(bash("git push origin main", feature)), 2);
  assert.equal(exitCode(bash("git push origin HEAD:main", feature)), 2);
  assert.equal(exitCode(bash("git push -u origin feature-x", feature)), 0);
  assert.equal(exitCode(bash(`cd ${main} && git commit -m x`, feature)), 2);
  assert.equal(exitCode(bash(`git -C ${main} push`, feature)), 2);
});

test("other tools and commands pass", () => {
  assert.equal(exitCode(bash("ls -la", tmp)), 0);
  assert.equal(exitCode(edit("/x/frontend/app/page.tsx")), 0);
});
