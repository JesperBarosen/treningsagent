// Copies what the dreamer staged in .dream/staging/ into the repo, after checks.
// The dreamer cannot write to .claude/ itself (a protected path), and it should not: this
// script is plain code that anyone can read, so the rules below are not up to a model.
//
//   node scripts/agent-team/apply-dream.mjs [--staging .dream/staging] [--input .dream/input] [--today YYYY-MM-DD]
//
// Rules, in order:
//  1. Only on a dream/* branch.
//  2. Only allowlisted paths: .claude/agent-memory/**, .claude/agents/<agent>.md (learned block
//     only, rule 3) and the four docs notes. Everything else (skills, hooks, settings, CLAUDE.md,
//     code) is rejected and named in the report.
//  3. An agent file may change only between <!-- learned:start --> and <!-- learned:end -->.
//  4. No personal path, email, secret, or 12 words copied from the transcript digest.
//  5. A topic file needs id, type and last-used; MEMORY.md stays within 200 lines;
//     every relative link must resolve.
// Then: topics the agents used get a new last-used date, and notes that nobody used for
// 8 weeks while their agent was called 3+ times move to archive.md.
import fs from "node:fs";
import path from "node:path";
import { AGENTS, git, parseArgs, repoRoot } from "./lib.mjs";
import { checkText, shingles } from "./privacy-check.mjs";
import { parseInbox } from "./inbox.mjs";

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
    if (rel.startsWith(".dream/") || isAllowedPath(rel) || rel === "evals/agent-team/history.jsonl") continue;
    stray.push(rel);
    if (m[1].trim() === "??") fs.rmSync(path.join(root, rel), { recursive: true, force: true });
    else git(root, ["checkout", "--", rel]);
  }
  return stray;
}

function walk(dir, base = dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const full = path.join(dir, d.name);
    return d.isDirectory() ? walk(full, base) : [path.relative(base, full).replace(/\\/g, "/")];
  });
}

const linksOf = (text) => [...text.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)].map((m) => m[1]).filter((l) => !/^[a-z]+:/i.test(l));

export function applyDream({ root, staging, input, branch, today, agentCalls = {} }) {
  const report = { accepted: [], rejected: [], archived: [], touched: [], orphans: [], warnings: [] };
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
    const reject = (reason) => report.rejected.push({ path: rel, reason });
    if (!ALLOW.some((re) => re.test(rel))) {
      reject("path is not allowed");
      continue;
    }
    const text = fs.readFileSync(path.join(staging, stagedRel), "utf8");
    if (/^\.claude\/agents\//.test(rel)) {
      const current = fs.existsSync(path.join(root, rel)) ? fs.readFileSync(path.join(root, rel), "utf8") : "";
      // A Windows checkout has CRLF (core.autocrlf), the dreamer writes LF: compare without the difference.
      const before = outsideLearned(current.replace(/\r\n/g, "\n"));
      const after = outsideLearned(text.replace(/\r\n/g, "\n"));
      if (before === null || after === null) {
        reject("agent file has no learned block");
        continue;
      }
      if (before !== after) {
        reject("agent file changed outside the learned block");
        continue;
      }
    }
    // An agent file is checked only inside its learned block: the rest is unchanged by the rule above.
    const toCheck = /^\.claude\/agents\//.test(rel) ? text.slice(text.indexOf(LEARNED_START), text.indexOf(LEARNED_END)) : text;
    const findings = checkText(toCheck, source);
    if (findings.length) {
      reject(`privacy: ${findings.join("; ")}`);
      continue;
    }
    if (/\/topics\//.test(rel)) {
      const { data } = parseFrontmatter(text);
      const missing = ["id", "type", "last-used"].filter((k) => !data[k]);
      if (missing.length) {
        reject(`topic file lacks ${missing.join(", ")}`);
        continue;
      }
      if (data.id !== path.posix.basename(rel, ".md")) {
        reject(`id "${data.id}" differs from the file name`);
        continue;
      }
    }
    if (/MEMORY\.md$/.test(rel) && text.split(/\r?\n/).length > MEMORY_LINES) {
      reject(`MEMORY.md is over ${MEMORY_LINES} lines`);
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
      report.rejected.push({ path: rel, reason: `broken link: ${broken.join(", ")}` });
    }
  }

  // 3. Write.
  for (const [rel, text] of candidates) {
    const target = path.join(root, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
    report.accepted.push(rel);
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
  });
  for (const rel of revertStray(root)) report.rejected.push({ path: rel, reason: "changed outside the allowlist: reverted" });
  fs.mkdirSync(path.join(root, ".dream"), { recursive: true });
  fs.writeFileSync(path.join(root, ".dream", "apply-report.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(
    `apply-dream: ${report.accepted.length} accepted, ${report.rejected.length} rejected, ` +
      `${report.archived.length} archived, ${report.orphans.length} orphans`,
  );
  for (const r of report.rejected) console.log(`  rejected ${r.path}: ${r.reason}`);
}

if (import.meta.main) main();
