// The last step of a dream: push dream/<date> to the PRIVATE repo and open its PR there. Called by run-dream.mjs.
// Nothing here can reach the public repo: that is publish-dream.mjs, which only the user starts.
//
// Nobody is at the screen, so every doubt has the same answer: the commit
// stays local and one log line says which gate stopped it. A gate that was skipped, crashed or gave
// no result counts as failed. In order:
//  1. run: the dream ended cleanly and made a commit.
//  2. branch: the name is dream/<today> (or dream/<today>-2 for a second dream on one day).
//  3. allowlist, privacy, link: what apply-dream.mjs said about the staged files (apply-report.json).
//  4. allowlist again, on the commit: exactly one commit after origin/main, only allowed files.
//  5. eval: every changed agent has a verdict "keep" from cases that really ran.
//  6. link and privacy again, on the commit, its message and the text of the PR.
//  7. remote: `dreams` is the private repo, GitHub says that it is private, and it has no PR and no
//     branch with this name yet.
// Then one `git push` of two refs to `dreams`, and one `gh pr create` in that repo. The refs are
// base/<date>, the public commit that the dream started from, and dream/<date>. So the PR shows the
// dream only, also when the private repo is empty or its main is old.
// The push names the commit that was checked, not the branch, which can move meanwhile. No retry. Merging is the user's approval, so nothing here merges, approves or forces.
//
// `run(cmd, args)` starts git and gh, and is an argument, so the tests use fakes.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { PRIVATE_REMOTE, privateRemoteProblem, slugOf } from "./dream-remote.mjs";
import { AGENTS, inputProblem } from "./lib.mjs";
import { isCommitPath, linksOf, outsideLearned } from "./apply-dream.mjs";
import { checkText, shingles } from "./privacy-check.mjs";

const REPORT_CHARS = 50000; // GitHub takes at most 65,536 characters in a PR body
const ORIGIN_URL = ["remote", "get-url", "origin"];
const DREAMS_URL = ["remote", "get-url", "--push", "--all", PRIVATE_REMOTE];

// The process runner for real use: an argument list, no shell, no question on the screen.
export const realRun = (cwd) => (cmd, args) =>
  spawnSync(cmd, args, {
    cwd,
    encoding: "utf8",
    input: "",
    timeout: 120000,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GH_PROMPT_DISABLED: "1" },
  });

// The only push there is. Throws for every name but dream/<date> and dream/<date>-<n>, and for
// everything but a full commit id. No tags, whatever push.followTags says in the git config.
export function pushArgs(sha, branch, date, parent) {
  const day = typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date));
  const m = /^dream\/(\d{4}-\d{2}-\d{2})(?:-(?:[2-9]|[1-9]\d))?$/.exec(String(branch));
  if (!day || !m || m[1] !== date) throw new Error(`the branch ${JSON.stringify(branch)} is not dream/${date}`);
  for (const id of [sha, parent]) if (!/^[0-9a-f]{40}$/.test(String(id))) throw new Error(`${JSON.stringify(id)} is not a full commit id`);
  return ["push", "--atomic", "--no-follow-tags", PRIVATE_REMOTE, `${parent}:refs/heads/${baseOf(branch)}`, `${sha}:refs/heads/${branch}`];
}

