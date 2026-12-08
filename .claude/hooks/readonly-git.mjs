// PreToolUse hook for read-only subagents (design-reviewer): Bash may run only
// `git diff`, `git log` and `git show`, one command, with no redirects or
// options that write files or run programs. Exit 2 blocks anything else.
import { readInput, report } from "./lib.mjs";

const input = await readInput();
if (input.tool_name !== "Bash") process.exit(0);
const command = (input.tool_input?.command ?? "").trim();

const words = [...command.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
let i = 1;
if (words[1] === "-C") i = 3; // git -C <dir> ...
const ok =
  !/[;&|<>`\n]|\$\(/.test(command) &&
  words[0] === "git" &&
  ["diff", "log", "show"].includes(words[i]) &&
  !words.some((w) => /^--(output|ext-diff)\b/.test(w)); // global options like -c fail the subcommand test

if (!ok) {
  report(
    `Blocked: this agent is read-only. Bash may run only one "git diff", "git log" or "git show" ` +
      `command, without pipes, redirects or --output. Use Read, Grep and Glob for everything else.`,
  );
}
