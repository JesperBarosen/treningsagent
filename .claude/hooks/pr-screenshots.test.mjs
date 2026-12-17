// Tests ../skills/open-pr/pr-screenshots.mjs against a local bare "origin".
// Run: node --test ".claude/hooks/**/*.test.mjs"
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { push, repoName, shotFiles, table } from "../skills/open-pr/pr-screenshots.mjs";

const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function setup() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "shots-test-"));
  const origin = path.join(tmp, "origin.git");
  const repo = path.join(tmp, "repo");
  execFileSync("git", ["init", "-q", "--bare", origin]);
  execFileSync("git", ["init", "-q", repo]);
  git(repo, "config", "user.name", "Test");
  git(repo, "config", "user.email", "test");
  git(repo, "remote", "add", "origin", origin);
  return { repo, origin };
}

function addShots(repo, branch, names) {
  const dir = path.join(repo, "frontend", ".qa", branch.replace("/", "-"), "shots");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const n of names) fs.writeFileSync(path.join(dir, n), `png ${branch} ${n}`);
  return shotFiles(repo, branch);
}

const listed = (origin) => git(origin, "ls-tree", "-r", "--name-only", "pr-screenshots").split("\n").sort();

test("one folder per branch on an orphan branch; a new push replaces only its folder", () => {
  const { repo, origin } = setup();
  push(repo, "feat/a", addShots(repo, "feat/a", ["c1-375.png", "c1-1280.png", "notes.txt"]));
  assert.deepEqual(listed(origin), ["feat-a/c1-1280.png", "feat-a/c1-375.png"]);
  push(repo, "feat/b", addShots(repo, "feat/b", ["c2-375.png"]));
  const commit = push(repo, "feat/a", addShots(repo, "feat/a", ["c3-375.png"]));
  assert.deepEqual(listed(origin), ["feat-a/c3-375.png", "feat-b/c2-375.png"]);
  assert.equal(git(origin, "rev-parse", "pr-screenshots"), commit);
  assert.equal(git(repo, "status", "--porcelain", "--", "."), "?? frontend/", "the real index is untouched");
});

test("the same files twice make no new commit", () => {
  const { repo } = setup();
  const shots = addShots(repo, "feat/a", ["c1-375.png"]);
  assert.equal(push(repo, "feat/a", shots), push(repo, "feat/a", shots));
});

test("the table has one row per screen and one column per width", () => {
  const t = table(["c1-1280.png", "c1-375.png", "c2-375.png"], "https://x/y");
  assert.equal(t.split("\n")[0], "| Screen | 375 px | 1280 px |");
  assert.equal(t.split("\n").length, 4);
  assert.match(t, /src="https:\/\/x\/y\/c1-375\.png"/);
});

test("the repo name comes from either form of the remote", () => {
  assert.equal(repoName("https://github.com/o/r.git"), "o/r");
  assert.equal(repoName(["git", "github.com:o/r"].join("@")), "o/r");
  assert.equal(repoName("/tmp/origin.git"), null);
});