export const baseOf = (branch) => branch.replace(/^dream\//, "base/");

const GIT_READS = ["rev-parse", "rev-list", "diff-tree", "cat-file", "log", "ls-tree", "ls-remote"];
// The last check before any command: git reads, the one push, and three gh calls that name the private repo.
export function assertSafeCall(cmd, args, { sha, branch, date, parent, slug }) {
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  const ok =
    (cmd === "git" && (GIT_READS.includes(args[0]) || same(args, ORIGIN_URL) || same(args, DREAMS_URL) || same(args, pushArgs(sha, branch, date, parent)))) ||
    (cmd === "gh" && slug && same(args, ["repo", "view", slug, "--json", "isPrivate"])) ||
    (cmd === "gh" && slug && args[0] === "pr" && ["list", "create"].includes(args[1]) && args.filter((a) => /^(--repo|-R)/.test(a)).length === 1 && args[args.indexOf("--repo") + 1] === slug);
  if (!ok) throw new Error(`refused: ${cmd} ${args.join(" ")}`);
}

// The files of a commit, with their text before and after. `git` gives stdout or throws.
export function changedFiles(git, parent, sha) {
  const blob = (at, p) => git("cat-file", "blob", `${at}:${p}`).replace(/\r\n/g, "\n");
  // ":<old mode> <new mode> <old sha> <new sha> <status>", then the path, each closed by a NUL.
  const raw = git("diff-tree", "-r", "-z", "--raw", "--no-renames", parent, sha).split("\0").filter(Boolean);
  const files = [];
  for (let i = 0; i < raw.length; i += 2) {
    const [, mode, , , status] = raw[i].split(" ");
    files.push({ path: raw[i + 1], mode, status, before: status === "A" ? "" : blob(parent, raw[i + 1]), after: status === "D" ? "" : blob(sha, raw[i + 1]) });
  }
  return files;
}

// Why a dream may not change this file in this way, or null. `promoted`: the coach cases that apply-dream
// promoted; null means that the case's own change is enough (publish-dream.mjs has no apply report).
export function fileProblem(f, promoted) {
  const coachCase = /^backend\/evals\/cases\/([a-z0-9][a-z0-9_-]*)\.json$/.exec(f.path)?.[1];
  if (coachCase) {
    // Only what apply-dream's promotion does: one value, from capability to regression.
    const promotion = f.status === "M" && (promoted === null || promoted.includes(coachCase)) && f.before.replace(/("suite"\s*:\s*)"capability"/, '$1"regression"') === f.after && f.before !== f.after;
    if (!promotion) return `${f.path} changed, and not by a promotion`;
  } else if (!isCommitPath(f.path)) return `${f.path} is not an allowed path`;
  if (f.status === "D" && !f.path.startsWith(".claude/agent-memory/")) return `${f.path} is deleted`;
  if (f.status !== "D" && f.mode !== "100644") return `${f.path} has file mode ${f.mode}`;
  if (/^\.claude\/agents\//.test(f.path)) {
    const outside = outsideLearned(f.after);
    if (outside === null || outside !== outsideLearned(f.before)) return `${f.path} changed outside its learned block`;
  }
  return null;
}

// A link in the commit that leads nowhere, or null.
export function linkProblem(git, sha, files) {
  const tree = git("ls-tree", "-r", "-z", "--name-only", sha).split("\0").filter(Boolean);
  const known = new Set(tree.flatMap((p) => p.split("/").map((_, i, parts) => parts.slice(0, i + 1).join("/")))); // folders too
  const target = (from, l) => path.posix.normalize(path.posix.join(path.posix.dirname(from), l)).replace(/\/$/, "");
  for (const f of files.filter((x) => x.status !== "D" && x.path.endsWith(".md"))) {
    const broken = linksOf(f.after).filter((l) => !known.has(target(f.path, l)));
    if (broken.length) return `${f.path} links to ${broken.join(", ")}, which is not in the commit`;
  }
  const deleted = new Set(files.filter((f) => f.status === "D").map((f) => f.path));
  if (!deleted.size) return null;
  for (const p of tree.filter((x) => /^\.claude\/agent-memory\/.*\.md$/.test(x) && !files.some((f) => f.path === x))) {
    const dead = linksOf(git("cat-file", "blob", `${sha}:${p}`)).filter((l) => deleted.has(target(p, l)));
    if (dead.length) return `${p} links to ${dead.join(", ")}, which the commit deletes`;
  }
  return null;
}

// What the privacy check reads. Of a file only its new lines: the rest is on origin/main, so it is public.
export function newText(f) {
  const old = new Set(f.before.split("\n"));
  return `${f.path}\n${f.after.split("\n").filter((l) => !old.has(l)).join("\n")}`;
}
// A commit's message and names, without the public addresses that every commit here has.
export const commitText = (git, sha) => git("log", "-1", "--format=%an%n%ae%n%cn%n%ce%n%B", sha).replace(/[\w.+-]+@users\.noreply\.github\.com|\bnoreply@(?:anthropic|github)\.com/g, "");

// Why the eval gate did not pass, or null. `agents`: the agents whose files the commit changes.
export function evalGate(state, verdicts, agents) {
  if (!state?.ran) return `skipped (${state?.reason ?? "no eval ran"})`;
  if (!Array.isArray(verdicts) || !verdicts.length) return "it gave no verdict";
  for (const v of verdicts) {
    if (v.error || v.keep !== true) return `${v.agent}: ${v.reason ?? "not kept"}`;
    // With no cases, eval.mjs scores 100% against 100% and says "keep": nothing was measured.
    if (!(v.cases > 0) || !v.perCase?.length) return `${v.agent}: no eval case ran`;
    // null is a run error (eval.mjs perCase). The last run counts: a clean retry replaces a crash.
    const crashed = v.perCase.find((c) => [c.old, c.new].some((runs) => typeof runs?.at(-1) !== "boolean"));
    if (crashed) return `${v.agent}: case ${crashed.case} ended in a run error`;
  }
  const missing = agents.filter((a) => !verdicts.some((v) => v.agent === a));
  return missing.length ? `${missing.join(", ")}: changed but not evaluated` : null;
}

// The report is a model's text. In a commit or a PR, "Fixes #12" would close an issue and "@name" would
// notify a person. An invisible character (U+2060) after the # or the @ stops both, everywhere: code
// marks do not count in a commit message, and one stray mark on the line turns them around.
// An @ after a letter or digit is an address, not a mention: the privacy check stops that one.
export function quietRefs(text) {
  const J = "\u2060";
  return text
    .replace(/\b((?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)[\s:*_~`([]*)((?:[\w.-]+\/[\w.-]+)?#|GH-|https?:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:issues|pull)\/)(?=\d)/gi, `$1$2${J}`)
    .replace(/(?<![A-Za-z0-9])@(?=[A-Za-z0-9])/g, `@${J}`);
}

// Markdown that would hide the text after it: an open comment or an open code fence.
function closeMarkdown(text) {
  const safe = text.replace(/<!--/g, "&lt;!--");
  const fences = safe.split("\n").filter((l) => /^\s*(```|~~~)/.test(l));
  return fences.length % 2 ? `${safe}\n${fences.at(-1).trim().slice(0, 3)}` : safe;
}

const percent = (x) => `${Math.round(x * 100)}%`;
const agentsIn = (paths) => AGENTS.filter((a) => paths.some((p) => p.startsWith(`.claude/agent-memory/${a}/`) || p === `.claude/agents/${a}.md` || p === `evals/agent-team/cases/${a}.json`));

// The PR's title and body, in the shape of .github/pull_request_template.md.
export function prText({ date, branch, paths, report, verdicts }) {
  const agents = agentsIn(paths);
  const names = agents.length > 1 ? `${agents.slice(0, -1).join(", ")} and ${agents.at(-1)}` : agents[0];
  const title = agents.length ? `Add the ${date} dream memory for the ${names} agent${agents.length > 1 ? "s" : ""}` : `Add the ${date} dream changes`;
  // Without its own title, and two heading levels down, so the template's sections stay on top.
  let text = quietRefs(report.replace(/\r\n/g, "\n").replace(/^\s*# .*\n/, "").replace(/^(#{1,4}) /gm, "##$1 ").trim());
  if (text.length > REPORT_CHARS) text = `${text.slice(0, REPORT_CHARS).replace(/\n[^\n]*$/, "")}\n\n(Cut here. The full report is in the commit message.)`;
  // The report comes last, so nothing in it can hide the parts that code wrote.
  const body = `## What

- Adds the dream of ${date}: one commit on \`${branch}\`, ${paths.length} file${paths.length === 1 ? "" : "s"}.
- \`run-dream.mjs\` opened this PR by itself, in the private repo. **Merging is your approval**: nothing merges it for you.
- Nothing is public yet. After the merge, run \`node scripts/agent-team/publish-dream.mjs ${date}\` in the main folder: it checks privacy again and asks you.
- The dream's own report, written by a model, is at the end.

## Why

The agents wrote down what they learned since the last dream. This PR turns the lessons that the dream could check into memory, so the next session starts with them.

## How it was tested

- Allowlist, privacy check and link check: passed on the staged files, and again on the commit. The privacy check also read the commit message and this text.
- Agent evals, old memory against new memory:
${verdicts.map((v) => `  - ${v.agent}: old ${percent(v.old)}, new ${percent(v.new)} on ${v.cases} cases. Kept: ${quietRefs(String(v.reason))}.`).join("\n")}
- Not run here: the script, backend and frontend tests. CI runs them on the public PR.

## Follow-ups

- Do you want to change something first? Commit it on \`${branch}\` in this repo: the publish script takes what you merged.
- The report lists what the dream proposes but did not change.

### The dream's report

${closeMarkdown(text)}

🤖 Generated with [Claude Code](https://claude.com/claude-code)
`;
  return { title, body };
}

const oneLine = (s) => String(s).replace(/\s+/g, " ").trim().slice(0, 500);
const said = (r) => oneLine(r.error?.message || r.stderr || r.stdout || `exit code ${r.status}`);
// A command to paste, in PowerShell or Git Bash (quotes around @me too: PowerShell reads a bare @ as its own).
const shown = (cmd, args) => [cmd, ...args].map((a) => (/^[\w./:=-]+$/.test(a) ? a : `"${a}"`)).join(" ");

class Stopped extends Error {
  constructor(gate, reason, extra = {}) {
    super(reason);
    Object.assign(this, { gate, extra });
  }
}

// Returns { opened: true, url } or { opened: false, gate, reason, url? }. Never throws: the dream is
// already committed and its inbox is done, and a problem with GitHub must not change that.
export function openDreamPr({ wt, branch, date, sha, clean, refuse = null, gates, evalState, verdicts = [], promoted = [], report = "", digestHash = null, run, log, dryRun = false }) {
  let gate = "run"; // the gate that is being checked, for a crash
  let parent, slug; // the commit the dream started from, and the private repo
  const stop = (reason, extra) => {
    throw new Stopped(gate, reason, extra);
  };
  const call = (cmd, args) => {
    assertSafeCall(cmd, args, { sha, branch, date, parent, slug });
    return run(cmd, args);
  };
  const git = (...args) => {
    const r = call("git", args);
    if (r.error || r.status !== 0) stop(`git ${args[0]} failed: ${said(r)}`);
    return String(r.stdout);
  };

  try {
    if (refuse) stop(refuse);
    if (!clean) stop("the dream did not end cleanly");
    if (!sha) stop("the dream made no commit");

    gate = "branch";
    pushArgs(sha, branch, date, sha); // the names; the real push needs the parent, below
    const address = (args) => String(call("git", args).stdout ?? "").trim();
    const url = address(DREAMS_URL);
    const remoteProblem = privateRemoteProblem(url, address(ORIGIN_URL));
    if (remoteProblem) stop(remoteProblem);
    slug = slugOf(url);

    // What apply-dream said about the staged files.
    for (const [key, label] of [["allowlist", "allowlist"], ["privacy", "privacy"], ["links", "link"]]) {
      gate = label;
      const g = gates?.[key];
      if (g?.result !== "passed") stop(g?.result ? `${g.result} in apply-dream (${g.detail ?? "no detail"})` : "apply-dream gave no result for it");
    }

    // The commit itself. One commit only: a file that a later commit removes would still be public.
    gate = "allowlist";
    if (git("rev-parse", "--verify", `refs/heads/${branch}^{commit}`).trim() !== sha) stop(`${branch} is no longer the commit of this dream`);
    const commits = git("rev-list", "--parents", `refs/remotes/origin/main..${sha}`).trim().split("\n").filter(Boolean);
    if (commits.length !== 1) stop(`${commits.length} commits would be pushed, not only the dream's one`);
    const [own, before, ...more] = commits[0].split(" ");
    if (own !== sha || !before || more.length) stop("the dream's commit is not one plain commit after origin/main");
    parent = before;
    const push = pushArgs(sha, branch, date, parent);

    const files = changedFiles(git, parent, sha);
    const bad = files.length ? files.map((f) => fileProblem(f, promoted)).find(Boolean) : "the commit changes no file";
    if (bad) stop(bad);
    const paths = files.map((f) => f.path);

    gate = "eval";
    const evalReason = evalGate(evalState, verdicts, agentsIn(paths));
    if (evalReason) stop(evalReason);

    gate = "link";
    const links = linkProblem(git, sha, files);
    if (links) stop(links);

    gate = "privacy";
    const input = path.join(wt, ".dream", "input");
    const problem = inputProblem(input, digestHash);
    if (problem) stop(`${problem.result}: ${problem.detail}`);
    const source = shingles(fs.readFileSync(path.join(input, "digest.md"), "utf8"));
    const check = (name, text) => {
      // The kind of finding only: the found text itself must not travel further, not even to the log.
      const kinds = checkText(text, source).map((f) => f.split(":")[0]);
      if (kinds.length) stop(`${name}: ${kinds.join(", ")}`);
    };
    for (const f of files) check(f.path, newText(f));
    check("commit message", commitText(git, sha));
    const { title, body } = prText({ date, branch, paths, report, verdicts });
    check("PR text", `${title}\n${report}\n${body}`);

    // Text and commands are ready. The body goes in a file (.dream/ is never committed).
    const bodyFile = path.join(wt, ".dream", "pr-body.md");
    fs.writeFileSync(bodyFile, body);
    const create = ["pr", "create", "--repo", slug, "--base", baseOf(branch), "--head", branch, "--title", title, "--body-file", bodyFile.replace(/\\/g, "/"), "--assignee", "@me"];
    // One command on each line, to paste one by one: PowerShell 5.1 has no "&&".
    const byHand = { cd: `cd "${wt.replace(/\\/g, "/")}"`, push: shown("git", push), create: shown("gh", create) };
    if (dryRun) {
      log(`dream PR: dry run. Every local gate passed. Nothing is pushed, and GitHub is not asked if the branch or a PR exists.\n\n${byHand.cd}\n${byHand.push}\n${byHand.create}\n\nTitle: ${title}\n\n${body}`);
      return { opened: false, gate: null, reason: "dry run" };
    }

    gate = "remote";
    const both = { hand: [byHand.cd, byHand.push, byHand.create] };
    const onlyPr = { hand: [byHand.cd, byHand.create], where: "The branch is in the private repo." };
    const seen = call("gh", ["repo", "view", slug, "--json", "isPrivate"]);
    if (seen.error || seen.status !== 0) stop(`gh repo view failed (is gh installed and signed in?): ${said(seen)}`, both);
    if (!/"isPrivate"\s*:\s*true/.test(String(seen.stdout))) stop(`GitHub does not say that ${slug} is private`);
    const existing = () => {
      const r = call("gh", ["pr", "list", "--repo", slug, "--head", branch, "--state", "all", "--json", "number,state,url,isCrossRepository"]);
      if (r.error || r.status !== 0) return { problem: `gh pr list failed (is gh installed and signed in?): ${said(r)}` };
      try {
        const list = JSON.parse(r.stdout);
        if (Array.isArray(list)) return { pr: list.find((p) => !p.isCrossRepository) ?? null }; // a fork can use the same branch name
      } catch {
        /* the same answer as for "not a list" */
      }
      return { problem: "gh pr list gave no list" };
    };
    const found = existing();
    if (found.problem) stop(found.problem, both);
    if (found.pr) stop(`a PR for ${branch} exists already (${found.pr.state}): ${found.pr.url}`, { url: found.pr.url, where: `This dream's commit is on the local branch ${branch}.` });
    const askOrigin = () => call("git", ["ls-remote", "--heads", PRIVATE_REMOTE, `refs/heads/${branch}`]);
    const remote = askOrigin();
    if (remote.error || remote.status !== 0) stop(`git ls-remote failed: ${said(remote)}`, both);
    if (String(remote.stdout).trim()) stop(`${branch} is already in the private repo, without a PR`, onlyPr);

    const pushed = call("git", push);
    if (pushed.error || pushed.status !== 0) {
      // After a timeout the push may have landed all the same: look once, never push again.
      const now = askOrigin();
      const known = !now.error && now.status === 0;
      const there = String(now.stdout ?? "").trim();
      if (!known || (there && there.split(/\s/)[0] !== sha)) stop(`git push failed: ${said(pushed)}`, { ...both, where: known ? "Another commit is in the private repo under this name." : `It is not known if the branch is in the private repo. The commit is on the local branch ${branch}.` });
      if (!there) stop(`git push failed: ${said(pushed)}`, both);
    }

    const made = call("gh", create);
    let prUrl = /https:\/\/\S+\/pull\/\d+/.exec(String(made.stdout ?? ""))?.[0];
    // After a timeout the PR may be there all the same: look once, never create again.
    if (made.error || made.status !== 0) prUrl = existing().pr?.url;
    if (!prUrl && (made.error || made.status !== 0)) stop(`${branch} is pushed, but gh pr create failed: ${said(made)}`, onlyPr);
    log(`dream PR: opened ${prUrl ?? "(gh printed no link)"} in the private repo. Merging is your approval; publish-dream.mjs makes it public.`);
    return { opened: true, url: prUrl };
  } catch (e) {
    const extra = e.extra ?? {};
    const reason = oneLine(e.message);
    log(`dream PR: not opened, stopped by the ${e.gate ?? gate} gate: ${reason}. ${extra.where ?? `The commit stays local on ${branch}.`}`);
    if (extra.hand) log(`dream PR: By hand, when the cause is fixed, one line at a time:\n${extra.hand.join("\n")}`);
    return { opened: false, gate: e.gate ?? gate, reason, ...(extra.url ? { url: extra.url } : {}) };
  }
}
