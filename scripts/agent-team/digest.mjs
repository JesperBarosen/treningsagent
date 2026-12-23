// Turns Claude Code transcripts (~/.claude/projects/*/*.jsonl) into a small digest for the dreamer.
// The format of those files is internal and can change, so every line is parsed defensively:
// an unknown or broken line is skipped, never fatal.
//
// Kept: session title, branch, PR links, what the user asked, what the assistant concluded,
// tool errors and hook blocks, user corrections, calls to the project agents, session cost.
// Dropped: all other tool output (file contents, command output), thinking, attachments.
// Sessions of the dreamer and of the eval runner are skipped, so the loop never feeds on itself.
//
//   node scripts/agent-team/digest.mjs --since 2026-12-01 --budget 250000 --out .dream/input
//        [--projects ~/.claude/projects] [--prefix C--Users-jespe-kode-treningsagent]
//        [--processed id1,id2]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AGENTS, parseArgs, repoRoot, git } from "./lib.mjs";

// A slash command may be saved as plain text or as <command-name>/dream</command-name>.
const SELF_TAGS = [/^\[agent-eval\]/, /^\[dream\]/, /^\/dream\b/, /<command-name>\s*\/?dream\s*<\/command-name>/];
// /open-pr and /ship turns are proposals and gh output: the dream learned little from them (20 Dec: most
// of 85k characters). They are reduced to their PR numbers, plus hook blocks and corrections.
const OPEN_PR = [/^\/(open-pr|ship)\b/, /<command-name>\s*\/?(open-pr|ship)\s*<\/command-name>/];
const isCommand = (raw) => /^\/[\w-]+/.test(raw.trim()) || /<command-name>/.test(raw);
const CORRECTION =/^\s*(no[,. !]|nei\b|don'?t\b|do not\b|stop\b|wrong\b|that'?s not\b|instead\b|why did you\b|you (forgot|missed|should)\b)/i;
const clip = (s, n) => (s.length > n ? s.slice(0, n) + "…" : s).replace(/\s+/g, " ").trim();

function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((b) => b?.type === "text" && typeof b.text === "string").map((b) => b.text).join("\n");
}

// Remove injected wrappers so only what the person typed is left.
function stripInjected(text) {
  return text
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "")
    .replace(/<pasted_content[\s\S]*?<\/pasted_content[^>]*>/g, "[pasted text]")
    .replace(/<([a-z-]+)>[\s\S]*?<\/\1>/g, // to its own end tag: a wrapper can hold other tags
      (m) => (m.length > 400 ? "" : m))
    .trim();
}

export function parseLines(raw) {
  const out = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      /* skip */
    }
  }
  return out;
}

// One session's digest, or null when it is a dreamer or eval session.
export function digestSession(entries, id = "unknown") {
  const meta = { id, title: "", branch: "", prs: new Set(), start: "", end: "", cost: 0 };
  const agentCalls = Object.fromEntries(AGENTS.map((a) => [a, 0]));
  const toolNames = new Map(); // tool_use id -> name
  const events = [];
  let firstPrompt = null;
  let lastAssistantText = "";
  let sawAssistantSinceUser = false;
  // In an /open-pr turn: from the command until another command or a long new prompt (over 200
  // characters). Short replies ("ok", a label choice) belong to the turn.
  let openPr = false;
  let openPrRuns = 0;
  let openPrAt = -1; // index of the summary line in events

  const flushAssistant = () => {
    if (lastAssistantText && !openPr) events.push(`ASSISTANT: ${clip(lastAssistantText, 600)}`);
    lastAssistantText = "";
  };

  for (const e of entries) {
    if (!e || typeof e !== "object") continue;
    if (e.timestamp) {
      if (!meta.start || e.timestamp < meta.start) meta.start = e.timestamp;
      if (!meta.end || e.timestamp > meta.end) meta.end = e.timestamp;
    }
    if (e.type === "ai-title" && typeof e.aiTitle === "string") meta.title = e.aiTitle;
    else if (e.type === "pr-link" && e.prNumber) meta.prs.add(`#${e.prNumber}`);
    else if (e.type === "cost-state" && typeof e.totalCostUSD === "number") meta.cost = e.totalCostUSD;
    else if (e.type === "system") {
      if (e.gitBranch && !meta.branch) meta.branch = e.gitBranch;
      if (Array.isArray(e.hookErrors) && e.hookErrors.length) events.push(`HOOK ERROR: ${clip(JSON.stringify(e.hookErrors), 200)}`);
    } else if (e.type === "user" && !e.isSidechain && !e.isMeta) {
      if (e.gitBranch && !meta.branch) meta.branch = e.gitBranch;
      const c = e.message?.content;
      if (Array.isArray(c)) {
        for (const b of c) {
          if (b?.type !== "tool_result") continue;
          const body = typeof b.content === "string" ? b.content : textOf(b.content);
          const tool = toolNames.get(b.tool_use_id) ?? "tool";
          if (/^\s*Blocked:/.test(body)) events.push(`BLOCKED (${tool}): ${clip(body, 240)}`);
          else if (b.is_error && !openPr) events.push(`TOOL ERROR (${tool}): ${clip(body, 200)}`);
          if (openPr) for (const m of body.matchAll(/\/pull\/(\d+)/g)) meta.prs.add(`#${m[1]}`);
        }
      }
      const raw = textOf(c);
      const text = stripInjected(raw);
      if (!text && !raw.trim()) continue;
      if (firstPrompt === null) {
        firstPrompt = text || raw;
        if (SELF_TAGS.some((re) => re.test(raw.trim()) || re.test(text))) return null;
      }
      const startsOpenPr = OPEN_PR.some((re) => re.test(raw.trim()) || re.test(text));
      if (startsOpenPr || (openPr && (isCommand(raw) || text.length > 200))) {
        flushAssistant();
        openPr = startsOpenPr;
        if (startsOpenPr) {
          openPrRuns++;
          if (openPrAt < 0) openPrAt = events.push("OPEN-PR") - 1;
          sawAssistantSinceUser = false;
          continue;
        }
      }
      if (!text) continue;
      flushAssistant();
      const corr = sawAssistantSinceUser && CORRECTION.test(text) ? " [correction?]" : "";
      if (!openPr || corr) events.push(`USER${corr}: ${clip(text, 500)}`);
      sawAssistantSinceUser = false;
    } else if (e.type === "assistant") {
      const c = e.message?.content;
      if (e.isSidechain) continue;
      if (Array.isArray(c)) {
        for (const b of c) {
          if (b?.type !== "tool_use") continue;
          toolNames.set(b.id, b.name);
          const sub = b.input?.subagent_type;
          if ((b.name === "Agent" || b.name === "Task") && AGENTS.includes(sub)) {
            agentCalls[sub]++;
            if (!openPr) events.push(`AGENT CALL ${sub}: ${clip(String(b.input?.description ?? b.input?.prompt ?? ""), 160)}`);
          }
        }
      }
      const t = textOf(c).trim();
      if (t) lastAssistantText = t;
      if (t && openPr) for (const m of t.matchAll(/\/pull\/(\d+)/g)) meta.prs.add(`#${m[1]}`);
      sawAssistantSinceUser = true;
    }
  }
  flushAssistant();
  if (openPrAt >= 0) {
    const prs = [...meta.prs].sort();
    events[openPrAt] = `OPEN-PR: ${openPrRuns} run(s), reduced to PR numbers: ${prs.join(" ") || "no PR number found"}`;
  }
  if (firstPrompt === null || !events.length) return null;
  return { meta, agentCalls, events };
}

