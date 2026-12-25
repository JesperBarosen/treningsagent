// Makes a dream public: the only way a dream's memory reaches the public repo. The user starts it, in a
// terminal, after they merged the dream's PR in the private repo.
//
//   node scripts/agent-team/publish-dream.mjs <YYYY-MM-DD>[-<n>] [--dry-run]
//   node scripts/agent-team/publish-dream.mjs --install-hook   (once per clone: git's pre-push check)
//
// 1. The PR of dream/<date> in the private repo must be merged. What was merged counts, so a change that
//    the user made in the PR comes along.
// 2. It makes ONE new commit on top of origin/main with only those files. The private commits, their
//    messages and the dream's report stay private.
// 3. It checks again: the allowlist, the links, and privacy (paths, addresses, keys, and sentences copied
//    from the transcript digest in the dream's worktree). One finding stops it.
// 4. It shows the files and the new lines, and pushes memory/<date> only after a typed "yes".
// It never merges and never pushes to main. The PR in the public repo is the user's next step.
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { PRIVATE_REMOTE, privateRemoteProblem, slugOf } from "./dream-remote.mjs";
import { day, git as tryGit, parseArgs, repoRoot } from "./lib.mjs";
import { baseOf, changedFiles, commitText, fileProblem, linkProblem, newText, realRun } from "./open-dream-pr.mjs";
import { checkText, shingles } from "./privacy-check.mjs";
import { worktreePath } from "./run-dream.mjs";

class Stopped extends Error {}
const stop = (why) => {
  throw new Stopped(why);
};

// `run(cmd, args)` starts git and gh, `ask(question)` returns what the user typed. Returns the pushed branch,
// or null after a dry run. Throws Stopped with the reason.
export async function publishDream({ id, root, run, ask, log, digestFile, dryRun = false }) {
  const m = /^(\d{4}-\d{2}-\d{2})(?:-(?:[2-9]|[1-9]\d))?$/.exec(String(id));
  if (!m || Number.isNaN(Date.parse(m[1]))) stop("give the date of the dream, for example 2026-12-27 or 2026-12-27-2");
  const dream = `dream/${id}`;
  const target = `memory/${id}`;
  const call = (cmd, args) => {
    const r = run(cmd, args);
    if (r.error || r.status !== 0) stop(`${cmd} ${args[0]} ${args[1] ?? ""} failed: ${String(r.error?.message || r.stderr || r.stdout).trim().slice(0, 300)}`);
    return String(r.stdout);
  };
  const git = (...args) => call("git", args);

  const url = tryGit(root, ["remote", "get-url", "--push", "--all", PRIVATE_REMOTE]);
  const problem = privateRemoteProblem(url, tryGit(root, ["remote", "get-url", "--push", "origin"]));
  if (problem) stop(problem);
  let prs;
  try {
    prs = JSON.parse(call("gh", ["pr", "list", "--repo", slugOf(url), "--head", dream, "--base", baseOf(dream), "--state", "merged", "--json", "number"]));
  } catch (e) {
    if (e instanceof Stopped) throw e;
  }
  if (!Array.isArray(prs) || !prs.length) stop(`the PR of ${dream} in the private repo is not merged. Merge it there first: that is your approval`);

  const approved = `refs/remotes/${PRIVATE_REMOTE}/${baseOf(dream)}`;
  git("fetch", "--quiet", "--no-tags", PRIVATE_REMOTE, `+refs/heads/${baseOf(dream)}:${approved}`);
  git("fetch", "--quiet", "--no-tags", "origin", "+refs/heads/main:refs/remotes/origin/main");
  const main = git("rev-parse", "refs/remotes/origin/main").trim();
  // The tree of origin/main with the dream's change in it. A conflict ends in status 1.
  const merged = run("git", ["merge-tree", "--write-tree", "--name-only", main, approved]);
  if (merged.status !== 0) stop(`the dream and origin/main changed the same lines: ${String(merged.stdout).split("\n").slice(1, 6).filter(Boolean).join(", ") || String(merged.stderr).trim()}. Merge origin/main into ${baseOf(dream)}, push that branch to ${PRIVATE_REMOTE}, and run this again`);
  const tree = String(merged.stdout).trim().split("\n")[0];
  const message = `Add the ${id} dream memory\n\nMemory for the project's agents, built by the dream of ${m[1]}, reviewed in the private repo\nand checked for private text again before this commit.\n`;
  const sha = git("commit-tree", tree, "-p", main, "-m", message).trim();

  const files = changedFiles(git, main, sha);
  if (!files.length) stop("origin/main has these files already: there is nothing to publish");
  const bad = files.map((f) => fileProblem(f, null)).find(Boolean) ?? linkProblem(git, sha, files);
  if (bad) stop(bad);
  if (!digestFile || !fs.existsSync(digestFile)) stop(`the transcript digest of this dream is gone (${digestFile ?? "no worktree"}), so copied sentences cannot be found. Publish from the PC that ran the dream, before its worktree is removed`);
  const source = shingles(fs.readFileSync(digestFile, "utf8"));
  if (!source.size) stop(`the transcript digest is empty (${digestFile}), so copied sentences cannot be found`);
  const found = [...files.map((f) => [f.path, newText(f)]), ["the commit message", commitText(git, sha)]]
    .flatMap(([name, text]) => checkText(text, source).map((x) => `${name}: ${x.split(":")[0]}`));
  if (found.length) stop(`the privacy check found something. ${found.join("; ")}`);

  log(`${files.length} file(s) for the public repo:\n${files.map((f) => `  ${f.status} ${f.path}`).join("\n")}\n`);
  for (const f of files) log(`--- ${f.path}\n${newText(f).split("\n").slice(1).join("\n")}\n`);
  log("The checks passed. They cannot see a person's name or a private fact in new words: read the lines above.");
  const push = ["push", "--no-follow-tags", "origin", `${sha}:refs/heads/${target}`];
  if (dryRun) {
    log(`Dry run, nothing is pushed. It would run:\n  git ${push.join(" ")}`);
    return null;
  }
  if ((await ask(`Push this to the PUBLIC repo as ${target}? Type yes: `)).trim() !== "yes") stop("you did not type yes, so nothing is pushed");
  git(...push);
  log(`Pushed ${target}. Open its PR with: gh pr create --head ${target} --base main --title "Add the ${id} dream memory" --body "Agent memory from the dream of ${m[1]}." --label "type: chore" --label "area: agent" --assignee "@me"`);
  return target;
}

