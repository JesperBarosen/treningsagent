// Run: node --test "scripts/agent-team/**/*.test.mjs"
// The PR step of the dream. git runs on throwaway repos; `git push`, `git ls-remote` and every `gh`
// call go to a fake, so no test reaches the network.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { applyDream, gateResults } from "./apply-dream.mjs";
import { formatNote } from "./inbox.mjs";
import { inputHash } from "./lib.mjs";
import { commitMessage } from "./run-dream.mjs";
import { assertSafeCall, evalGate, openDreamPr, prText, pushArgs, quietRefs } from "./open-dream-pr.mjs";
import { checkText, shingles } from "./privacy-check.mjs";

const here = import.meta.dirname;
const DATE = "2026-12-22";
const BRANCH = `dream/${DATE}`;
const SHA = "0123456789abcdef0123456789abcdef01234567";
const PARENT = "fedcba9876543210fedcba9876543210fedcba98";
const SLUG = "o/treningsagent-dreams";
const pushOf = (sha, parent = PARENT) => ["push", "--atomic", "--no-follow-tags", "dreams", `${parent}:refs/heads/base/${DATE}`, `${sha}:refs/heads/${BRANCH}`];
const PUSH = pushOf(SHA);
const URL = "https://github.com/o/treningsagent-dreams/pull/9";
const PASSED = { allowlist: { result: "passed" }, privacy: { result: "passed" }, links: { result: "passed" } };
const KEPT = { agent: "reviewer", keep: true, old: 1, new: 1, cases: 6, cost: 0.5, reason: "new memory scores the same or better", perCase: [{ case: "c1", old: [true], new: [true] }] };
const TOPIC = (id, body) => `---\nid: ${id}\ntype: mistake\nconfidence: high\nlast-used: 2026-12-22\nevidence: a/b.ts:3\nscope: general\n---\n# ${id}\n\n${body}\n`;
const NEW_TOPIC = ".claude/agent-memory/reviewer/topics/token-list.md";
const INDEX = ".claude/agent-memory/reviewer/MEMORY.md";
const REPORT = "# Dream 2026-12-22\n\nOne reviewer topic added from one inbox note.\n\n## Knowledge\n\n- token-list: checked in the code.\n";
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@users.noreply.github.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@users.noreply.github.com" };

