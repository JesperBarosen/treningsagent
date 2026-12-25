// The dream, start to finish. Run by Task Scheduler every Sunday and Wednesday at 20:00, or by
// hand through /dream.
//
//   node scripts/agent-team/run-dream.mjs [--backfill] [--since YYYY-MM-DD] [--base <ref>]
//        [--budget <usd>] [--digest-chars <n>] [--no-eval] [--no-pr] [--dry-run-pr]
//
// 1. Stop if the off switch is set or the usage gate says the week is nearly used. Skip when
//    nothing is new since the last dream (every inbox file empty, no new session in the digest).
//    Stop at a clean point (before the dreamer, or between two agents' evals) when the week's
//    usage in usage.json rose 5 points since the run began.
// 2. Make a worktree on a new dream/<date> branch from --base (default origin/main).
// 3. Move the inbox into a processing folder and build the transcript digest
//    (the transcripts stay on this PC).
// 4. Start the dreamer headless. It writes only to .dream/ in that worktree.
// 5. apply-dream.mjs copies the staged files in, behind its checks, and merges proposed eval
//    cases (.dream/cases/<agent>.json) into evals/agent-team/cases/. It also reads the promotion
//    notes in the inbox copy and moves proven coach cases to the regression suite.
// 6. eval.mjs compares the old and the new memory for each agent whose memory or cases changed,
//    one agent at a time; a change whose agent scores worse (twice) is reverted.
// 7. One commit. Processed inbox notes and transcripts are marked done. A case note that the dreamer
//    did not handle goes back to the inbox (case-queue.mjs).
// 8. Push the branch to the PRIVATE repo and open a PR there, when the run was clean and every gate
//    passed (open-dream-pr.mjs). Otherwise the commit stays local and the log names the gate.
//    --no-pr skips this step, --dry-run-pr only prints the commands. Nothing here pushes to the
//    public repo or merges: the user reads the private PR, merges it there, and runs publish-dream.mjs.
//
// A step that crashes, times out or leaves no result stops the run: nothing is committed,
// the inbox goes back, and the worktree stays for the user to look at. A crash is never
// read as "nothing changed".
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { AGENTS, day, git, headless, inboxDir, inputHash, parseArgs, readJson, readStream, repoRoot, STREAM, STREAM_BUFFER, writeJson } from "./lib.mjs";
import { reportSections, settleNewCases } from "./apply-dream.mjs";
import { changedAgents } from "./eval.mjs";
import { CASES_PER_DREAM, applyPlan, openCases, planLine, planNotes, writeCaseInput } from "./case-queue.mjs";
import { openDreamPr, quietRefs, realRun } from "./open-dream-pr.mjs";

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

// The week's usage in percent from usage.json (written by the statusline), or null.
export function usageNow(dir = inboxDir()) {
  const u = readJson(path.join(dir, "usage.json"), null);
  return u && typeof u.seven_day_used_percentage === "number" ? u.seven_day_used_percentage : null;
}

// The dreamer and eval.mjs save the usage that headless Claude Code reports (readStream in lib.mjs). When
// it reported none, the +5 stop compares a number with itself: say so, never stay silent.
export function usageUnchecked(start, runStartMs, dir = inboxDir()) {
  if (start === null) return null;
  const at = Date.parse(readJson(path.join(dir, "usage.json"), {})?.at ?? "");
  return Number.isNaN(at) || at < runStartMs ? "usage.json was not updated during the run, so the +5 points stop could not check the week's usage" : null;
}

const DREAM_TURNS = 80;
const DREAM_MINUTES = 45;
export const USAGE_RISE_STOP = 5;
// A reason to stop at the next clean point, or null: the week's usage rose 5 points since the run began.
export function usageRiseStop(start, current) {
  if (start === null || current === null) return null;
  const rise = current - start;
  return rise >= USAGE_RISE_STOP ? `the week's usage rose ${rise.toFixed(0)} points during the run (${start}% to ${current}%, limit +${USAGE_RISE_STOP})` : null;
}

// Nothing new since the last dream: every inbox file is empty and the digest found no session.
export function nothingNew(inboxFiles, stats) {
  const notes = inboxFiles.some((f) => fs.existsSync(f) && fs.readFileSync(f, "utf8").trim());
  return !notes && !(stats?.included?.length);
}

// A denied call, for the log and dream-run.json: the tool and what it tried, cut to 200 characters.
export const denialLine = (d) => `${d?.tool_name ?? "?"}: ${String(d?.tool_input?.command ?? d?.tool_input?.file_path ?? d?.tool_input?.pattern ?? "")}`.slice(0, 200);

