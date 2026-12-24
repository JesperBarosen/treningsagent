// PreToolUse guard: blocks tool calls that break a rule in CLAUDE.md.
// - Edit/Write/MultiEdit/Read of .env and .env.* (.env.example is allowed)
// - Edit/Write/MultiEdit of backend/uv.lock and frontend/package-lock.json
// - Edit/Write/MultiEdit under .claude/agent-memory/ unless the branch is dream/*
// - git commit / git push on main, and git push to main from any branch
// - git push of a dream (its branch, or a commit of it under another name) to any repo but the private one
// Exit 2 blocks the call and shows the message to Claude; exit 0 allows it.
import fs from "node:fs";
import path from "node:path";
import { readInput, report, nativePath, git } from "./lib.mjs";
import { holdsDream, isPrivateUrl } from "../../scripts/agent-team/dream-remote.mjs";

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
    if (publishesDream(words)) {
      report(
        `Blocked: publish-dream.mjs makes a dream public, and only the user runs it, in their own terminal. ` +
          `docs/agent-team.md, "From private to public". You may run it with --dry-run.`,
      );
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
    if (sub === "push" || sub === "send-pack") checkDream(dir, words, i);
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

// Does this command start the publish script, also by an import in node -e or through another shell? A command
// that only names the script passes, such as an inbox note about it.
function publishesDream(words) {
  const start = words.findIndex((w) => !/^(winpty|env|time|nohup)$/i.test(w) && !/^\w+=/.test(w));
  const [cmd = "", ...args] = words.slice(Math.max(start, 0));
  const name = path.posix.basename(cmd.replace(/\\/g, "/")).toLowerCase().replace(/\.exe$/, "");
  const harmless = args.some((w) => ["--dry-run", "--install-hook", "--check"].includes(w));
  if (["bash", "sh", "cmd", "powershell", "pwsh"].includes(name)) return args.some((w) => /\bnode\b.*publish-dream\.mjs(?!.*--(dry-run|install-hook))/.test(w));
  if (["node", "bun", "deno"].includes(name)) {
    if (args.some((w) => /^(-e|-p|-pe|--eval|--print)(=|$)/.test(w))) return args.some((w) => /publish-dream|publishDream/.test(w));
    return !harmless && /(^|[\\/])publish-dream\.mjs$/.test(args.find((w) => /\.[cm]?js$/.test(w)) ?? "");
  }
  return false;
}

// A dream reaches the public repo only through publish-dream.mjs, which the user runs. Git's own pre-push
// hook (scripts/agent-team/pre-push.sh) holds the same rule, so nothing may switch that hook off.
function checkDream(dir, words, at) {
  const block = (why) =>
    report(
      `Blocked: ${why}. docs/agent-team.md, "From private to public": a dream goes only to the private repo ` +
        `(remote dreams). The user makes it public with node scripts/agent-team/publish-dream.mjs.`,
    );
  if (words[at] === "send-pack") block("git send-pack skips the pre-push check");
  if (words.includes("--no-verify") || words.some((w) => /core\.hookspath/i.test(w))) block("this push skips the pre-push check");
  const rest = words.slice(at + 1);
  if (rest.includes("--delete") || rest.includes("-d")) return; // a deleted branch sends nothing
  const plain = rest.filter((w, i) => !w.startsWith("-") && !["-o", "--push-option", "--receive-pack", "--exec", "--repo"].includes(rest[i - 1]));
  const branch = git(dir, ["branch", "--show-current"]) || "HEAD";
  const repo = rest.find((w) => w.startsWith("--repo="))?.slice(7) ?? (rest.includes("--repo") ? rest[rest.indexOf("--repo") + 1] : null);
  const remote = plain[0] ?? repo ?? (git(dir, ["config", `branch.${branch}.pushRemote`]) || git(dir, ["config", "remote.pushDefault"]) || git(dir, ["config", `branch.${branch}.remote`]) || "origin");
  if (isPrivateUrl(git(dir, ["remote", "get-url", "--push", "--all", remote]) || remote)) return;
  const refs = plain.slice(1);
  const every = rest.some((w) => ["--all", "--branches", "--mirror", "--tags"].includes(w)) || refs.some((r) => r.includes("*") || /^\+?:$/.test(r));
  if (every && git(dir, ["for-each-ref", "refs/heads/dream"])) block("this push takes every branch or tag, and a dream branch is here");
  for (const ref of refs.length ? refs : [branch]) {
    const [from, to = ""] = ref.replace(/^\+/, "").split(":");
    if (!from) continue; // ":name" deletes
    const source = from === "HEAD" || from === "@" ? branch : from;
    // base/<date> holds the dream after its merge in the private repo.
    if ([source, to].some((r) => /^(refs\/)?(heads\/)?(dream|base)\//.test(r))) block(`git push of ${ref} to ${remote}`);
    if (holdsDream(dir, source)) block(`${ref} holds a commit of a dream`);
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
