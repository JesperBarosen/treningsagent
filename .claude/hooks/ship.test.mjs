// Tests ../skills/ship/ship.mjs and ../skills/open-pr/pr.mjs: real git against a local bare
// "origin", a fake GitHub, no network. Run: node --test ".claude/hooks/**/*.test.mjs"
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { exec, problems } from "../skills/open-pr/pr.mjs";
import { CLIPBOARD, REQUIRED, Stopped, Train, addLogRow, checksState, mergeTable, totals } from "../skills/ship/ship.mjs";

const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const MIGRATION = "supabase/migrations/20270101000000_fake.sql";
const GREEN = REQUIRED.map((name) => ({ name, status: "COMPLETED", conclusion: "SUCCESS" }));

function commit(dir, files, message) {
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", message);
}

// A main folder and a session worktree with feat/a (a migration), feat/b (on feat/a) and okt/9.
function setup({ rows, dry = false } = {}) {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "ship-test-")));
  const origin = path.join(tmp, "origin.git");
  const main = path.join(tmp, "main");
  const root = path.join(tmp, "session");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  execFileSync("git", ["init", "-q", "-b", "main", main]);
  for (const [k, v] of [["user.name", "Test"], ["user.email", "test"], ["core.autocrlf", "false"]]) git(main, "config", k, v);
  commit(main, { ".gitignore": ".qa/\n", "docs/sessions/log.md": "# Session log\n\n| Date |\n| --- |\n| x |\n", "shared.txt": "base\n" }, "Start");
  git(main, "remote", "add", "origin", origin);
  git(main, "push", "-q", "-u", "origin", "main");
  git(main, "remote", "set-head", "origin", "main"); // a first fetch would make it, and look like a trace
  git(main, "worktree", "add", "-q", root, "-b", "feat/a", "origin/main");
  commit(root, { [MIGRATION]: "-- blåbær\nselect 1;\n" }, "Add a");
  git(root, "switch", "-q", "-c", "feat/b");
  commit(root, { "b.txt": "b\n" }, "Add b");
  git(root, "switch", "-q", "-c", "okt/9", "origin/main");
  const table = rows ?? [["1", "feat/a", "**Merge**"], ["2", "`feat/b`", "Merge"], ["3", "okt/9", "Merge"]];
  commit(root, { "docs/sessions/okt-9.md": `# Session 9\n\n## Do first\n\n| Order | Branch | Advice |\n| --- | --- | --- |\n${table.map((r) => `| ${r.join(" | ")} |`).join("\n")}\n` }, "Record session 9");

  const t = { tmp, origin, main, root, said: [], calls: [], prs: [], rollup: GREEN, clock: 0, failing: null, checked: [] };
  const fakeGh = (args) => {
    const has = (...w) => w.every((x, i) => args[i] === x);
    if (has("pr", "list")) return JSON.stringify(t.prs.filter((p) => p.branch === args[args.indexOf("--head") + 1] && p.state === "OPEN").map(({ number, url }) => ({ number, url })));
    if (has("pr", "create")) {
      const number = t.prs.length + 11;
      t.prs.push({ number, url: `https://github.com/o/r/pull/${number}`, branch: args[args.indexOf("--head") + 1], state: "OPEN", body: fs.readFileSync(args[args.indexOf("--body-file") + 1], "utf8") });
      return t.prs.at(-1).url;
    }
    const pr = t.prs.find((p) => String(p.number) === args[2]);
    if (has("pr", "view")) return JSON.stringify({ state: pr.state, mergeable: "MERGEABLE", headRefOid: pr.state === "OPEN" ? git(origin, "rev-parse", pr.branch) : "", statusCheckRollup: t.rollup });
    if (has("pr", "merge")) {
      assert.equal(args[args.indexOf("--match-head-commit") + 1], git(origin, "rev-parse", pr.branch));
      const clone = path.join(tmp, `merge-${pr.number}`);
      execFileSync("git", ["clone", "-q", origin, clone]);
      git(clone, "-c", "user.name=T", "-c", "user.email=t", "merge", "-q", "--no-ff", "-m", `Merge #${pr.number}`, `origin/${pr.branch}`);
      git(clone, "push", "-q", "origin", "main", `:${pr.branch}`);
      pr.state = "MERGED";
    }
    return "";
  };
  t.train = () => new Train({
    root,
    exec: (cmd, args, opts) => {
      if (cmd === "git" && args.join(" ") === "remote get-url origin") return "https://github.com/o/r.git";
      if (cmd === "git") return exec(cmd, args, opts);
      t.calls.push([cmd, ...args].join(" "));
      return cmd === "gh" ? fakeGh(args) : "";
    },
    checks: (f) => { t.checked.push(f.branch); return t.failing === f.branch ? { ok: false, failed: "pytest", output: "1 failed" } : { ok: true, text: "- pytest: 3 passed", notRun: t.notRun }; },
    say: (l) => t.said.push(l),
    now: () => (t.clock += 60000),
    sleep: () => {},
  });
  t.run = (...argv) => t.train().run(argv);
  t.propose = () => {
    const dir = path.join(root, "frontend", ".qa", "ship");
    for (const b of ["feat-a", "feat-b", "okt-9"]) {
      fs.writeFileSync(path.join(dir, `${b}.json`), JSON.stringify({ title: `Add ${b}`, labels: ["type: feature", "area: backend"], milestone: "MVP: usable on phone", board: { priority: "P2 medium", size: "S", phase: "MVP" } }));
      fs.writeFileSync(path.join(dir, `${b}.md`), "## What\n- x\n\n## How it was tested\n{{checks}}\n");
    }
    return t.run("propose");
  };
  t.last = () => t.said.at(-1);
  t.start = () => { t.run("start", "9", ...(dry ? ["--dry-run"] : [])); if (!dry) t.propose(); };
  return t;
}

