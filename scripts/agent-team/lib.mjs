// Shared helpers for the agent-team scripts (inbox, digest, apply-dream, eval, run-dream).
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const AGENTS = ["planner", "frontend", "backend", "reviewer", "qa"];
// eval-lesson: how to write or grade a coach eval (goes to docs/evals/eval-guide.md).
// problem: something in the harness stood in the way (a hook, a tool, a missing file, a rule that
//   contradicts another). It becomes a proposal in the dream report, never a memory topic.
// promotion: written by backend/evals/promote.py, applied by code in apply-dream.mjs.
export const NOTE_TYPES = ["mistake", "pattern", "preference", "source", "eval-lesson", "problem", "promotion"];
export const CONFIDENCE = ["low", "med", "high"];
// Memory notes and learned rules: "general" is a lesson for any repo (the user's toolkit),
// "project" needs this repo. A link to a repo file makes a note "project".
export const SCOPES = ["general", "project"];
// Eval cases. suite: "core" (written by hand) or "learned" (from a real mistake, added by a dream).
// dim: what the case measures. The coach evals get the same three fields (suite, dim, known_good).
export const SUITES = ["core", "learned"];
export const DIMS = ["correctness", "repo-rules", "design", "security", "tests", "evidence", "scope"];
export const MAX_CASES = 12; // per agent

// The inbox lives outside the repo, so a note can never be committed by accident.
export function inboxDir() {
  return process.env.AGENT_INBOX_DIR ?? path.join(os.homedir(), ".claude", "agent-inbox", "treningsagent");
}

// Minimal "--key value" and "--flag" parser. Values that start with "--" are flags.
export function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) {
      out._.push(a);
      continue;
    }
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) out[key] = true;
    else {
      out[key] = next;
      i++;
    }
  }
  return out;
}

export function git(dir, args) {
  try {
    return execFileSync("git", ["-C", dir, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 15000,
    }).trim();
  } catch {
    return null;
  }
}

// The worktree folder of the current checkout, from this file's place in the repo.
export function repoRoot() {
  return path.resolve(import.meta.dirname, "..", "..");
}

export function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

// Through a second file: a reader never sees half of it.
export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const text = JSON.stringify(value, null, 2) + "\n";
  const temp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temp, text);
    fs.renameSync(temp, file);
  } catch {
    fs.rmSync(temp, { force: true }); // Windows refuses the rename while another program has the file open
    fs.writeFileSync(file, text);
  }
}

// A hash over every file in a folder (names and bytes). run-dream takes it of .dream/input before the
// dreamer runs: the dreamer can write in .dream/, and the privacy check compares with the digest there.
export function inputHash(dir) {
  const h = crypto.createHash("sha256");
  const names = fs.readdirSync(dir, { recursive: true }).map((n) => String(n).replace(/\\/g, "/")).sort();
  for (const n of names) {
    const file = path.join(dir, n);
    h.update(JSON.stringify(n));
    if (fs.statSync(file).isFile()) h.update(crypto.createHash("sha256").update(fs.readFileSync(file)).digest());
  }
  return h.digest("hex");
}

// Why the dream's input cannot be trusted for the copy check, or null. For both places that read it.
export function inputProblem(dir, hash) {
  if (!fs.existsSync(path.join(dir, "digest.md"))) return { result: "skipped", detail: "there is no digest to compare with" };
  if (!hash) return { result: "skipped", detail: "no hash of the digest from before the dreamer" };
  return inputHash(dir) === hash ? null : { result: "failed", detail: "the input of the dream changed after the digest step" };
}

export function sha(text) {
  return crypto.createHash("sha256").update(text).digest("hex").slice(0, 12);
}

export const day = (d = new Date()) => d.toISOString().slice(0, 10);

// Headless Claude Code with "--output-format stream-json --verbose" prints one JSON event a line: the
// result, and rate_limit_event with the week's usage (0 to 1). Returns the result (null without one) and
// saves the usage as the status line does, so the +5 points stop and the clock see it during a dream.
export const STREAM = ["--output-format", "stream-json", "--verbose"];
// The stream holds the text of every file that Claude read. Node kills a child at 1 MB of output by default.
export const STREAM_BUFFER = 512 * 1024 * 1024;
export const headless = (args, opts = {}, cmd = "claude") => spawnSync(cmd, args, { encoding: "utf8", input: "", maxBuffer: STREAM_BUFFER, ...opts });
export function readStream(stdout, dir = inboxDir()) {
  let result = null;
  for (const line of String(stdout ?? "").split("\n")) {
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e?.type === "result") result = e;
    const used = e?.type === "rate_limit_event" ? e.rate_limit_info?.unifiedWindows?.seven_day?.utilization : null;
    // A share of the week. Another unit would stop every dream, so it is left out, and the report says that the stop could not check.
    if (typeof used === "number" && used >= 0 && used <= 2) {
      const five = e.rate_limit_info.unifiedWindows.five_hour?.utilization;
      const file = path.join(dir, "usage.json");
      const saved = { at: new Date().toISOString(), seven_day_used_percentage: Math.round(used * 100), five_hour_used_percentage: typeof five === "number" ? Math.round(five * 100) : null };
      try {
        writeJson(file, saved);
      } catch {
        // Locked by another program: the old file stays, and the report says that the stop could not check.
      }
    }
  }
  return result;
}
