// The dream, start to finish. Run by Task Scheduler every Sunday, or by hand through /dream.
//
//   node scripts/agent-team/run-dream.mjs [--backfill] [--since YYYY-MM-DD] [--base <ref>]
//        [--budget <usd>] [--digest-chars <n>] [--no-eval]
//
// 1. Stop if the off switch is set or the usage gate says the week is nearly used.
// 2. Make a worktree on a new dream/<date> branch from --base (default origin/main).
// 3. Move the inbox into a processing folder and build the transcript digest
//    (the transcripts stay on this PC).
// 4. Start the dreamer headless. It writes only to .dream/ in that worktree.
// 5. apply-dream.mjs copies the staged files in, behind its checks.
// 6. eval.mjs compares the old and the new memory for each agent that changed;
//    a change whose agent scores worse (twice) is reverted.
// 7. One commit. Processed inbox notes and transcripts are marked done.
// Nothing is pushed. The user reviews the branch and runs /open-pr.
//
// A step that crashes, times out or leaves no result stops the run: nothing is committed,
// the inbox goes back, and the worktree stays for the user to look at. A crash is never
// read as "nothing changed".
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { AGENTS, day, git, inboxDir, parseArgs, readJson, repoRoot, writeJson } from "./lib.mjs";

const LOG = () => path.join(inboxDir(), "dream.log");
const log = (msg) => {
  const line = `${new Date().toISOString()} ${msg}`;
  console.log(msg);
  try {
    fs.mkdirSync(inboxDir(), { recursive: true });
    fs.appendFileSync(LOG(), line + "\n");
  } catch {
    /* logging must never stop the run */
  }
};

// Off switch: a file or an env var. Usage gate: usage.json is optional input from a statusline script.
export function shouldSkip(dir = inboxDir(), env = process.env, now = Date.now()) {
  if (env.DREAM_OFF === "1" || fs.existsSync(path.join(dir, "OFF"))) return "the off switch is set (remove the OFF file or run register-dream-task.ps1 -On)";
  const usage = readJson(path.join(dir, "usage.json"), null);
  if (usage && now - Date.parse(usage.at) < 24 * 3600 * 1000 && usage.seven_day_used_percentage >= 90) {
    return `the usage gate: ${usage.seven_day_used_percentage}% of the week is used (limit 90%)`;
  }
  return null;
}

export function worktreePath(mainFolder, date, n = 1) {
  return path.join(path.dirname(mainFolder), `${path.basename(mainFolder)}-worktrees`, "dream", n === 1 ? date : `${date}-${n}`);
}

export function commitMessage(report, date) {
  const lines = report.split(/\r?\n/);
  const para = lines.slice(1).find((l) => l.trim() && !l.startsWith("#")) ?? "";
  let first = para.replace(/\s+/g, " ").split(/(?<=\.)\s/)[0].replace(/\.$/, "");
  if (first.length > 60) first = first.slice(0, 60).replace(/\s+\S*$/, "");
  const subject = `Dream ${date}: ${first || "update agent memory"}`;
  return `${subject}\n\n${report.trim()}\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n`;
}

// stdout, or stderr when stdout is empty. Never null: a process that could not start has neither.
export const output = (r) => (String(r.stdout ?? "").trim() || String(r.stderr ?? "").trim() || (r.error ? String(r.error.message) : ""));

function run(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { encoding: "utf8", input: "", ...opts });
}

