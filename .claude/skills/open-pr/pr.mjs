// The parts of opening a PR that a program can do. Shared by /open-pr and /ship.
//   node .claude/skills/open-pr/pr.mjs checks [--uncommitted] [--again]
//        runs the checks the branch needs, stops at the first failure. A check that passed on
//        exactly these files before (another branch, a builder, /ship) is not run again;
//        --again runs it anyway, --uncommitted includes work that is not committed yet.
//        When Windows blocks a file, eval lint and pytest are "not run here" (windows-block.mjs) and
//        the other checks go on. GitHub runs those two, and /ship merges only when it did
//   node .claude/skills/open-pr/pr.mjs create <proposal.json> [--dry-run]
//        pushes, publishes the screenshots, creates the PR and sets the board
// The proposal is what Claude wrote and the user said OK to (proposal.md, "The proposal file").
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { holdsDream } from "../../../scripts/agent-team/dream-remote.mjs";
import { facts } from "./pr-facts.mjs";
import { push as pushShots, repoName, shotFiles, slug, table } from "./pr-screenshots.mjs";
import { blocked } from "./windows-block.mjs";

const BOARD = path.join(import.meta.dirname, "board.mjs");
const BOARD_FIELDS = ["priority", "size", "phase"];

export const evidenceDir = (root, branch) => path.join(root, "frontend", ".qa", slug(branch));
export const show = (args) => args.map((a) => (/[\s|"#<>]/.test(a) ? JSON.stringify(a) : a)).join(" ");

export function exec(cmd, args, { cwd } = {}) {
  try {
    return execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 28 }).trim();
  } catch (e) {
    throw new Error(`${cmd} ${args.slice(0, 3).join(" ")}: ${String(e.stderr || e.stdout || e.message).trim()}`);
  }
}

// The checks as [{ name, cmd, args | shell, cwd, env, jobs, report }]. `jobs`: the jobs on GitHub that run the same,
// so Windows may block this check here. The frontend checks have none: no job runs "next build".
export function checkList(f) {
  const list = [];
  const { backend, frontend, scripts } = f.checks;
  if (backend) {
    if (!backend.python) throw new Error("No backend/.venv in this worktree or in the main folder.");
    const at = { cmd: backend.python, cwd: backend.cwd, env: { SUPABASE_URL: "http://localhost:54321" } };
    list.push({ name: "eval lint", args: ["-m", "evals.lint"], jobs: "the job backend", ...at });
    list.push({ name: "pytest", args: ["-m", "pytest", "-q", "-p", "no:cacheprovider", "--continue-on-collection-errors"], jobs: "the jobs backend and database", report: true, ...at });
  }
  if (frontend) {
    // Stacked branches share one node_modules, so it is installed again when the lock file differs.
    const stamp = path.join(frontend.cwd, "node_modules", ".pr-lock-hash");
    const hash = crypto.createHash("sha256").update(fs.readFileSync(path.join(frontend.cwd, "package-lock.json"))).digest("hex");
    const installed = fs.existsSync(stamp) ? fs.readFileSync(stamp, "utf8") : null;
    if (installed !== hash) list.push({ name: "npm ci", shell: "npm ci", cwd: frontend.cwd, after: () => fs.writeFileSync(stamp, hash) });
    for (const [name, shell] of [["typecheck", "npm run typecheck"], ["lint", "npm run lint"], ["npm test", "npm test"], ["build", "npm run build"]])
      list.push({ name, shell, cwd: frontend.cwd });
  }
  if (scripts) list.push({ name: "script tests", cmd: process.execPath, args: ["--test", ".claude/hooks/**/*.test.mjs", "scripts/agent-team/**/*.test.mjs"], cwd: scripts.cwd });
  return list;
}

// The id of the files as they are now, committed or not. The commit does not count, only the content,
// so a commit, or a merge that changes nothing, keeps the id. The okt file is a record, not code.
export function filesId(cwd) {
  const git = (args, env) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, ...env } }).trim();
  const index = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pr-index-")), "index");
  const real = git(["rev-parse", "--path-format=absolute", "--git-path", "index"]);
  if (fs.existsSync(real)) fs.copyFileSync(real, index);
  const root = git(["rev-parse", "--show-toplevel"]);
  git(["-C", root, "add", "-A", "--", ".", ":(exclude)docs/sessions/okt-*.md"], { GIT_INDEX_FILE: index });
  const id = git(["write-tree"], { GIT_INDEX_FILE: index });
  fs.rmSync(path.dirname(index), { recursive: true, force: true });
  return id;
}