test("the whole train: every stop, in order, and nothing is merged before the word", () => {
  const t = setup();
  t.start();
  assert.match(t.last(), /These 3 PRs are ready to open: type ok/);
  assert.equal(t.prs.length, 0, "nothing is pushed or opened before ok");
  assert.throws(() => t.run("merge"), /waits for "ok"/);
  t.run("ok");
  assert.equal(t.last(), `[okt/9, 1 of 3] Migration ${MIGRATION} is on your clipboard: run it in Supabase SQL Editor, then type done`);
  assert.ok(t.calls.some((c) => c.startsWith("powershell")));
  assert.throws(() => t.run("merge"), /waits for "done"/);
  assert.throws(() => t.run("next"), /waits for the user's "done"/);
  t.run("done");
  assert.equal(t.last(), "[okt/9, 1 of 3] Checks green on PR #11: type merge");
  assert.ok(!t.calls.some((c) => c.startsWith("gh pr merge")));
  t.run("merge");
  assert.equal(t.last(), "[okt/9, 2 of 3] Checks green on PR #12: type merge", "feat/b holds feat/a's migration, but it is on main now");
  t.run("merge");
  assert.match(t.last(), /Claude, now: put the PR numbers in docs\/results.md \(feat\/a = #11, feat\/b = #12\)/);
  t.run("next");
  assert.equal(t.last(), "[okt/9, 3 of 3] Checks green on PR #13: type merge");
  assert.ok(!t.calls.some((c) => c.includes("workflow run")));
  t.run("merge");

  assert.equal(t.calls.filter((c) => c === "gh workflow run nightly-evals.yml -R o/r --ref main").length, 1);
  assert.equal(git(t.main, "rev-parse", "HEAD"), git(t.origin, "rev-parse", "main"), "the main folder is pulled");
  assert.equal(git(t.root, "branch", "--format=%(refname:short)").split("\n").filter((b) => /^(feat|okt)/.test(b)).length, 0);
  assert.equal(t.calls.filter((c) => /board\.mjs set .* --status Done$/.test(c)).length, 3);
  assert.match(t.prs[0].body, /- pytest: 3 passed/);
  assert.match(git(t.main, "show", "HEAD:docs/sessions/log.md"), /## Ship runs[\s\S]*\| 9 \| 3 \| 5 \| \d+ \| \d+ \| none \|$/);
  assert.match(t.last(), /5 stops\. Surprises: none/);
  assert.throws(() => t.run("status"), /No train runs/);
});

test("a dry run shows every stop and command, and leaves no trace", () => {
  const t = setup({ dry: true });
  const refs = () => [git(t.root, "for-each-ref"), git(t.origin, "for-each-ref"), git(t.root, "status", "--porcelain", "-b"), git(t.main, "rev-parse", "HEAD")];
  const before = refs();
  t.start();
  t.run("propose");
  assert.deepEqual(refs(), before);
  assert.deepEqual(t.checked, ["feat/a", "feat/b", "okt/9"], "the checks do run");
  const out = t.said.join("\n");
  for (const s of ["type ok", "type done", "Set-Clipboard", "would run: git push -u origin feat/a", "would run: gh pr create", "would run: gh pr merge", "nightly-evals.yml", "pull --ff-only", "would commit to docs/sessions/log.md"]) assert.ok(out.includes(s), s);
  assert.equal(out.match(/type merge/g).length, 3);
  assert.equal(out.match(/type done/g).length, 1, "feat/b does not ask for feat/a's migration again");
  assert.ok(t.calls.every((c) => c.startsWith("gh pr list")), "only reads reach GitHub");
  assert.equal(fs.existsSync(path.join(t.root, "frontend", ".qa", "ship", "state.json")), false);
});

test("a failed check stops at the branch and starts there again", () => {
  const t = setup();
  t.start();
  t.failing = "feat/a";
  assert.throws(() => t.run("ok"), (e) => e instanceof Stopped && /pytest failed on feat\/a:\n1 failed/.test(e.message));
  assert.equal(t.prs.length, 0);
  assert.throws(() => t.run("next"), /pytest failed on feat\/a/);
  t.failing = null;
  t.run("next");
  assert.equal(t.prs[0].branch, "feat/a");
  assert.deepEqual(new Set(t.checked), new Set(["feat/a"]));
});

test("a red check on GitHub stops the train, and a fix goes through every check again", () => {
  const t = setup();
  t.start();
  t.rollup = [...GREEN.slice(1), { name: "backend", conclusion: "FAILURE" }];
  assert.throws(() => t.run("ok"), /backend failed on PR #11/);
  t.rollup = GREEN;
  commit(t.root, { "fix.txt": "x\n" }, "Fix a");
  t.run("next");
  assert.deepEqual(t.checked, ["feat/a", "feat/a"]);
  assert.equal(t.prs.length, 1, "the same PR");
  assert.equal(git(t.origin, "rev-parse", "feat/a"), git(t.root, "rev-parse", "HEAD"));
});

test("what Windows blocked here must be green on GitHub, on this commit, up to the merge", () => {
  for (const job of ["backend", "database"]) {
    const t = setup({ rows: [["1", "feat/b", "Merge"]] });
    const green = t.rollup;
    const as = (conclusion) => green.map((c) => (c.name === job ? { ...c, conclusion } : c));
    t.notRun = ["pytest"];
    t.start();
    t.rollup = as("SKIPPED");
    assert.throws(() => t.run("ok"), /are not finished/, job + " was skipped");
    t.rollup = green.filter((c) => c.name !== job);
    assert.throws(() => t.run("next"), /are not finished/, job + " is not there");
    t.rollup = green;
    t.run("next");
    t.run("done");
    assert.match(t.last(), /type merge/);
    t.rollup = as("FAILURE"); // it ran again while the train waited
    assert.throws(() => t.run("merge"), new RegExp(job + " failed on PR"));
    assert.ok(!t.calls.some((c) => c.startsWith("gh pr merge")), "never merged");
    t.rollup = green;
    t.run("next");
    assert.match(t.last(), /type merge/, "asks again");
    t.run("merge");
    assert.ok(t.calls.some((c) => c.startsWith("gh pr merge")));
    assert.match(t.last(), /Windows blocked pytest here, GitHub ran it/);
  }
});

test("a conflict with main is undone and named", () => {
  const t = setup();
  git(t.root, "switch", "-q", "feat/a");
  commit(t.root, { "shared.txt": "from a\n" }, "Change shared");
  commit(t.main, { "shared.txt": "from main\n" }, "Change shared too");
  git(t.main, "push", "-q", "origin", "main");
  git(t.root, "switch", "-q", "okt/9");
  t.start();
  assert.throws(() => t.run("ok"), /does not merge into feat\/a\. Conflicts:\nshared\.txt/);
  assert.equal(git(t.root, "status", "--porcelain"), "");
});

test("when main moves after the checks, merge asks again on the new commit", () => {
  const t = setup();
  t.start();
  t.run("ok");
  t.run("done");
  commit(t.main, { "other.txt": "x\n" }, "Another PR");
  git(t.main, "push", "-q", "origin", "main");
  t.run("merge");
  assert.equal(t.prs[0].state, "OPEN");
  assert.equal(t.last(), "[okt/9, 1 of 3] Checks green on PR #11: type merge", "and the migration is not asked for twice");
  t.run("merge");
  assert.equal(t.prs[0].state, "MERGED");
});

test("start refuses what would merge the wrong thing", () => {
  const wait = setup({ rows: [["1", "feat/a", "**Wait**: not proven"], ["2", "feat/b", "Merge"]] });
  assert.throws(() => wait.run("start", "9"), /feat\/b builds on feat\/a, which has the advice Wait/);
  const order = setup({ rows: [["1", "feat/b", "Merge"], ["2", "feat/a", "Merge"]] });
  assert.throws(() => order.run("start", "9"), /feat\/b builds on feat\/a, but the table puts feat\/a later/);
  const gone = setup({ rows: [["1", "feat/typo", "Merge"]] });
  assert.throws(() => gone.run("start", "9"), /no such branch/);
  const t = setup();
  assert.throws(() => new Train({ root: t.main }).run(["start", "9"]), /This is the main folder/);
  fs.writeFileSync(path.join(t.root, "new.txt"), "x");
  assert.throws(() => t.run("start", "9"), /Not committed/);
});

test("the merge table of the template can be read, and a strange row is refused", () => {
  const template = fs.readFileSync(path.join(import.meta.dirname, "..", "skills", "okt", "template.md"), "utf8");
  assert.deepEqual(mergeTable(template).map((r) => r.advice), ["merge", "wait", "merge"]);
  assert.throws(() => mergeTable("| Order | Branch | Advice |\n| --- | --- | --- |\n| 1 | feat/a | Maybe |"), /cannot read/);
  assert.throws(() => mergeTable("# nothing"), /no merge table/);
});

test("green needs every job of checks.yml, passed", () => {
  const yml = fs.readFileSync(path.join(import.meta.dirname, "..", "..", ".github", "workflows", "checks.yml"), "utf8");
  const jobs = [...yml.slice(yml.search(/^jobs:/m)).matchAll(/^ {2}([\w-]+):\s*$/gm)].map((m) => m[1]);
  assert.deepEqual([...REQUIRED].sort(), jobs.sort());
  assert.equal(checksState(GREEN), "green");
  // The iPhone simulator did not start: nothing to wait for. When it did, the train waits for it.
  assert.equal(checksState([...GREEN, { name: "pages", conclusion: "SUCCESS" }]), "green");
  assert.equal(checksState([...GREEN, { name: "simulator", status: "QUEUED", conclusion: "" }]), "pending");
  assert.equal(checksState([]), "pending");
  assert.equal(checksState(GREEN.slice(1)), "pending");
  assert.equal(checksState([...GREEN, { context: "Vercel", state: "PENDING" }]), "pending");
  assert.deepEqual(checksState([...GREEN, { context: "Vercel", state: "FAILURE" }]), ["Vercel"]);
  assert.deepEqual(checksState([{ name: "backend", conclusion: "CANCELLED" }]), ["backend"]);
});

test("the user's minutes run from the first stop to the last answer", () => {
  const m = 60000;
  assert.deepEqual(totals({ stops: [{ at: 0, answered: 5 * m }, { at: 20 * m, answered: 22 * m }] }), { stops: 2, minutes: 22, waiting: 7 });
  assert.deepEqual(totals({ stops: [] }, 1), { stops: 1, minutes: 0, waiting: 0 });
  const twice = addLogRow(addLogRow("# Log\n", "| a |"), "| b |");
  assert.equal(twice.match(/## Ship runs/g).length, 1);
  assert.ok(twice.endsWith("| a |\n| b |\n"));
});

test("a proposal that breaks a PR rule is not ready", () => {
  const good = { title: "Add x", labels: ["type: fix", "area: agent"], milestone: "M", board: { priority: "P2 medium", size: "S", phase: "MVP" } };
  assert.deepEqual(problems(good, "{{checks}}", false), []);
  assert.deepEqual(problems({ ...good, board: undefined, closes: 7 }, "Closes #7\n{{checks}}", false), []);
  for (const [p, body, shots] of [[{ ...good, title: "feat: x" }, "{{checks}}"], [{ ...good, labels: ["area: agent"] }, "{{checks}}"], [{ ...good, milestone: "" }, "{{checks}}"], [{ ...good, board: {} }, "{{checks}}"],
    [{ ...good, closes: 7 }, "Closes #77 {{checks}}"], [good, "<!-- x --> {{checks}}"], [good, "tested"], [good, "{{checks}}", true]]) assert.equal(problems(p, body, shots ?? false).length, 1, body);
});

test("the clipboard gets the file as UTF-8", { skip: process.platform !== "win32" }, () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "clip-")), "m.sql");
  const text = "-- blåbær – «ø» 日本\nselect 'æ';\n";
  fs.writeFileSync(file, text);
  // Functions win over cmdlets, so the real clipboard stays as it is.
  const fake = (get) => `function Set-Clipboard { param($Value) $script:c = $Value }\nfunction Get-Clipboard { param([switch]$Raw) ${get} }\n`;
  const ps = (script) => execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", env: { ...process.env, SHIP_FILE: file }, stdio: ["ignore", "pipe", "pipe"] }).trim();
  const out = ps(`${fake("$script:c")}${CLIPBOARD}\n[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($script:c))`);
  assert.equal(Buffer.from(out, "base64").toString("utf8"), text);
  assert.throws(() => ps(`${fake("'other'")}${CLIPBOARD}`), /does not hold the file/);
});