// A clean dreamer run: it ran, said "success", and no tool call was denied. Any denial counts,
// a Bash lookup too: the claim it could not check goes to "Not confirmed" and is not written,
// so its inbox note must stay open for the next dream (moving it to done/ would lose it).
export const dreamClean = ({ error = null, isError = false, subtype = null, denials = [] }) => !error && !isError && subtype === "success" && !denials.length;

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
  const subject = `Dream ${date}: ${quietRefs(first) || "update agent memory"}`; // after the cut: it adds a character
  return `${subject}\n\n${quietRefs(report.trim())}\n\nCo-Authored-By: Claude <noreply@anthropic.com>\n`;
}

// stdout, or stderr when stdout is empty. Never null: a process that could not start has neither.
export const output = (r) => (String(r.stdout ?? "").trim() || String(r.stderr ?? "").trim() || (r.error ? String(r.error.message) : ""));

function run(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { encoding: "utf8", input: "", maxBuffer: STREAM_BUFFER, ...opts });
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

// Unknown flags stop the run: without --no-pr a dream can push, so "--dry-run" must not run for real.
const FLAGS = ["backfill", "no-eval", "no-pr", "dry-run-pr"];
const VALUES = ["since", "base", "budget", "digest-chars"];
function checkFlags({ _, ...flags }) {
  const bad = [..._, ...Object.keys(flags).filter((k) => ![...FLAGS, ...VALUES].includes(k)).map((k) => `--${k}`)];
  if (bad.length) throw new Error(`unknown argument: ${bad.join(", ")} (see the header of run-dream.mjs)`);
  for (const k of FLAGS) if (k in flags && flags[k] !== true) throw new Error(`--${k} takes no value`);
  for (const k of VALUES) if (flags[k] === true) throw new Error(`--${k} needs a value`);
}