// Runs them in order. { ok, text, failed, output, notRun }: text goes in the PR, notRun names the checks that
// Windows kept from running in full. Such a check never goes in passed.json.
// passed.json, next to the branches' evidence folders, holds what passed: { "<files id> <check>": result }.
export function runChecks(f, dir, say = console.log, { again = false, spawn = spawnSync } = {}) {
  const logs = path.join(dir, "checks");
  fs.mkdirSync(logs, { recursive: true });
  const lines = [];
  const notRun = [];
  const list = checkList(f);
  const store = path.join(path.dirname(dir), "passed.json");
  let passed = {};
  try {
    passed = JSON.parse(fs.readFileSync(store, "utf8"));
  } catch {
    // No file, or a broken one: run everything.
  }
  const id = list.length ? filesId(list[0].cwd) : "";
  for (const c of list) {
    const key = `${id} ${c.name}${process.env.TEST_DATABASE_URL ? " with database" : ""}`; // without one, the database tests skip
    if (!again && !c.after && passed[key]) {
      lines.push(`- ${c.name}: ${passed[key]}`);
      say(`ok  ${c.name}: ${passed[key]} (passed before on the same files, not run again)`);
      continue;
    }
    const started = Date.now();
    const opts = { cwd: c.cwd, env: { ...process.env, ...c.env }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 28 };
    const report = path.join(logs, c.name + ".xml");
    if (c.report) fs.rmSync(report, { force: true }); // an old report must not speak for this run
    const r = c.shell ? spawn(c.shell, { ...opts, shell: true }) : spawn(c.cmd, c.report ? [...c.args, "--junitxml=" + report] : c.args, opts);
    const output = `${r.stdout ?? ""}${r.stderr ?? ""}${r.error ? r.error.message : ""}`;
    fs.writeFileSync(path.join(logs, `${c.name.replace(/\W+/g, "-")}.log`), output);
    const seconds = Math.round((Date.now() - started) / 1000);
    if (r.status !== 0 && passed[key]) {
      delete passed[key]; // it passed before and fails now, on the same files: do not trust the old pass
      fs.writeFileSync(store, JSON.stringify(passed, null, 1));
    }
    const block = r.status === 0 ? null : blocked(c, r.status, output, report);
    if (block?.line) {
      notRun.push(c.name);
      lines.push("- " + c.name + ": " + block.line);
      say("--  " + c.name + " (" + seconds + " s): " + block.line);
      continue;
    }
    if (r.status !== 0) {
      const real = block ? "Windows blocked a file, but these failed for another reason:\n" + block.real.join("\n") + "\n\n" : "";
      return { ok: false, failed: c.name, output: real + output.trimEnd().split("\n").slice(-40).join("\n"), text: lines.join("\n"), notRun };
    }
    c.after?.();
    // pytest and node --test print their counts; the others say nothing useful when they pass.
    const node = /^\D*pass (\d+)$/m.exec(output)?.[1];
    const count = /Tests\s+(\d+ passed.*)/.exec(output)?.[1] ?? /\d+ passed.*/.exec(output)?.[0].replace(/ in [\d.]+s.*/, "") ?? (node ? `${node} passed` : "passed");
    lines.push(`- ${c.name}: ${count}`);
    say(`ok  ${c.name} (${seconds} s): ${count}`);
    // A check that changed the files (a formatter, a snapshot) did not check what is there now.
    if (!c.after && filesId(c.cwd) === id) {
      passed = Object.fromEntries([...Object.entries(passed), [key, count]].slice(-200));
      fs.writeFileSync(store, JSON.stringify(passed, null, 1));
    }
  }
  return { ok: true, text: lines.join("\n") || "- No check applies to the changed files.", notRun };
}

