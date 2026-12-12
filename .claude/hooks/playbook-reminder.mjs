// Reminds the user to log new Claude Code tools in claude-code-playbook.md.
// - PostToolUse (Edit/Write/MultiEdit): a reminder when a skill, agent, hook or
//   .claude/settings.json changed, once per item per session.
// - SessionStart: a summary of what earlier sessions changed, shown once.
// The playbook itself is never read or written. Always exits 0: a reminder must
// not block or fail anything, so errors are swallowed too.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readInput, nativePath, git, mainFolder } from "./lib.mjs";

const PLAYBOOK = "claude-code-playbook.md";
const ASK = "what it does, how to run it, why you chose it, and whether it is reusable for the toolkit repo";
const WEEK = 7 * 24 * 60 * 60 * 1000;

// The item a path (relative to the repo root) belongs to, such as
// "skill open-pr" or "hook guard.mjs", or null when there is nothing to log.
export function itemFor(relPath) {
  const p = relPath.replace(/\\/g, "/");
  if (p === ".claude/settings.json") return "settings.json";
  const m = /^\.claude\/(skills|agents|hooks)\/([^/]+)/.exec(p);
  if (!m) return null;
  const [, folder, name] = m;
  if (folder === "skills") return `skill ${name}`;
  if (folder === "agents") return `agent ${name.replace(/\.md$/, "")}`;
  return `hook ${name.replace(/\.test(\.\w+)$/, "$1")}`; // a hook's test counts as the hook
}

if (import.meta.main) {
  try {
    const input = await readInput();
    const repo = mainFolder(import.meta.dirname);
    if (repo) {
      if (input.hook_event_name === "SessionStart") summarize(repo);
      else remind(repo, input);
    }
  } catch {
    // Never fail the tool call or the session start.
  }
}

function remind(repo, input) {
  const file = path.resolve(nativePath(input.tool_input?.file_path ?? ""));
  const root = git(path.dirname(file), ["rev-parse", "--show-toplevel"]);
  if (!root || mainFolder(root) !== repo) return; // another repo, or ~/.claude
  const item = itemFor(path.relative(root, file));
  if (!item) return;

  // Each session has a file: { item: true once the summary has shown it }.
  const session = String(input.session_id ?? "unknown").replace(/[^\w-]/g, "");
  const stateFile = path.join(stateFolder(repo), `${session}.json`);
  const items = readState(stateFile);
  if (item in items) return;
  writeState(stateFile, { ...items, [item]: false });

  show(
    "PostToolUse",
    `Remember ${PLAYBOOK}: ${item} changed. Add or update its line with ${ASK}. Do it in the same PR.`,
    `The user keeps ${PLAYBOOK} themselves: do not read or write it. In your final summary, remind them ` +
      `to log "${item}" there and offer to draft the line (${ASK}).`,
  );
}

function summarize(repo) {
  const folder = stateFolder(repo);
  if (!fs.existsSync(folder)) return;
  const pending = new Set();
  for (const name of fs.readdirSync(folder)) {
    const stateFile = path.join(folder, name);
    const items = readState(stateFile);
    const unseen = Object.keys(items).filter((item) => !items[item]);
    for (const item of unseen) pending.add(item);
    if (unseen.length) writeState(stateFile, Object.fromEntries(Object.keys(items).map((item) => [item, true])));
    else if (Date.now() - fs.statSync(stateFile).mtimeMs > WEEK) fs.rmSync(stateFile);
  }
  if (!pending.size) return;

  const list = [...pending].sort().join(", ");
  show(
    "SessionStart",
    `Remember ${PLAYBOOK}: changed since the last summary: ${list}. Each needs a line with ${ASK}.`,
    `Earlier sessions changed ${list}. The user logs these in ${PLAYBOOK} themselves: do not read or write it, ` +
      `but offer to draft the lines if they ask.`,
  );
}

// systemMessage goes to the user, additionalContext to Claude.
function show(hookEventName, systemMessage, additionalContext) {
  process.stdout.write(JSON.stringify({ systemMessage, hookSpecificOutput: { hookEventName, additionalContext } }));
}

// Temp folder shared by the repo's worktrees.
function stateFolder(repo) {
  const id = crypto.createHash("sha256").update(repo).digest("hex").slice(0, 12);
  return path.join(os.tmpdir(), "claude-playbook-reminder", id);
}

function readState(stateFile) {
  try {
    return JSON.parse(fs.readFileSync(stateFile, "utf8"));
  } catch {
    return {};
  }
}

function writeState(stateFile, items) {
  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  fs.writeFileSync(stateFile, JSON.stringify(items));
}