// `prRun` is for the tests: (worktree) => (cmd, args) => result, for the git and gh calls of the PR step.
export function main({ argv = process.argv.slice(2), prRun = null } = {}) {
  const a = parseArgs(argv);
  checkFlags(a);
  const root = repoRoot();
  const common = git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const mainFolder = common ? path.dirname(common) : root;
  const today = day();

  const skip = shouldSkip();
  if (skip) return log(`dream skipped: ${skip}`);
  const runStartMs = Date.now();
  const usageStart = usageNow();
  if (usageStart === null) log("dream: no usage.json, so the +5 points stop is off for this run");

  // Nothing new since the last dream: skip before any worktree or model call.
  {
    const pre = path.join(inboxDir(), "precheck");
    fs.rmSync(pre, { recursive: true, force: true });
    fs.mkdirSync(pre, { recursive: true });
    const st = readJson(path.join(inboxDir(), "state.json"), { processed: [] });
    fs.writeFileSync(path.join(pre, "processed.txt"), (st.processed ?? []).join("\n"));
    const since = typeof a.since === "string" ? ["--since", a.since] : [];
    const dg = run("node", [path.join(root, "scripts", "agent-team", "digest.mjs"), "--out", pre, "--budget", "1", "--processed-file", path.join(pre, "processed.txt"), ...since], { cwd: root });
    const stats = dg.status === 0 ? readJson(path.join(pre, "digest-stats.json"), null) : null;
    fs.rmSync(pre, { recursive: true, force: true });
    const processingLeft = fs.existsSync(path.join(inboxDir(), "processing")) && fs.readdirSync(path.join(inboxDir(), "processing")).length;
    if (stats && !processingLeft && nothingNew(AGENTS.map((ag) => path.join(inboxDir(), `${ag}.md`)), stats)) {
      return log("dream skipped: nothing new since the last dream (no inbox notes, no new sessions)");
    }
  }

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
  let cases;
  try {
    for (const f of inboxFiles) fs.renameSync(f, path.join(processing, path.basename(f)));
    for (const f of fs.readdirSync(processing)) fs.copyFileSync(path.join(processing, f), path.join(input, "inbox", f));
    cases = openCases(processing);
    writeCaseInput(input, cases.open);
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
    // Clean point 1: before the dreamer. Nothing is done yet, so undo the worktree and stop.
    const early = usageRiseStop(usageStart, usageNow());
    if (early) {
      log(`dream: stopped before the dreamer: ${early}. Nothing was changed; the inbox is back.`);
      restoreInbox(processing);
      fs.rmSync(processing, { recursive: true, force: true });
      gitOk(root, ["worktree", "remove", "--force", wt]);
      gitOk(root, ["branch", "-D", branch]);
      return;
    }
    const budget = String(a.budget ?? (a.backfill ? 4 : 2));
    writeJson(path.join(wt, ".dream", "context.json"), { date: today, mode: a.backfill ? "backfill" : "scheduled", since, base, sessions: stats.included.length, inboxNotes: inboxFiles.length, digestLeftOver: stats.left, casesOpen: cases.open.length, casesPerDream: CASES_PER_DREAM, maxTurns: DREAM_TURNS, budgetUsd: Number(budget), maxMinutes: DREAM_MINUTES });

    // The dreamer can write in .dream/, and the gates read there: this hash shows if the input changed.
    const digestHash = inputHash(input);

    // Dreamer.
    let dreamJson = {};
    let dreamOk = false;
    if (process.env.DREAM_FAKE_DREAMER) {
      // Tests only. A fake may print Claude's stream, or only the JSON result (e.g. with permission_denials).
      const r = run("node", [process.env.DREAM_FAKE_DREAMER, wt], { cwd: wt });
      try {
        dreamJson = readStream(r.stdout) ?? JSON.parse(String(r.stdout ?? "").trim() || "{}") ?? {};
      } catch {
        dreamJson = {};
      }
      dreamJson.subtype ??= "success";
      const denied = Array.isArray(dreamJson.permission_denials) ? dreamJson.permission_denials : [];
      dreamOk = dreamClean({ error: r.error, isError: dreamJson.is_error, subtype: dreamJson.subtype, denials: denied });
    } else {
      const r = headless(["-p", "/dream", "--agent", "dreamer", "--permission-mode", "dontAsk",
        // An Edit rule covers Write too. "Write(.dream/**)" is denied in dontAsk mode (checked 15 Dec).
        "--allowedTools", "Read,Grep,Glob,Edit(.dream/**),Bash(git log:*),Bash(git show:*),Bash(git diff:*)",
        "--max-budget-usd", budget, "--max-turns", String(DREAM_TURNS), ...STREAM], { cwd: wt, timeout: DREAM_MINUTES * 60 * 1000, env: { ...process.env, CLOCK_LIMIT_MIN: String(DREAM_MINUTES) } });
      if (r.error) log(`dream: the dreamer did not run: ${r.error.message}`);
      dreamJson = readStream(r.stdout) ?? {};
      if (!dreamJson.type) log(`dream: the dreamer gave no result: ${output(r).slice(0, 300)}`);
      // Any denied call means some work was lost or not checked: the run is not clean, whatever the subtype says.
      const denied = Array.isArray(dreamJson.permission_denials) ? dreamJson.permission_denials : [];
      dreamOk = dreamClean({ error: r.error, isError: dreamJson.is_error, subtype: dreamJson.subtype, denials: denied });
      log(`dream: dreamer ${dreamJson.subtype ?? "failed"}, ${dreamJson.num_turns ?? "?"} turns, $${(dreamJson.total_cost_usd ?? 0).toFixed(2)} of $${budget}`);
    }
    const denials = Array.isArray(dreamJson.permission_denials) ? dreamJson.permission_denials : [];
    fs.writeFileSync(path.join(wt, ".dream", "dream-run.json"), JSON.stringify({ cost: dreamJson.total_cost_usd ?? null, turns: dreamJson.num_turns ?? null, subtype: dreamJson.subtype ?? null, budget, permissionDenials: denials.map(denialLine), result: String(dreamJson.result ?? "").slice(0, 1500) }, null, 2));
    for (const d of denials) log(`dream: denied ${denialLine(d)}`);
    // "success" with no report and nothing staged means the dreamer could not write: never read it as "no change".
    if (!fs.existsSync(path.join(wt, ".dream", "report.md")) && !fs.existsSync(path.join(wt, ".dream", "staging"))) {
      throw new StopRun("the dreamer wrote no report and staged nothing (see .dream/dream-run.json)");
    }

    // It writes only in .dream/. A change anywhere else (a check script, the cache of eval results)
    // can bend a gate, so it stops the PR. The result files of later steps cannot come from it.
    const outside = gitOk(wt, ["status", "--porcelain", "-uall"]).split("\n").map((l) => l.trim().replace(/^\S+\s+/, "")).filter((p) => p && !p.startsWith(".dream/"));
    for (const f of fs.readdirSync(path.join(wt, ".dream"))) {
      if (f === "apply-report.json" || f.startsWith("verdict")) fs.rmSync(path.join(wt, ".dream", f), { recursive: true, force: true });
    }

    // Apply. A crash here must not look like "no change".
    const ap = run("node", [path.join(wt, "scripts", "agent-team", "apply-dream.mjs"), "--input-hash", digestHash], { cwd: wt });
    log(output(ap));
    const applied = readJson(path.join(wt, ".dream", "apply-report.json"), null);
    if (ap.status !== 0 || !applied) throw new StopRun("apply-dream failed or left no report");
    if (outside.length) applied.gates = { ...applied.gates, allowlist: { result: "failed", detail: `the dreamer wrote outside .dream/: ${outside.join(", ")}` } };

    // Eval.
    let verdicts = [];
    let usageStop = null;
    let settled = null;
    // Did the eval really run? An empty list of verdicts does not say it.
    let evalState = { ran: false, reason: a["no-eval"] ? "--no-eval" : "no staged file or case was accepted" };
    if (!a["no-eval"] && (applied.accepted.length || applied.cases?.added?.length)) {
      const old = path.join(path.dirname(wt), `eval-old-${path.basename(wt)}`);
      gitOk(root, ["worktree", "add", "--detach", old, baseSha]);
      try {
        // One agent at a time, so the run can stop between agents (clean point 2).
        const agents = changedAgents(old, wt);
        for (const agent of agents) {
          usageStop = usageStop ?? usageRiseStop(usageStart, usageNow());
          if (usageStop) {
            // Memory that was not evaluated is not kept. Its notes stay in the inbox for the next dream.
            verdicts.push({ agent, keep: false, old: 0, new: 0, cases: 0, cost: 0, reason: `not evaluated: ${usageStop}` });
            continue;
          }
          const out = path.join(wt, ".dream", `verdict-${agent}.json`);
          const ev = run("node", [path.join(wt, "scripts", "agent-team", "eval.mjs"), "compare", "--old", old, "--new", wt, "--agents", agent, "--out", out], { cwd: wt, timeout: 60 * 60 * 1000 });
          log(output(ev));
          const v = readJson(out, null);
          if (ev.status !== 0 || ev.error || !Array.isArray(v)) throw new StopRun("the eval crashed, timed out or left no verdict");
          verdicts.push(...v);
        }
        writeJson(path.join(wt, ".dream", "verdict.json"), verdicts);
        // A check that could not run says nothing about the memory: stop, never turn it into a decision.
        const broken = verdicts.filter((x) => x.error);
        if (broken.length) throw new StopRun(`the eval could not run for ${broken.map((x) => x.agent).join(", ")}`);
        evalState = usageStop ? { ran: false, reason: usageStop } : { ran: true };
        if (usageStop) log(`dream: stopped the eval at a clean point: ${usageStop}`);
        // Keep only new cases that fail on the old memory and pass on the new one.
        settled = settleNewCases({ root: wt, added: applied.cases?.added ?? [], verdicts, removed: applied.cases?.removed ?? [], oldRoot: old });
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
    if (!settled && applied.cases?.added?.length) {
      // No eval ran (--no-eval): no new case is proven, so none is kept. The case files go back to the base.
      settled = settleNewCases({ root: wt, added: applied.cases.added, verdicts: [] });
      for (const agent of new Set(applied.cases.added.map((x) => x.split("/")[0]))) {
        const p = `evals/agent-team/cases/${agent}.json`;
        if (gitOk(wt, ["ls-tree", baseSha, p])) gitOk(wt, ["checkout", baseSha, "--", p]);
        else fs.rmSync(path.join(wt, p), { force: true });
      }
    }
    if (settled) {
      const gone = new Set(settled.dropped.map((d) => d.id));
      applied.cases = { ...applied.cases, added: applied.cases.added.filter((x) => !gone.has(x)), results: settled.results, dropped: settled.dropped, restored: settled.restored ?? [] };
      for (const d of settled.dropped) log(`dream: dropped case ${d.id} (${d.reason}; old ${d.old}, new ${d.new})`);
      writeJson(path.join(wt, ".dream", "apply-report.json"), applied);
    }

    // Report and commit.
    let report = fs.existsSync(path.join(wt, ".dream", "report.md")) ? fs.readFileSync(path.join(wt, ".dream", "report.md"), "utf8") : `# Dream ${today}\n\nThe dreamer wrote no report.\n`;
    report += reportSections(applied);
    report += `\n## Run facts\n\n- Dreamer: ${dreamJson.subtype ?? "n/a"}, ${dreamJson.num_turns ?? "?"} turns, $${(dreamJson.total_cost_usd ?? 0).toFixed(2)} of $${budget}.\n- Digest: ${stats.included.length} sessions, ${stats.left} left for the next dream.\n`;
    if (denials.length) report += `- Denied tool calls: ${denials.map((d) => `\`${denialLine(d).replace(/`/g, "'")}\``).join("; ")}. A denied call keeps the inbox open: a claim it could not check is not written.\n`;
    if (usageStop) report += `- Stopped at a clean point: ${usageStop}. Agents not evaluated were reverted.\n`;
    const unchecked = usageStop ? null : usageUnchecked(usageStart, runStartMs);
    if (unchecked) {
      report += `- ${unchecked}.\n`;
      log(`dream: ${unchecked}`);
    }
    const clean = dreamOk && !usageStop;
    const plan = clean ? planNotes(processing, path.join(wt, ".dream"), cases.expired) : null;
    if (plan) {
      report += `- ${planLine(plan)}.\n`;
      log(`dream: ${planLine(plan)}`);
    }
    if (!clean) report += `- The dreamer did not finish cleanly, so the inbox and the sessions stay open for the next dream. That dream must check for topics that already exist here, so it does not write them twice.\n`;
    report += `\n## Apply\n\n- Accepted ${applied.accepted.length} files. Rejected ${applied.rejected.length}${applied.rejected.map((r) => `\n  - ${r.path}: ${r.reason}`).join("")}\n- Archived: ${(applied.archived ?? []).join(", ") || "none"}. Orphans: ${(applied.orphans ?? []).join(", ") || "none"}.\n`;
    if ((applied.warnings ?? []).length) report += `- Warnings:${applied.warnings.map((w) => `\n  - ${w}`).join("")}\n`;
    report += `\n## Eval verdict\n\n${verdicts.length ? verdicts.map((v) => `- ${v.agent}: ${v.keep ? "kept" : "reverted"}. Old ${Math.round(v.old * 100)}%, new ${Math.round(v.new * 100)}% on ${v.cases} cases ($${v.cost.toFixed(2)}). ${v.reason}.`).join("\n") : "- No agent memory changed, or evals were skipped."}\n`;
    fs.writeFileSync(path.join(wt, ".dream", "report.md"), report);

    // .dream/ is the run's working folder. A base without the .gitignore line still must not commit it.
    const exclude = path.resolve(wt, gitOk(wt, ["rev-parse", "--git-path", "info/exclude"]));
    fs.mkdirSync(path.dirname(exclude), { recursive: true });
    if (!fs.existsSync(exclude) || !/^\.dream\/$/m.test(fs.readFileSync(exclude, "utf8"))) fs.appendFileSync(exclude, "\n.dream/\n");
    gitOk(wt, ["add", "-A"]);
    let commit = null;
    if (!gitOk(wt, ["diff", "--cached", "--name-only"])) {
      log("dream: no change to commit");
    } else {
      const msgFile = path.join(wt, ".dream", "commit-message.txt");
      fs.writeFileSync(msgFile, commitMessage(report, today));
      gitOk(wt, ["commit", "-q", "-F", msgFile]);
      commit = gitOk(wt, ["rev-parse", "HEAD"]);
      log(`dream: committed on ${branch} (${gitOk(wt, ["rev-parse", "--short", "HEAD"])})`);
    }

    // Mark inputs done, only after a clean dreamer run that was not stopped for usage.
    if (clean) {
      // The open notes go back first: when this fails, processing/ still holds every note for the catch.
      applyPlan(plan, inboxDir(), today);
      const done = path.join(inboxDir(), "done", branch.replace("/", "-"));
      fs.mkdirSync(done, { recursive: true });
      for (const f of fs.readdirSync(processing)) fs.renameSync(path.join(processing, f), path.join(done, f));
      fs.rmSync(processing, { recursive: true, force: true });
      const unread = unreadIds(path.join(wt, ".dream", "unread.txt"), stats.included);
      if (unread.size) log(`dream: ${unread.size} session(s) the dreamer did not read stay open for the next dream`);
      writeJson(path.join(inboxDir(), "state.json"), { lastDream: today, processed: processedAfter(processed, stats, unread) });
    } else {
      restoreInbox(processing);
      log(`dream: ${usageStop ? "stopped for usage" : "the dreamer did not finish cleanly"}: inbox restored, sessions stay open`);
    }
    // Last, when the commit and the inbox are settled: a problem with GitHub cannot undo them.
    if (a["no-pr"]) log("dream PR: not opened (--no-pr)");
    else {
      const dryRun = Boolean(a["dry-run-pr"]);
      openDreamPr({
        wt, branch, date: today, sha: commit, clean, gates: applied.gates, evalState, verdicts, promoted: applied.promotions?.promoted ?? [], report, digestHash, log, dryRun,
        run: (prRun ?? realRun)(wt),
        refuse: process.env.DREAM_FAKE_DREAMER && !prRun && !dryRun ? "a fake dreamer (a test) never opens a real PR" : null,
      });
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