function gitOk(dir, args) {
  const r = run("git", ["-C", dir, ...args]);
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${output(r)}`);
  return String(r.stdout ?? "").trim();
}

// Put processed inbox files back, in front of any note written meanwhile.
// The ids the dreamer says it did not read (one per line in .dream/unread.txt). Only ids that were
// in the digest count. A missing file means it read everything.
export function unreadIds(file, included) {
  if (!fs.existsSync(file)) return new Set();
  const inDigest = new Set(included.map((s) => s.id));
  const listed = fs.readFileSync(file, "utf8").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return new Set(listed.filter((id) => inDigest.has(id)));
}

// What state.json records as processed: the old list, the sessions the dreamer read and the
// sessions it skipped on purpose. A session it left unread stays open for the next dream.
export function processedAfter(processed, stats, unread) {
  const read = stats.included.map((s) => s.id).filter((id) => !unread.has(id));
  return [...new Set([...processed, ...read, ...stats.skippedSelf])];
}

export function restoreInbox(processingDir, dir = inboxDir()) {
  if (!fs.existsSync(processingDir)) return;
  for (const f of fs.readdirSync(processingDir)) {
    const target = path.join(dir, f);
    const old = fs.readFileSync(path.join(processingDir, f), "utf8");
    fs.writeFileSync(target, old + (fs.existsSync(target) ? fs.readFileSync(target, "utf8") : ""));
    fs.rmSync(path.join(processingDir, f));
  }
}

class StopRun extends Error {}

function main() {
  const a = parseArgs(process.argv.slice(2));
  const root = repoRoot();
  const common = git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const mainFolder = common ? path.dirname(common) : root;
  const today = day();

  const skip = shouldSkip();
  if (skip) return log(`dream skipped: ${skip}`);

  run("git", ["-C", mainFolder, "fetch", "origin", "--quiet"]);
  const base = typeof a.base === "string" ? a.base : "origin/main";
  const baseSha = gitOk(root, ["rev-parse", base]);

  // Worktree and branch.
  let n = 1;
  while (fs.existsSync(worktreePath(mainFolder, today, n)) || git(root, ["rev-parse", "--verify", "-q", `refs/heads/dream/${today}${n > 1 ? `-${n}` : ""}`])) n++;
  const branch = `dream/${today}${n > 1 ? `-${n}` : ""}`;
  const wt = worktreePath(mainFolder, today, n);
  gitOk(root, ["worktree", "add", "-b", branch, wt, baseSha]);
  log(`dream: worktree ${wt} on ${branch} from ${base}`);

  const state = readJson(path.join(inboxDir(), "state.json"), { lastDream: null, processed: [] });
  const processed = state.processed ?? [];
  const input = path.join(wt, ".dream", "input");
  fs.mkdirSync(path.join(input, "inbox"), { recursive: true });

  // A run that was killed (a time limit, a power cut) leaves its notes in processing/: put them back first.
  const processingRoot = path.join(inboxDir(), "processing");
  for (const old of fs.existsSync(processingRoot) ? fs.readdirSync(processingRoot) : []) {
    restoreInbox(path.join(processingRoot, old));
    fs.rmSync(path.join(processingRoot, old), { recursive: true, force: true });
  }

  // Inbox: move the files away first, so a note written during the run is never lost.
  const processing = path.join(processingRoot, branch.replace("/", "-"));
  const inboxFiles = AGENTS.map((ag) => path.join(inboxDir(), `${ag}.md`)).filter((f) => fs.existsSync(f));
  fs.mkdirSync(processing, { recursive: true });
  try {
    for (const f of inboxFiles) fs.renameSync(f, path.join(processing, path.basename(f)));
    for (const f of fs.readdirSync(processing)) fs.copyFileSync(path.join(processing, f), path.join(input, "inbox", f));
  } catch (e) {
    restoreInbox(processing);
    throw e;
  }

  try {
    // Digest. The processed list goes in a file: on Windows a command line holds 32,767 characters.
    fs.writeFileSync(path.join(input, "processed.txt"), processed.join("\n"));
    const since = typeof a.since === "string" ? a.since : null; // the processed list prevents repeats
    const dg = run("node", [path.join(wt, "scripts", "agent-team", "digest.mjs"), "--out", input, "--budget", String(a["digest-chars"] ?? 250000), "--processed-file", path.join(input, "processed.txt"), ...(since ? ["--since", since] : [])], { cwd: wt });
    log(output(dg));
    if (dg.status !== 0) throw new StopRun("the digest step failed");
    const stats = readJson(path.join(input, "digest-stats.json"), null);
    if (!stats) throw new StopRun("the digest left no stats file");

    if (!fs.readdirSync(processing).length && !stats.included.length) {
      log("dream: nothing new (no inbox notes, no new sessions)");
      gitOk(root, ["worktree", "remove", "--force", wt]);
      gitOk(root, ["branch", "-D", branch]);
      fs.rmSync(processing, { recursive: true, force: true });
      return;
    }
    writeJson(path.join(wt, ".dream", "context.json"), { date: today, mode: a.backfill ? "backfill" : "weekly", since, base, sessions: stats.included.length, inboxNotes: inboxFiles.length, digestLeftOver: stats.left });

    // Dreamer.
    const budget = String(a.budget ?? (a.backfill ? 4 : 2));
    let dreamJson = {};
    let dreamOk = false;
    if (process.env.DREAM_FAKE_DREAMER) {
      run("node", [process.env.DREAM_FAKE_DREAMER, wt], { cwd: wt }); // tests only
      dreamOk = true;
    } else {
      const r = run("claude", ["-p", "/dream", "--agent", "dreamer", "--permission-mode", "dontAsk",
        // An Edit rule covers Write too. "Write(.dream/**)" is denied in dontAsk mode (checked 15 Dec).
        "--allowedTools", "Read,Grep,Glob,Edit(.dream/**),Bash(git log:*),Bash(git show:*),Bash(git diff:*)",
        "--max-budget-usd", budget, "--max-turns", "80", "--output-format", "json"], { cwd: wt, timeout: 45 * 60 * 1000 });
      if (r.error) log(`dream: the dreamer did not run: ${r.error.message}`);
      try {
        dreamJson = JSON.parse(String(r.stdout ?? "")) ?? {};
      } catch {
        log(`dream: dreamer output was not JSON: ${output(r).slice(0, 300)}`);
      }
      // A denied tool call means some work was lost: the run is not clean, whatever the subtype says.
      dreamOk = !r.error && dreamJson.subtype === "success" && !(Array.isArray(dreamJson.permission_denials) && dreamJson.permission_denials.length);
      log(`dream: dreamer ${dreamJson.subtype ?? "failed"}, ${dreamJson.num_turns ?? "?"} turns, $${(dreamJson.total_cost_usd ?? 0).toFixed(2)} of $${budget}`);
    }
    const denials = Array.isArray(dreamJson.permission_denials) ? dreamJson.permission_denials : [];
    fs.writeFileSync(path.join(wt, ".dream", "dream-run.json"), JSON.stringify({ cost: dreamJson.total_cost_usd ?? null, turns: dreamJson.num_turns ?? null, subtype: dreamJson.subtype ?? null, budget, permissionDenials: denials.map((d) => `${d.tool_name}: ${d.tool_input?.file_path ?? ""}`), result: String(dreamJson.result ?? "").slice(0, 1500) }, null, 2));
    if (denials.length) log(`dream: ${denials.length} tool call(s) were denied, first: ${denials[0].tool_name} ${denials[0].tool_input?.file_path ?? ""}`);
    // "success" with no report and nothing staged means the dreamer could not write: never read it as "no change".
    if (!fs.existsSync(path.join(wt, ".dream", "report.md")) && !fs.existsSync(path.join(wt, ".dream", "staging"))) {
      throw new StopRun("the dreamer wrote no report and staged nothing (see .dream/dream-run.json)");
    }

    // Apply. A crash here must not look like "no change".
    const ap = run("node", [path.join(wt, "scripts", "agent-team", "apply-dream.mjs")], { cwd: wt });
    log(output(ap));
    const applied = readJson(path.join(wt, ".dream", "apply-report.json"), null);
    if (ap.status !== 0 || !applied) throw new StopRun("apply-dream failed or left no report");

    // Eval.
    let verdicts = [];
    if (!a["no-eval"] && applied.accepted.length) {
      const old = path.join(path.dirname(wt), `eval-old-${path.basename(wt)}`);
      gitOk(root, ["worktree", "add", "--detach", old, baseSha]);
      try {
        const ev = run("node", [path.join(wt, "scripts", "agent-team", "eval.mjs"), "compare", "--old", old, "--new", wt, "--out", path.join(wt, ".dream", "verdict.json")], { cwd: wt, timeout: 60 * 60 * 1000 });
        log(output(ev));
        verdicts = readJson(path.join(wt, ".dream", "verdict.json"), null);
        if (ev.status !== 0 || ev.error || !Array.isArray(verdicts)) throw new StopRun("the eval crashed, timed out or left no verdict");
        // A check that could not run says nothing about the memory: stop, never turn it into a decision.
        const broken = verdicts.filter((x) => x.error);
        if (broken.length) throw new StopRun(`the eval could not run for ${broken.map((x) => x.agent).join(", ")}`);
        for (const v of verdicts.filter((x) => !x.keep)) {
          for (const p of [`.claude/agent-memory/${v.agent}`, `.claude/agents/${v.agent}.md`]) {
            const had = gitOk(wt, ["ls-tree", baseSha, p]); // empty: the path is new in this dream. A git error stops the run.
            fs.rmSync(path.join(wt, p), { recursive: true, force: true });
            if (had) gitOk(wt, ["checkout", baseSha, "--", p]);
          }
          log(`dream: reverted ${v.agent} (${v.reason})`);
        }
      } finally {
        run("git", ["-C", root, "worktree", "remove", "--force", old]);
      }
    }

    // Report and commit.
    let report = fs.existsSync(path.join(wt, ".dream", "report.md")) ? fs.readFileSync(path.join(wt, ".dream", "report.md"), "utf8") : `# Dream ${today}\n\nThe dreamer wrote no report.\n`;
    report += `\n## Run facts\n\n- Dreamer: ${dreamJson.subtype ?? "n/a"}, ${dreamJson.num_turns ?? "?"} turns, $${(dreamJson.total_cost_usd ?? 0).toFixed(2)} of $${budget}.\n- Digest: ${stats.included.length} sessions, ${stats.left} left for the next dream.\n`;
    if (!dreamOk) report += `- The dreamer did not finish cleanly, so the inbox and the sessions stay open for the next dream. That dream must check for topics that already exist here, so it does not write them twice.\n`;
    report += `\n## Apply\n\n- Accepted ${applied.accepted.length} files. Rejected ${applied.rejected.length}${applied.rejected.map((r) => `\n  - ${r.path}: ${r.reason}`).join("")}\n- Archived: ${(applied.archived ?? []).join(", ") || "none"}. Orphans: ${(applied.orphans ?? []).join(", ") || "none"}.\n`;
    if ((applied.warnings ?? []).length) report += `- Warnings:${applied.warnings.map((w) => `\n  - ${w}`).join("")}\n`;
    report += `\n## Eval verdict\n\n${verdicts.length ? verdicts.map((v) => `- ${v.agent}: ${v.keep ? "kept" : "reverted"}. Old ${Math.round(v.old * 100)}%, new ${Math.round(v.new * 100)}% on ${v.cases} cases ($${v.cost.toFixed(2)}). ${v.reason}.`).join("\n") : "- No agent memory changed, or evals were skipped."}\n`;
    fs.writeFileSync(path.join(wt, ".dream", "report.md"), report);

    // .dream/ is the run's working folder. A base without the .gitignore line still must not commit it.
    const exclude = path.resolve(wt, gitOk(wt, ["rev-parse", "--git-path", "info/exclude"]));
    fs.mkdirSync(path.dirname(exclude), { recursive: true });
    if (!fs.existsSync(exclude) || !/^\.dream\/$/m.test(fs.readFileSync(exclude, "utf8"))) fs.appendFileSync(exclude, "\n.dream/\n");
    gitOk(wt, ["add", "-A"]);
    if (!gitOk(wt, ["diff", "--cached", "--name-only"])) {
      log("dream: no change to commit");
    } else {
      const msgFile = path.join(wt, ".dream", "commit-message.txt");
      fs.writeFileSync(msgFile, commitMessage(report, today));
      gitOk(wt, ["commit", "-q", "-F", msgFile]);
      log(`dream: committed on ${branch} (${gitOk(wt, ["rev-parse", "--short", "HEAD"])})`);
    }

    // Mark inputs done, only after a clean dreamer run.
    if (dreamOk) {
      const done = path.join(inboxDir(), "done", branch.replace("/", "-"));
      fs.mkdirSync(done, { recursive: true });
      for (const f of fs.readdirSync(processing)) fs.renameSync(path.join(processing, f), path.join(done, f));
      fs.rmSync(processing, { recursive: true, force: true });
      const unread = unreadIds(path.join(wt, ".dream", "unread.txt"), stats.included);
      if (unread.size) log(`dream: ${unread.size} session(s) the dreamer did not read stay open for the next dream`);
      writeJson(path.join(inboxDir(), "state.json"), { lastDream: today, processed: processedAfter(processed, stats, unread) });
    } else {
      restoreInbox(processing);
      log("dream: the dreamer did not finish cleanly: inbox restored, sessions stay open");
    }
    log(`dream: done. Review with: git -C "${wt}" show --stat HEAD. Report: ${path.join(wt, ".dream", "report.md")}`);
  } catch (e) {
    restoreInbox(processing); // never lose a note
    log(`dream: STOPPED: ${e.message}. Inbox restored. Worktree kept for a look: ${wt}`);
    throw e;
  }
}

if (import.meta.main) {
  try {
    main();
  } catch (e) {
    log(`dream: FAILED: ${e.message}`);
    process.exit(1);
  }
}
