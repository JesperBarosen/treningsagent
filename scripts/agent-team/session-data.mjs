// Measures an /okt session from its Claude Code transcripts: what each branch cost and how long it
// took, per agent and model, and what the reviewer and qa found.
//
//   node scripts/agent-team/session-data.mjs --session 6 [--projects <dir>] [--prefix <folder prefix>]
//   node scripts/agent-team/session-data.mjs --session 1,2,3,4,5
//   ... --source <file outside the repo>   also saves the transcript text, for privacy-check.mjs
//
// Writes docs/sessions/data/{branches,sessions,findings}.jsonl and replaces only the rows of the
// sessions it was asked for. A value that no source gives is null: nothing is estimated. The repo is
// public, so a row holds numbers, ids, repo paths and hand-written paraphrases, never transcript text.
// What a finding is about, and whether it was real, is a judgement: a person or the session writes it
// in docs/sessions/data/finding-labels.json, and this script joins it in.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseLines } from "./digest.mjs";
import { git, parseArgs, readJson, repoRoot } from "./lib.mjs";

// List prices in USD per million tokens, from platform.claude.com/docs/en/about-claude/pricing,
// read on 23 December 2026. A model that is not here gets list_usd null.
const OPUS = { input: 4, write_5m: 5, write_1h: 8, read: 0.2, output: 20 };
const SONNET = { input: 2, write_5m: 2.5, write_1h: 4, read: 0.1, output: 10 };
export const PRICES = { "claude-opus-5-5": OPUS, "claude-opus-5-6": OPUS, "claude-sonnet-5-5": SONNET, "claude-sonnet-5-6": SONNET };
const HAIKU = { input: 0.1, write_5m: 0.125, write_1h: 0.2, read: 0.01, output: 0.5 };
const HAIKU_LONG = { input: 0.5, write_5m: 0.625, write_1h: 1, read: 0.05, output: 2.5 }; // prompt over 100,000 tokens
const KINDS = ["input", "write_5m", "write_1h", "read", "output"];
const GAP_MIN = 10; // a longer silence is a wait, not work
const USAGE_MAX_AGE_MIN = 60;

const round = (n, d = 4) => Math.round(n * 10 ** d) / 10 ** d;
const minutes = (ms) => Math.round(ms / 60_000);

export function tokensOf(usage) {
  const c = usage.cache_creation;
  const all = usage.cache_creation_input_tokens ?? 0;
  const oneHour = c?.ephemeral_1h_input_tokens ?? 0;
  return { input: usage.input_tokens ?? 0, write_5m: c ? (c.ephemeral_5m_input_tokens ?? 0) : all, write_1h: oneHour,
    read: usage.cache_read_input_tokens ?? 0, output: usage.output_tokens ?? 0 };
}

export function listCost(model, t) {
  let p = PRICES[model];
  if (model === "claude-haiku-5-5") p = t.input + t.write_5m + t.write_1h + t.read > 100_000 ? HAIKU_LONG : HAIKU;
  return p ? KINDS.reduce((sum, k) => sum + (t[k] * p[k]) / 1e6, 0) : null;
}

// One message is saved on several lines, and a resumed session repeats old lines: count each id once.
// The last line of a message has its final output count.
export function messagesOf(files) {
  const byId = new Map();
  for (const f of files) {
    for (const e of f.entries) {
      const m = e?.message;
      if (e?.type !== "assistant" || !m?.usage || !m.id || m.model === "<synthetic>") continue;
      const old = byId.get(m.id);
      const t = tokensOf(m.usage);
      const priced = Boolean(m.usage.cache_creation) || !m.usage.cache_creation_input_tokens; // the two cache times have two prices
      if (old && old.tokens.output >= t.output) continue;
      byId.set(m.id, { role: old?.role ?? f.role, file: old?.file ?? f.id, branch: e.gitBranch ?? null, model: m.model, tokens: t, priced });
    }
  }
  return [...byId.values()];
}

