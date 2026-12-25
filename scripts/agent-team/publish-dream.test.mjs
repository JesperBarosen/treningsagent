// Run: node --test "scripts/agent-team/**/*.test.mjs"
// From the private repo to the public one, and git's pre-push hook. Two bare repos on this disk stand for
// GitHub; gh is a fake. No test reaches the network.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { holdsDream, privateRemoteProblem } from "./dream-remote.mjs";
import { headless, readStream } from "./lib.mjs";
import { installHook, publishDream } from "./publish-dream.mjs";

const ID = "2026-12-27";
const NAMES = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@users.noreply.github.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@users.noreply.github.com" };
const env = { ...process.env, ...NAMES };
const TOPIC = ".claude/agent-memory/reviewer/topics/token-list.md";
const HISTORY = "evals/agent-team/history.jsonl";
const INDEX = ".claude/agent-memory/reviewer/MEMORY.md";

// A clone with a public main, and a dream that is pushed to the private repo. `merge`: the user merged it there.
function setup({ files = {}, merge = true, hook = true } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "publish-"));
  const root = path.join(tmp, "work");
  const [origin, dreams] = ["treningsagent.git", "treningsagent-dreams.git"].map((n) => path.join(tmp, n));
  const raw = (dir, ...a) => spawnSync("git", ["-C", dir, ...a], { encoding: "utf8", env });
  const git = (...a) => {
    const r = raw(root, ...a);
    assert.equal(r.status, 0, `git ${a.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  for (const d of [origin, dreams]) spawnSync("git", ["init", "-q", "--bare", "-b", "main", d], { env });
  spawnSync("git", ["init", "-q", "-b", "main", root], { env });
  git("config", "core.autocrlf", "false");
  put(INDEX, "- [Old](topics/old.md) - old\n");
  put(".claude/agent-memory/reviewer/topics/old.md", "# Old\n");
  put(HISTORY, "{\"run\":1}\n");
  put(".gitattributes", fs.readFileSync(path.join(import.meta.dirname, "..", "..", ".gitattributes"), "utf8"));
  put("scripts/agent-team/pre-push.sh", fs.readFileSync(path.join(import.meta.dirname, "pre-push.sh"), "utf8"));
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  git("remote", "add", "origin", origin);
  git("remote", "add", "dreams", dreams);
  git("push", "-q", "origin", "main");
  git("switch", "-q", "-c", `dream/${ID}`);
  for (const [rel, text] of Object.entries({ [TOPIC]: "# Token list\n\nCheck the token list first.\n", [INDEX]: "- [Old](topics/old.md) - old\n- [Token list](topics/token-list.md) - tokens\n", ...files })) put(rel, text);
  git("add", "-A");
  git("commit", "-q", "-m", `Dream ${ID}: a private report`);
  if (hook) installHook(root);
  git("push", "-q", "dreams", `main:refs/heads/base/${ID}`, `dream/${ID}`);
  if (merge) {
    git("switch", "-q", "--detach", "main");
    git("merge", "-q", "--no-ff", "-m", "Merge the dream", `dream/${ID}`);
    git("push", "-q", "dreams", `HEAD:refs/heads/base/${ID}`);
    git("switch", "-q", "main");
  }
  const digest = path.join(tmp, "digest.md");
  fs.writeFileSync(digest, "one two three four five six seven eight nine ten eleven twelve thirteen\n");
  return { tmp, root, git, raw, origin, dreams, digest, branches: (dir) => raw(dir, "branch", "--format=%(refname:short)").stdout.trim().split("\n") };
}

async function publish(t, { answer = "yes", merged = [{ number: 1 }], ...over } = {}) {
  const lines = [];
  const asked = [];
  const run = (cmd, args) => (cmd === "gh" ? { status: 0, stdout: JSON.stringify(merged) } : spawnSync(cmd, args, { cwd: t.root, encoding: "utf8", env }));
  const go = publishDream({ id: ID, root: t.root, run, ask: async (q) => (asked.push(q), answer), log: (l) => lines.push(l), digestFile: t.digest, ...over });
  const result = await go.then((branch) => ({ branch }), (e) => ({ error: e.message }));
  return { ...result, asked, text: lines.join("\n") };
}
async function refused(t, over, reason) {
  const r = await publish(t, over);
  assert.match(r.error ?? "it was published", reason);
  assert.deepEqual(t.branches(t.origin), ["main"], "nothing is public");
  return r;
}

test("a merged dream becomes one public commit on memory/<date>, without the private commits and report", async () => {
  const t = setup();
  const r = await publish(t);
  assert.equal(r.branch, `memory/${ID}`, r.error);
  assert.match(r.asked[0], /PUBLIC/);
  assert.match(r.text, /Check the token list first/);
  assert.deepEqual(t.branches(t.origin), ["main", `memory/${ID}`]);
  assert.equal(t.raw(t.origin, "rev-list", "--count", `main..memory/${ID}`).stdout.trim(), "1");
  assert.deepEqual(t.raw(t.origin, "diff", "--name-only", "main", `memory/${ID}`).stdout.trim().split("\n"), [INDEX, TOPIC]);
  assert.doesNotMatch(t.raw(t.origin, "log", "--all", "--format=%B").stdout, /private report|Merge the dream/);
});

test("main moved on since the dream: the commit goes on the new main and keeps its change", async () => {
  const t = setup();
  fs.writeFileSync(path.join(t.root, "new.txt"), "x\n");
  t.git("add", "-A");
  t.git("commit", "-q", "-m", "a later change");
  t.git("push", "-q", "origin", "main");
  assert.equal((await publish(t)).branch, `memory/${ID}`);
  assert.equal(t.raw(t.origin, "diff", "--name-only", "main", `memory/${ID}`).stdout.includes("new.txt"), false);
});

test("two dreams that were made before either was public: both publish, and the eval history keeps both lines", async () => {
  const t = setup({ files: { [HISTORY]: '{"run":1}\n{"run":3}\n' } });
  fs.writeFileSync(path.join(t.root, HISTORY), '{"run":1}\n{"run":2}\n');
  t.git("commit", "-q", "-am", "the other dream");
  t.git("push", "-q", "origin", "main");
  assert.equal((await publish(t)).error, undefined);
  assert.deepEqual(t.raw(t.origin, "show", `memory/${ID}:${HISTORY}`).stdout.trim().split("\n").sort(), ['{"run":1}', '{"run":2}', '{"run":3}']);
  // Any other file says what to do.
  const u = setup();
  fs.writeFileSync(path.join(u.root, INDEX), "- [Old](topics/old.md) - old\n- [Other](topics/old.md) - other\n");
  u.git("commit", "-q", "-am", "the other dream");
  u.git("push", "-q", "origin", "main");
  await refused(u, {}, new RegExp(`same lines: .*MEMORY\\.md.*Merge origin/main into base/${ID}`));
});

test("not merged, no typed yes, a dry run, a wrong date or no digest: nothing is public", async () => {
  const t = setup();
  await refused(t, { merged: [] }, /not merged/);
  for (const answer of ["", "y", "no", "YES"]) await refused(t, { answer }, /did not type yes/);
  await refused(t, { digestFile: path.join(t.tmp, "gone.md") }, /digest.*gone/);
  fs.writeFileSync(path.join(t.tmp, "empty.md"), "\n");
  await refused(t, { digestFile: path.join(t.tmp, "empty.md") }, /digest is empty/);
  for (const id of [undefined, "main", "2026-13-40", "2026-12-27-1", "../x"]) await refused(t, { id }, /give the date/);
  const dry = await publish(t, { dryRun: true });
  assert.equal(dry.branch, null);
  assert.deepEqual(dry.asked, []);
  assert.match(dry.text, /nothing is pushed/);
  assert.deepEqual(t.branches(t.origin), ["main"]);
});

test("the second check: private text, a file outside the allowlist, a dead link", async () => {
  const mail = "someone@example.com";
  const r = await refused(setup({ files: { [TOPIC]: `# T\n\nAsk ${mail}.\n` } }), {}, /privacy check.*token-list\.md: .*email/);
  assert.doesNotMatch(r.error + r.text, /someone/);
  assert.deepEqual(r.asked, [], "it stops before the question");
  await refused(setup({ files: { [TOPIC]: `# T\n\nSee ${["C:", "Users", "someone", "notes"].join("/")}.\n` } }), {}, /token-list\.md: personal path/);
  await refused(setup({ files: { [TOPIC]: "# T\n\none two three four five six seven eight nine ten eleven twelve thirteen\n" } }), {}, /copied/);
  await refused(setup({ files: { "backend/chat.py": "x\n" } }), {}, /chat\.py is not an allowed path/);
  await refused(setup({ files: { [TOPIC]: "# T\n\n[x](gone.md)\n" } }), {}, /links to gone\.md/);
});

