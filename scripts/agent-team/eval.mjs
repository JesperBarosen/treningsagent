// Agent evals: do an agent's answers get worse when its memory changes?
//
//   node scripts/agent-team/eval.mjs compare --old <dir> --new <dir> [--agents reviewer,backend] [--out verdict.json]
//   node scripts/agent-team/eval.mjs run     --dir <dir> --agent reviewer [--case id] [--fresh] [--show]
//        (--fresh skips the cache; --show prints each answer, to see why a new case passes or fails)
//   node scripts/agent-team/eval.mjs trend   [--agent reviewer]
//
// <dir> is a checkout of the repo (a worktree). A case asks one question of one agent, with
// `claude -p --agent <name>` running in that folder, so the agent sees the memory of that checkout.
// Cases are in evals/agent-team/cases/<agent>.json; the check is code, not a model:
// every `must` regex matches the answer, no `must_not` regex does.
//
// Cost control: a result is cached by (case, agent file, agent memory), in
// evals/agent-team/history.jsonl, so the old variant is usually free. `compare` runs only the
// agents whose files differ between the two folders. If the new memory scores lower, the
// differing cases run once more for both variants, and the change is dropped only if the
// drop repeats. Each record also keeps num_turns, duration_ms and tokens, for `trend`.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { AGENTS, parseArgs, readStream, repoRoot, sha, STREAM } from "./lib.mjs";

const CASES_DIR = "evals/agent-team/cases";
const HISTORY = "evals/agent-team/history.jsonl";

export function loadCases(root, agent) {
  const file = path.join(root, CASES_DIR, `${agent}.json`);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
}

// Deterministic check. Returns the names of the checks that failed.
export function checkAnswer(answer, c) {
  const failed = [];
  for (const re of c.must ?? []) if (!new RegExp(re, "i").test(answer)) failed.push(`must: ${re}`);
  for (const re of c.must_not ?? []) if (new RegExp(re, "i").test(answer)) failed.push(`must_not: ${re}`);
  return failed;
}

function filesUnder(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const full = path.join(dir, d.name);
    return d.isDirectory() ? filesUnder(full) : [full];
  });
}

// The agent's definition plus its memory: what a memory change can change.
export function memoryFiles(dir, agent) {
  return [path.join(dir, ".claude", "agents", `${agent}.md`), ...filesUnder(path.join(dir, ".claude", "agent-memory", agent))].filter((f) => fs.existsSync(f));
}

export function memoryHash(dir, agent) {
  const parts = memoryFiles(dir, agent)
    .map((f) => `${path.relative(dir, f).replace(/\\/g, "/")}\n${fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n")}`)
    .sort();
  return sha(parts.join("\n--\n"));
}

export const caseKey = (c, agent, hash) => `${agent}:${c.id}:${sha(JSON.stringify([c.prompt, c.must, c.must_not]))}:${hash}`;

export function readHistory(root) {
  const file = path.join(root, HISTORY);
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

function appendHistory(root, rec) {
  const file = path.join(root, HISTORY);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(rec) + "\n");
}

