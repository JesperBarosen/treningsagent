// PreToolUse guard: blocks tool calls that break a rule in CLAUDE.md.
// - Edit/Write/MultiEdit/Read of .env and .env.* (.env.example is allowed)
// - Edit/Write/MultiEdit of backend/uv.lock and frontend/package-lock.json
// - Edit/Write/MultiEdit under .claude/agent-memory/ unless the branch is dream/*
// - git commit / git push on main, and git push to main from any branch
// Exit 2 blocks the call and shows the message to Claude; exit 0 allows it.
import fs from "node:fs";
import path from "node:path";
import { readInput, report, nativePath, git } from "./lib.mjs";

const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit"]);
const SHELL_TOOLS = new Set(["Bash", "PowerShell"]);
const LOCK_FILES = ["backend/uv.lock", "frontend/package-lock.json"];

const input = await readInput();
const tool = input.tool_name;
const toolInput = input.tool_input ?? {};
const inputCwd = input.cwd ?? process.cwd();

if (EDIT_TOOLS.has(tool) || tool === "Read") checkFile(toolInput.file_path ?? "");
if (SHELL_TOOLS.has(tool)) checkCommand(toolInput.command ?? "", input.cwd ?? process.cwd());
process.exit(0);

function checkFile(filePath) {
  const p = nativePath(filePath).replace(/\\/g, "/");
  const base = path.posix.basename(p);
  if (/^\.env(\..+)?$/.test(base) && base !== ".env.example") {
    report(
      `Blocked: ${tool} on ${base}. CLAUDE.md, "Secrets": never print or commit secrets; ` +
        `.env files stay private. Ask the user to change it themselves (.env.example is allowed).`,
    );
  }
  // A relative path counts from the tool's folder, so ".claude/agent-memory/x" cannot slip through.
  checkMemory(path.resolve(nativePath(inputCwd), nativePath(filePath)).replace(/\\/g, "/"));
  if (EDIT_TOOLS.has(tool) && LOCK_FILES.some((lock) => p.toLowerCase().endsWith("/" + lock))) {
    report(
      `Blocked: ${tool} on ${base}. CLAUDE.md, "Commits": lock files change only through ` +
        `the package manager (npm install, uv add), never by hand.`,
    );
  }
}

function checkMemory(p) {
  if (!EDIT_TOOLS.has(tool) || !/\/\.claude\/agent-memory(-local)?\//i.test(p)) return;
  let dir = path.dirname(p);
  while (!fs.existsSync(dir) && path.dirname(dir) !== dir) dir = path.dirname(dir);
  const branch = git(dir, ["branch", "--show-current"]) ?? "";
  if (!branch.startsWith("dream/")) {
    report(
      `Blocked: ${tool} on ${path.posix.basename(p)} under .claude/agent-memory/. docs/agent-team.md, "Memory": ` +
        `agent memory changes only on dream/* branches, through /dream. During a session write a note ` +
        `with node scripts/agent-team/inbox.mjs instead.`,
    );
  }
}

// A shell command that names the memory folder and writes, moves or deletes something.
// (A function, not a const: the top of this file calls checkCommand before a const below it would exist.)
function writesFiles(command) {
  return /(?<!\d)>|\btee\b|\bsed\s+-\w*i|\b(mv|cp|rm|del|rmdir|ln|truncate|install|touch)\b|\b(Set-Content|Add-Content|Out-File|New-Item|Remove-Item|Move-Item|Copy-Item|Clear-Content)\b|\bgit\s+(checkout|restore|apply|stash|rm|mv)\b/i.test(command);
}

function checkCommand(command, startCwd) {
  let cwd = nativePath(startCwd);
  if (/\.claude[\\/]+agent-memory/i.test(command) && writesFiles(command.replace(/\d?>&\d/g, ""))) {
    const branch = git(cwd, ["branch", "--show-current"]) ?? "";
    if (!branch.startsWith("dream/")) {
      report(
        `Blocked: a shell command that writes to .claude/agent-memory/. docs/agent-team.md, "Memory": agent memory ` +
          `changes only on dream/* branches, through /dream. During a session write a note with ` +
          `node scripts/agent-team/inbox.mjs instead.`,
      );
    }
  }
  for (const segment of splitSegments(command)) {
    const words = tokenize(segment);
    while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) words.shift(); // FOO=bar git ...
    if (!words.length) continue;
    const first = words[0].toLowerCase();

    if (["cd", "pushd", "set-location", "sl", "push-location"].includes(first)) {
      const target = words.slice(1).find((w) => !w.startsWith("-"));
      if (target) cwd = path.resolve(cwd, nativePath(target.replace(/^~/, process.env.HOME ?? "~")));
      continue;
    }
    if (first !== "git" && first !== "git.exe") continue;

    // Global options before the subcommand; -C changes the folder.
    let dir = cwd;
    let i = 1;
    while (i < words.length && words[i].startsWith("-")) {
      if (words[i] === "-C") {
        dir = path.resolve(dir, nativePath(words[i + 1] ?? "."));
        i += 2;
      } else if (words[i] === "-c") i += 2;
      else i += 1;
    }
    const sub = words[i];
    if (sub !== "commit" && sub !== "push") continue;

    const branch = git(dir, ["branch", "--show-current"]);
    if (branch === "main") {
      report(
        `Blocked: git ${sub} on main (in ${dir}). CLAUDE.md, "Branches": every change goes on ` +
          `its own branch from the latest main; never commit or push directly to main.`,
      );
    }
    if (sub === "push" && words.slice(i + 1).some((w) => /(^|:)(refs\/heads\/)?main$/.test(w))) {
      report(
        `Blocked: git push to main. CLAUDE.md, "Branches": never commit or push directly to main; ` +
          `open a PR instead.`,
      );
    }
  }
}

// Split a shell line into commands on ; && || | and newlines, outside quotes.
function splitSegments(command) {
  const parts = [];
  let cur = "";
  let quote = null;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote) {
      if (c === quote) quote = null;
      cur += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      cur += c;
    } else if (c === ";" || c === "\n" || c === "|" || (c === "&" && command[i + 1] === "&")) {
      if (command[i + 1] === c) i++;
      parts.push(cur);
      cur = "";
    } else cur += c;
  }
  parts.push(cur);
  return parts.map((s) => s.trim().replace(/^[({]\s*/, "")).filter(Boolean);
}

function tokenize(segment) {
  return [...segment.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
}
