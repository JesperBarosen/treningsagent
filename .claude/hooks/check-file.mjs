// PostToolUse check after Edit/Write/MultiEdit, on the one file that changed:
// - frontend/**/*.ts(x): ESLint, errors only (--quiet)
// - backend/**/*.py: py_compile with the backend venv's Python
// Errors go back to Claude with exit 2 (the edit already happened; nothing is
// blocked). Warnings and missing tools are ignored (exit 0).
// In a worktree without frontend/node_modules or backend/.venv, the main
// folder's are used.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { readInput, report, nativePath, git, mainFolder } from "./lib.mjs";

const input = await readInput();
const file = path.resolve(nativePath(input.tool_input?.file_path ?? ""));
if (!fs.existsSync(file)) process.exit(0);

const root = git(path.dirname(file), ["rev-parse", "--show-toplevel"]);
if (!root) process.exit(0);
const rel = path.relative(root, file).replace(/\\/g, "/");

if (/^frontend\/(?!node_modules\/|\.next\/).*\.tsx?$/.test(rel)) lint(root, rel);
if (/^backend\/(?!\.venv\/).*\.py$/.test(rel)) compile(root);
process.exit(0);

function lint(root, rel) {
  const eslintIn = (folder) => path.join(folder, "frontend", "node_modules", "eslint", "bin", "eslint.js");
  let result;
  if (fs.existsSync(eslintIn(root))) {
    result = spawnSync(process.execPath, [eslintIn(root), "--quiet", "--no-warn-ignored", file], {
      cwd: path.join(root, "frontend"),
      encoding: "utf8",
      timeout: 25000,
    });
  } else {
    // Lint the worktree's text with the main folder's ESLint and config,
    // as if the file sat at the same path there.
    const main = mainFolder(root);
    if (!main || !fs.existsSync(eslintIn(main))) process.exit(0);
    const asFile = path.join(main, rel);
    result = spawnSync(
      process.execPath,
      [eslintIn(main), "--quiet", "--no-warn-ignored", "--stdin", "--stdin-filename", asFile],
      { cwd: path.join(main, "frontend"), input: fs.readFileSync(file, "utf8"), encoding: "utf8", timeout: 25000 },
    );
    result.stdout = (result.stdout ?? "").split(asFile).join(file);
  }
  if (result.error || result.status === 1 || result.status === 2) {
    const out = (result.stdout || result.stderr || String(result.error ?? "")).trim();
    report(`ESLint found errors in ${rel}:\n${out}`);
  }
}

function compile(root) {
  const pythonIn = (folder) => path.join(folder, "backend", ".venv", "Scripts", "python.exe");
  const python = [root, mainFolder(root)].filter(Boolean).map(pythonIn).find((p) => fs.existsSync(p));
  if (!python) process.exit(0);
  const result = spawnSync(python, ["-m", "py_compile", file], { encoding: "utf8", timeout: 15000 });
  if (result.status !== 0) report(`Python syntax error in ${path.relative(root, file)}:\n${result.stderr.trim()}`);
}
