// Shared helpers for the hook scripts in .claude/hooks.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

// The hook's JSON input: from a file given as the first argument (for tests),
// otherwise from stdin, which is how Claude Code passes it.
export async function readInput() {
  if (process.argv[2]) return JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
  let data = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) data += chunk;
  return JSON.parse(data || "{}");
}

// Report to Claude and stop. Exit 2 makes Claude Code show stderr to Claude:
// a PreToolUse hook blocks the call, a PostToolUse hook only reports.
export function report(message) {
  process.stderr.write(message.trimEnd() + "\n");
  process.exit(2);
}

// Git Bash paths (/c/Users/...) to Windows paths (C:/Users/...).
export function nativePath(p) {
  const m = /^\/([a-zA-Z])(\/.*)?$/.exec(p);
  return m ? `${m[1].toUpperCase()}:${m[2] ?? "/"}` : p;
}

export function git(dir, args) {
  try {
    return execFileSync("git", ["-C", dir, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
    }).trim();
  } catch {
    return null;
  }
}

// The main folder of the repo (the first worktree), found from any worktree.
// Worktrees share its node_modules and backend/.venv when they have none.
export function mainFolder(dir) {
  const common = git(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  return common ? path.dirname(common) : null;
}
