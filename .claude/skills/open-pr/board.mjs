// The GitHub Project "Treningsagent roadmap": add an item and set its fields.
// Holds only the board's public ids; gh uses the user's own login.
//
//   node board.mjs add <issue-or-pr-url> --status "In review" --priority "P2 medium" --size S --phase "Polish (Phase 4-5)"
//   node board.mjs set <issue-or-pr-url> --status "In review"
//   Add --dry-run to print the gh commands without running them.
import { execFileSync } from "node:child_process";

const OWNER = "JesperBarosen";
const NUMBER = "1";
const PROJECT_ID = "PVT_kwHOBz_4P84Brmri";
const FIELDS = {
  status: {
    id: "PVTSSF_lAHOBz_4P84Brmrizhp4oSk",
    options: { Backlog: "355f0a0e", Next: "af9754d5", "In progress": "efd8b58d", "In review": "73906742", Done: "e908eaed" },
  },
  priority: {
    id: "PVTSSF_lAHOBz_4P84Brmrizhp4olI",
    options: { "P0 critical": "b966748f", "P1 high": "8416c5ba", "P2 medium": "711cd92a", "P3 later": "495b7db1" },
  },
  size: { id: "PVTSSF_lAHOBz_4P84Brmrizhp4omE", options: { S: "f0c3f935", M: "6cc35328", L: "f9d72789" } },
  phase: {
    id: "PVTSSF_lAHOBz_4P84Brmrizhp4omY",
    options: {
      MVP: "586ae91a",
      Design: "7aa4cd2d",
      "Plans and proposals": "94d5b739",
      "Research (Phase 3)": "ad021376",
      "Polish (Phase 4-5)": "81df7a34",
    },
  },
};

const [command, url, ...rest] = process.argv.slice(2);
const dryRun = rest.includes("--dry-run");
const values = {};
for (let i = 0; i < rest.length; i++) {
  const m = /^--(status|priority|size|phase)$/.exec(rest[i]);
  if (m) values[m[1]] = rest[++i];
}

if (!["add", "set"].includes(command) || !url) fail("Usage: board.mjs add|set <url> [--status ..] [--priority ..] [--size ..] [--phase ..] [--dry-run]");
for (const [field, value] of Object.entries(values)) {
  if (!FIELDS[field].options[value]) fail(`Unknown ${field} "${value}". Choose from: ${Object.keys(FIELDS[field].options).join(", ")}`);
}
if (command === "add") {
  const missing = Object.keys(FIELDS).filter((f) => !values[f]);
  if (missing.length) fail(`add needs every field; missing: ${missing.join(", ")}`);
}

let itemId;
if (command === "add") {
  itemId = gh(["project", "item-add", NUMBER, "--owner", OWNER, "--url", url, "--format", "json", "--jq", ".id"]) || "<new item id>";
} else {
  const found = gh(["project", "item-list", NUMBER, "--owner", OWNER, "--limit", "1000", "--format", "json", "--jq", `.items[] | select(.content.url == "${url}") | .id`], true);
  itemId = found || (dryRun ? "<item id>" : fail(`${url} is not on the board. Use "add" with every field.`));
}
for (const [field, value] of Object.entries(values)) {
  const f = FIELDS[field];
  gh(["project", "item-edit", "--project-id", PROJECT_ID, "--id", itemId, "--field-id", f.id, "--single-select-option-id", f.options[value]]);
  if (!dryRun) console.log(`${field}: ${value}`);
}

function gh(args, readOnly = false) {
  if (dryRun && !readOnly) {
    console.log("gh " + args.map((a) => (/[\s|"]/.test(a) ? JSON.stringify(a) : a)).join(" "));
    return "";
  }
  return execFileSync("gh", args, { encoding: "utf8" }).trim();
}

function fail(message) {
  console.error(message);
  process.exit(1);
}