// What is wrong with a proposal, as a list; empty means ready.
export function problems(p, body, hasShots) {
  const out = [];
  const labels = p.labels ?? [];
  if (!p.title || /^(\w+(\(.*\))?!?:|\[)/.test(p.title)) out.push("title: missing, or it has a prefix");
  if (labels.filter((l) => l.startsWith("type: ")).length !== 1) out.push("labels: exactly one type label");
  if (!labels.some((l) => l.startsWith("area: "))) out.push("labels: at least one area label");
  if (!p.milestone) out.push("milestone: missing (ask the user when none fits)");
  if (!p.closes && BOARD_FIELDS.some((k) => !p.board?.[k])) out.push(`board: ${BOARD_FIELDS.join(", ")}, or "closes": <issue number>`);
  if (!body?.trim()) out.push("body: empty");
  else {
    if (/<!--/.test(body)) out.push("body: a template comment is left");
    if (!body.includes("{{checks}}")) out.push("body: {{checks}} is missing under How it was tested");
    if (p.closes && !new RegExp(`closes #${p.closes}\\b`, "i").test(body)) out.push(`body: "Closes #${p.closes}" is missing`);
    if (hasShots && !body.includes("{{screenshots}}") && !p.noScreenshots) out.push('body: {{screenshots}} is missing (or give "noScreenshots": "<reason>")');
    if (!hasShots && body.includes("{{screenshots}}")) out.push("body: {{screenshots}}, but qa left no shots");
  }
  return out;
}

export function readProposal(file) {
  const p = JSON.parse(fs.readFileSync(file, "utf8"));
  const bodyFile = path.resolve(path.dirname(file), p.bodyFile ?? path.basename(file).replace(/\.json$/, ".md"));
  return { ...p, body: fs.existsSync(bodyFile) ? fs.readFileSync(bodyFile, "utf8") : "" };
}

export const originRepo = (root, run = exec) => {
  const repo = repoName(run("git", ["remote", "get-url", "origin"], { cwd: root }));
  if (!repo) throw new Error("origin is not a GitHub repository");
  return repo;
};

// Pushes the branch, then creates its PR, or keeps the open one. Returns { number, url }.
// Every gh call names the repo: with two remotes gh would ask, or pick the wrong one.
export function openPr({ root, repo, branch, proposal, checksText, dry = false, run = exec, say = console.log }) {
  if (branch === "main") throw new Error("Never push main.");
  if (/^dream\//.test(branch) || holdsDream(root, branch)) throw new Error("This branch holds a dream. It goes public only through scripts/agent-team/publish-dream.mjs.");
  const act = (cmd, args) => (dry ? (say(`  would run: ${cmd} ${show(args)}`), "") : run(cmd, args, { cwd: root }));
  act("git", ["push", "-u", "origin", branch]);
  const open = JSON.parse(run("gh", ["pr", "list", "-R", repo, "--head", branch, "--state", "open", "--json", "number,url"], { cwd: root }) || "[]");
  const pr = open[0] ?? createPr({ root, repo, branch, proposal, checksText, dry, act, say });
  // Also for a PR that was open already: the run before can have stopped between the two.
  if (proposal.closes) act("node", [BOARD, "set", itemUrl(repo, proposal, pr), "--status", "In review"]);
  else act("node", [BOARD, "add", pr.url, "--status", "In review", ...BOARD_FIELDS.flatMap((k) => [`--${k}`, proposal.board[k]])]);
  return pr;
}

function createPr({ root, repo, branch, proposal, checksText, dry, act, say }) {
  let body = proposal.body.replaceAll("{{checks}}", () => checksText);
  if (body.includes("{{screenshots}}")) {
    const shots = shotFiles(root, branch);
    if (dry) say(`  would publish ${shots.files.length} screenshots: ${shots.files.join(", ")}`);
    else {
      const commit = pushShots(root, branch, shots);
      body = body.replaceAll("{{screenshots}}", () => table(shots.files, `https://raw.githubusercontent.com/${repo}/${commit}/${slug(branch)}`));
    }
  }
  const bodyFile = path.join(evidenceDir(root, branch), "pr-body.md");
  fs.mkdirSync(path.dirname(bodyFile), { recursive: true });
  fs.writeFileSync(bodyFile, body);
  const url = act("gh", ["pr", "create", "-R", repo, "--head", branch, "--base", "main", "--title", proposal.title, "--body-file", bodyFile,
    "--assignee", "@me", "--milestone", proposal.milestone, ...proposal.labels.flatMap((l) => ["--label", l])]);
  return dry ? { number: "<n>", url: "<PR url>" } : { number: Number(/\/pull\/(\d+)/.exec(url)[1]), url: /https:\S+\/pull\/\d+/.exec(url)[0] };
}

// What sits on the board: the issue the PR closes, or else the PR.
export const itemUrl = (repo, proposal, pr) => (proposal.closes ? `https://github.com/${repo}/issues/${proposal.closes}` : pr.url);
export const setDone = (repo, proposal, pr) => [BOARD, "set", itemUrl(repo, proposal, pr), "--status", "Done"];

function main([command, ...rest]) {
  const f = facts();
  const root = exec("git", ["rev-parse", "--show-toplevel"]);
  if (f.onMain) throw new Error("This is main. Switch to the feature branch.");
  const early = command === "checks" && rest.includes("--uncommitted");
  if (f.uncommitted.length && !early) throw new Error(`Not committed:\n${f.uncommitted.join("\n")}`);
  const dir = evidenceDir(root, f.branch);
  const head = exec("git", ["rev-parse", "HEAD"], { cwd: root });
  const record = path.join(dir, "checks.json");
  if (command === "checks") {
    const r = runChecks(f, dir, console.log, { again: rest.includes("--again") });
    if (!f.uncommitted.length) fs.writeFileSync(record, JSON.stringify({ head, ok: r.ok, text: r.text, notRun: r.notRun }));
    if (!r.ok) throw new Error(`${r.failed} failed:\n${r.output}`);
    return;
  }
  if (command !== "create" || !rest[0]) throw new Error("Usage: pr.mjs checks [--uncommitted] [--again] | pr.mjs create <proposal.json> [--dry-run]");
  const dry = rest.includes("--dry-run");
  const checks = fs.existsSync(record) ? JSON.parse(fs.readFileSync(record, "utf8")) : {};
  if (!dry && !(checks.ok && checks.head === head)) throw new Error("The checks have not passed on this commit. Run: pr.mjs checks");
  const proposal = readProposal(rest[0]);
  const wrong = problems(proposal, proposal.body, shotFiles(root, f.branch).files.length > 0);
  if (wrong.length) throw new Error(`The proposal is not ready:\n${wrong.join("\n")}`);
  const pr = openPr({ root, repo: originRepo(root), branch: f.branch, proposal, checksText: checks.text ?? "(checks)", dry });
  console.log(pr.url);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
