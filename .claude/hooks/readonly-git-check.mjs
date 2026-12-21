// The check behind readonly-git.mjs (the PreToolUse hook for read-only subagents: planner,
// reviewer, dreamer). Bash may run only `git diff`, `git log` and `git show`, or one
// `node scripts/agent-team/inbox.mjs add|used` call (the agent's inbox note). One command, no
// redirects, no git global options, no option that writes a file or runs a program, and no
// path that reads a file outside this worktree or a .env file.
//
// This is a security boundary, so it is an allowlist: the command is split the way bash splits
// it, and anything bash would expand after this check is refused, never "read past".
// - Outside quotes a word may hold only  A-Z a-z 0-9 . _ / : = @ % + , ^ -  (UNQUOTED below).
//   That covers paths, refs (HEAD^, HEAD:path), --format=%h and -L 1,5:file. It leaves out
//   every character bash treats specially in a word: globs (* ? [ ]), braces ({ }), tilde (~),
//   $, backslash, backtick, ! and #, and the operators ; & | < > ( ). Quote such text instead.
// - Inside single quotes everything is literal.
// - Inside double quotes `$` and backticks are refused (expansion). A backslash is allowed only
//   where bash keeps it as text (before a character other than $ ` " \), so -G "a|\*\*" works.
// - A newline or carriage return is refused anywhere.
// The functions live here, not in the hook file, so the hook file always runs its check
// (importing it is never a way to skip it).
import path from "node:path";
import fs from "node:fs";
import { nativePath } from "./lib.mjs";

const UNQUOTED = /^[A-Za-z0-9._/:=@%+,^-]$/;

// Returns the argument words, or null when the command is not one plain command.
export function shellWords(command) {
  if (/[\r\n]/.test(command)) return null;
  const words = [];
  let cur = null; // null: between words
  let mode = "plain"; // plain | single | double
  const push = (ch) => (cur = (cur ?? "") + ch);
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (mode === "single") {
      if (ch === "'") mode = "plain";
      else push(ch);
      continue;
    }
    if (mode === "double") {
      if (ch === '"') mode = "plain";
      else if (ch === "$" || ch === "`") return null; // expansion or command substitution
      else if (ch === "\\") {
        const next = command[i + 1];
        if (next === undefined || '$`"\\'.includes(next)) return null; // an escape: refused, not decoded
        push(ch); // bash keeps this backslash as text; the next character is read on its own
      } else push(ch);
      continue;
    }
    if (ch === "'") {
      mode = "single";
      cur = cur ?? "";
    } else if (ch === '"') {
      mode = "double";
      cur = cur ?? "";
    } else if (ch === " " || ch === "\t") {
      if (cur !== null) words.push(cur);
      cur = null;
    } else if (UNQUOTED.test(ch)) push(ch);
    else return null;
  }
  if (mode !== "plain") return null; // an open quote
  if (cur !== null) words.push(cur);
  return words;
}

// The project (worktree) root: this file lives in <project>/.claude/hooks.
export const ROOT = path.resolve(import.meta.dirname, "..", "..");
const INBOX = path.join(ROOT, "scripts", "agent-team", "inbox.mjs");
const same = (a, b) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);
const resolveFrom = (cwd, p) => path.resolve(nativePath(cwd || process.cwd()), nativePath(p));

// True only for a path that resolves, from the agent's shell folder, to this project's inbox
// script, and only when that file exists. From backend/ that is "../scripts/agent-team/inbox.mjs".
export function isInboxScript(arg, cwd, inbox = INBOX) {
  if (!arg || !fs.existsSync(inbox)) return false;
  return same(path.normalize(resolveFrom(cwd, arg)), path.normalize(inbox));
}

// True when `full` (an absolute path) is the root or inside it.
export function insideRoot(full, root = ROOT) {
  const rel = path.relative(root, full);
  return rel === "" || (!path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + path.sep) && !rel.startsWith("../"));
}

// Subcommand options of git diff/log/show that write a file or can run a program:
// --output writes a file; --ext-diff and --textconv run configured programs; --no-index
// diffs any two files outside the repo (with a config-defined driver, that runs one too);
// --show-signature runs gpg.program. --exec-path, --git-dir, --work-tree and --namespace are
// global options; they are listed as well in case git ever reads them after the subcommand.
// Git accepts unique abbreviations (--outp=x), so a prefix of one of these is refused too,
// except a real option that is safe.
export const DANGEROUS = ["--output", "--ext-diff", "--textconv", "--no-index", "--show-signature", "--exec-path", "--git-dir", "--work-tree", "--namespace"];
const SAFE_PREFIXES = new Set(["--text"]); // -a; it is a prefix of --textconv
export function dangerousOption(word) {
  if (!word.startsWith("--") || word === "--") return false;
  const name = word.split("=")[0];
  if (SAFE_PREFIXES.has(name)) return false;
  return DANGEROUS.some((d) => name.startsWith(d) || (name.length >= 3 && d.startsWith(name)));
}