test("the pre-push hook: a dream goes to the private repo, and under no name to another one", () => {
  const t = setup({ merge: false });
  const dream = `dream/${ID}`;
  const sha = t.git("rev-parse", dream);
  const no = (...a) => {
    const r = t.raw(t.root, "push", ...a);
    assert.notEqual(r.status, 0, a.join(" "));
    assert.match(r.stderr, /pre-push: refused/, a.join(" "));
  };
  no("origin", dream);
  no("origin", `${dream}:refs/heads/memory/x`);
  no("origin", `${sha}:refs/heads/x`);
  no("origin", "HEAD");
  no("origin", "main:refs/heads/dream/x"); // the name alone is enough
  t.git("branch", `base/${ID}`, "main"); // a squash merge in the private repo leaves no dream commit in it
  no("origin", `base/${ID}`);
  no("--all", "origin");
  no("--mirror", "origin");
  no(t.origin, dream); // an address, not a remote's name
  t.git("switch", "-q", "-c", "feature");
  t.git("commit", "-q", "--allow-empty", "-m", "on top of the dream");
  no("origin", "feature");
  assert.equal(holdsDream(t.root, "feature"), true);
  assert.deepEqual(t.branches(t.origin), ["main"]);
  t.git("switch", "-q", "-c", "clean", "main");
  t.git("commit", "-q", "--allow-empty", "-m", "ordinary work");
  assert.equal(holdsDream(t.root, "clean"), false);
  no("origin", "refs/heads/*:refs/heads/*");
  t.git("switch", "-q", "-c", "picked", "main");
  t.git("cherry-pick", dream);
  no("origin", "picked");
  assert.equal(holdsDream(t.root, "picked"), true);
  t.git("push", "-q", "origin", "clean");
  t.git("push", "-q", "origin", "--delete", "clean");
});

