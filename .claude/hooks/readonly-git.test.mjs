// Run: node --test ".claude/hooks/**/*.test.mjs"
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DANGEROUS, dangerousOption, namesEnv, pathWords, shellWords } from "./readonly-git-check.mjs";

const hook = path.join(import.meta.dirname, "readonly-git.mjs");
const project = path.resolve(import.meta.dirname, "..", "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ro-test-"));

function run(command, { tool_name = "Bash", cwd = project } = {}) {
  const file = path.join(tmp, `in-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(file, JSON.stringify({ tool_name, cwd, tool_input: { command } }));
  return spawnSync("node", [hook, file], { encoding: "utf8" });
}
const exitCode = (command, opts) => run(command, opts).status;

const allowed = [
  "git diff main -- frontend/",
  "git log --oneline -5",
  "git show HEAD",
  "git show HEAD^:backend/chat.py",
  "git log -L 10,20:backend/chat.py",
  'node scripts/agent-team/inbox.mjs add --agent reviewer --type mistake --evidence "a.ts:3" --text "x y"',
  "node scripts/agent-team/inbox.mjs used --agent reviewer --note r-1 --helped",
  "git log -S formatKm --oneline -- frontend",
  "git log --format='%h $s' -1", // $ inside single quotes is literal
  "git log --format=%h -1",
  "git diff 'HEAD~1' -- 'frontend/*.tsx'", // ~ and * inside single quotes are literal
  "git diff --text --no-ext-diff --no-textconv HEAD",
  'node scripts/agent-team/inbox.mjs add --agent reviewer --type mistake --evidence "a.ts:3" --text "a; b | c > d & e"',
];
const blocked = [
  "git commit -m x",
  "git push",
  "git diff > out.txt",
  "git diff | cat",
  "git diff; rm -rf x",
  "git diff --output=x",
  "git diff --output x",
  "git diff --outp=x", // git accepts a unique abbreviation
  "git diff --ext-diff",
  "git diff --ext",
  "git log -p --textconv",
  "git show --textc HEAD",
  "git diff --no-index a b",
  "git diff --no-ind a b",
  "git diff --exec-path=x",
  "git -c core.pager=sh diff",
  "git -c diff.external=sh diff",
  "git -C . diff",
  "git -C /x/y diff",
  "git --exec-path=. diff",
  "git --git-dir=x diff",
  "git -p diff",
  "git diff $(whoami)",
  "git diff $HOME",
  'git log -G "$(whoami)"', // command substitution inside double quotes still runs
  'git log -G "`whoami`"',
  'git log -G "a\\$b"', // an escape inside double quotes is refused, not decoded
  'git log -G "a\\"b"',
  'git log -G "a|b', // an open quote
  "git log -G a\\",
  "git log -G a\\|b", // a backslash outside quotes
  "git diff HEAD~1", // tilde: quote it
  "git diff ~/x",
  "git diff -- *.ts",
  "git diff -- a?.ts",
  "git diff -- [ab].ts",
  "git diff {a,b}",
  "git diff #x",
  "git diff !x",
  "git diff\nrm x",
  "git diff\rx",
  "git log --format='a\nb'", // a newline even inside quotes
  "git diff && rm x",
  "(git diff)",
  "ls",
  "node other.mjs",
  "node scripts/agent-team/inbox.mjs list",
  "node scripts/agent-team/inbox.mjs add --text x && rm y",
  "node scripts/agent-team/run-dream.mjs",
  "node --require x scripts/agent-team/inbox.mjs add",
  "cd .. && node scripts/agent-team/inbox.mjs add --agent reviewer",
];

for (const c of allowed) test(`allows: ${c}`, () => assert.equal(exitCode(c), 0));
for (const c of blocked) test(`blocks: ${JSON.stringify(c)}`, () => assert.equal(exitCode(c), 2));
test("ignores other tools", () => assert.equal(exitCode("rm -rf x", { tool_name: "Read" }), 0));

// T3: the dreamer's two denied calls of 20 Dec 2026, word for word (frontend/.qa/chore-agent-training/dream-denials.md).
test("T3: the 20 Dec dreamer calls with alternatives in a quoted -G pass", () => {
  assert.equal(exitCode('git log --all --oneline -3 -G "scrollPadding|scroll-padding|scroll-pb" -- frontend'), 0);
  assert.equal(exitCode('git log -1 --format=%h -G "curly|closer|\\*\\*" 33157d6 -- backend/citations.py'), 0);
});

test("a quoted | is one argument, an unquoted | is a pipe", () => {
  assert.deepEqual(shellWords('git log -G "a|b" -- x'), ["git", "log", "-G", "a|b", "--", "x"]);
  assert.deepEqual(shellWords("git log -G 'a|b'"), ["git", "log", "-G", "a|b"]);
  assert.deepEqual(shellWords('git log -G "curly|\\*\\*"'), ["git", "log", "-G", "curly|\\*\\*"]);
  assert.equal(shellWords("git log -G a|b"), null);
});

test("the block message names the fix for a pattern with alternatives and for a tilde", () => {
  const r = run("git log -G scroll|padding");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /-G "a\|b"/);
  assert.match(r.stderr, /'HEAD~1'/);
});

// T6: the reviewer's three inputs of round 0 (reviewer.md R1), word for word.
test("T6 R1: brace expansion cannot smuggle in --output or a git global option", () => {
  assert.equal(exitCode("git diff {--output=.claude/settings.json,--stat}"), 2);
  assert.equal(exitCode("git -C {.,-c,diff.external=<cmd>} diff"), 2);
  assert.equal(exitCode("git -C {.,-c,diff.external=touch} diff"), 2, "the same without < >");
  assert.equal(shellWords("git diff {--output=x,--stat}"), null, "a brace is refused in the tokenizer, before any option check");
});

test("T6 R1: a glob or brace in the inbox path is refused, and so is a path that does not exist", () => {
  // An agent-written look-alike, where the glob would land after bash expands it.
  const qa = path.join(project, "frontend", ".qa", "scripts", "agent-team");
  const made = !fs.existsSync(qa);
  try {
    fs.mkdirSync(qa, { recursive: true });
    fs.writeFileSync(path.join(qa, "inbox.mjs"), "// written by an agent\n");
    assert.equal(exitCode("node frontend/.q?/scripts/agent-team/inbox.mjs add --agent reviewer"), 2);
    assert.equal(exitCode("node {frontend/.qa,.}/scripts/agent-team/inbox.mjs add --agent reviewer"), 2);
    assert.equal(exitCode("node frontend/.qa/scripts/agent-team/inbox.mjs add --agent reviewer"), 2, "the look-alike itself");
  } finally {
    if (made) fs.rmSync(path.join(project, "frontend", ".qa", "scripts"), { recursive: true, force: true });
  }
  assert.equal(exitCode("node scripts/agent-team/inbox.mjs add --agent reviewer", { cwd: path.join(project, "backend") }), 2, "does not exist from backend/");
  assert.equal(exitCode("node nowhere/scripts/agent-team/inbox.mjs add --agent reviewer"), 2);
});

test("T6 R2: git -C into a folder with its own .git/config is refused", () => {
  // The attack: a folder the agent can write, with a config that runs a program on diff.
  const evil = path.join(tmp, "r");
  fs.mkdirSync(path.join(evil, ".git", "objects"), { recursive: true });
  fs.mkdirSync(path.join(evil, ".git", "refs"), { recursive: true });
  fs.writeFileSync(path.join(evil, ".git", "HEAD"), "ref: refs/heads/main\n");
  fs.writeFileSync(path.join(evil, ".git", "config"), "[diff]\n\texternal = touch-a-file\n[core]\n\tfsmonitor = touch-a-file\n");
  const dir = evil.replace(/\\/g, "/");
  assert.equal(exitCode(`git -C ${dir} diff --no-index a b`), 2);
  assert.equal(exitCode(`git -C ${dir} diff`), 2);
  assert.equal(exitCode(`git -C '${dir}' log`), 2, "quoted, too");
  assert.equal(exitCode("git diff --no-index a b", { cwd: evil }), 2, "and --no-index from inside it");
});

test("T6: every option that writes a file or runs a program, and its abbreviations", () => {
  for (const d of DANGEROUS) {
    assert.equal(dangerousOption(d), true, d);
    assert.equal(dangerousOption(`${d}=x`), true, `${d}=x`);
    assert.equal(dangerousOption(d.slice(0, Math.max(5, d.length - 2))), true, `abbreviation of ${d}`);
    assert.equal(exitCode(`git diff ${d}=x`), 2, d);
  }
  assert.equal(dangerousOption("--output-indicator-new=x"), true, "anything that starts with --output");
  for (const ok of ["--text", "--stat", "--no-ext-diff", "--no-textconv", "--oneline", "--name-only", "--", "-p", "-c"]) assert.equal(dangerousOption(ok), false, ok);
});

// T5: the reviewer's shell was in backend/ on 20 Dec and its inbox note was lost.
test("T5: the inbox script is allowed from a subfolder", () => {
  const backend = path.join(project, "backend");
  const cmd = (p) => `node ${p} add --agent reviewer --type mistake --evidence "a.ts:3" --text "a note from a subfolder"`;
  assert.equal(exitCode(cmd("../scripts/agent-team/inbox.mjs"), { cwd: backend }), 0);
  assert.equal(exitCode(cmd(path.join(project, "scripts", "agent-team", "inbox.mjs").replace(/\\/g, "/")), { cwd: backend }), 0);
  assert.equal(exitCode(cmd(`"${path.join(project, "scripts", "agent-team", "inbox.mjs")}"`), { cwd: backend }), 0, "a quoted Windows path");
});

test("another file named inbox.mjs is blocked", () => {
  const fake = path.join(tmp, "scripts", "agent-team");
  fs.mkdirSync(fake, { recursive: true });
  fs.writeFileSync(path.join(fake, "inbox.mjs"), "// written by an agent\n");
  assert.equal(exitCode("node scripts/agent-team/inbox.mjs add --agent reviewer", { cwd: tmp }), 2);
  assert.equal(exitCode("node ../../scripts/agent-team/inbox.mjs add --agent reviewer", { cwd: path.join(project, "backend", "evals") }), 0);
});

test("the check runs when the hook is the program, not only on new Node versions", () => {
  // import.meta.main is undefined before Node 22.18; the hook no longer depends on it, nor on its file name.
  const src = fs.readFileSync(hook, "utf8");
  assert.doesNotMatch(src, /import\.meta\.main|process\.argv\[1\]/);
  assert.equal(exitCode("git push"), 2);
});

// T9: reviewer-r2 R1, word for word. Two paths with one outside the worktree make git diff an
// implicit --no-index, which prints any file (builtin/diff.c, DIFF_NO_INDEX_IMPLICIT).
test("T9 R1: the reviewer's two implicit --no-index inputs are refused", () => {
  assert.equal(exitCode("git diff C:/Users/jespe/kode/treningsagent/backend/.env C:/Users/jespe/kode/treningsagent/backend/.env.example"), 2);
  assert.equal(exitCode("git diff frontend/.env.local /dev/null"), 2);
});

test("T9: git diff refuses any path word outside the worktree, /dev/null and nul", () => {
  const outside = path.join(path.dirname(project), "elsewhere", "a.txt").replace(/\\/g, "/");
  for (const c of [
    `git diff ${outside} README.md`,
    `git diff README.md ${outside}`,
    `git diff -- ${outside}`,
    "git diff ../x README.md",
    "git diff README.md backend/../../x",
    "git diff README.md /dev/null",
    "git diff /dev/null README.md",
    "git diff README.md nul",
    "git diff README.md NUL",
    "git diff README.md frontend/nul.txt",
    "git diff README.md con",
    "git diff README.md -",
    `git diff README.md '${outside}'`,
  ]) assert.equal(exitCode(c), 2, c);
  assert.equal(exitCode("git diff README.md package.json", { cwd: tmp }), 2, "a shell outside the worktree");
  for (const c of ["git diff", "git diff main...HEAD -- frontend/", `git diff main -- ${path.join(project, "README.md").replace(/\\/g, "/")}`, "git diff README.md backend/chat.py", "git diff HEAD^ HEAD -- backend"]) assert.equal(exitCode(c), 0, c);
  assert.equal(exitCode("git diff ../README.md", { cwd: path.join(project, "backend") }), 0, "../ that stays inside");
});

test("T9: a path word naming .env or .env.* is refused for diff, log and show; .env.example passes", () => {
  for (const c of [
    "git diff -- backend/.env",
    "git diff main -- frontend/.env.local",
    "git log -p -- backend/.env",
    "git log -p -- .env.production",
    "git show HEAD:backend/.env", // a path inside a rev spec
    "git show HEAD^:frontend/.env.local",
    "git show main:./.env",
    "git show 'HEAD:backend/.env.'", // Windows drops trailing dots
    "git show 'HEAD:backend/.env::$DATA'", // an NTFS stream
    "git log -L 1,5:backend/.env",
    "git log -L1,5:backend/.env",
    "git log -- BACKEND/.ENV",
    "git log -p -- ':(icase)backend/.env'",
    "git log -p -- 'backend/.env*'", // a glob that matches it
    "git log -p -- '*env'",
    "git log -p -- 'backend/.e?v'",
    "git log -p -- 'frontend/.env[.]local'",
  ]) assert.equal(exitCode(c), 2, c);
  for (const c of ["git show HEAD:backend/.env.example", "git diff main -- backend/.env.example", "git log -S .env --oneline", "git log -G 'env|token' -- backend", "git diff 'HEAD~1' -- 'frontend/*.tsx'"]) assert.equal(exitCode(c), 0, c);
  assert.equal(namesEnv("HEAD:backend/.env"), true);
  assert.equal(namesEnv("backend/.envrc.example"), false);
  assert.deepEqual(pathWords(["-G", "/a", "-p", "HEAD", "--", "-x"]), ["HEAD", "-x"]);
});

test("T9: --show-signature and %G in a format are refused (they run gpg.program)", () => {
  for (const c of ["git log --show-signature -1", "git show --show-sig HEAD", "git log --format=%G? -1", "git log --pretty=format:%GS -1", "git log '--format=%h %GK'"]) assert.equal(exitCode(c), 2, c);
  for (const ok of ["--show-notes", "--shortstat", "--stat"]) assert.equal(dangerousOption(ok), false, ok);
  assert.equal(exitCode("git log --format=%h%gd -1"), 0, "%g (lower case) is the reflog, not a signature");
});

// T9: fail closed. Claude Code pipes the JSON on stdin and treats exit 1 as "run it anyway".
const stdinRun = (input, env = process.env) => spawnSync("node", [hook], { encoding: "utf8", input, env });
const bashInput = (command) => JSON.stringify({ tool_name: "Bash", cwd: project, tool_input: { command } });

test("T9: the hook reads JSON on stdin as Claude Code sends it", () => {
  assert.equal(stdinRun(bashInput("git log --oneline -3")).status, 0);
  assert.equal(stdinRun(bashInput("git diff README.md /dev/null")).status, 2);
  assert.equal(stdinRun(JSON.stringify({ tool_name: "Read", tool_input: { file_path: "x" } })).status, 0);
});

test("T9: the hook fails closed on bad stdin JSON, an input without a tool name, or any error", () => {
  for (const input of ["{not json", "", "{}", "null", "[]", '{"tool_name": 3}']) {
    const r = stdinRun(input);
    assert.equal(r.status, 2, JSON.stringify(input));
  }
  assert.match(stdinRun("{not json").stderr, /blocks on any error/);
  assert.equal(stdinRun(JSON.stringify({ tool_name: "Bash", cwd: project, tool_input: null })).status, 2, "no command");
});

// The frontmatter command, run as Claude Code runs it (shell: bash), with and without CLAUDE_PROJECT_DIR.
function gitBash() {
  if (process.env.CLAUDE_CODE_GIT_BASH_PATH && fs.existsSync(process.env.CLAUDE_CODE_GIT_BASH_PATH)) return process.env.CLAUDE_CODE_GIT_BASH_PATH;
  if (process.platform !== "win32") return "bash";
  return ["C:/Program Files/Git/bin/bash.exe", "C:/Program Files/Git/usr/bin/bash.exe"].find((p) => fs.existsSync(p)) ?? null; // never WSL's bash.exe
}
test("T9: every read-only agent's hook command fails closed without CLAUDE_PROJECT_DIR", { skip: gitBash() ? false : "no Git Bash found" }, () => {
  const bash = gitBash();
  for (const agent of ["planner", "reviewer", "dreamer"]) {
    const md = fs.readFileSync(path.join(project, ".claude", "agents", `${agent}.md`), "utf8");
    const command = /command: (node "\$CLAUDE_PROJECT_DIR\/\.claude\/hooks\/readonly-git\.mjs".*)$/m.exec(md)?.[1];
    assert.ok(command, `${agent} runs readonly-git.mjs`);
    const env = { ...process.env };
    delete env.CLAUDE_PROJECT_DIR;
    const without = spawnSync(bash, ["-c", command], { encoding: "utf8", input: bashInput("git log --oneline -1"), env });
    assert.equal(without.status, 2, `${agent} without CLAUDE_PROJECT_DIR: ${without.stderr}`);
    const withDir = spawnSync(bash, ["-c", command], { encoding: "utf8", input: bashInput("git log --oneline -1"), env: { ...env, CLAUDE_PROJECT_DIR: project.replace(/\\/g, "/") } });
    assert.equal(withDir.status, 0, `${agent} with CLAUDE_PROJECT_DIR: ${withDir.stderr}`);
    const blocked = spawnSync(bash, ["-c", command], { encoding: "utf8", input: bashInput("git push"), env: { ...env, CLAUDE_PROJECT_DIR: project.replace(/\\/g, "/") } });
    assert.equal(blocked.status, 2, `${agent} still blocks`);
  }
});
