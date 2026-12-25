// Copies what the dreamer staged in .dream/staging/ into the repo, after checks.
// The dreamer cannot write to .claude/ itself (a protected path), and it should not: this
// script is plain code that anyone can read, so the rules below are not up to a model.
//
//   node scripts/agent-team/apply-dream.mjs [--staging .dream/staging] [--input .dream/input]
//        [--cases .dream/cases] [--today YYYY-MM-DD] [--input-hash <hash>]
//
// Rules, in order:
//  1. Only on a dream/* branch.
//  2. Only allowlisted paths: .claude/agent-memory/**, .claude/agents/<agent>.md (learned block
//     only, rule 3), the four docs notes and docs/evals/eval-guide.md. Everything else (skills, hooks, settings, CLAUDE.md,
//     code) is rejected and named in the report.
//  3. An agent file may change only between <!-- learned:start --> and <!-- learned:end -->.
//  4. No personal path, email, secret, or 12 words copied from the transcript digest.
//  5. A topic file needs id, type, last-used and scope; MEMORY.md and the eval guide stay within 200 lines;
//     every relative link must resolve.
//  6. Scope: a staged topic and every new or changed learned rule says `general` or `project`.
//     One that links or names a repo file (backend/..., CLAUDE.md, ...) must be `project`.
//     Old topics and rules without scope are kept and counted: a dream adds scope to what it touches.
// Then: proposed eval cases in .dream/cases/<agent>.json are checked and merged into
// evals/agent-team/cases/<agent>.json (no duplicates, at most 12 per agent); topics the agents
// used get a new last-used date, and notes that nobody used for 8 weeks while their agent was
// called 3+ times move to archive.md.
// Last, after stray edits are undone: promotion notes (backend/evals/promote.py) set "suite" from
// "capability" to "regression" in backend/evals/cases/<id>.json, when the results files prove it.
// That is the only change to a coach case file that a dream can make, and no model makes it.
import fs from "node:fs";
import path from "node:path";
import { AGENTS, DIMS, MAX_CASES, SCOPES, git, inputProblem, parseArgs, readJson, repoRoot } from "./lib.mjs";
import { checkText, shingles } from "./privacy-check.mjs";
import { EVIDENCE, parseInbox } from "./inbox.mjs";
import { checkAnswer } from "./eval.mjs";

export const LEARNED_START = "<!-- learned:start -->";
export const LEARNED_END = "<!-- learned:end -->";
const A = AGENTS.join("|");
// The only .claude paths: the agents' memory, and an agent file (only inside its learned block,
// checked below). Skills, hooks, settings and CLAUDE.md are not listed: a dream proposes
// changes to them in its report.
const ALLOW = [
  new RegExp(`^\\.claude/agent-memory/(${A})/(MEMORY\\.md|archive\\.md|topics/[a-z0-9-]+\\.md)$`),
  new RegExp(`^\\.claude/agents/(${A})\\.md$`),
  /^docs\/(claude-code-playbook|workflow|toolkit-plan|skills-guide)\.md$/,
  /^docs\/evals\/eval-guide\.md$/,
];
const STALE_DAYS = 56;
const MIN_AGENT_CALLS = 3;
const MEMORY_LINES = 200;

export function parseFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) return { data: {}, body: text };
  const data = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([\w-]+):\s*(.*)$/.exec(line);
    if (kv) data[kv[1]] = kv[2].trim();
  }
  return { data, body: m[2] };
}

export function outsideLearned(text) {
  const s = text.indexOf(LEARNED_START);
  const e = text.indexOf(LEARNED_END);
  if (s < 0 || e < s) return null;
  return text.slice(0, s) + text.slice(e + LEARNED_END.length);
}

export const isAllowedPath = (rel) => ALLOW.some((re) => re.test(rel));
const CASE_FILE = new RegExp(`^evals/agent-team/cases/(${A})\\.json$`);
// What a dream's commit may hold: the allowlist, the agents' eval cases and the eval history. A coach
// case (a promotion) is not here: open-dream-pr.mjs checks that one by its content.
export const isCommitPath = (rel) => isAllowedPath(rel) || CASE_FILE.test(rel) || rel === "evals/agent-team/history.jsonl";

