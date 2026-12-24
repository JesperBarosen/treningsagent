// An agent's inbox note, written during a session. The inbox is outside the repo:
// ~/.claude/agent-inbox/treningsagent/<agent>.md (override: AGENT_INBOX_DIR).
//
//   node scripts/agent-team/inbox.mjs add --agent reviewer --type mistake --confidence med \
//        --evidence "frontend/app/chat.tsx:42" --text "What happened and what to do next time."
//   node scripts/agent-team/inbox.mjs used --agent reviewer --note <topic-id> --helped
//   node scripts/agent-team/inbox.mjs used --agent reviewer --note <topic-id> --wrong --text "Why"
//   node scripts/agent-team/inbox.mjs add --kind case --agent backend --dim correctness \
//        --evidence "backend/plans.py:120" --text "The fault, the input that shows it, and what a good answer says."
// --type eval-lesson is a lesson about the coach evals: the dream adds it to docs/evals/eval-guide.md.
// --type problem reports something in the harness that stood in the way: the dream proposes a fix.
// --type promotion is written by backend/evals/promote.py, not by hand (applied by apply-dream.mjs).
// <topic-id> is the name of a topic file in your memory, without ".md".
// --kind case proposes an eval case for --agent (a reviewer must-fix or a qa FAIL). The dream
// turns it into a case in evals/agent-team/cases/<agent>.json once it is confirmed against the code.
//
// The script refuses a note with no evidence, so the dreamer can check every claim.
import fs from "node:fs";
import path from "node:path";
import { AGENTS, CONFIDENCE, DIMS, NOTE_TYPES, inboxDir, parseArgs } from "./lib.mjs";

// file:line, a PR or issue (#123), a commit hash, or a test (test:name / path::name).
export const EVIDENCE =/[\w./\\-]+\.\w+:\d+|#\d+|\b[0-9a-f]{7,40}\b|\btest:\S+|\S+::\S+/;

export function validateNote(a) {
  const errors = [];
  const kind = a.kind ?? "note";
  if (!["note", "case"].includes(kind)) errors.push("--kind must be note or case");
  if (!AGENTS.includes(a.agent)) errors.push(`--agent must be one of ${AGENTS.join(", ")}`);
  if (kind === "case") {
    // A proposed eval case: a reviewer must-fix or a qa FAIL. --agent is the agent the case tests.
    if (!DIMS.includes(a.dim)) errors.push(`--dim must be one of ${DIMS.join(", ")}`);
  } else if (!NOTE_TYPES.includes(a.type)) errors.push(`--type must be one of ${NOTE_TYPES.join(", ")}`);
  if (a.confidence !== undefined && !CONFIDENCE.includes(a.confidence)) {
    errors.push(`--confidence must be one of ${CONFIDENCE.join(", ")}`);
  }
  if (typeof a.evidence !== "string" || !EVIDENCE.test(a.evidence)) {
    errors.push('--evidence needs file:line, a PR or issue number (#123), a commit hash or "test:<name>"');
  }
  if (typeof a.text !== "string" || a.text.trim().length < 15) errors.push("--text needs at least 15 characters");
  if (typeof a.text === "string" && a.text.length > 600) errors.push("--text is over 600 characters: shorten it");
  return errors;
}

export function newId(agent, now = new Date()) {
  const stamp = now.toISOString().replace(/\D/g, "").slice(0, 12);
  return `${agent.slice(0, 3)}-${stamp}-${Math.random().toString(36).slice(2, 4)}`;
}

export function formatNote(a, id, now = new Date()) {
  const isCase = a.kind === "case";
  return (
    `\n## ${id} | ${now.toISOString()} | ${isCase ? "case" : a.type} | confidence:${a.confidence ?? "med"}${isCase ? ` | dim:${a.dim}` : ""}\n` +
    `Evidence: ${String(a.evidence).replace(/\s+/g, " ")}\n${a.text.trim().replace(/\s*[\r\n]+\s*/g, " ")}\n` // one line: a text line must not look like a record
  );
}

export function formatUsed(a, now = new Date()) {
  const verdict = a.wrong ? "wrong" : "helped";
  return `\n- used ${now.toISOString()} | note:${a.note} | ${verdict}${a.text ? ` | ${a.text.trim().replace(/\s*[\r\n]+\s*/g, " ")}` : ""}\n`;
}

// Parse an inbox file into notes and "used" lines. Unknown lines are ignored.
export function parseInbox(text) {
  const notes = [];
  const used = [];
  let cur = null;
  for (const line of text.split(/\r?\n/)) {
    const h = /^## (\S+) \| (\S+) \| ([\w-]+) \| confidence:(\w+)(?: \| dim:([\w-]+))?/.exec(line);
    const u = /^- used (\S+) \| note:(\S+) \| (helped|wrong)(?: \| (.*))?$/.exec(line);
    if (h) {
      cur = { id: h[1], at: h[2], type: h[3], confidence: h[4], evidence: "", text: "" };
      if (h[3] === "case") cur.dim = h[5] ?? "";
      notes.push(cur);
    } else if (u) {
      used.push({ at: u[1], note: u[2], verdict: u[3], comment: u[4] ?? "" });
      cur = null;
    } else if (cur && line.startsWith("Evidence: ")) cur.evidence = line.slice(10);
    else if (cur && line.trim()) cur.text += (cur.text ? " " : "") + line.trim();
  }
  return { notes, used };
}

function main() {
  const [command] = process.argv.slice(2);
  const a = parseArgs(process.argv.slice(3));
  const file = path.join(inboxDir(), `${a.agent}.md`);

  if (command === "add") {
    const errors = validateNote(a);
    if (errors.length) fail(errors);
    const id = newId(a.agent);
    fs.mkdirSync(inboxDir(), { recursive: true });
    fs.appendFileSync(file, formatNote(a, id));
    console.log(`Noted ${a.kind === "case" ? "case " : ""}${id}`);
  } else if (command === "used") {
    const errors = [];
    if (!AGENTS.includes(a.agent)) errors.push(`--agent must be one of ${AGENTS.join(", ")}`);
    if (typeof a.note !== "string" || !/^[\w-]+$/.test(a.note)) errors.push("--note <topic-id> is required (letters, digits, hyphens)");
    if (!a.helped && !a.wrong) errors.push("--helped or --wrong is required");
    if (errors.length) fail(errors);
    fs.mkdirSync(inboxDir(), { recursive: true });
    fs.appendFileSync(file, formatUsed(a));
    console.log(`Recorded ${a.wrong ? "wrong" : "helped"} for ${a.note}`);
  } else fail(["usage: inbox.mjs add|used ... (see the header of this file)"]);
}

function fail(errors) {
  console.error(errors.map((e) => `inbox: ${e}`).join("\n"));
  process.exit(1);
}

if (import.meta.main) main();