function addTo(total, tokens, cost) {
  for (const k of KINDS) total.tokens[k] += tokens[k];
  total.list_usd = total.list_usd === null || cost === null ? null : total.list_usd + cost;
}
const empty = () => ({ tokens: Object.fromEntries(KINDS.map((k) => [k, 0])), list_usd: 0 });

// Minutes with activity: the time between two neighbouring lines, when it is GAP_MIN or less.
export function activeMinutes(times) {
  const s = [...times].sort((a, b) => a - b);
  let ms = 0;
  for (let i = 1; i < s.length; i++) if (s[i] - s[i - 1] <= GAP_MIN * 60_000) ms += s[i] - s[i - 1];
  return minutes(ms);
}

// The first lines of an agent's file have the start time of its session, not their own.
function timed(f) {
  const start = f.main ? 0 : f.entries.findIndex((e) => e?.type === "assistant");
  return start < 0 ? [] : f.entries.slice(start).filter((e) => e?.timestamp && ["assistant", "user"].includes(e.type));
}

// What the status line said about the week, wherever the session read it.
export function usageReadings(files) {
  const out = new Map();
  for (const f of files) {
    for (const e of f.entries) {
      if (e?.type !== "user") continue;
      for (const m of JSON.stringify(e.message?.content ?? "").matchAll(/\\?"at\\*":\s*\\*"([\d:.TZ-]+)\\*",\s*\\*"seven_day_used_percentage\\*":\s*(\d+(?:\.\d+)?)/g)) {
        out.set(m[1], Number(m[2]));
      }
    }
  }
  return [...out].map(([at, pct]) => ({ at: Date.parse(at), pct })).sort((a, b) => a.at - b.at);
}

function usageAround(readings, first, last) {
  const near = (r, t) => r && Math.abs(r.at - t) <= USAGE_MAX_AGE_MIN * 60_000;
  const before = readings.filter((r) => r.at <= first).at(-1);
  const after = readings.find((r) => r.at >= last);
  if (!near(before, first) || !near(after, last) || after.pct < before.pct) return [null, null]; // a new week started, or not read
  return [before.pct, after.pct];
}

// Fix rounds and usage that the session wrote down by hand, from docs/sessions/branches.md.
export function recorded(markdown, session, branch) {
  const row = markdown.split("\n").map((l) => l.split("|").map((c) => c.trim())).find((c) => c[1] === String(session) && c[2] === `\`${branch}\``);
  const usage = /^(\d+) % to (\d+) %$/.exec(row?.[11] ?? "");
  return { fix_rounds: /^\d+$/.test(row?.[5] ?? "") ? Number(row[5]) : null, usage: usage ? [Number(usage[1]), Number(usage[2])] : null };
}

export function branchRows(session, files, table = "") {
  const messages = messagesOf(files);
  const readings = usageReadings(files);
  const rows = [];
  for (const branch of [...new Set(messages.map((m) => m.branch))]) {
    const mine = messages.filter((m) => m.branch === branch);
    const total = empty();
    const agents = {};
    for (const m of mine) {
      const cost = m.priced ? listCost(m.model, m.tokens) : null;
      addTo(total, m.tokens, cost);
      const a = (agents[m.role] ??= { runs: new Set(), models: {} });
      a.runs.add(m.file);
      addTo((a.models[m.model] ??= empty()), m.tokens, cost);
    }
    for (const a of Object.values(agents)) {
      a.runs = a.runs.size;
      for (const x of Object.values(a.models)) if (x.list_usd !== null) x.list_usd = round(x.list_usd);
    }
    const times = files.flatMap((f) => timed(f).filter((e) => e.gitBranch === branch).map((e) => Date.parse(e.timestamp)));
    const first = Math.min(...times);
    const last = Math.max(...times);
    const known = recorded(table, session, branch);
    // A hand-written range can be for one part of the row's time. Then a reading in between falls outside it.
    const fits = known.usage && readings.every((x) => x.at < first || x.at > last || (x.pct >= known.usage[0] && x.pct <= known.usage[1]));
    const [before, after] = known.usage ? (fits ? known.usage : [null, null]) : usageAround(readings, first, last);
    rows.push({ session, branch, tokens: total.tokens, list_usd: total.list_usd === null ? null : round(total.list_usd),
      first: new Date(first).toISOString(), last: new Date(last).toISOString(), active_min: activeMinutes(times),
      fix_rounds: known.fix_rounds, usage_before: before, usage_after: after, agents });
  }
  return rows.sort((a, b) => a.first.localeCompare(b.first));
}