// The result of the three gates of this script, for open-dream-pr.mjs: "passed", "failed" or "skipped".
// A rejected file is left out of the commit, but its gate still says "failed": the user looks first.
// `hash` is the hash of the input folder from before the dreamer (inputHash). Without the digest, or
// with one that changed since, the copy check says nothing, so the privacy gate did not pass.
export function gateResults(report, { input, hash }) {
  const failed = [...report.rejected.map((r) => ({ ...r, what: r.path })), ...report.cases.rejected.map((r) => ({ ...r, what: `case ${r.id}` }))];
  const of = (gate) => {
    const hits = failed.filter((r) => r.gate === gate);
    // For privacy, the file only: the reason quotes what was found.
    return hits.length ? { result: "failed", detail: hits.map((r) => (gate === "privacy" ? r.what : `${r.what}: ${r.reason}`)).join("; ") } : { result: "passed" };
  };
  const privacy = of("privacy");
  return { allowlist: of("allowlist"), privacy: privacy.result === "passed" ? (inputProblem(input, hash) ?? privacy) : privacy, links: of("links") };
}

// Repo files a text links to or names. Links between memory notes do not count: a general note
// may point at another note. `from` is the note's repo path, for resolving relative links.
const REPO_PATH = /(?:^|[\s`'"(\[])((?:backend|frontend|scripts|supabase|docs|evals|\.github|\.claude)\/[\w./-]*\w|CLAUDE\.md|README\.md|AGENTS\.md)/g;
export function repoLinks(text, from = "") {
  const found = [];
  for (const l of linksOf(text)) {
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(from), l));
    if (!target.startsWith(".claude/agent-memory/")) found.push(l);
  }
  for (const m of text.matchAll(REPO_PATH)) if (!m[1].startsWith(".claude/agent-memory/")) found.push(m[1]);
  return [...new Set(found)];
}

// Why a scope value is wrong, or null. `text` is what the scope covers (a topic body, a rule line).
export function scopeProblem(scope, text, from = "") {
  if (!scope) return `no scope (add scope: ${SCOPES.join(" | ")})`;
  if (!SCOPES.includes(scope)) return `scope "${scope}" is not ${SCOPES.join(" or ")}`;
  const links = repoLinks(text, from);
  if (scope === "general" && links.length) return `scope is general but it links a repo file (${links.slice(0, 3).join(", ")}): make it project`;
  return null;
}

// A learned rule line: "- <rule>. (topic-id, general)". Old lines have no scope: "(topic-id)".
export function parseRule(line) {
  const m = /^\s*-\s+(.*?)\s*\(([a-z0-9-]+)(?:,\s*([a-z]+))?\)\s*$/.exec(line);
  return m ? { text: m[1], topic: m[2], scope: m[3] ?? null } : null;
}
const learnedLines = (text) => {
  const s = text.indexOf(LEARNED_START);
  const e = text.indexOf(LEARNED_END);
  if (s < 0 || e < s) return [];
  return text.slice(s + LEARNED_START.length, e).replace(/\r\n/g, "\n").split("\n").filter((l) => /^\s*-\s/.test(l));
};

// An inbox note id, as inbox.mjs newId makes it: <agent prefix>-<12 digits>-<short random>.
export const INBOX_ID = /^[a-z]{1,8}-\d{12}-[a-z0-9]{1,8}$/;
const isDay = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

// A proposed eval case (from a reviewer must-fix or a qa FAIL, written by the dreamer).
export function caseProblems(c) {
  const p = [];
  if (!c || typeof c !== "object") return ["not an object"];
  if (typeof c.id !== "string" || !/^[a-z0-9-]+$/.test(c.id)) p.push("id must be lower-case letters, digits and hyphens");
  if (typeof c.prompt !== "string" || c.prompt.trim().length < 20) p.push("prompt needs at least 20 characters");
  if (!Array.isArray(c.must) || !c.must.length) p.push("must needs at least one regex");
  if (c.must_not !== undefined && !Array.isArray(c.must_not)) p.push("must_not must be a list");
  for (const re of [...(Array.isArray(c.must) ? c.must : []), ...(Array.isArray(c.must_not) ? c.must_not : [])]) {
    try {
      new RegExp(re, "i");
    } catch {
      p.push(`not a regex: ${re}`);
    }
  }
  if (c.suite !== "learned") p.push('suite must be "learned" (a dream adds only learned cases)');
  if (!DIMS.includes(c.dim)) p.push(`dim must be one of ${DIMS.join(", ")}`);
  if (typeof c.source !== "string" || !EVIDENCE.test(c.source)) p.push("source needs evidence (file:line, #PR, commit or test:name)");
  // `from` and `added` are committed too, so they are checked like the rest (no free text).
  if (c.from !== undefined && (typeof c.from !== "string" || !INBOX_ID.test(c.from))) p.push("from must be an inbox note id (e.g. qa-202612171706-qy)");
  if (c.added !== undefined && !isDay(c.added)) p.push("added must be a date, YYYY-MM-DD");
  if (typeof c.known_good !== "string" || !c.known_good.trim()) p.push("known_good needs an answer that passes the case");
  else if (!p.length) {
    const failed = checkAnswer(c.known_good, { must: c.must, must_not: c.must_not ?? [] });
    if (failed.length) p.push(`known_good does not pass its own case (${failed.join("; ")})`);
  }
  return p;
}

const normPrompt = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// Merge new cases into an agent's list: drop invalid ones and duplicates (same id, or the same
// prompt), then keep at most `max`: the oldest learned cases go first, core cases stay.
export function mergeCases(existing, proposed, { today = new Date().toISOString().slice(0, 10), max = MAX_CASES, source = null } = {}) {
  const out = { cases: [...existing], added: [], rejected: [], duplicates: [], removed: [] };
  // The checks are JavaScript and always ignore case. A leading (?i) is valid in Python only: drop it.
  const plain = (list) => (Array.isArray(list) ? list.map((re) => (typeof re === "string" ? re.replace(/^\(\?i\)/, "") : re)) : list);
  for (const raw of proposed) {
    const c = raw && typeof raw === "object" ? { ...raw, must: plain(raw.must), must_not: plain(raw.must_not) } : raw;
    const problems = caseProblems(c);
    const findings = problems.length ? [] : checkText([c.prompt, c.known_good, c.source, c.from ?? "", c.added ?? "", ...(c.must ?? []), ...(c.must_not ?? [])].join("\n"), source);
    if (problems.length || findings.length) {
      out.rejected.push({ id: c?.id ?? "?", reason: [...problems, ...findings.map((f) => `privacy: ${f}`)].join("; "), ...(findings.length ? { gate: "privacy" } : {}) });
      continue;
    }
    const twin = out.cases.find((o) => o.id === c.id || normPrompt(o.prompt) === normPrompt(c.prompt));
    if (twin) {
      out.duplicates.push({ id: c.id, of: twin.id });
      continue;
    }
    const kept = { id: c.id, suite: "learned", dim: c.dim, source: c.source, prompt: c.prompt, must: c.must, must_not: c.must_not ?? [], known_good: c.known_good, added: today }; // always today: a dreamer's date (e.g. 2999-01-01) would dodge the 12-case cap
    if (c.from) kept.from = c.from;
    out.cases.push(kept);
    out.added.push(c.id);
  }
  while (out.cases.length > max) {
    const learned = out.cases.map((c, i) => ({ c, i })).filter(({ c }) => c.suite === "learned");
    if (!learned.length) break; // core cases are never dropped here
    learned.sort((a, b) => String(a.c.added ?? "").localeCompare(String(b.c.added ?? "")) || a.i - b.i);
    const drop = learned[0];
    out.cases.splice(drop.i, 1);
    out.removed.push(drop.c.id);
    out.added = out.added.filter((id) => id !== drop.c.id);
  }
  return out;
}

// After the eval: a new case is kept only when it proves its lesson, i.e. it failed on the old
// memory in every run and passed on the new memory in every run. One that passed on the old
// memory measures nothing and would take one of the 12 slots; one that was not evaluated (no
// eval, a usage stop, an error) or whose memory was reverted proves nothing either. Dropped
// cases leave the case file and are named in the report. `added` is ["agent/id", ...] from
// apply; `verdicts` is what eval.mjs compare wrote (with perCase).
// `removed` and `oldRoot`: a learned case that made room for a dropped one comes back from the
// old checkout, while the agent stays within MAX_CASES.
export function settleNewCases({ root, added = [], verdicts = [], removed = [], oldRoot = null }) {
  const out = { results: [], dropped: [] };
  const fmt = (runs) => {
    if (!runs.length) return "not run";
    const errors = runs.filter((r) => r === null).length; // a run error (eval.mjs perCase)
    return `${runs.filter((r) => r === true).length}/${runs.length} pass${errors ? `, ${errors} run error` : ""}`;
  };
  const drop = new Map(); // agent -> Set of ids
  for (const full of added) {
    const [agent, id] = full.split("/");
    const v = verdicts.find((x) => x.agent === agent);
    const pc = v?.perCase?.find((x) => x.case === id);
    const res = { id: full, old: fmt(pc?.old ?? []), new: fmt(pc?.new ?? []) };
    out.results.push(res);
    let reason = null;
    // A null run is a run error: the case was not evaluated, whatever the other runs say.
    if (!v || v.error || !pc || !pc.old.length || !pc.new.length || [...pc.old, ...pc.new].some((r) => r === null || r === undefined)) reason = "not evaluated";
    else if (pc.old.some(Boolean)) reason = "passed on the old memory: it measures nothing";
    else if (!v.keep) reason = "its memory change was reverted";
    else if (!pc.new.every(Boolean)) reason = "failed on the new memory: the lesson does not teach it";
    if (reason) {
      out.dropped.push({ ...res, reason });
      if (!drop.has(agent)) drop.set(agent, new Set());
      drop.get(agent).add(id);
    }
  }
  for (const [agent, ids] of drop) {
    const file = path.join(root, "evals", "agent-team", "cases", `${agent}.json`);
    if (!fs.existsSync(file)) continue;
    const cases = JSON.parse(fs.readFileSync(file, "utf8")).filter((c) => !(c.suite === "learned" && ids.has(c.id)));
    const oldFile = oldRoot && path.join(oldRoot, "evals", "agent-team", "cases", `${agent}.json`);
    const oldCases = oldFile && fs.existsSync(oldFile) ? JSON.parse(fs.readFileSync(oldFile, "utf8")) : [];
    for (const r of removed.filter((x) => x.startsWith(`${agent}/`))) {
      const back = oldCases.find((c) => `${agent}/${c.id}` === r);
      if (back && cases.length < MAX_CASES && !cases.some((c) => c.id === back.id)) {
        cases.push(back);
        (out.restored ??= []).push(r);
      }
    }
    fs.writeFileSync(file, formatCases(cases));
  }
  return out;
}

// The case files keep their hand-written layout: one key per line, lists on one line.
export function formatCases(cases) {
  const val = (v) => (Array.isArray(v) ? `[${v.map((x) => JSON.stringify(x)).join(", ")}]` : JSON.stringify(v));
  if (!cases.length) return "[]\n";
  return `[\n${cases.map((c) => `  {\n${Object.entries(c).map(([k, v]) => `    ${JSON.stringify(k)}: ${val(v)}`).join(",\n")}\n  }`).join(",\n")}\n]\n`;
}

// Anything in the worktree that changed outside the allowlist (the dreamer wrote it directly,
// or a tool did) is undone, so "git add -A" can only ever commit allowed paths.
export function revertStray(root) {
  const stray = [];
  const status = git(root, ["status", "--porcelain", "-uall"]);
  if (status === null) throw new Error("git status failed: cannot tell which files changed, so nothing is committed"); // fail closed
  for (const line of status.split("\n").filter(Boolean)) {
    const m = /^([ MADRCU?!]{1,2})\s+(.*)$/.exec(line); // git() trims, so the first line may lack its leading space
    if (!m) continue;
    const rel = m[2].replace(/^"|"$/g, "");
    if (rel.startsWith(".dream/") || isCommitPath(rel)) continue;
    stray.push(rel);
    if (m[1].trim() === "??") fs.rmSync(path.join(root, rel), { recursive: true, force: true });
    else git(root, ["checkout", "--", rel]);
  }
  return stray;
}

// The coach's eval results, for a promotion. A file that is not JSON gives null.
const EVALS = ["backend", "evals"];
function fullRuns(root) {
  const cases = fs.readdirSync(path.join(root, ...EVALS, "cases")).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
  const dir = path.join(root, ...EVALS, "results");
  return (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter((f) => f.endsWith(".json")).flatMap((f) => {
    const d = readJson(path.join(dir, f), null);
    // The same rule as is_full in backend/evals/promote.py: a file from before session 5 has no `full`.
    if (!Array.isArray(d?.cases) || !Array.isArray(d.cases[0]?.runs) || d.complete === false) return [];
    const ids = new Set(d.cases.map((c) => c.id));
    const full = "full" in d ? d.full === true : cases.every((id) => ids.has(id));
    return full ? [{ name: f.slice(0, -5), at: String(d.finished_at ?? d.date), cases: d.cases }] : [];
  });
}

// Why a promotion note may not be applied, or null. Changes the case file when it may.
function promote(root, id, note) {
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(id)) return "not a case id";
  if (!note.text.startsWith(`Promote eval case ${id} to regression:`)) return "a dream moves a case only from capability to regression";
  const file = path.join(root, ...EVALS, "cases", `${id}.json`);
  if (!fs.existsSync(file)) return "unknown case: no such file in backend/evals/cases";
  const evidence = note.evidence.split(",").map((e) => e.trim().replace(/:\d+$/, ""));
  if (evidence[0] !== `backend/evals/cases/${id}.json`) return "the evidence names another case file";
  const names = evidence.slice(1).map((e) => /^backend\/evals\/results\/([\w-][\w.-]*)\.json$/.exec(e)?.[1]);
  if (names.length !== 3 || names.includes(undefined) || new Set(names).size !== 3) return "the evidence must name three results files";

  const runs = fullRuns(root);
  for (const n of names) {
    if (!fs.existsSync(path.join(root, ...EVALS, "results", `${n}.json`))) return `${n} is not in this checkout`;
    if (!runs.some((r) => r.name === n)) return `${n} is not a complete full run`;
  }
  // Three in a row: every full run since the oldest named one counts, not only the named ones. A run
  // without a finish time (`at` is only a day) can be the last of its day, so it counts when the oldest
  // named one is from that day (as in promote.py).
  const since = runs.filter((r) => names.includes(r.name)).map((r) => r.at).sort()[0];
  for (const r of runs.filter((x) => (x.at.length === 10 ? `${x.at}T99` : x.at) >= since)) {
    const own = r.cases.filter((c) => c.id === id).flatMap((c) => c.runs ?? []);
    if (!own.length) return `it has no run in ${r.name}`;
    if (!own.every((x) => x?.passed === true)) return `it failed a run in ${r.name}`;
  }

  const bytes = fs.readFileSync(file);
  const data = readJson(file, null);
  if (!data) return "the case file is not JSON";
  if (data.suite === "regression") return "it is already in the regression suite";
  if (data.suite !== "capability") return `its suite is ${JSON.stringify(data.suite)}, not "capability"`;
  // latin1 keeps every byte, so only the value changes (line endings and spacing stay).
  const text = bytes.toString("latin1");
  const found = [...text.matchAll(/"suite"(\s*:\s*)"/g)];
  if (found.length !== 1) return 'the case file must have one "suite"';
  const next = text.replace(/("suite"\s*:\s*)"capability"/, '$1"regression"');
  fs.writeFileSync(file, Buffer.from(next, "latin1"));
  return null;
}

// Apply the promotion notes in the dream's inbox copy. Run it after revertStray, so the case and
// results files are the ones in git, not ones that the dreamer changed.
export function applyPromotions({ root, input }) {
  const out = { promoted: [], refused: [] };
  const dir = path.join(input, "inbox");
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    for (const note of parseInbox(fs.readFileSync(path.join(dir, f), "utf8")).notes.filter((n) => n.type === "promotion")) {
      const id = /^Promote eval case (\S+) to /.exec(note.text)?.[1] ?? `note ${note.id}`;
      if (out.promoted.includes(id)) continue; // the same note twice
      const reason = promote(root, id, note);
      if (!reason) out.promoted.push(id);
      else if (!out.refused.some((r) => r.id === id && r.reason === reason)) out.refused.push({ id: id.slice(0, 80), reason });
    }
  }
  return out;
}

function walk(dir, base = dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const full = path.join(dir, d.name);
    return d.isDirectory() ? walk(full, base) : [path.relative(base, full).replace(/\\/g, "/")];
  });
}

export const linksOf = (text) => [...text.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)].map((m) => m[1]).filter((l) => !/^[a-z]+:/i.test(l));

export function applyDream({ root, staging, input, branch, today, agentCalls = {}, cases = path.join(path.dirname(staging), "cases") }) {
  const report = { accepted: [], rejected: [], archived: [], touched: [], orphans: [], warnings: [], scopes: { general: [], project: [] }, unscoped: 0, cases: { added: [], rejected: [], duplicates: [], removed: [] } };
  const scoped = [];
  if (!branch?.startsWith("dream/")) {
    throw new Error(`apply-dream runs only on a dream/* branch (this one is "${branch}")`);
  }
  const digestFile = path.join(input, "digest.md");
  const source = fs.existsSync(digestFile) ? shingles(fs.readFileSync(digestFile, "utf8")) : null;

  // 1. Allowlist, learned-block rule and privacy, file by file.
  const candidates = new Map();
  // A path with ".claude" in it is protected, even under .dream/, so the dreamer stages
  // ".claude/x" as "claude/x". Both spellings are accepted here.
  for (const stagedRel of walk(staging)) {
    const rel = stagedRel.replace(/^claude\//, ".claude/");
    // `gate`: which gate said no (gateResults). A wrong format has none.
    const reject = (reason, gate) => report.rejected.push({ path: rel, reason, ...(gate ? { gate } : {}) });
    if (!ALLOW.some((re) => re.test(rel))) {
      reject("path is not allowed", "allowlist");
      continue;
    }
    const text = fs.readFileSync(path.join(staging, stagedRel), "utf8");
    if (/^\.claude\/agents\//.test(rel)) {
      const current = fs.existsSync(path.join(root, rel)) ? fs.readFileSync(path.join(root, rel), "utf8") : "";
      // A Windows checkout has CRLF (core.autocrlf), the dreamer writes LF: compare without the difference.
      const before = outsideLearned(current.replace(/\r\n/g, "\n"));
      const after = outsideLearned(text.replace(/\r\n/g, "\n"));
      if (before === null || after === null) {
        reject("agent file has no learned block", "allowlist");
        continue;
      }
      if (before !== after) {
        reject("agent file changed outside the learned block", "allowlist");
        continue;
      }
      // A new or changed rule needs a scope. An old rule line, unchanged, may still lack one.
      const old = new Set(learnedLines(current).map((l) => l.trim()));
      const agent = path.posix.basename(rel, ".md");
      const bad = [];
      const rules = [];
      for (const line of learnedLines(text)) {
        const r = parseRule(line);
        const unchanged = old.has(line.trim());
        if (!r) {
          if (!unchanged) bad.push(`rule line has no "(topic-id, general|project)": ${line.trim().slice(0, 60)}`);
          continue;
        }
        if (!r.scope && unchanged) continue; // an old rule: counted in report.unscoped below
        const problem = scopeProblem(r.scope, r.text, rel);
        if (problem) bad.push(`rule (${r.topic}): ${problem}`);
        else rules.push({ scope: r.scope, item: `${agent} rule: ${r.text} (${r.topic})` });
      }
      if (bad.length) {
        reject(bad.join("; "));
        continue;
      }
      scoped.push(...rules.map((r) => ({ ...r, rel })));
    }
    // An agent file is checked only inside its learned block: the rest is unchanged by the rule above.
    const toCheck = /^\.claude\/agents\//.test(rel) ? text.slice(text.indexOf(LEARNED_START), text.indexOf(LEARNED_END)) : text;
    const findings = checkText(toCheck, source);
    if (findings.length) {
      reject(`privacy: ${findings.join("; ")}`, "privacy");
      continue;
    }
    if (/\/topics\//.test(rel)) {
      const { data, body } = parseFrontmatter(text);
      const missing = ["id", "type", "last-used"].filter((k) => !data[k]);
      if (missing.length) {
        reject(`topic file lacks ${missing.join(", ")}`);
        continue;
      }
      if (data.id !== path.posix.basename(rel, ".md")) {
        reject(`id "${data.id}" differs from the file name`);
        continue;
      }
      // The evidence line always names repo files; the scope is about the lesson itself (the body).
      const problem = scopeProblem(data.scope, body, rel);
      if (problem) {
        reject(`topic ${problem}`);
        continue;
      }
      const agent = rel.split("/")[2];
      const title = /^#\s+(.+)$/m.exec(body)?.[1]?.trim() ?? data.id;
      scoped.push({ scope: data.scope, item: `${agent}/${data.id}: ${title}`, rel });
    }
    if (/(MEMORY|eval-guide)\.md$/.test(rel) && text.split(/\r?\n/).length > MEMORY_LINES) {
      reject(`${path.posix.basename(rel)} is over ${MEMORY_LINES} lines`);
      continue;
    }
    candidates.set(rel, text);
  }

  // 2. Links must resolve, against the files that exist now plus the accepted ones.
  const exists = (rel) => candidates.has(rel) || fs.existsSync(path.join(root, rel));
  for (const [rel, text] of [...candidates]) {
    if (!rel.endsWith(".md")) continue;
    const broken = linksOf(text).filter((l) => !exists(path.posix.normalize(path.posix.join(path.posix.dirname(rel), l))));
    if (broken.length) {
      candidates.delete(rel);
      report.rejected.push({ path: rel, reason: `broken link: ${broken.join(", ")}`, gate: "links" });
    }
  }

  // 3. Write.
  for (const [rel, text] of candidates) {
    const target = path.join(root, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
    report.accepted.push(rel);
  }
  for (const s of scoped) if (candidates.has(s.rel)) report.scopes[s.scope].push(s.item);

  // 3b. Proposed eval cases: .dream/cases/<agent>.json holds a list of new cases for that agent.
  for (const f of fs.existsSync(cases) ? fs.readdirSync(cases) : []) {
    const agent = f.replace(/\.json$/, "");
    if (!f.endsWith(".json") || !AGENTS.includes(agent)) {
      report.cases.rejected.push({ id: f, reason: "not <agent>.json for a known agent", gate: "allowlist" });
      continue;
    }
    let proposed;
    try {
      proposed = JSON.parse(fs.readFileSync(path.join(cases, f), "utf8"));
      if (!Array.isArray(proposed)) throw new Error("not a list");
    } catch (e) {
      report.cases.rejected.push({ id: f, reason: `not a JSON list of cases: ${e.message}` });
      continue;
    }
    const file = path.join(root, "evals", "agent-team", "cases", `${agent}.json`);
    const existing = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
    const m = mergeCases(existing, proposed, { today, source });
    for (const k of ["rejected", "duplicates"]) report.cases[k].push(...m[k].map((x) => ({ ...x, agent })));
    report.cases.added.push(...m.added.map((id) => `${agent}/${id}`));
    report.cases.removed.push(...m.removed.map((id) => `${agent}/${id}`));
    if (m.added.length || m.removed.length) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, formatCases(m.cases));
    }
  }

  // 4. last-used from the agents' "helped" lines, then archive what nobody used.
  const used = readUsed(input);
  for (const agent of AGENTS) {
    const memDir = path.join(root, ".claude", "agent-memory", agent);
    if (!fs.existsSync(path.join(memDir, "topics"))) continue;
    for (const f of fs.readdirSync(path.join(memDir, "topics"))) {
      const file = path.join(memDir, "topics", f);
      const id = f.replace(/\.md$/, "");
      const when = used.helped.get(id);
      if (when) {
        const text = fs.readFileSync(file, "utf8");
        fs.writeFileSync(file, text.replace(/^last-used:.*$/m, `last-used: ${when}`));
        report.touched.push(`${agent}/${id}`);
      }
    }
    archiveStale(memDir, agent, today, agentCalls[agent] ?? 0, report);
    warnDeadLinks(memDir, agent, report);
    reportOrphans(memDir, agent, report);
  }
  // Old notes and rules from before the scope field: not an error, so a dream never fails on
  // them. The dream adds scope to every note it touches; this count shows what is left.
  for (const agent of AGENTS) {
    const topics = path.join(root, ".claude", "agent-memory", agent, "topics");
    for (const f of fs.existsSync(topics) ? fs.readdirSync(topics) : []) {
      if (!parseFrontmatter(fs.readFileSync(path.join(topics, f), "utf8")).data.scope) report.unscoped++;
    }
    const agentFile = path.join(root, ".claude", "agents", `${agent}.md`);
    if (fs.existsSync(agentFile)) report.unscoped += learnedLines(fs.readFileSync(agentFile, "utf8")).filter((l) => !parseRule(l)?.scope).length;
  }
  for (const [id, n] of used.wrong) report.warnings.push(`note ${id} was marked wrong ${n}x: review it`);
  return report;
}

function readUsed(input) {
  const helped = new Map();
  const wrong = new Map();
  const dir = path.join(input, "inbox");
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    for (const u of parseInbox(fs.readFileSync(path.join(dir, f), "utf8")).used) {
      const date = u.at.slice(0, 10);
      if (u.verdict === "helped" && (!helped.has(u.note) || helped.get(u.note) < date)) helped.set(u.note, date);
      if (u.verdict === "wrong") wrong.set(u.note, (wrong.get(u.note) ?? 0) + 1);
    }
  }
  return { helped, wrong };
}

export function archiveStale(memDir, agent, today, calls, report) {
  if (calls < MIN_AGENT_CALLS) return;
  const limit = new Date(new Date(today).getTime() - STALE_DAYS * 86400000).toISOString().slice(0, 10);
  const topics = path.join(memDir, "topics");
  for (const f of fs.existsSync(topics) ? fs.readdirSync(topics) : []) {
    const file = path.join(topics, f);
    const { data, body } = parseFrontmatter(fs.readFileSync(file, "utf8"));
    if (!data["last-used"] || data["last-used"] >= limit) continue;
    const title = /^#\s+(.+)$/m.exec(body)?.[1] ?? data.id;
    fs.appendFileSync(
      path.join(memDir, "archive.md"),
      `- ${today} archived **${data.id}** (${data.type}, last used ${data["last-used"]}): ${title}. Evidence: ${data.evidence ?? "none"}\n`,
    );
    fs.rmSync(file);
    const index = path.join(memDir, "MEMORY.md");
    if (fs.existsSync(index)) {
      const kept = fs.readFileSync(index, "utf8").split("\n").filter((l) => !l.includes(`topics/${f}`));
      fs.writeFileSync(index, kept.join("\n"));
    }
    report.archived.push(`${agent}/${data.id}`);
  }
}

// Archiving removes a topic after the link check ran: warn about links that now point nowhere.
function warnDeadLinks(memDir, agent, report) {
  const files = [path.join(memDir, "MEMORY.md"), ...(fs.existsSync(path.join(memDir, "topics")) ? fs.readdirSync(path.join(memDir, "topics")).map((n) => path.join(memDir, "topics", n)) : [])];
  for (const f of files.filter((x) => fs.existsSync(x))) {
    for (const l of linksOf(fs.readFileSync(f, "utf8"))) {
      if (l.endsWith(".md") && !fs.existsSync(path.resolve(path.dirname(f), l))) report.warnings.push(`${agent}: ${path.basename(f)} links to missing ${l}`);
    }
  }
}

// A topic that no other file links to is easy to lose: report it.
function reportOrphans(memDir, agent, report) {
  const topics = path.join(memDir, "topics");
  if (!fs.existsSync(topics)) return;
  const names = fs.readdirSync(topics);
  const texts = [...names.map((n) => fs.readFileSync(path.join(topics, n), "utf8"))];
  if (fs.existsSync(path.join(memDir, "MEMORY.md"))) texts.push(fs.readFileSync(path.join(memDir, "MEMORY.md"), "utf8"));
  const all = texts.join("\n");
  for (const n of names) {
    const count = all.split(`${n}`).length - 1;
    if (count === 0) report.orphans.push(`${agent}/${n} (no link to it)`);
  }
  if (names.length > 2) {
    for (const n of names) {
      const own = fs.readFileSync(path.join(topics, n), "utf8");
      const outgoing = linksOf(own).filter((l) => l.endsWith(".md") && !l.endsWith(n));
      if (!outgoing.length) report.warnings.push(`${agent}/${n} links to no related topic`);
    }
  }
}

// The report sections that come from the apply step: general notes apart from project notes
// (the general ones are for the user's toolkit), the eval cases, and the promotions of coach cases.
export function reportSections(applied) {
  const s = applied.scopes ?? { general: [], project: [] };
  const list = (xs) => (xs.length ? xs.map((x) => `- ${x}`).join("\n") : "- None.");
  const c = applied.cases ?? { added: [], rejected: [], duplicates: [], removed: [] };
  const p = applied.promotions ?? { promoted: [], refused: [] };
  return (
    `\n## General notes, for your toolkit\n\nLessons that hold in any repo. Copy the ones you want into the toolkit.\n\n${list(s.general)}\n` +
    `\n## Project notes\n\n${list(s.project)}\n` +
    (applied.unscoped ? `\n${applied.unscoped} older notes and rules have no scope yet. A dream adds it when it touches them.\n` : "") +
    `\n## Eval cases\n\n- Added: ${c.added.join(", ") || "none"}.\n` +
    (c.results?.length ? `- Proof (a kept case fails on the old memory and passes on the new): ${c.results.map((r) => `${r.id} old ${r.old}, new ${r.new}`).join("; ")}.\n` : "") +
    (c.dropped?.length ? `- Dropped after the eval: ${c.dropped.map((d) => `${d.id} (${d.reason})`).join("; ")}.\n` : "") +
    (c.restored?.length ? `- Put back, since the case that replaced it was dropped: ${c.restored.join(", ")}.\n` : "") +
    (c.duplicates.length ? `- Duplicates dropped: ${c.duplicates.map((d) => `${d.agent}/${d.id} (same as ${d.of})`).join(", ")}.\n` : "") +
    (c.removed.length ? `- Removed, over ${MAX_CASES} per agent: ${c.removed.join(", ")}.\n` : "") +
    (c.rejected.length ? `- Rejected: ${c.rejected.map((r) => `${r.agent ?? ""}/${r.id}: ${r.reason}`).join("; ")}.\n` : "") +
    `\n## Eval promotions\n\n- Promoted to regression: ${p.promoted.join(", ") || "none"}.\n` +
    (p.refused.length ? `- Refused: ${p.refused.map((r) => `${r.id} (${r.reason})`).join("; ")}.\n` : "")
  );
}

function main() {
  const a = parseArgs(process.argv.slice(2));
  const root = repoRoot();
  const branch = git(root, ["branch", "--show-current"]);
  const input = path.resolve(root, a.input ?? ".dream/input");
  const stats = path.join(input, "digest-stats.json");
  const agentCalls = fs.existsSync(stats) ? JSON.parse(fs.readFileSync(stats, "utf8")).agentCalls : {};
  const report = applyDream({
    root,
    staging: path.resolve(root, a.staging ?? ".dream/staging"),
    input,
    branch,
    today: a.today ?? new Date().toISOString().slice(0, 10),
    agentCalls,
    cases: path.resolve(root, a.cases ?? ".dream/cases"),
  });
  for (const rel of revertStray(root)) report.rejected.push({ path: rel, reason: "changed outside the allowlist: reverted", gate: "allowlist" });
  report.promotions = applyPromotions({ root, input }); // after the revert: see applyPromotions
  report.gates = gateResults(report, { input, hash: typeof a["input-hash"] === "string" ? a["input-hash"] : null });
  fs.mkdirSync(path.join(root, ".dream"), { recursive: true });
  fs.writeFileSync(path.join(root, ".dream", "apply-report.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(
    `apply-dream: ${report.accepted.length} accepted, ${report.rejected.length} rejected, ` +
      `${report.archived.length} archived, ${report.orphans.length} orphans, ` +
      `${report.cases.added.length} cases added, ${report.promotions.promoted.length} coach cases promoted`,
  );
  for (const r of report.rejected) console.log(`  rejected ${r.path}: ${r.reason}`);
  for (const r of report.promotions.refused) console.log(`  not promoted ${r.id}: ${r.reason}`);
}

if (import.meta.main) main();