test("a dream that no dream branch names any more is still found, and the branch it started from is free", () => {
  const t = setup({ merge: false });
  t.git("switch", "-q", "-c", "unpushed", "main");
  t.git("commit", "-q", "--allow-empty", "-m", "ordinary work, not on origin yet");
  t.git("switch", "-q", "-c", "dream/2026-12-30");
  t.git("commit", "-q", "--allow-empty", "-m", "Dream 2026-12-30: stopped by a gate, so it never left this PC");
  assert.equal(holdsDream(t.root, "unpushed"), false);
  t.git("push", "-q", "origin", "unpushed");
  t.git("branch", "-m", "dream/2026-12-30", "memory/x");
  t.git("branch", "-D", `dream/${ID}`);
  t.git("remote", "remove", "dreams");
  assert.equal(holdsDream(t.root, "memory/x"), true);
  assert.match(t.raw(t.root, "push", "origin", "memory/x").stderr, /pre-push: refused/);
  assert.deepEqual(t.branches(t.origin), ["main", "unpushed"]);
});

test("the hook is found in a worktree too, and never replaces another hook", () => {
  const t = setup({ merge: false });
  const wt = path.join(t.tmp, "wt");
  t.git("worktree", "add", "-q", "-b", "other", wt, `dream/${ID}`);
  assert.match(t.raw(wt, "push", "origin", "other").stderr, /pre-push: refused/);
  installHook(t.root); // again: no error
  fs.writeFileSync(path.join(t.root, ".git/hooks/pre-push"), "#!/bin/sh\nexit 0\n");
  assert.throws(() => installHook(t.root), /another hook/);
});

test("which address is the private repo", () => {
  const origin = "https://github.com/o/treningsagent.git";
  for (const ok of ["https://github.com/o/treningsagent-dreams.git", "https://github.com/O/treningsagent-dreams", "git@github.com:o/treningsagent-dreams.git", "ssh://git@github.com/o/treningsagent-dreams.git"]) assert.equal(privateRemoteProblem(ok, origin), null, ok);
  for (const bad of ["", null, origin, `https://github.com/o/treningsagent-dreams.git\n${origin}`, "https://github.com/x/treningsagent-dreams.git", "https://evil.com/o/treningsagent-dreams.git", "https://github.com/o/treningsagent-dreams-copy.git"]) assert.ok(privateRemoteProblem(bad, origin), String(bad));
});

test("headless Claude Code: the result is read from the stream, and the week's usage is saved", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stream-"));
  const file = path.join(dir, "usage.json");
  const usage = (seven, five) => JSON.stringify({ type: "rate_limit_event", rate_limit_info: { unifiedWindows: { five_hour: { utilization: five }, seven_day: { utilization: seven } } } });
  // A real process that prints more than Node's default limit of 1 MB, as a dreamer that reads files does.
  const lines = [usage(0.17, 0.3), "not json", JSON.stringify({ type: "user", text: "x".repeat(3e6) }), usage(0.21, 0.4), usage(21, 40), '{"type":"result","subtype":"success","result":"hi"}'];
  fs.writeFileSync(path.join(dir, "fake.mjs"), `process.stdout.write(${JSON.stringify(lines.join("\n") + "\n")});`);
  const child = headless([path.join(dir, "fake.mjs")], {}, process.execPath);
  assert.equal(child.error, undefined);
  const r = readStream(child.stdout, dir);
  assert.equal(r.result, "hi");
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual([saved.seven_day_used_percentage, saved.five_hour_used_percentage], [21, 40]);
  assert.ok(Date.now() - Date.parse(saved.at) < 60000);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["fake.mjs", "usage.json"], "no half file is left");
  // No usage in the output: the old file stays, and its age shows (usageUnchecked in run-dream.mjs).
  const before = fs.readFileSync(file, "utf8");
  assert.equal(readStream('{"type":"system"}\n', dir), null);
  assert.equal(readStream(null, dir), null);
  assert.equal(fs.readFileSync(file, "utf8"), before);
});
