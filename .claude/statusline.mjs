// Status line: prints the model and the usage, and saves the weekly usage so
// scripts can read it (Claude cannot run /usage). /okt stops on it, and
// run-dream.mjs skips a dream on it. The file lives outside the repo:
//   ~/.claude/agent-inbox/treningsagent/usage.json
//   node .claude/statusline.mjs [input.json]   (a file argument is for tests)
import fs from "node:fs";
import path from "node:path";
import { inboxDir } from "../scripts/agent-team/lib.mjs";

async function read() {
  if (process.argv[2]) return fs.readFileSync(process.argv[2], "utf8");
  let data = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) data += chunk;
  return data;
}

let input = {};
try {
  input = JSON.parse(await read());
} catch {
  // No JSON: print an empty status line and save nothing.
}

const week = input.rate_limits?.seven_day?.used_percentage;
const fiveHour = input.rate_limits?.five_hour?.used_percentage;

// Without a number, the old file stays: its "at" shows how old it is.
if (Number.isFinite(week)) {
  try {
    fs.mkdirSync(inboxDir(), { recursive: true });
    fs.writeFileSync(
      path.join(inboxDir(), "usage.json"),
      JSON.stringify({ at: new Date().toISOString(), seven_day_used_percentage: week, five_hour_used_percentage: fiveHour ?? null }) + "\n",
    );
  } catch {
    // A status line must never fail on a full disk or a locked file.
  }
}

const pct = (n) => (Number.isFinite(n) ? `${Math.round(n)}%` : "?");
process.stdout.write(`${input.model?.display_name ?? ""} · 5h ${pct(fiveHour)} · week ${pct(week)}`);