// A repo with a base commit (origin/main) and one dream commit on top. `files`: more or other files
// in the dream commit (null deletes one).
function fixture({ files = {}, message = `Dream ${DATE}: One topic`, branch = BRANCH, before = null } = {}) {
  const wt = fs.mkdtempSync(path.join(os.tmpdir(), "dreampr-"));
  const git = (...a) => {
    const r = spawnSync("git", ["-C", wt, ...a], { encoding: "utf8", env });
    assert.equal(r.status, 0, `git ${a.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const put = (rel, text) => {
    const f = path.join(wt, rel);
    if (text === null) return fs.rmSync(f);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
  };
  git("init", "-q", "-b", "main");
  git("config", "core.autocrlf", "false");
  put(".gitignore", ".dream/\n");
  put(".claude/agents/reviewer.md", "# Reviewer\n<!-- learned:start -->\n<!-- learned:end -->\nThe rest.\n");
  put(INDEX, "- [Old](topics/old.md) - old\n");
  put(".claude/agent-memory/reviewer/topics/old.md", TOPIC("old", "An old lesson."));
  put("backend/evals/cases/plan_a.json", '{\n  "id": "plan_a",\n  "suite": "capability"\n}\n');
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("remote", "add", "origin", "https://github.com/o/treningsagent.git");
  git("remote", "add", "dreams", `https://github.com/${SLUG}.git`);
  git("switch", "-q", "-c", branch);
  if (before) {
    put(before, "x\n");
    git("add", "-A");
    git("commit", "-q", "-m", "another commit");
  }
  for (const [rel, text] of Object.entries({ [NEW_TOPIC]: TOPIC("token-list", "Check the token list first."), [INDEX]: "- [Old](topics/old.md) - old\n- [Token list](topics/token-list.md) - check tokens\n", ...files })) put(rel, text);
  git("add", "-A");
  git("commit", "-q", "-m", message);
  put(".dream/input/digest.md", "The digest text of this week.\n");
  return { wt, git, sha: git("rev-parse", "HEAD"), parent: git("rev-parse", "HEAD~1") };
}

// Local git reads are real. Push, ls-remote and gh are fakes that record what was asked.
function fakeRun(wt, { list = "[]", remote = "", view = '{"isPrivate":true}', push = {}, create = {}, override = null } = {}) {
  const calls = [];
  const ok = (stdout = "") => ({ status: 0, stdout, stderr: "" });
  const run = (cmd, args) => {
    calls.push([cmd, ...args]);
    const o = override?.(cmd, args);
    if (o) return o;
    if (cmd === "gh" && args[1] === "view") return typeof view === "string" ? ok(view) : view;
    if (cmd === "gh" && args[1] === "list") return typeof list === "function" ? list(calls) : typeof list === "string" ? ok(list) : list;
    if (cmd === "gh" && args[1] === "create") return { ...ok(`${URL}\n`), ...create };
    if (cmd === "gh") throw new Error(`unexpected gh ${args.join(" ")}`);
    if (args[0] === "ls-remote") return typeof remote === "string" ? ok(remote) : remote;
    if (args[0] === "push") return { ...ok(), ...push };
    return spawnSync(cmd, args, { cwd: wt, encoding: "utf8", env });
  };
  return {
    run,
    calls,
    outward: () => calls.filter(([c, a]) => c === "gh" || a === "push" || a === "ls-remote"),
    writes: () => calls.filter(([c, a, b]) => a === "push" || (c === "gh" && !["list", "view"].includes(b))),
  };
}

function open(f, fake, over = {}) {
  const lines = [];
  const result = openDreamPr({ wt: f.wt, branch: BRANCH, date: DATE, sha: f.sha, clean: true, gates: PASSED, evalState: { ran: true }, verdicts: [KEPT], promoted: [], report: REPORT, digestHash: inputHash(path.join(f.wt, ".dream", "input")), run: fake.run, log: (l) => lines.push(l), ...over });
  return { result, lines, text: lines.join("\n") };
}

// The run is stopped: nothing left this PC, and one log line names the gate and the reason.
function assertStopped(f, fake, over, gate, reason) {
  const r = open(f, fake, over);
  assert.equal(r.result.opened, false);
  assert.deepEqual(fake.writes(), [], "no push and no gh call that writes");
  const line = r.lines.filter((l) => /not opened/.test(l));
  assert.equal(line.length, 1, r.text);
  assert.ok(!line[0].includes("\n"), "one line");
  assert.match(line[0], new RegExp(`stopped by the ${gate} gate`));
  assert.match(line[0], reason);
  assert.equal(f.git("rev-parse", "HEAD"), f.sha, "the commit stays on the branch");
  return r;
}

test("A1: every gate passed: one push, one PR, in that order", () => {
  const f = fixture();
  const fake = fakeRun(f.wt);
  const r = open(f, fake);
  assert.deepEqual(r.result, { opened: true, url: URL }, r.text);
  const writes = fake.writes();
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[0], ["git", ...pushOf(f.sha, f.parent)]);
  assert.deepEqual(writes[1].slice(0, 3), ["gh", "pr", "create"]);
  assert.match(r.text, /opened https:\/\/github\.com\/o\/treningsagent-dreams\/pull\/9/);
});

for (const [name, label] of [["allowlist", "allowlist"], ["privacy", "privacy"], ["links", "link"]]) {
  test(`A1: the ${label} gate stops the PR when it failed, was skipped, or gave no result`, () => {
    const f = fixture();
    const go = (value, reason) => {
      const gates = { ...PASSED, [name]: value };
      if (value === undefined) delete gates[name];
      assertStopped(f, fakeRun(f.wt), { gates }, label, reason);
    };
    go({ result: "failed", detail: "x.md: bad" }, /x\.md: bad/);
    go({ result: "skipped", detail: "no digest" }, /skipped.*no digest/);
    go(undefined, /no result/);
    assertStopped(f, fakeRun(f.wt), { gates: undefined }, "allowlist", /no result/);
  });
}

test("A1: the eval gate stops the PR when it failed, was skipped, crashed or measured nothing", () => {
  const f = fixture();
  const go = (over, reason) => assertStopped(f, fakeRun(f.wt), over, "eval", reason);
  go({ evalState: { ran: false, reason: "--no-eval" } }, /skipped \(--no-eval\)/);
  go({ evalState: undefined }, /skipped/);
  go({ verdicts: [] }, /no verdict/);
  go({ verdicts: [{ ...KEPT, keep: false, reason: "the drop repeated" }] }, /reviewer.*the drop repeated/);
  go({ verdicts: [{ ...KEPT, error: true }] }, /reviewer/);
  // An agent with no cases scores 100% against 100% without one run: that is "skipped", not "passed".
  go({ verdicts: [{ ...KEPT, cases: 0, perCase: [] }] }, /reviewer.*no eval case ran/);
  go({ verdicts: [{ ...KEPT, perCase: undefined }] }, /no eval case ran/);
  // The last run of a case crashed: the score compares with a crash.
  go({ verdicts: [{ ...KEPT, perCase: [{ case: "c1", old: [null], new: [true] }] }] }, /c1.*run error/);
  // The commit changes an agent that has no verdict.
  go({ verdicts: [{ ...KEPT, agent: "qa" }] }, /reviewer.*not evaluated/);
});

test("evalGate: a run error that a clean retry replaced is not a failure", () => {
  assert.equal(evalGate({ ran: true }, [{ ...KEPT, perCase: [{ case: "c1", old: [true, true], new: [null, true] }] }], ["reviewer"]), null);
});

test("A1: a run that did not end cleanly, or made no commit, opens nothing", () => {
  const f = fixture();
  assertStopped(f, fakeRun(f.wt), { clean: false }, "run", /did not end cleanly/);
  assertStopped(f, fakeRun(f.wt), { sha: null }, "run", /no commit/);
});

test("A1: a git command that crashes stops the PR and does not throw", () => {
  const f = fixture();
  for (const sub of ["rev-parse", "rev-list", "diff-tree", "cat-file", "log", "ls-tree"]) {
    const fake = fakeRun(f.wt, { override: (c, a) => (a[0] === sub ? { status: null, stdout: null, stderr: null, error: new Error("spawn failed") } : null) });
    assertStopped(f, fake, {}, "[a-z ]+", /spawn failed/);
  }
});

test("A1: the allowlist is checked on every commit that would be pushed", () => {
  const go = (opts, reason, over = {}) => {
    const f = fixture(opts);
    assertStopped(f, fakeRun(f.wt), over, "allowlist", reason);
  };
  go({ files: { "backend/evil.py": "print(1)\n" } }, /backend\/evil\.py/);
  go({ files: { "CLAUDE.md": "x\n" } }, /CLAUDE\.md/);
  go({ before: "docs/other.md" }, /2 commits/); // a second commit could hide what a later one removes
  go({ files: { ".claude/agents/reviewer.md": "# Reviewer\n<!-- learned:start -->\n<!-- learned:end -->\nChanged.\n" } }, /reviewer\.md.*learned block/);
  go({ files: { ".claude/agents/reviewer.md": null } }, /reviewer\.md/);
  // A coach case may change only as a promotion that apply-dream made.
  const promoted = { "backend/evals/cases/plan_a.json": '{\n  "id": "plan_a",\n  "suite": "regression"\n}\n' };
  go({ files: promoted }, /plan_a/);
  go({ files: { "backend/evals/cases/plan_a.json": '{\n  "id": "plan_b",\n  "suite": "regression"\n}\n' } }, /plan_a/, { promoted: ["plan_a"] });
  const f = fixture({ files: promoted });
  assert.equal(open(f, fakeRun(f.wt), { promoted: ["plan_a"] }).result.opened, true);
});

test("A1: a symlink on an allowed path is not a memory file", () => {
  const f = fixture();
  const blob = f.git("rev-parse", "HEAD:.gitignore");
  f.git("update-index", "--add", "--cacheinfo", `120000,${blob},.claude/agent-memory/reviewer/archive.md`);
  f.git("commit", "-q", "--amend", "-m", "x");
  f.sha = f.git("rev-parse", "HEAD");
  assertStopped(f, fakeRun(f.wt), {}, "allowlist", /archive\.md.*mode/);
});

test("A1: the links are checked again in the commit, also links to a topic that the commit deletes", () => {
  const broken = fixture({ files: { [INDEX]: "- [Gone](topics/gone.md)\n" } });
  assertStopped(broken, fakeRun(broken.wt), {}, "link", /topics\/gone\.md/);
  const deleted = fixture({ files: { ".claude/agent-memory/reviewer/topics/old.md": null, [INDEX]: "- [Token list](topics/token-list.md)\n" } });
  assert.equal(open(deleted, fakeRun(deleted.wt)).result.opened, true);
  // The index is not in this commit, so its link to the deleted topic is found only by looking at all notes.
  const dangling = fixture({ files: { ".claude/agent-memory/reviewer/topics/old.md": null, [INDEX]: "- [Old](topics/old.md) - old\n" } });
  assertStopped(dangling, fakeRun(dangling.wt), {}, "link", /topics\/old\.md/);
});

test("A3: the privacy check reads the whole diff, the commit message, the title and the body", () => {
  const go = (opts, reason, over = {}, digest = null) => {
    const f = fixture(opts);
    if (digest) fs.writeFileSync(path.join(f.wt, ".dream/input/digest.md"), digest);
    const r = assertStopped(f, fakeRun(f.wt), over, "privacy", reason);
    assert.doesNotMatch(r.text, /someone/, "the log names the kind, not the text");
  };
  const mail = "someone@example.com";
  go({ files: { "evals/agent-team/history.jsonl": `{"x":"${mail}"}\n` } }, /history\.jsonl.*email/);
  go({ message: `Dream\n\nFrom ${mail}` }, /commit message.*email/);
  go({}, /PR text.*email/, { report: `${REPORT}\n${mail}\n` });
  go({}, /PR text.*personal path/, { report: `${REPORT}\nC:\\Users\\someone\\x\n` });
  const copied = "one two three four five six seven eight nine ten eleven twelve thirteen";
  go({}, /PR text.*copied/, { report: `${REPORT}\n${copied}\n` }, `${copied}\n`);
  const f = fixture();
  fs.rmSync(path.join(f.wt, ".dream/input/digest.md"));
  assertStopped(f, fakeRun(f.wt), {}, "privacy", /digest/);
});

test("the privacy check knows the access keys of the services that this repo uses, and quotes only their start", () => {
  for (const key of [`ghp_${"a1".repeat(18)}`, `github_pat_${"a1".repeat(20)}`, `sb_secret_${"a1".repeat(10)}`, "postgresql://postgres:hunter2@db.example.com/x"]) {
    const found = checkText(`Run it with ${key} set.`);
    assert.match(found.join(), /access key/);
    assert.ok(!found.join().includes(key.slice(0, 16)));
  }
});

test("R4: a digest that changed after the digest step fails the privacy gate, in the PR step and in apply-dream", () => {
  const f = fixture();
  const digestHash = inputHash(path.join(f.wt, ".dream", "input"));
  const file = path.join(f.wt, ".dream/input/digest.md");
  for (const text of ["", "The digest text", "something else\n"]) {
    fs.writeFileSync(file, text);
    assertStopped(f, fakeRun(f.wt), { digestHash }, "privacy", /input of the dream changed/);
  }
  fs.rmSync(file);
  assertStopped(f, fakeRun(f.wt), { digestHash }, "privacy", /digest/);
  const g = fixture();
  assertStopped(g, fakeRun(g.wt), { digestHash: undefined }, "privacy", /no hash/);

  const input = path.join(g.wt, ".dream", "input");
  const report = { rejected: [], cases: { rejected: [] } };
  const hash = inputHash(input);
  assert.equal(gateResults(report, { input, hash }).privacy.result, "passed");
  assert.equal(gateResults(report, { input }).privacy.result, "skipped");
  fs.mkdirSync(path.join(input, "inbox"));
  fs.writeFileSync(path.join(input, "inbox", "qa.md"), "a forged note\n");
  assert.equal(gateResults(report, { input, hash }).privacy.result, "failed", "every input file counts, not only the digest");
});

test("the privacy check finds more path forms, looks through invisible characters, and does not quote a copy", () => {
  for (const s of ["C--Users-someone-code", "\\Users\\someone", "file:%5CUsers%5Csomeone", "some\u200Bone@exam\u2060ple.com"]) assert.equal(checkText(s).length, 1, s);
  const copied = "one two three four five six seven eight nine ten eleven twelve thirteen";
  assert.deepEqual(checkText(copied, shingles(copied)), ["copied from the transcript digest"]);
});

test("the privacy check reads only what is new: a line that is already on main does not stop it", () => {
  const f = fixture();
  f.git("switch", "-q", "main");
  fs.writeFileSync(path.join(f.wt, INDEX), "- run it from /c/Users/someone/x\n- [Old](topics/old.md) - old\n");
  f.git("commit", "-q", "-am", "old line");
  f.git("update-ref", "refs/remotes/origin/main", "HEAD");
  f.git("switch", "-q", "-C", BRANCH);
  fs.appendFileSync(path.join(f.wt, INDEX), "- a new line\n");
  f.git("commit", "-q", "-am", `Dream ${DATE}: x`);
  f.sha = f.git("rev-parse", "HEAD");
  const r = open(f, fakeRun(f.wt));
  assert.equal(r.result.opened, true, r.text);
});

test("A2: only dream/<date> and its base go to the private repo; main, another branch and --force are refused", () => {
  assert.deepEqual(pushArgs(SHA, BRANCH, DATE, PARENT), PUSH);
  // A second dream on one day: run-dream names the branch dream/<date>-2.
  assert.deepEqual(pushArgs(SHA, `${BRANCH}-2`, DATE, PARENT).at(-1), `${SHA}:refs/heads/${BRANCH}-2`);
  for (const bad of [BRANCH, "HEAD", "", null, SHA.slice(0, 12), `+${SHA}`, `${SHA}\n`, SHA.toUpperCase()]) {
    assert.throws(() => pushArgs(bad, BRANCH, DATE, PARENT), /commit/, String(bad));
    assert.throws(() => pushArgs(SHA, BRANCH, DATE, bad), /commit/, String(bad));
  }
  for (const bad of ["main", "refs/heads/main", "dream/2026-12-21", "dream/latest", "dream/2026-12-22-1", "dream/2026-12-22-x", `+${BRANCH}`, `${BRANCH}:main`, `${BRANCH}\n`, ` ${BRANCH}`, "feat/x", "--force", "", undefined]) {
    assert.throws(() => pushArgs(SHA, bad, DATE, PARENT), /branch/, String(bad));
  }
  assert.throws(() => pushArgs(SHA, "dream/2026-13-45", "2026-13-45", PARENT), /branch/, "not a date");

  const f = fixture();
  assertStopped(f, fakeRun(f.wt), { branch: "main" }, "branch", /main/);
  assertStopped(f, fakeRun(f.wt), { branch: "dream/2026-12-21" }, "branch", /dream\/2026-12-21/);
});

test("A2: the last check before a command runs refuses every other push and gh call", () => {
  const at = { sha: SHA, branch: BRANCH, date: DATE, parent: PARENT, slug: SLUG };
  const no = (cmd, ...args) => assert.throws(() => assertSafeCall(cmd, args, at), /refused/, args.join(" "));
  assertSafeCall("git", PUSH, at);
  assertSafeCall("gh", ["pr", "create", "--repo", SLUG], at);
  assertSafeCall("gh", ["repo", "view", SLUG, "--json", "isPrivate"], at);
  for (const remote of ["origin", "upstream", "https://github.com/o/treningsagent.git"]) no("git", ...PUSH.map((a) => (a === "dreams" ? remote : a)));
  no("git", ...PUSH, "--force");
  no("git", "push", "--force-with-lease", ...PUSH.slice(1));
  no("git", "push", "-f", ...PUSH.slice(1));
  no("git", ...PUSH.slice(0, -1), `+${PUSH.at(-1)}`);
  no("git", ...pushOf("f".repeat(40))); // a commit that nobody checked
  no("git", ...pushOf(BRANCH)); // a name can move after the checks
  no("git", ...PUSH.slice(0, -1), `${SHA}:refs/heads/main`);
  no("git", "push", "origin", "main");
  no("git", "-C", "x", ...PUSH);
  no("git", "merge", "x");
  no("git", "remote", "set-url", "dreams", "x");
  no("gh", "pr", "create"); // no repo named: gh would pick one
  no("gh", "pr", "create", "--repo", "o/treningsagent");
  no("gh", "pr", "create", "--repo", SLUG, "--repo", "o/treningsagent");
  no("gh", "pr", "create", "--repo", SLUG, "-R", "o/treningsagent");
  no("gh", "pr", "merge", "9", "--auto", "--repo", SLUG);
  no("gh", "pr", "review", "--approve", "--repo", SLUG);
  no("gh", "pr", "edit", "9", "--repo", SLUG);
  no("gh", "repo", "edit", SLUG, "--visibility", "public");
  no("gh", "api", "x");
  no("bash", "-c", "git push");
  assert.throws(() => assertSafeCall("git", [...PUSH.slice(0, -1), `${SHA}:refs/heads/main`], { ...at, branch: "main" }));
  const code = ["open-dream-pr.mjs", "run-dream.mjs"].map((n) => fs.readFileSync(path.join(here, n), "utf8")).join("\n");
  assert.doesNotMatch(code, /"merge"|"--auto"|"--approve"|"--force-with-lease"|"push"[^\n]*"origin"|shell:\s*true|\bexecSync\b/);
});

test("A2: no private remote, a wrong one, or a repo that GitHub does not call private: nothing is pushed", () => {
  const go = (change, reason, gate = "branch", over = {}) => {
    const f = fixture();
    change(f.git);
    assertStopped(f, fakeRun(f.wt, over), {}, gate, reason);
  };
  const url = (u) => (git) => git("remote", "set-url", "dreams", u);
  go((git) => git("remote", "remove", "dreams"), /no remote named dreams/);
  go(url("https://github.com/o/treningsagent.git"), /does not point to treningsagent-dreams/);
  go(url("https://github.com/other/treningsagent-dreams.git"), /another account/);
  go((git) => git("remote", "set-url", "--push", "dreams", "https://github.com/o/treningsagent.git"), /does not point/); // only the push address
  go((git) => git("remote", "set-url", "origin", `https://github.com/${SLUG}`), /origin points to the private repo/);
  go(() => {}, /does not say.*private/, "remote", { view: '{"isPrivate":false}' });
  go(() => {}, /does not say.*private/, "remote", { view: "" });
  go(() => {}, /HTTP 404/, "remote", { view: { status: 1, stdout: "", stderr: "HTTP 404" } });
});

test("R1: a commit that lands on the branch after the checks is not pushed", () => {
  const f = fixture();
  let moved = null;
  const fake = fakeRun(f.wt, {
    override: (c, a) => {
      if (a[0] !== "ls-remote" || moved) return null;
      f.git("commit", "-q", "--allow-empty", "-m", "a second process");
      moved = f.git("rev-parse", BRANCH);
      return null;
    },
  });
  assert.equal(open(f, fake).result.opened, true);
  assert.ok(moved && moved !== f.sha);
  assert.deepEqual(fake.writes()[0], ["git", ...pushOf(f.sha, f.parent)]);
});

test("the PR: repo, title, template sections, assignee, base, attribution", () => {
  const f = fixture();
  const fake = fakeRun(f.wt);
  open(f, fake);
  const args = fake.writes()[1].slice(1);
  const opt = (k) => args.flatMap((a, i) => (a === k ? [args[i + 1]] : []));
  assert.deepEqual(opt("--title"), ["Add the 2026-12-22 dream memory for the reviewer agent"]);
  assert.deepEqual([opt("--repo"), opt("--assignee"), opt("--base"), opt("--head")], [[SLUG], ["@me"], [`base/${DATE}`], [BRANCH]]);
  assert.equal(args.includes("--milestone"), false);
  const body = fs.readFileSync(opt("--body-file")[0], "utf8");
  const heads = body.split("\n").filter((l) => /^## /.test(l));
  const template = fs.readFileSync(path.join(here, "..", "..", ".github", "pull_request_template.md"), "utf8").split(/\r?\n/).filter((l) => /^## /.test(l) && !/Screenshots/.test(l));
  assert.deepEqual(heads, template);
  assert.match(body, /Merging is your approval/);
  assert.match(body, /Nothing is public yet[\s\S]*publish-dream\.mjs 2026-12-22/);
  assert.match(body, /One reviewer topic added from one inbox note/);
  assert.match(body, /reviewer: old 100%, new 100% on 6 cases/);
  assert.match(body, /🤖 Generated with \[Claude Code\]\(https:\/\/claude\.com\/claude-code\)\s*$/);
});

test("the report cannot close an issue or notify a person, and a long one is cut", () => {
  const J = "\u2060"; // invisible, and it does not depend on markdown
  assert.equal(quietRefs("Fixes #12, closes: #3 and see #4"), `Fixes #${J}12, closes: #${J}3 and see #4`);
  assert.equal(quietRefs("fixes o/r#5, Resolved GH-12, closes https://github.com/o/r/issues/7"), `fixes o/r#${J}5, Resolved GH-${J}12, closes https://github.com/o/r/issues/${J}7`);
  assert.equal(quietRefs("Fixes **#12**, fixes [#13](x)"), `Fixes **#${J}12**, fixes [#${J}13](x)`);
  // Every place where GitHub reads a mention, also after a stray or an escaped code mark.
  for (const s of ["@someone", "cc/@someone", ".@someone", "a ` b @someone", "\\`@someone\\`", "(@someone)", "@org/team"]) assert.doesNotMatch(quietRefs(s), /@[A-Za-z0-9]/, s);
  assert.equal(quietRefs("a@b"), "a@b", "not a mention, and the privacy check must still see an address");
  const { body } = prText({ date: DATE, branch: BRANCH, paths: [INDEX], report: `${REPORT}\nFixes #12\n${"word ".repeat(20000)}`, verdicts: [KEPT] });
  assert.doesNotMatch(body, /Fixes #12/);
  assert.ok(body.length < 65536);
  assert.match(body, /full report is in the commit message/);
});

test("R2: the commit subject and an eval reason are a model's text too", () => {
  const message = commitMessage("# Dream\n\nFixes #12 for @someone in the memory.\n", DATE);
  assert.match(message.split("\n")[0], /^Dream 2026-12-22: Fixes /);
  assert.doesNotMatch(message.replace(/Co-Authored-By.*/, ""), /#12|@someone/);
  const { body } = prText({ date: DATE, branch: BRANCH, paths: [INDEX], report: REPORT, verdicts: [{ ...KEPT, reason: "fixes #12 by @someone" }] });
  assert.doesNotMatch(body, /#12|@someone/);
});

test("a report with an open comment or code fence hides nothing of the PR", () => {
  const { body } = prText({ date: DATE, branch: BRANCH, paths: [INDEX], report: `${REPORT}\n<!-- open\n\`\`\`js\nx\n`, verdicts: [KEPT] });
  assert.doesNotMatch(body, /<!--/);
  assert.equal(body.split("\n").filter((l) => /^\s*```/.test(l)).length % 2, 0, "every fence is closed");
  assert.ok(body.indexOf("Nothing is public yet") < body.indexOf("One reviewer topic added"), "the report comes last");
});

test("A3: a PR or a remote branch that exists: no push and no second PR", () => {
  const f = fixture();
  for (const state of ["OPEN", "CLOSED", "MERGED"]) {
    const fake = fakeRun(f.wt, { list: JSON.stringify([{ number: 9, state, url: URL }]) });
    const r = assertStopped(f, fake, {}, "remote", /pull\/9/);
    assert.equal(r.result.url, URL);
  }
  const r = assertStopped(f, fakeRun(f.wt, { remote: `${f.sha}\trefs/heads/${BRANCH}\n` }), {}, "remote", /already in the private repo/);
  assert.doesNotMatch(r.text, /stays local/);
  // A PR from a fork with the same branch name is not this dream's PR.
  assert.equal(open(f, fakeRun(f.wt, { list: JSON.stringify([{ number: 9, state: "OPEN", url: URL, isCrossRepository: true }]) })).result.opened, true);
});

// The commands of the "By hand" text: one on each line, after the line that explains them.
const byHand = (r) => r.lines.find((l) => /By hand/.test(l)).split("\n").slice(1);

test("R3: every by-hand command works when it is pasted, in PowerShell and in a POSIX shell", () => {
  const f = fixture();
  const r = open(f, fakeRun(f.wt, { push: { status: 1, stderr: "rejected" } }));
  const [cd, push, create] = byHand(r);
  assert.equal(cd, `cd "${f.wt.replace(/\\/g, "/")}"`);
  assert.equal(push, `git ${pushOf(f.sha, f.parent).join(" ")}`);
  // Real shells, with a program that prints its folder and arguments in the place of git and gh.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "paste-"));
  const echo = path.join(tmp, "echo.mjs").replace(/\\/g, "/");
  fs.writeFileSync(echo, "console.log(JSON.stringify([process.cwd(), ...process.argv.slice(2)]));");
  const script = [cd, push.replace(/^git/, `node "${echo}"`), create.replace(/^gh/, `node "${echo}"`)].join("\n");
  const shells = process.platform === "win32" ? [["powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"], ".ps1"], ["bash", [], ".sh"]] : [["bash", [], ".sh"]];
  for (const [shell, args, ext] of shells) {
    const file = path.join(tmp, `paste${ext}`);
    fs.writeFileSync(file, script + "\n");
    const out = spawnSync(shell, [...args, file.replace(/\\/g, "/")], { encoding: "utf8" });
    const [one, two] = out.stdout.trim().split(/\r?\n/).map((l) => JSON.parse(l));
    assert.equal(fs.realpathSync.native(one[0]), fs.realpathSync.native(f.wt), shell);
    assert.deepEqual(one.slice(1), pushOf(f.sha, f.parent), shell);
    assert.deepEqual(two.slice(1, 3), ["pr", "create"], shell);
    assert.deepEqual([two[two.indexOf("--assignee") + 1], two[two.indexOf("--title") + 1], two[two.indexOf("--repo") + 1]], ["@me", "Add the 2026-12-22 dream memory for the reviewer agent", SLUG], shell);
  }
});

test("A3: gh is missing, not signed in or unreadable before the push: nothing is pushed", () => {
  const f = fixture();
  const go = (over, reason) => {
    const r = assertStopped(f, fakeRun(f.wt, over), {}, "remote", reason);
    assert.deepEqual(byHand(r).map((l) => l.split(" ").slice(0, 3).join(" ")), [`cd "${f.wt.replace(/\\/g, "/")}"`, "git push --atomic", "gh pr create"]);
  };
  go({ list: { status: null, stdout: null, stderr: null, error: new Error("spawn gh ENOENT") } }, /ENOENT/);
  go({ list: { status: 4, stdout: "", stderr: "To get started, run: gh auth login" } }, /gh auth login/);
  go({ list: "not json" }, /gh pr list/);
  go({ remote: { status: 128, stdout: "", stderr: "could not read from remote" } }, /could not read/);
});

test("A3: a failed push or a failed gh after the push: the log says what to run, the next try opens no second PR", () => {
  const f = fixture();
  const noPush = fakeRun(f.wt, { push: { status: 1, stderr: "rejected" } });
  const a = open(f, noPush);
  assert.equal(a.result.opened, false);
  assert.equal(noPush.calls.some((c) => c[2] === "create"), false, "no PR for a branch that was not pushed");
  assert.equal(byHand(a).length, 3);
  assert.match(a.text, /The commit stays local/);

  // A push that timed out can have landed: look once. On origin: go on. No answer: say so.
  const slow = (second) => {
    let asked = 0;
    return fakeRun(f.wt, { push: { status: null, error: new Error("ETIMEDOUT") }, override: (c, x) => (x[0] === "ls-remote" && ++asked === 2 ? second : null) });
  };
  assert.equal(open(f, slow({ status: 0, stdout: `${f.sha}\trefs/heads/${BRANCH}\n` })).result.opened, true);
  const lost = open(f, slow({ status: 128, stdout: "", stderr: "x" }));
  assert.equal(lost.result.opened, false);
  assert.match(lost.text, /not known if the branch is in the private repo/);
  const other = open(f, slow({ status: 0, stdout: `${SHA}\trefs/heads/${BRANCH}\n` }));
  assert.equal(other.result.opened, false, "another commit is there");

  const noGh = fakeRun(f.wt, { create: { status: 1, stdout: "", stderr: "HTTP 502" } });
  const b = open(f, noGh);
  assert.equal(b.result.opened, false);
  assert.match(b.text, /pushed.*HTTP 502/);
  const hand = byHand(b).join("\n");
  assert.match(hand, /gh pr create/);
  assert.doesNotMatch(hand, /git push/, "the push is done");
  assert.equal(f.git("rev-parse", BRANCH), f.sha);
  assert.equal(noGh.writes().length, 2, "one try, no loop");

  const again = fakeRun(f.wt, { remote: `${f.sha}\trefs/heads/${BRANCH}\n` });
  assertStopped(f, again, {}, "remote", /already in the private repo/);
});

test("A3: gh pr create failed but GitHub made the PR: it counts as opened", () => {
  const f = fixture();
  const list = (calls) => ({ status: 0, stdout: calls.some((c) => c[2] === "create") ? JSON.stringify([{ number: 9, state: "OPEN", url: URL }]) : "[]" });
  const fake = fakeRun(f.wt, { list, create: { status: null, error: new Error("ETIMEDOUT") } });
  assert.deepEqual(open(f, fake).result, { opened: true, url: URL });
});

test("A4: --dry-run-pr prints the push and the PR text, and runs no push, no ls-remote and no gh", () => {
  const f = fixture();
  const fake = fakeRun(f.wt);
  const r = open(f, fake, { dryRun: true });
  assert.equal(r.result.opened, false);
  assert.deepEqual(fake.outward(), []);
  assert.ok(r.text.includes(`\ngit ${pushOf(f.sha, f.parent).join(" ")}\n`));
  assert.match(r.text, /gh pr create .*--title "Add the 2026-12-22 dream memory/);
  assert.match(r.text, /## What[\s\S]*## Why[\s\S]*## How it was tested[\s\S]*## Follow-ups/);
  assertStopped(f, fakeRun(f.wt), { dryRun: true, gates: {} }, "allowlist", /no result/);
});

test("gateResults: apply-dream says passed, failed or skipped for each gate", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gates-"));
  const staging = path.join(root, ".dream", "staging");
  const input = path.join(root, ".dream", "input");
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  const results = () => {
    const g = gateResults(applyDream({ root, staging, input, branch: BRANCH, today: DATE }), { input, hash: fs.existsSync(path.join(input, "digest.md")) ? inputHash(input) : null });
    return [g.allowlist.result, g.privacy.result, g.links.result];
  };
  put(".dream/staging/claude/agent-memory/reviewer/topics/a.md", TOPIC("a", "A lesson."));
  assert.deepEqual(results(), ["passed", "skipped", "passed"], "without the digest the copy check did not run");
  put(".dream/input/digest.md", "x\n");
  assert.deepEqual(results(), ["passed", "passed", "passed"]);
  put(".dream/staging/backend/evil.py", "x");
  assert.deepEqual(results(), ["failed", "passed", "passed"]);
  put(".dream/staging/claude/agent-memory/reviewer/topics/b.md", TOPIC("b", "Mail someone@example.com."));
  put(".dream/staging/claude/agent-memory/reviewer/topics/c.md", TOPIC("c", "See [x](gone.md)."));
  assert.deepEqual(results(), ["failed", "failed", "failed"]);
});

// The whole of run-dream.mjs in a throwaway repo, with a fake dreamer and a fake eval (which says
// "kept"), started by a small driver that passes the PR step a fake git push and a fake gh.
function wholeRun({ real = false, create = 0, evalStub = null, dreamer = "" } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dreampr-run-"));
  const repo = path.join(tmp, "proj");
  const inbox = path.join(tmp, "inbox");
  const team = path.join(repo, "scripts", "agent-team");
  for (const d of [team, inbox, path.join(tmp, "projects")]) fs.mkdirSync(d, { recursive: true });
  for (const n of fs.readdirSync(here).filter((x) => x.endsWith(".mjs") && !x.endsWith(".test.mjs"))) fs.copyFileSync(path.join(here, n), path.join(team, n));
  fs.renameSync(path.join(team, "eval.mjs"), path.join(team, "eval-real.mjs"));
  fs.writeFileSync(path.join(team, "eval.mjs"), evalStub ?? `export * from "./eval-real.mjs";
import fs from "node:fs";
if (import.meta.main) { const a = process.argv; const at = (k) => a[a.indexOf(k) + 1]; fs.writeFileSync(at("--out"), JSON.stringify([{ ...${JSON.stringify(KEPT)}, agent: at("--agents") }])); }
`);
  fs.writeFileSync(path.join(repo, ".gitignore"), ".dream/\n");
  const e = { ...env, AGENT_INBOX_DIR: inbox, DREAM_PROJECTS_DIR: path.join(tmp, "projects"), DREAM_FAKE_DREAMER: path.join(tmp, "dreamer.mjs") };
  const git = (...a) => spawnSync("git", ["-C", repo, ...a], { encoding: "utf8", env: e }).stdout.trim();
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  // A local folder as origin: the fetch of a run stays on this disk.
  const origin = path.join(tmp, "origin.git");
  spawnSync("git", ["clone", "-q", "--bare", repo, origin], { env: e });
  git("remote", "add", "origin", origin);
  const dreams = path.join(tmp, "treningsagent-dreams.git"); // empty, as the real one can be
  spawnSync("git", ["init", "-q", "--bare", dreams], { env: e });
  git("remote", "add", "dreams", dreams);
  git("fetch", "-q", "origin");
  fs.writeFileSync(path.join(inbox, "reviewer.md"), formatNote({ type: "mistake", evidence: "a/b.ts:3", text: "Check the token list before you flag a colour." }, "rev-202612150900-ab"));
  fs.writeFileSync(e.DREAM_FAKE_DREAMER, `
import fs from "node:fs"; import path from "node:path";
const put = (rel, text) => { const f = path.join(process.argv[2], ".dream", rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
put("staging/claude/agent-memory/reviewer/topics/token-list.md", ${JSON.stringify(TOPIC("token-list", "Check the token list first."))});
put("staging/claude/agent-memory/reviewer/MEMORY.md", "- [Token list](topics/token-list.md) - check tokens first\\n");
put("report.md", ${JSON.stringify(REPORT)});
${dreamer}
`);
  const calls = path.join(tmp, "calls.jsonl");
  const driver = path.join(tmp, "driver.mjs");
  fs.writeFileSync(driver, `
import fs from "node:fs"; import { spawnSync } from "node:child_process"; import { pathToFileURL } from "node:url";
const { main } = await import(pathToFileURL(${JSON.stringify(path.join(team, "run-dream.mjs"))}).href);
const prRun = (wt) => (cmd, args) => {
  if (cmd === "gh" || args[0] === "push" || args[0] === "ls-remote") {
    fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify([cmd, ...args]) + "\\n");
    if (args[1] === "view") return { status: 0, stdout: '{"isPrivate":true}' };
    if (args[1] === "list") return { status: 0, stdout: "[]" };
    if (args[0] === "push" && ${real}) return spawnSync(cmd, args, { cwd: wt, encoding: "utf8" });
    if (args[1] === "create") return ${create} ? { status: 1, stdout: "", stderr: "HTTP 502" } : { status: 0, stdout: "${URL}\\n" };
    return { status: 0, stdout: "" };
  }
  return spawnSync(cmd, args, { cwd: wt, encoding: "utf8" });
};
try { main({ argv: process.argv.slice(2), prRun }); } catch { process.exit(1); }
`);
  const start = (file, args) => spawnSync("node", [file, ...args], { cwd: repo, encoding: "utf8", env: e });
  return {
    inbox,
    git,
    drive: (...args) => start(driver, args),
    cli: (...args) => start(path.join(team, "run-dream.mjs"), args),
    calls: () => (fs.existsSync(calls) ? fs.readFileSync(calls, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []),
    origin: () => spawnSync("git", ["-C", origin, "branch", "--format=%(refname:short)"], { encoding: "utf8" }).stdout.trim(),
    dreams: () => spawnSync("git", ["-C", dreams, "branch", "--format=%(refname:short)"], { encoding: "utf8" }).stdout.trim().split("\n").map((b) => b.replace(/\d{4}-\d\d-\d\d$/, "<date>")),
  };
}

test("A3: a whole run whose gh fails after the push: the inbox is done, the branch stays, the next run opens nothing", () => {
  const t = wholeRun({ create: 1 });
  const r = t.drive();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /HTTP 502/);
  assert.deepEqual(t.calls().map((c) => c.slice(0, 3).join(" ")), ["gh repo view", "gh pr list", "git ls-remote --heads", "git push --atomic", "gh pr create", "gh pr list"]);
  assert.ok(fs.existsSync(path.join(t.inbox, "state.json")), "the notes were processed");
  assert.equal(fs.existsSync(path.join(t.inbox, "reviewer.md")), false);
  assert.match(t.git("branch", "--list", "dream/*"), /dream\//);
  const before = t.calls().length;
  const next = t.drive();
  assert.match(next.stdout, /nothing new/);
  assert.equal(t.calls().length, before, "the next run calls neither git push nor gh");
});

test("A1: a whole run with --no-eval, or with an eval that crashes, pushes nothing", () => {
  const skipped = wholeRun();
  const a = skipped.drive("--no-eval");
  assert.equal(a.status, 0, a.stdout + a.stderr);
  assert.match(a.stdout, /stopped by the eval gate: skipped \(--no-eval\)/);
  assert.deepEqual(skipped.calls(), []);
  const crashed = wholeRun({ evalStub: 'export * from "./eval-real.mjs";\nif (import.meta.main) process.exit(1);\n' });
  const b = crashed.drive();
  assert.equal(b.status, 1);
  assert.match(b.stdout, /STOPPED: the eval crashed/);
  assert.deepEqual(crashed.calls(), []);
  assert.ok(fs.existsSync(path.join(crashed.inbox, "reviewer.md")), "the inbox is back");
});

test("R4: a whole run stops when the dreamer changed an input of a gate", () => {
  const go = (dreamer, gate) => {
    const t = wholeRun({ dreamer });
    const r = t.drive();
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, gate);
    assert.deepEqual(t.calls(), []);
  };
  go('put("input/digest.md", "another digest");', /stopped by the privacy gate/);
  go('put("input/inbox/backend.md", "a forged note");', /stopped by the privacy gate/);
  // An eval result in the cache, and a check script: outside .dream/.
  go('put("../evals/agent-team/history.jsonl", "{}\\n");', /stopped by the allowlist gate: .*history\.jsonl/);
  go('fs.appendFileSync(path.join(process.argv[2], "scripts/agent-team/privacy-check.mjs"), "\\n// weaker\\n");', /stopped by the allowlist gate: .*privacy-check\.mjs/);
});

test("a result file that the dreamer wrote is not read as the result of a gate", () => {
  // The apply step runs but writes no report: the planted one must not count.
  const t = wholeRun({ dreamer: 'put("apply-report.json", JSON.stringify({ accepted: [], rejected: [], gates: {} })); fs.writeFileSync(path.join(process.argv[2], "scripts/agent-team/apply-dream.mjs"), "");' });
  const r = t.drive();
  assert.equal(r.status, 1);
  assert.match(r.stdout, /STOPPED: apply-dream failed or left no report/);
});

test("an unknown or a wrong flag stops the run before it starts: the default is a push", () => {
  const t = wholeRun();
  for (const bad of [["--dry-run"], ["--nopr"], ["dry-run-pr"], ["--no-pr", "false"], ["--since"]]) {
    const r = t.drive(...bad);
    assert.equal(r.status, 1, bad.join(" "));
  }
  assert.equal(t.git("branch", "--list", "dream/*"), "");
  assert.deepEqual(t.calls(), []);
});

test("A4: a whole run with --dry-run-pr leaves origin as it was; a fake dreamer can never push for real", () => {
  const t = wholeRun();
  const r = t.cli("--dry-run-pr");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /git push --atomic --no-follow-tags dreams [0-9a-f]{40}:refs\/heads\/base\/\S+ [0-9a-f]{40}:refs\/heads\/dream\//);
  assert.match(r.stdout, /## How it was tested/);
  assert.equal(t.origin(), "main");
  // Set DREAM_DRY_RUN_OUT to a file to keep the output as evidence.
  if (process.env.DREAM_DRY_RUN_OUT) fs.writeFileSync(process.env.DREAM_DRY_RUN_OUT, `node scripts/agent-team/run-dream.mjs --dry-run-pr\n(throwaway repo, local bare origin, fake dreamer, fake eval)\n\n${r.stdout}\nBranches on origin after the run: ${t.origin()}\n`);

  const real = wholeRun();
  const s = real.cli();
  assert.match(s.stdout, /stopped by the run gate: .*fake dreamer/);
  assert.equal(real.origin(), "main");
});

test("A2: a whole run pushes the dream to the private repo, also an empty one, and nothing to origin", () => {
  const t = wholeRun({ real: true });
  const r = t.drive();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /opened https/);
  assert.deepEqual(t.dreams(), ["base/<date>", "dream/<date>"]);
  assert.equal(t.origin(), "main");
});
