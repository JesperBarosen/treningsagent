// Shared helpers for the agent-team scripts (inbox, digest, apply-dream, eval, run-dream).
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const AGENTS = ["planner", "frontend", "backend", "reviewer", "qa"];
export const NOTE_TYPES = ["mistake", "pattern", "preference", "source"];
export const CONFIDENCE = ["low", "med", "high"];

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

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
}

export function sha(text) {
  return crypto.createHash("sha256").update(text).digest("hex").slice(0, 12);
}

export const day = (d = new Date()) => d.toISOString().slice(0, 10);