// Real runner: one headless Claude Code call. Tests pass a fake one instead.
export function claudeRunner({ dir, agent, prompt, maxTurns = 8, budget = 0.5 }) {
  const r = spawnSync(
    "claude",
    ["-p", `[agent-eval] ${prompt}`, "--agent", agent, "--permission-mode", "dontAsk", "--allowedTools", "Read,Grep,Glob",
      "--max-turns", String(maxTurns), "--max-budget-usd", String(budget), ...STREAM],
    { cwd: dir, encoding: "utf8", input: "", timeout: 600000 },
  );
  try {
    const o = readStream(r.stdout);
    const u = o.usage ?? {};
    return {
      answer: String(o.result ?? ""),
      isError: Boolean(o.is_error) || (o.subtype ?? "success") !== "success",
      error: o.is_error && o.subtype === "success" ? String(o.result ?? "").slice(0, 120) : (o.subtype ?? null), // e.g. error_max_turns, or an API error
      model: Object.entries(o.modelUsage ?? {}).sort((x, y) => (y[1].costUSD ?? 0) - (x[1].costUSD ?? 0))[0]?.[0] ?? null, // the model that did the work
      num_turns: o.num_turns ?? null,
      duration_ms: o.duration_ms ?? null,
      tokens: (u.input_tokens ?? 0) + (u.output_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
      usage: { input: u.input_tokens ?? 0, cache_write: u.cache_creation_input_tokens ?? 0, cache_read: u.cache_read_input_tokens ?? 0, output: u.output_tokens ?? 0 },
      cost: o.total_cost_usd ?? 0,
    };
  } catch {
    return { answer: "", isError: true, error: r.error?.message ?? "no JSON result", num_turns: null, duration_ms: null, tokens: 0, cost: 0 };
  }
}

// Run (or read from the cache) every case of one agent in one folder.
export function scoreAgent({ root, dir, agent, runner = claudeRunner, ref = "", only = null, fresh = false, now = () => new Date() }) {
  const hash = memoryHash(dir, agent);
  const history = readHistory(root);
  const results = [];
  for (const c of loadCases(root, agent)) {
    if (only && !only.includes(c.id)) continue;
    const key = caseKey(c, agent, hash);
    const cached = !fresh && history.findLast((h) => h.key === key);
    if (cached) {
      results.push({ ...cached, cached: true });
      continue;
    }
    const run = runner({ dir, agent, prompt: c.prompt });
    const failed = run.isError ? ["run error", run.error ?? "unknown"] : checkAnswer(run.answer, c);
    const rec = { ts: now().toISOString(), key, agent, case: c.id, ref, pass: failed.length === 0, failed, model: run.model ?? null, num_turns: run.num_turns, duration_ms: run.duration_ms, tokens: run.tokens, usage: run.usage ?? null, cost: run.cost };
    if (!run.isError) appendHistory(root, rec);
    results.push({ ...rec, cached: false, answer: run.answer }); // the answer is shown with --show, never stored
  }
  return results;
}

const rate = (rs) => (rs.length ? rs.filter((r) => r.pass).length / rs.length : 1);

// Every run of every case on each memory, as pass/fail lists: [{ case, old: [true], new: [false] }].
// apply-dream's settleNewCases uses it to keep only new cases that fail on the old memory.
// A run error (claude crashed, timed out or hit its budget) is null, never false: a crash says
// nothing about the memory, so it must never read as "failed on the old memory".
const runResult = (r) => (r.failed?.includes("run error") ? null : r.pass);
export function perCase(oldRuns, newRuns) {
  const ids = [...new Set([...oldRuns, ...newRuns].map((r) => r.case))];
  return ids.map((id) => ({ case: id, old: oldRuns.filter((r) => r.case === id).map(runResult), new: newRuns.filter((r) => r.case === id).map(runResult) }));
}
const runErrors = (runs) => runs.filter((r) => r.failed.includes("run error")).map((r) => `${r.ref} ${r.case}: ${r.failed[1]}`);
const allRunErrors = (runs) => runs.length > 0 && runs.every((r) => r.failed.includes("run error"));

// Keep the change unless the new memory scores lower, twice in a row.
export function compareAgent({ root, oldDir, newDir, agent, runner, now }) {
  const run = (dir, ref, opts = {}) => scoreAgent({ root, dir, agent, runner, ref, now, ...opts });
  let oldFirst = run(oldDir, "old");
  const newFirst = run(newDir, "new");
  // An agent file names an alias (opus, sonnet), so a cached old result can come from an earlier model
  // than the new run. Then the score would compare two models, not two memories: run the old side again.
  const moved = oldFirst.filter((o) => o.cached && newFirst.some((n) => n.case === o.case && !n.cached && n.model && n.model !== o.model)).map((o) => o.case);
  if (moved.length) {
    const again = run(oldDir, "old", { only: moved, fresh: true });
    oldFirst = oldFirst.map((o) => again.find((r) => r.case === o.case) ?? o);
  }
  const verdict = { agent, old: rate(oldFirst), new: rate(newFirst), cases: oldFirst.length, cost: [...oldFirst, ...newFirst].filter((r) => !r.cached).reduce((s, r) => s + r.cost, 0), retried: [], perCase: perCase(oldFirst, newFirst), runErrors: runErrors([...oldFirst, ...newFirst]) };
  // If claude could not run, every case is a run error: that says nothing about the memory.
  // The same on the old side: an old memory that never ran would read as 0 %, keep any change
  // and "prove" every new case.
  if (allRunErrors(newFirst)) return { ...verdict, keep: false, error: true, reason: "the eval did not run (every case was a run error)" }; // run-dream stops on error: it is not a verdict
  if (allRunErrors(oldFirst)) return { ...verdict, keep: false, error: true, reason: "the eval did not run on the old memory (every case was a run error)" };
  if (verdict.new >= verdict.old) return { ...verdict, keep: true, reason: verdict.new > verdict.old ? "new memory scores higher" : "new memory scores the same or better" };

  const differing = newFirst.filter((n) => oldFirst.find((o) => o.case === n.case)?.pass && !n.pass).map((n) => n.case);
  verdict.retried = differing;
  const oldAgain = run(oldDir, "old-retry", { only: differing, fresh: true });
  const newAgain = run(newDir, "new-retry", { only: differing, fresh: true });
  verdict.cost += [...oldAgain, ...newAgain].reduce((s, r) => s + r.cost, 0);
  verdict.perCase = perCase([...oldFirst, ...oldAgain], [...newFirst, ...newAgain]);
  verdict.runErrors = runErrors([...oldFirst, ...newFirst, ...oldAgain, ...newAgain]);
  const oldAll = [...oldFirst.filter((r) => !differing.includes(r.case)), ...oldAgain];
  const newAll = [...newFirst.filter((r) => !differing.includes(r.case)), ...newAgain];
  verdict.old = rate(oldAll);
  verdict.new = rate(newAll);
  if (verdict.new >= verdict.old) return { ...verdict, keep: true, reason: `the drop did not repeat in ${differing.join(", ")}` };
  return { ...verdict, keep: false, reason: `the drop repeated: ${differing.join(", ")} (${Math.round(verdict.old * 100)}% to ${Math.round(verdict.new * 100)}%)` };
}

// Agents whose definition, memory or eval cases differ between two folders. A new case alone
// is worth a run: it shows whether the old memory already passes it.
const casesHash = (dir, agent) => sha(JSON.stringify(loadCases(dir, agent)));
export function changedAgents(oldDir, newDir) {
  return AGENTS.filter((a) => memoryHash(oldDir, a) !== memoryHash(newDir, a) || casesHash(oldDir, a) !== casesHash(newDir, a));
}

export function trendRows(history, agent = null) {
  const groups = new Map();
  for (const h of history) {
    if (agent && h.agent !== agent) continue;
    if (h.ref && !["new", "old"].includes(h.ref)) continue; // retries are not part of the trend
    const k = `${h.ts.slice(0, 10)} ${h.agent} ${h.key.split(":").at(-1)}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(h);
  }
  const avg = (rs, f) => { const v = rs.map(f).filter((x) => typeof x === "number"); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : "-"; };
  return [...groups.entries()].sort().map(([k, rs]) => {
    const [date, ag, mem] = k.split(" ");
    return { date, agent: ag, memory: mem, cases: rs.length, pass: `${Math.round(rate(rs) * 100)}%`, turns: avg(rs, (r) => r.num_turns), seconds: avg(rs, (r) => (r.duration_ms ?? NaN) / 1000), tokens: avg(rs, (r) => r.tokens), cost: rs.reduce((s, r) => s + (r.cost ?? 0), 0).toFixed(2) };
  });
}

function main() {
  const [cmd] = process.argv.slice(2);
  const a = parseArgs(process.argv.slice(3));
  const root = repoRoot();
  if (cmd === "trend") {
    const rows = trendRows(readHistory(root), a.agent);
    if (!rows.length) return console.log("No eval history yet.");
    console.log("date        agent      memory        cases  pass  turns  sec  tokens   cost$");
    for (const r of rows) console.log(`${r.date}  ${r.agent.padEnd(9)}  ${r.memory.padEnd(12)}  ${String(r.cases).padStart(5)}  ${r.pass.padStart(4)}  ${String(r.turns).padStart(5)}  ${String(r.seconds).padStart(3)}  ${String(r.tokens).padStart(7)}  ${r.cost}`);
  } else if (cmd === "run") {
    const res = scoreAgent({ root, dir: path.resolve(a.dir ?? root), agent: a.agent, only: a.case ? [a.case] : null, ref: typeof a.ref === "string" ? a.ref : "new", fresh: Boolean(a.fresh) });
    for (const r of res) {
      console.log(`${r.pass ? "PASS" : "FAIL"} ${r.case}${r.cached ? " (cached)" : ""} ${r.failed.join("; ")}${r.cached ? "" : ` ($${(r.cost ?? 0).toFixed(3)})`}`);
      if (a.show && r.answer !== undefined) console.log(`--- answer ---\n${r.answer}\n---`);
    }
  } else if (cmd === "compare") {
    const oldDir = path.resolve(a.old);
    const newDir = path.resolve(a.new ?? root);
    const agents = a.agents ? String(a.agents).split(",") : changedAgents(oldDir, newDir);
    const verdicts = agents.map((agent) => compareAgent({ root, oldDir, newDir, agent }));
    if (typeof a.out === "string") fs.writeFileSync(a.out, JSON.stringify(verdicts, null, 2) + "\n");
    for (const v of verdicts) console.log(`${v.agent}: ${v.keep ? "KEEP" : "DROP"} old ${Math.round(v.old * 100)}% new ${Math.round(v.new * 100)}% (${v.cases} cases, $${v.cost.toFixed(2)}): ${v.reason}${v.runErrors?.length ? `. Run errors: ${v.runErrors.join("; ")}` : ""}`);
    if (!verdicts.length) console.log("No agent memory changed: no eval needed.");
  } else {
    console.error("usage: eval.mjs compare|run|trend (see the header of this file)");
    process.exit(1);
  }
}

if (import.meta.main) main();