// The cost that Claude Code saved itself, against the list price of the same tokens. The saved cost
// also has background calls (Haiku) that the transcripts lack.
export function sessionRow(session, files, rows) {
  const list = rows.some((r) => r.list_usd === null) ? null : round(rows.reduce((s, r) => s + r.list_usd, 0));
  const saved = files.filter((f) => f.main).map((f) => f.entries.filter((e) => e?.type === "cost-state" && typeof e.totalCostUSD === "number").at(-1)?.totalCostUSD);
  const known = saved.filter((x) => x !== undefined);
  const saved_usd = known.length && known.length === saved.length ? round(known.reduce((a, b) => a + b, 0)) : null;
  const difference_pct = saved_usd && list !== null ? round(((list - saved_usd) / saved_usd) * 100, 1) : null;
  return { session, transcripts: files.length, list_usd: list, saved_usd, difference_pct,
    saved_agrees: difference_pct === null ? null : Math.abs(difference_pct) <= 10 };
}

// --- Findings -----------------------------------------------------------------------
const PLACE = /(?<![\w:/\\.-])(?:[\w.[\]][\w./[\]-]*)?[\w\]]\.(?:py|mjs|tsx?|sql|json|ya?ml|md|css):\d+/;
const UNCHECKED = /\bFAIL\b[^\w.]{0,6}(?:could not (?:be )?check|can(?:not|'t) (?:be )?check|not yet checkable|not (?:be )?checked|still (?:going|running)|in progress)/i;

// The findings in one report. Free text around them is not kept.
export function findingsIn(report) {
  const found = [];
  const closed = [];
  let consider = null, stated = null;
  for (const line of report.split("\n")) {
    const id = /^\W*([A-Z]{1,2}\d+)\b/.exec(line)?.[1];
    const place = PLACE.exec(line)?.[0] ?? null;
    if (id && /^\W*[A-Z]{1,2}\d+\W+must fix\b/i.test(line)) found.push({ local: id, severity: "must fix", place });
    else if (id && /^[^.:]{0,40}\bFAIL\b/.test(line)) found.push({ local: id, ...(UNCHECKED.test(line) ? { severity: "could not check", place: null } : { severity: "fail", place }) });
    else if (id && /^\W*[A-Z]{1,2}\d+\W+(?:fixed|closed)\b/i.test(line) && !/withdrawn|not a fault/i.test(line)) closed.push(id);
    const n = /must fix/i.test(line) ? /(\d+)\s+(?:new\s+|more\s+)?considers?\b/i.exec(line) : null;
    if (n) consider = Number(n[1]);
    const total = n ? /(\d+)\s+(?:new\s+)?must fix/i.exec(line) : null;
    if (total) stated = Number(total[1]);
  }
  return { found, closed, consider, stated };
}

// The reports of one agent: one per time that it handed back.
export function reportsOf(file) {
  const out = [];
  const seen = new Set();
  let lastText = null;
  for (const e of file.entries) {
    if (e?.type !== "assistant" || !Array.isArray(e.message?.content)) continue;
    for (const b of e.message.content) {
      if (b?.type === "tool_use" && b.name === "SubagentHandback" && typeof b.input?.message === "string") {
        if (seen.has(b.id)) continue;
        seen.add(b.id);
        out.push({ text: b.input.message, at: e.timestamp, branch: e.gitBranch ?? null });
      } else if (b?.type === "text" && b.text) lastText = { text: b.text, at: e.timestamp, branch: e.gitBranch ?? null };
    }
  }
  return out.length || !lastText ? out : [lastText];
}

export function findingRows(session, files, labels = {}, warn = () => {}) {
  const reports = files.filter((f) => ["reviewer", "qa"].includes(f.role))
    .flatMap((f) => reportsOf(f).map((r, i) => ({ ...r, by: f.role, run: `${f.id.replace(/^agent-/, "").slice(0, 7)}.${i + 1}`, ...findingsIn(r.text) })))
    .sort((a, b) => a.at.localeCompare(b.at));
  const rows = [];
  reports.forEach((r, i) => {
    // The next review of the same branch says that a finding is closed: it was real, and it is fixed.
    const next = reports.slice(i + 1).find((x) => x.branch === r.branch && x.by === r.by);
    const row = (f) => {
      const id = `${session}-${r.run}-${f.local}`;
      const confirmed = f.severity === "must fix" && Boolean(next?.closed.includes(f.local));
      return { id, session, branch: r.branch, by: r.by, at: r.at.slice(0, 16) + "Z", severity: f.severity, count: 1, type: f.severity === "could not check" ? "evidence" : null,
        place: f.place, fixed: confirmed || null, real: confirmed || null, proof: confirmed ? `review ${next.run}` : null, faulty: null, note: null, same_as: null, ...labels[id] };
    };
    rows.push(...r.found.map(row));
    // Findings that the report gives without an id are in the labels file, under the same run.
    for (const id of Object.keys(labels)) {
      const local = id.startsWith(`${session}-${r.run}-`) ? id.slice(`${session}-${r.run}-`.length) : null;
      if (local && !r.found.some((f) => f.local === local)) rows.push(row({ local, severity: "must fix", place: null }));
    }
    const mine = rows.filter((x) => x.id.startsWith(`${session}-${r.run}-`) && x.severity === "must fix").length;
    if (r.by === "reviewer" && r.stated !== mine) warn(`${session}-${r.run}: ${r.stated === null ? "no totals line" : `the report says ${r.stated} must fix`}, ${mine} read`);
    if (r.by === "qa" && /also seen(?!\W*(?:nothing|none|no\b))/i.test(r.text) && !rows.some((x) => x.id.startsWith(`${session}-${r.run}-A`))) warn(`${session}-${r.run}: "Also seen" without a label (add it as -A1, or ignore this when it names no fault)`);
    if (r.consider) rows.push({ ...row({ local: "considers", severity: "consider", place: null }), count: r.consider });
  });
  return rows;
}

// All text of a transcript, for privacy-check.mjs --source. Keep that file outside the repo.
function textsOf(f) {
  return f.entries.filter((e) => ["user", "assistant"].includes(e?.type)).flatMap((e) => {
    const c = e.message?.content;
    return typeof c === "string" ? [c] : (Array.isArray(c) ? c : []).flatMap((b) => [b?.text, b?.input?.message].filter((x) => typeof x === "string"));
  });
}

// --- Files --------------------------------------------------------------------------
export function readSession(dir) {
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.name.endsWith(".jsonl")) {
        const entries = parseLines(fs.readFileSync(full, "utf8"));
        const main = d === dir;
        const command = /<command-name>\/?(open-pr|ship)<|^\/(open-pr|ship)\b/.exec(entries.filter((x) => x.type === "user").slice(0, 3).map((x) => (typeof x.message?.content === "string" ? x.message.content : JSON.stringify(x.message?.content ?? ""))).join("\n"));
        const role = main ? (command ? "open-pr" : "main") : (readJson(full.replace(/\.jsonl$/, ".meta.json"), {}).agentType ?? "unknown");
        files.push({ id: e.name.replace(/\.jsonl$/, ""), main, role, entries });
      }
    }
  };
  walk(dir);
  return files;
}