export function renderSession(s) {
  const head =
    `### Session ${s.meta.id} | ${s.meta.start.slice(0, 10)} | branch ${s.meta.branch || "?"}` +
    (s.meta.title ? ` | ${s.meta.title}` : "") +
    (s.meta.prs.size ? ` | ${[...s.meta.prs].join(" ")}` : "") +
    ` | cost $${s.meta.cost.toFixed(2)}`;
  return `${head}\n${s.events.map((e) => `- ${e}`).join("\n")}\n`;
}

// Newest session first, until the character budget is used.
export function buildDigest({ projectsDir, prefix, since, budget, processed = new Set(), minAgeMin = 30 }) {
  const files = [];
  for (const dir of fs.readdirSync(projectsDir)) {
    if (!dir.startsWith(prefix)) continue;
    for (const f of fs.readdirSync(path.join(projectsDir, dir))) {
      if (!f.endsWith(".jsonl")) continue;
      const full = path.join(projectsDir, dir, f);
      const mtime = fs.statSync(full).mtimeMs;
      if (since && mtime < new Date(since).getTime()) continue;
      if (Date.now() - mtime < minAgeMin * 60_000) continue; // still running: not finished yet
      if (processed.has(f.replace(/\.jsonl$/, ""))) continue;
      files.push({ full, id: f.replace(/\.jsonl$/, ""), mtime });
    }
  }
  files.sort((a, b) => b.mtime - a.mtime);

  const out = [];
  const included = [];
  const skippedSelf = [];
  const agentCalls = Object.fromEntries(AGENTS.map((a) => [a, 0]));
  let chars = 0;
  let left = 0;
  for (const f of files) {
    const s = digestSession(parseLines(fs.readFileSync(f.full, "utf8")), f.id);
    if (!s) {
      skippedSelf.push(f.id); // dreamer, eval or empty: counts as processed
      continue;
    }
    const text = renderSession(s);
    if (chars + text.length > budget && included.length) {
      left++;
      continue;
    }
    out.push(text);
    chars += text.length;
    included.push({ id: f.id, start: s.meta.start, branch: s.meta.branch });
    for (const a of AGENTS) agentCalls[a] += s.agentCalls[a];
  }
  return { text: out.join("\n"), included, skippedSelf, left, agentCalls, chars };
}

function main() {
  const a = parseArgs(process.argv.slice(2));
  const root = repoRoot();
  const common = git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const mainFolder = common ? path.dirname(common) : root;
  const prefix = a.prefix ?? path.resolve(mainFolder).replace(/[^A-Za-z0-9]/g, "-");
  const result = buildDigest({
    projectsDir: a.projects ?? process.env.DREAM_PROJECTS_DIR ?? path.join(os.homedir(), ".claude", "projects"),
    prefix,
    since: a.since,
    budget: Number(a.budget ?? 250000),
    processed: new Set([
      ...String(a.processed ?? "").split(",").filter(Boolean),
      ...(typeof a["processed-file"] === "string" && fs.existsSync(a["processed-file"]) ? fs.readFileSync(a["processed-file"], "utf8").split(/\r?\n/).filter(Boolean) : []),
    ]),
    minAgeMin: Number(a["min-age"] ?? 30),
  });
  const outDir = a.out ?? ".dream/input";
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "digest.md"), result.text);
  const stats = { included: result.included, skippedSelf: result.skippedSelf, left: result.left, agentCalls: result.agentCalls, chars: result.chars };
  fs.writeFileSync(path.join(outDir, "digest-stats.json"), JSON.stringify(stats, null, 2) + "\n");
  console.log(`digest: ${result.included.length} sessions, ${result.chars} chars, ${result.left} left over, ${result.skippedSelf.length} skipped`);
}

if (import.meta.main) main();
