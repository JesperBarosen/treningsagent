// PreToolUse hook for the evaluators (reviewer, qa): they grade code, they never
// change it. Write is allowed only inside a .qa/ folder (gitignored evidence:
// reports, screenshots, throwaway flows); Edit is blocked. Exit 2 blocks.
import path from "node:path";
import { nativePath, readInput, report } from "./lib.mjs";

const input = await readInput();
const tool = input.tool_name;
if (!["Write", "Edit", "MultiEdit", "NotebookEdit"].includes(tool)) process.exit(0);

const file = input.tool_input?.file_path ?? input.tool_input?.notebook_path ?? "";
// Resolve first, so ".qa/../app/page.tsx" counts as app/page.tsx.
const parts = file ? path.resolve(input.cwd ?? process.cwd(), nativePath(file)).split(/[\\/]+/) : [];

if (tool !== "Write" || !parts.slice(0, -1).includes(".qa")) {
  report(
    `Blocked: an evaluator never changes code. Write only inside a .qa/ folder ` +
      `(frontend/.qa/<branch>/). Put a finding in your report instead of fixing it.`,
  );
}