// Stops before a run that would replace good rows with less: broken labels, or transcripts that are gone.
export function readLabels(file) {
  if (!fs.existsSync(file)) return {};
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`${path.basename(file)} is not valid JSON (${e.message}); nothing was written`);
  }
}

export function checkComplete(session, files, file) {
  const old = fs.existsSync(file) ? parseLines(fs.readFileSync(file, "utf8")).find((r) => r.session === session) : null;
  const least = old?.transcripts ?? 1;
  if (files.length < least) throw new Error(`session ${session} has ${files.length} transcripts, and ${least} are needed; nothing was written`);
}

export function replaceRows(file, sessions, rows) {
  const old = fs.existsSync(file) ? parseLines(fs.readFileSync(file, "utf8")).filter((r) => !sessions.includes(r.session)) : [];
  const all = [...old, ...rows].sort((a, b) => a.session - b.session);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, all.map((r) => JSON.stringify(r)).join("\n") + "\n");
}

function run() {
  const a = parseArgs(process.argv.slice(2));
  const root = repoRoot();
  const sessions = String(a.session ?? "").split(",").map(Number).filter((n) => n > 0);
  if (!sessions.length) {
    console.error("Say which session: --session <n>[,<n>]");
    process.exit(2);
  }
  const common = git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const prefix = a.prefix ?? path.resolve(common ? path.dirname(common) : root).replace(/[^A-Za-z0-9]/g, "-") + "-worktrees-okt-";
  const projects = a.projects ?? path.join(os.homedir(), ".claude", "projects");
  const out = a.out ?? path.join(root, "docs", "sessions", "data");
  if (a.source && !path.relative(root, path.resolve(a.source)).startsWith("..") && !path.isAbsolute(path.relative(root, path.resolve(a.source)))) throw new Error("--source holds transcript text: choose a file outside the repo");
  const labels = readLabels(path.join(out, "finding-labels.json"));
  const tablePath = path.join(root, "docs", "sessions", "branches.md");
  const table = fs.existsSync(tablePath) ? fs.readFileSync(tablePath, "utf8") : "";
  const branches = [], totals = [], findings = [], source = [];
  for (const n of sessions) {
    const dir = path.join(projects, `${prefix}${n}`);
    const files = fs.existsSync(dir) ? readSession(dir) : [];
    checkComplete(n, files, path.join(out, "sessions.jsonl"));
    for (const f of files) if (a.source) source.push(...textsOf(f));
    const rows = branchRows(n, files, table);
    branches.push(...rows);
    totals.push(sessionRow(n, files, rows));
    findings.push(...findingRows(n, files, labels, (w) => console.log(`  check ${w}`)));
  }
  if (a.source) fs.writeFileSync(a.source, source.join("\n"));
  replaceRows(path.join(out, "branches.jsonl"), sessions, branches);
  replaceRows(path.join(out, "sessions.jsonl"), sessions, totals);
  replaceRows(path.join(out, "findings.jsonl"), sessions, findings);
  for (const t of totals) if (t.saved_agrees === false) console.log(`session ${t.session}: the saved cost is ${t.saved_usd}, the list price of the tokens is ${t.list_usd}. Use the list price.`);
  const open = findings.filter((f) => f.severity !== "consider" && f.type === null);
  const ids = new Set(findings.map((f) => f.id));
  for (const id of Object.keys(labels)) if (sessions.includes(Number(id.split("-")[0])) && !ids.has(id)) console.log(`  this label fits no finding: ${id}`);
  console.log(`session-data: ${branches.length} branches, ${findings.length} finding rows, ${open.length} without a label`);
  for (const f of open) console.log(`  label ${f.id} (${f.severity}, ${f.place ?? "no place"})`);
}

if (import.meta.main) {
  try {
    run();
  } catch (e) {
    console.error(`session-data: ${e.message}`);
    process.exitCode = 1;
  }
}
