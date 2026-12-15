// Run: node --test .claude/hooks/playbook-reminder.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { itemFor } from "./playbook-reminder.mjs";

const cases = {
  ".claude/skills/open-pr/SKILL.md": "skill open-pr",
  ".claude/skills/open-pr/scripts/deep.mjs": "skill open-pr",
  ".claude\\skills\\open-pr\\board.mjs": "skill open-pr",
  ".claude/agents/reviewer.md": "agent reviewer",
  ".claude\\agents\\reviewer.md": "agent reviewer",
  ".claude/agent-memory/reviewer/MEMORY.md": null,
  "scripts/agent-team/inbox.mjs": null,
  ".claude/hooks/guard.mjs": "hook guard.mjs",
  ".claude\\hooks/guard.mjs": "hook guard.mjs",
  ".claude/hooks/guard.test.mjs": "hook guard.mjs",
  ".claude/settings.json": "settings.json",
  ".claude\\settings.json": "settings.json",
  ".claude/settings.local.json": null,
  ".claude/skills": null,
  "frontend/app/page.tsx": null,
  "frontend\\app\\page.tsx": null,
  "docs/.claude/skills/x/SKILL.md": null,
  "CLAUDE.md": null,
  "": null,
};

for (const [input, expected] of Object.entries(cases)) {
  test(`${input || "(empty)"} -> ${expected}`, () => assert.equal(itemFor(input), expected));
}
