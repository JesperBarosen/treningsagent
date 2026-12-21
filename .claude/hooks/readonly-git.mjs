// PreToolUse hook for read-only subagents (planner, reviewer, dreamer). The rules and their
// reasons are in readonly-git-check.mjs; this file only runs them.
//
// It fails closed: bad stdin JSON, an input without a tool name, a failed import or any other
// error exits 2 (block). For PreToolUse, Claude Code treats exit 1 as a non-blocking error and
// runs the command, so no path out of here may end in exit 1. The agents' frontmatter adds
// `|| exit 2`, which covers the one case this file cannot: a missing CLAUDE_PROJECT_DIR, where
// node cannot find this file at all.
let report = (message) => {
  process.stderr.write(message.trimEnd() + "\n");
  process.exit(2);
};
try {
  const lib = await import("./lib.mjs");
  report = lib.report;
  const { allowed, BLOCK_MESSAGE } = await import("./readonly-git-check.mjs");
  const input = await lib.readInput();
  if (!input || typeof input !== "object" || typeof input.tool_name !== "string") throw new Error("hook input has no tool_name");
  if (input.tool_name !== "Bash") process.exit(0);
  const command = String(input.tool_input?.command ?? "");
  if (!allowed(command, input.cwd)) report(BLOCK_MESSAGE);
  process.exit(0);
} catch (err) {
  report(`Blocked: the read-only hook could not check this command (${String(err?.message ?? err).slice(0, 200)}). It blocks on any error.`);
}
