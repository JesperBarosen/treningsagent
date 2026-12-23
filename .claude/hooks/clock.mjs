// Shows Claude how long it has worked and how much of the week's usage is gone, at most one short
// line every few minutes: "elapsed 42 min · week 31 %, stop at 89 %". Information, never a block:
// every error, and every missing or odd file, ends in exit 0 with no output or a shorter line.
//
//   node clock.mjs [input.json] [--usage <file>] [--stop <percent>] [--every <minutes>]
//
// Hook events (settings.json): PostToolBatch prints the line, so parallel calls start the hook once.
// UserPromptSubmit and Stop keep the start time: the clock starts at the prompt that begins the work, and a message sent while Claude works, or
// a background task that reports back, does not restart it. A subagent has its own clock, from its
// first tool call.
// --usage: a JSON file { "at": <ISO time>, "seven_day_used_percentage": <number> }, for example
//          written by a status line. Older than an hour: the line shows its age.
// CLOCK_LIMIT_MIN in the environment: the run's time limit, "elapsed 12 min of 45".
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MIN = 60 * 1000;
const num = (x) => (x !== undefined && x !== "" && Number.isFinite(Number(x)) ? Number(x) : null);
const span = (ms) => {
  const m = Math.round(ms / MIN);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

export function options(argv) {
  const o = { every: 10 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) o[argv[i].slice(2)] = argv[++i];
    else o.input = argv[i];
  }
  return o;
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

export function weekText(usage, stop, now) {
  const used = usage?.seven_day_used_percentage;
  if (typeof used !== "number") return "";
  const age = now - Date.parse(usage.at);
  const old = Number.isFinite(age) ? (age > 60 * MIN ? ` (${span(age)} old)` : "") : " (age unknown)";
  return ` · week ${Math.round(used)} %${old}${num(stop) === null ? "" : `, stop at ${stop} %`}`;
}

// The new state and the line to print (or null) for one hook event.
export function tick({ input, state, usage, stop, every, limit, now }) {
  const event = input.hook_event_name;
  if (event === "Stop") return { state: state && { ...state, idle: true }, line: null };
  if (event === "UserPromptSubmit") {
    const report = /^\s*<task-notification/.test(String(input.prompt ?? ""));
    // An interrupted turn sends no Stop, so an hour without a line also means that new work begins.
    const working = state && !state.idle && now - state.last < 60 * MIN;
    return { state: state && (report || working) ? { ...state, idle: false } : { start: now, last: now }, line: null };
  }
  if (event !== "PostToolBatch" && event !== "PostToolUse") return { state, line: null };
  if (!state) return { state: { start: now, last: now }, line: null };
  if (now - state.last < (num(every) ?? 10) * MIN) return { state, line: null };
  const of = num(limit) === null ? "" : ` of ${limit}`;
  return { state: { ...state, last: now }, line: `elapsed ${span(now - state.start)}${of}${weekText(usage, stop, now)}` };
}

function main() {
  const o = options(process.argv.slice(2));
  const input = JSON.parse(fs.readFileSync(o.input ?? 0, "utf8"));
  const safe = (x) => String(x).replace(/[^\w-]/g, "");
  const dir = process.env.CLOCK_DIR ?? path.join(os.tmpdir(), "claude-clock");
  const file = path.join(dir, `${safe(input.session_id ?? "none")}-${safe(input.agent_id ?? "main")}.json`);
  const saved = readJson(file);
  const old = typeof saved?.start === "number" && typeof saved?.last === "number" ? saved : null;
  const { state, line } = tick({ input, state: old, usage: o.usage ? readJson(o.usage) : null, stop: o.stop, every: o.every, limit: process.env.CLOCK_LIMIT_MIN, now: Date.now() });
  if (state && JSON.stringify(state) !== JSON.stringify(old)) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(state));
  }
  if (line) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: input.hook_event_name, additionalContext: line } }));
}

if (import.meta.main) {
  try {
    main();
  } catch {
    // A clock must never stop the work.
  }
}
