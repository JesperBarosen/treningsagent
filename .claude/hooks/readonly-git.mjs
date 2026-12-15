// PreToolUse hook for read-only subagents (planner, reviewer): Bash may run only
// `git diff`, `git log` and `git show`, or one `node scripts/agent-team/inbox.mjs`
// call (the agent's inbox note). One command, with no redirects or options that
// write files or run programs. Exit 2 blocks anything else.
import { readInput, report } from "./lib.mjs";

const input = await readInput();
if (input.tool_name !== "Bash") process.exit(0);
const command = (input.tool_input?.command ?? "").trim();

const words = [...command.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
let i = 1;
if (words[1] === "-C") i = 3; // git -C <dir> ...
const clean = !/[;&|<>`\n]|\$\(/.test(command);
const inbox =
  clean &&
  words[0] === "node" &&
  /^(\.\/)?scripts\/agent-team\/inbox\.mjs$/.test(words[1] ?? "") &&
  ["add", "used"].includes(words[2]);
const gitRead =
  clean &&
  words[0] === "git" &&
  ["diff", "log", "show"].includes(words[i]) && // global options like -c fail this test
  !words.some((w) => /^--(output|ext-diff)\b/.test(w));

if (!inbox && !gitRead) {
  report(
    `Blocked: this agent is read-only. Bash may run only one "git diff", "git log" or "git show" ` +
      `command, or "node scripts/agent-team/inbox.mjs add|used", without pipes, redirects or ` +
      `--output. Do not use ; | & < > or backticks, even inside an inbox --text. Use Read, Grep and Glob ` +
      `for everything else.`,
  );
}