// Options whose next word is a regex, not a path.
const REGEX_VALUE = new Set(["-G", "-S", "-I"]);

// The words git may read as a path (or a rev:path): every word after `--`, and before it every
// word that is not an option or the regex after -G/-S/-I. A path attached to -L or -O counts too.
export function pathWords(args) {
  const out = [];
  let paths = false;
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    if (paths) out.push(w);
    else if (w === "--") paths = true;
    else if (REGEX_VALUE.has(w)) i++;
    else if (/^-[LO]./.test(w)) out.push(w.slice(2));
    else if (!w.startsWith("-") || w === "-") out.push(w);
  }
  return out;
}

// Windows device names: `nul` is a file that is not in the repo, in any folder, with any extension.
const DEVICE = /^(nul|con|prn|aux|com\d|lpt\d|conin\$|conout\$)(\..*)?$/i;
// A path segment that names an env file (Windows ignores trailing dots and spaces in a name).
const envName = (seg) => {
  const s = seg.toLowerCase().replace(/[. ]+$/, "");
  return s === ".env" || (s.startsWith(".env.") && s !== ".env.example");
};
// A glob pathspec that could match an env file. [..] is read as any one character (stricter).
const ENV_SAMPLES = [".env", ".env.local", ".env.production", "backend/.env", "frontend/.env.local", "a/b/.env.test"];
function globMatchesEnv(pattern) {
  if (!/[*?[]/.test(pattern)) return false;
  const re = new RegExp(
    "^" + pattern.replace(/\[[^\]]*\]?/g, "\0").replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".").replace(/\0/g, ".") + "$",
    "i",
  );
  return ENV_SAMPLES.some((s) => re.test(s) || re.test(s.split("/").pop()));
}

// True when a word names a .env or .env.* file (not .env.example) anywhere: as a path, after a
// rev's colon (HEAD:backend/.env), after -L's colon, after pathspec magic, or as a glob.
export function namesEnv(word) {
  const stripped = word.replace(/^:(\([^)]*\)|[!^/])*/, ""); // pathspec magic, e.g. :(icase) or :!
  if (stripped.split(/[/\\:=,]/).some(envName)) return true;
  return [stripped, ...stripped.split(":")].some(globMatchesEnv);
}

// Why a git diff/log/show command is refused, or null. `cwd` is the agent's shell folder.
export function gitProblem(args, cwd) {
  const shell = resolveFrom(cwd, ".");
  if (!insideRoot(shell)) return "the shell is not inside this worktree";
  if (args.some(dangerousOption)) return "an option that writes a file or runs a program";
  // %G (signature placeholders in --format/--pretty) runs gpg.program, like --show-signature.
  if (args.some((w) => w.includes("%G"))) return "%G in a format runs gpg";
  for (const w of pathWords(args)) {
    if (namesEnv(w)) return `"${w}" names a .env file`;
    // git diff with two paths, one outside the worktree, turns into --no-index on its own and
    // prints any file (builtin/diff.c, DIFF_NO_INDEX_IMPLICIT). log and show only error on such
    // a path, but the same rule keeps the hook simple and strict.
    if (w === "-" || w === "/dev/null" || w.split(/[/\\:]/).some((s) => DEVICE.test(s))) return `"${w}" is not a file in the worktree`;
    if (!insideRoot(resolveFrom(cwd, w))) return `"${w}" is outside the worktree`;
  }
  return null;
}

export function allowed(command, cwd) {
  const words = shellWords(command.trim());
  if (!words || !words.length) return false;
  if (words[0] === "node") return isInboxScript(words[1], cwd) && ["add", "used"].includes(words[2]);
  if (words[0] !== "git") return false;
  // The subcommand comes right after "git": no -C, -c, --exec-path, -p or any other global option.
  return ["diff", "log", "show"].includes(words[1]) && gitProblem(words.slice(2), cwd) === null;
}

export const BLOCK_MESSAGE =
  `Blocked: this agent is read-only. Bash may run only one "git diff", "git log" or "git show" ` +
  `command (no "git -C" or other option before the subcommand), or ` +
  `"node scripts/agent-team/inbox.mjs add|used" (from a subfolder: ` +
  `"node ../scripts/agent-team/inbox.mjs" or the absolute path). No pipes, redirects, cd, ` +
  `--output, --ext-diff, --textconv, --no-index, --show-signature or %G. Every path must be ` +
  `inside this worktree (no /dev/null or nul) and must not name a .env file. Outside quotes a ` +
  `word may hold only letters, digits and . _ / : = @ % + , ^ - ; put anything else in single ` +
  `quotes (e.g. 'HEAD~1', '*.ts'). Inside double quotes, no $, backticks or backslash escapes. ` +
  `A -G or -S pattern with alternatives goes in quotes: -G "a|b". ` +
  `Use Read, Grep and Glob for everything else.`;