export function installHook(root) {
  const own = tryGit(root, ["config", "core.hooksPath"]);
  if (own) stop(`core.hooksPath is set to ${own}: put scripts/agent-team/pre-push.sh there as pre-push yourself`);
  const file = path.join(tryGit(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]), "hooks", "pre-push");
  const text = fs.readFileSync(path.join(root, "scripts", "agent-team", "pre-push.sh"), "utf8").replace(/\r\n/g, "\n");
  if (fs.existsSync(file) && fs.readFileSync(file, "utf8") !== text && !fs.readFileSync(file, "utf8").includes("treningsagent-dreams")) stop(`${file} exists already and is another hook`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { mode: 0o755 });
  return file;
}

async function main() {
  const { _, ...a } = parseArgs(process.argv.slice(2));
  const root = repoRoot();
  const unknown = Object.keys(a).filter((k) => !["dry-run", "install-hook"].includes(k) || a[k] !== true);
  if (unknown.length || _.length > 1) stop("usage: publish-dream.mjs <YYYY-MM-DD>[-<n>] [--dry-run], or --install-hook");
  if (a["install-hook"]) return console.log(`The pre-push check is in ${installHook(root)}, for every worktree of this clone.`);
  if (!a["dry-run"] && !process.stdin.isTTY) stop("run it yourself in a terminal: it asks you a question before it pushes");
  const [, date, , n] = /^(\d{4}-\d{2}-\d{2})(-(\d+))?$/.exec(_[0] ?? "") ?? [null, day()];
  const common = tryGit(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const digestFile = path.join(worktreePath(path.dirname(common), date, Number(n ?? 1)), ".dream", "input", "digest.md");
  const rl = a["dry-run"] ? null : readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    await publishDream({ id: _[0], root, run: realRun(root), ask: (q) => rl.question(q), log: console.log, digestFile, dryRun: Boolean(a["dry-run"]) });
  } finally {
    rl?.close();
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch (e) {
    console.error(`publish-dream: stopped. ${e.message}`);
    process.exit(1);
  }
}
