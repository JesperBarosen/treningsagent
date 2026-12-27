// The merge train of /ship: takes the branches of an /okt session to main, one at a time.
//   node .claude/skills/ship/ship.mjs start [<n> | <okt file>] [--dry-run]
//   node .claude/skills/ship/ship.mjs propose            shows every PR, then stop 1
//   node .claude/skills/ship/ship.mjs ok | done | merge  the user's own word at a stop
//   node .claude/skills/ship/ship.mjs next               goes on after a fix
//   node .claude/skills/ship/ship.mjs note "<surprise>" | status | abort
// The state is in frontend/.qa/ship/ (gitignored), so a compaction or a closed terminal loses
// nothing. A failure stops the train at that branch; "next" starts there again, never past it.
import fs from "node:fs";
import path from "node:path";
import { exec as realExec, evidenceDir, openPr, originRepo, problems, readProposal, runChecks as realChecks, setDone, show } from "../open-pr/pr.mjs";
import { facts } from "../open-pr/pr-facts.mjs";
import { shotFiles, slug } from "../open-pr/pr-screenshots.mjs";

// The jobs in .github/workflows/checks.yml (a test compares them). A PR is green only when all
// of them ran and passed: right after a push GitHub lists none, and "none failed" is not green.
export const REQUIRED = ["backend", "frontend", "agent-team", "database"];
const WAIT_MINUTES = 30;
const POLL_SECONDS = 15;
const LOG = "docs/sessions/log.md";
const LOG_HEAD = `## Ship runs

One line per \`/ship\` run, written on its last branch, so the minutes run to the last PR. "Waiting" is the part in which the train stood still for me.

| Date | Session | Branches | Stops | Minutes, first to last stop | Of which waiting | Surprises |
| --- | --- | --- | --- | --- | --- | --- |`;

export class Stopped extends Error {}

// The first table with the columns Order, Branch and Advice: [{ order, branch, advice }].
export function mergeTable(text) {
  const clean = (c) => c.replace(/[*`]/g, "").trim();
  const lines = text.split(/\r?\n/);
  const cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map(clean);
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim().startsWith("|")) continue;
    const head = cells(lines[i]).map((c) => c.toLowerCase());
    const [o, b, a] = ["order", "branch", "advice"].map((k) => head.indexOf(k));
    if (o < 0 || b < 0 || a < 0) continue;
    const rows = [];
    for (let j = i + 2; j < lines.length && lines[j].trim().startsWith("|"); j++) {
      const c = cells(lines[j]);
      const advice = /^(merged|merge|wait)\b/i.exec(c[a] ?? "")?.[1].toLowerCase();
      if (!advice || !/^\d+$/.test(c[o]) || !c[b]) throw new Stopped(`The merge table has a row I cannot read: ${lines[j].trim()}\nOrder is a number, Advice starts with Merge, Wait or Merged.`);
      rows.push({ order: Number(c[o]), branch: c[b], advice });
    }
    return rows.sort((x, y) => x.order - y.order);
  }
  throw new Stopped("The okt file has no merge table (columns Order, Branch, Advice). See .claude/skills/okt/template.md.");
}

// "green", "pending" or the names of the failed checks, from gh's statusCheckRollup.
export function checksState(rollup) {
  const failed = [];
  const passed = new Set();
  let pending = false;
  for (const c of rollup) {
    const name = c.name ?? c.context;
    const result = c.conclusion || c.state || "";
    if (["SUCCESS", "NEUTRAL", "SKIPPED"].includes(result)) {
      if (result === "SUCCESS") passed.add(name);
    } else if (!result || ["PENDING", "EXPECTED"].includes(result)) pending = true;
    else failed.push(name);
  }
  if (failed.length) return failed;
  return !pending && REQUIRED.every((n) => passed.has(n)) ? "green" : "pending";
}

export function addLogRow(text, row) {
  const body = text.trimEnd();
  return `${body.includes("## Ship runs") ? body : `${body}\n\n${LOG_HEAD}`}\n${row}\n`;
}

const minutes = (ms) => Math.round(ms / 60000);

// The user's time so far. `extra` counts stops that are certain to come.
export function totals(state, extra = 0) {
  const s = state.stops;
  const last = s.length ? (s.at(-1).answered ?? s.at(-1).at) : 0;
  return {
    stops: s.length + extra,
    minutes: s.length ? minutes(last - s[0].at) : 0,
    waiting: minutes(s.reduce((sum, x) => sum + ((x.answered ?? x.at) - x.at), 0)),
  };
}

// UTF-8 in, checked by reading it back: PowerShell 5.1 reads a file as ANSI unless told, and
// a broken letter in a migration would reach production.
export const CLIPBOARD = `$t = [IO.File]::ReadAllText($env:SHIP_FILE, [Text.Encoding]::UTF8)
Set-Clipboard -Value $t
$n = { param($s) ($s -replace "\`r\`n", "\`n").TrimEnd() }
if ((& $n (Get-Clipboard -Raw)) -cne (& $n $t)) { [Console]::Error.WriteLine("the clipboard does not hold the file"); exit 1 }`;

export class Train {
  constructor({ root, exec = realExec, checks = realChecks, say = console.log, now = Date.now, sleep = (s) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, s * 1000) }) {
    Object.assign(this, { root, exec, checks, say, now, sleep });
    this.dir = path.join(root, "frontend", ".qa", "ship");
    this.file = path.join(this.dir, "state.json");
    this.state = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, "utf8")) : null;
  }

  git(...args) { return this.exec("git", args, { cwd: this.root }); }
  gh(...args) { return this.exec("gh", args, { cwd: this.root }); }
  ok(...args) { try { this.git(...args); return true; } catch { return false; } }
  save() { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(this.file, JSON.stringify(this.state, null, 2)); }
  get dry() { return this.state.dry; }
  get current() { return this.state.branches.find((b) => b.phase !== "merged"); }

  // Everything that changes something outside this worktree goes through here.
  act(cmd, args, opts = {}) {
    if (this.dry) return this.say(`  would run: ${cmd} ${show(args)}`), "";
    return this.exec(cmd, args, { cwd: this.root, ...opts });
  }

  fail(message, short) {
    this.state.surprises.push(short);
    this.save();
    throw new Stopped(`STOPPED: ${message}`);
  }

  tag(b) { return `[okt/${this.state.session}, ${this.state.branches.indexOf(b) + 1} of ${this.state.branches.length}]`; }

  stop(kind, line) {
    const open = this.state.stops.at(-1);
    if (!open || open.answered || open.kind !== kind) this.state.stops.push({ kind, at: this.now() });
    this.save();
    this.say(line);
    if (this.dry) { this.say(`  (dry run: goes on as if you typed "${kind}")`); this.answer(kind); return false; }
    return true;
  }

  answer(kind) {
    const s = this.state.stops.at(-1);
    if (!s || s.answered || s.kind !== kind) throw new Stopped(`The train does not wait for "${kind}"${s && !s.answered ? `: it waits for "${s.kind}"` : ""}.`);
    s.answered = this.now();
    this.save();
  }

  // --- start ---------------------------------------------------------------------------------

  readOkt(arg) {
    if (arg && !/^\d+$/.test(arg)) return { session: /(\d+)/.exec(path.basename(arg))?.[1] ?? "?", text: fs.readFileSync(path.resolve(this.root, arg), "utf8") };
    const open = this.git("branch", "--no-merged", "origin/main", "--format=%(refname:short)", "--list", "okt/*").split("\n").map((b) => Number(/^okt\/(\d+)$/.exec(b.trim())?.[1])).filter(Boolean);
    const n = arg ? Number(arg) : Math.max(...open);
    if (!Number.isFinite(n)) throw new Stopped("No okt/<n> branch waits for a merge. Name the session: /ship <n>.");
    const file = `docs/sessions/okt-${n}.md`;
    for (const ref of [`okt/${n}`, "origin/main"]) if (this.ok("cat-file", "-e", `${ref}:${file}`)) return { session: String(n), text: this.git("show", `${ref}:${file}`) };
    throw new Stopped(`${file} is not on okt/${n} or on origin/main.`);
  }

  start(arg, dry) {
    if (this.state) throw new Stopped(`A train of okt/${this.state.session} is not finished. Go on with "next", or drop it with "abort".`);
    const main = path.dirname(this.git("rev-parse", "--path-format=absolute", "--git-common-dir"));
    if (path.resolve(main) === path.resolve(this.root)) throw new Stopped("This is the main folder. /ship switches branches, so start it in the session window (the worktree of the session).");
    this.ignoreEvidence();
    const dirty = this.git("status", "--porcelain");
    if (dirty) throw new Stopped(`Not committed in this worktree:\n${dirty}`);
    this.git("fetch", "-q", "origin");
    const { session, text } = this.readOkt(arg);
    const table = mergeTable(text);
    const elsewhere = this.git("worktree", "list", "--porcelain").split("\n\n").filter((w) => path.resolve(/^worktree (.*)$/m.exec(w)?.[1] ?? "") !== path.resolve(this.root)).map((w) => /^branch refs\/heads\/(.*)$/m.exec(w)?.[1]);
    const merged = (b) => this.ok("merge-base", "--is-ancestor", b, "origin/main");
    const train = [];
    const wait = [];
    for (const r of table) {
      if (r.advice === "merged") continue;
      if (r.branch === "main") throw new Stopped("main is in the merge table.");
      if (!this.ok("rev-parse", "--verify", "-q", `refs/heads/${r.branch}`)) throw new Stopped(`${r.branch} is in the merge table, but this repo has no such branch. Mark it as Merged, or correct the name.`);
      if (merged(r.branch)) { this.say(`${r.branch}: already on main, left out`); continue; }
      if (r.advice === "wait") { wait.push(r.branch); continue; }
      if (elsewhere.includes(r.branch)) throw new Stopped(`${r.branch} is checked out in another worktree. Close that one first.`);
      train.push(r.branch);
    }
    if (!train.length) throw new Stopped("Nothing to ship: no branch with the advice Merge is open.");
    // Git would bring the other branch along without a word.
    train.forEach((b, i) => {
      for (const w of wait) if (this.ok("merge-base", "--is-ancestor", w, b)) throw new Stopped(`${b} builds on ${w}, which has the advice Wait. Merging ${b} would merge ${w} too.`);
      for (const later of train.slice(i + 1)) if (this.ok("merge-base", "--is-ancestor", later, b)) throw new Stopped(`${b} builds on ${later}, but the table puts ${later} later.`);
    });
    this.state = { session, dry, repo: originRepo(this.root, this.exec), mainFolder: main, home: this.git("branch", "--show-current") || this.git("rev-parse", "HEAD"), approved: false,
      branches: train.map((branch) => ({ branch, phase: "pending", ran: [] })), stops: [], surprises: [] };
    this.save();
    this.say(`${dry ? "DRY RUN. " : ""}Train of okt/${session}: ${train.join(" -> ")}`);
    if (wait.length) this.say(`Not in the train (advice Wait): ${wait.join(", ")}`);
    this.say(`Next, Claude: write a proposal for each branch (proposal.md) in ${this.dir}, as <branch>.json and <branch>.md with - for / (feat-x.json), then run "propose".`);
  }

  // An older branch does not have .qa/ in its .gitignore yet.
  ignoreEvidence() {
    const file = path.resolve(this.root, this.git("rev-parse", "--git-path", "info/exclude"));
    const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    if (!/^\.qa\/$/m.test(text)) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${text.replace(/\n*$/, "\n")}.qa/\n`); }
  }

  // --- the proposals -------------------------------------------------------------------------

  proposal(branch) {
    const file = path.join(this.dir, `${slug(branch)}.json`);
    if (fs.existsSync(file)) return readProposal(file);
    if (!this.dry) return null;
    return { title: `<title for ${branch}>`, labels: ["type: <type>", "area: <area>"], milestone: "<milestone>", board: { priority: "P2 medium", size: "S", phase: "MVP" }, body: "{{checks}}" };
  }

  propose() {
    const wrong = [];
    for (const { branch } of this.state.branches) {
      const p = this.proposal(branch);
      const shots = shotFiles(this.root, branch);
      if (!p) { wrong.push(`${branch}: no proposal file`); continue; }
      wrong.push(...problems(p, p.body, shots.files.length > 0).map((x) => `${branch}: ${x}`));
      this.say(`\n${branch}\n  Title: ${p.title}\n  Labels: ${(p.labels ?? []).join(", ")}\n  Milestone: ${p.milestone}\n  Board: ${p.closes ? `issue #${p.closes} to In review` : `the PR, In review, ${Object.values(p.board ?? {}).join(", ")}`}`);
      this.say(`  Screenshots (public after your ok): ${p.body.includes("{{screenshots}}") ? shots.files.map((f) => path.join(shots.dir, f)).join("\n    ") : `none${p.noScreenshots ? `: ${p.noScreenshots}` : ""}`}`);
      this.say(`  Text: ${path.join(this.dir, `${slug(branch)}.md`)}`);
    }
    if (wrong.length) throw new Stopped(`The proposals are not ready:\n  ${wrong.join("\n  ")}`);
    if (this.stop("ok", `\n[okt/${this.state.session}] These ${this.state.branches.length} PRs are ready to open: type ok`)) return;
    this.state.approved = true;
    this.save();
    this.next();
  }

  // --- the train -----------------------------------------------------------------------------

  next() {
    if (!this.state.approved) throw new Stopped('The user has not said ok to the proposals yet. Run "propose".');
    const waits = this.state.stops.at(-1);
    if (waits && !waits.answered) {
      // A fix can come while the train waits: then the green result is old.
      const b = this.current;
      if (this.git("rev-parse", b.branch) !== b.head) { waits.answered = this.now(); b.phase = "pending"; this.save(); }
      else throw new Stopped(`The train waits for the user's "${waits.kind}".`);
    }
    for (;;) {
      const b = this.current;
      if (!b) return this.finish();
      if (b.phase === "opened" && !this.dry && this.git("rev-parse", b.branch) !== b.head) b.phase = "pending";
      if (b.phase === "pending" && !this.open(b)) return;
      if (b.phase === "opened") this.waitForChecks(b);
      if (b.phase === "green" && !this.stops(b)) return;
      if (b.phase === "merging") this.merge(b);
    }
  }

  // Merge main in, check, push, open the PR. False: Claude has something to write first.
  open(b) {
    this.say(`\n${this.tag(b)} ${b.branch}`);
    const dirty = this.git("status", "--porcelain");
    if (dirty) this.fail(`not committed:\n${dirty}`, `${b.branch}: uncommitted files`);
    if (!this.dry) this.git("fetch", "-q", "origin");
    // A dry run works on a detached HEAD, on top of the branches it "merged" before: no
    // branch moves, and conflicts between the branches show up.
    const base = this.state.dryMain ?? "origin/main";
    this.git("switch", "-q", ...(this.dry ? ["--detach"] : []), b.branch);
    try {
      this.git("merge", "-q", "--no-edit", ...(this.dry ? ["-m", "dry run"] : ["-m", `Merge main into ${b.branch}`]), base);
    } catch (e) {
      const files = this.git("diff", "--name-only", "--diff-filter=U");
      if (files) this.git("merge", "--abort");
      this.fail(files ? `main does not merge into ${b.branch}. Conflicts:\n${files}\nThe merge is undone.` : e.message, `${b.branch}: ${files ? "merge conflict" : "merge failed"}`);
    }
    this.say(`  merged ${base === "origin/main" ? "main" : "the branches before it"} in`);
    const last = b === this.state.branches.at(-1);
    if (/^okt\//.test(b.branch) && !b.results) {
      const prs = this.state.branches.filter((x) => x.pr).map((x) => `${x.branch} = #${x.pr.number}`).join(", ");
      b.results = true;
      this.save();
      this.say(`  ${this.dry ? "Claude would now" : "Claude, now:"} put the PR numbers in docs/results.md (${prs || "none"}), correct its merge and migration lines, commit, then run "next"`);
      if (!this.dry) return false;
    }
    const f = facts({ cwd: this.root, branch: b.branch, onto: base });
    b.migrations = f.migrations.filter((m) => fs.existsSync(path.join(this.root, m)));
    if (last) this.log(b);
    this.save();
    const r = this.checks(f, evidenceDir(this.root, b.branch), (l) => this.say(`  ${l}`));
    if (!r.ok) this.fail(`${r.failed} failed on ${b.branch}:\n${r.output}`, `${b.branch}: ${r.failed} failed`);
    for (const c of r.notRun ?? []) this.state.surprises.push(b.branch + ": Windows blocked " + c + " here, GitHub ran it");
    if (this.dry) this.state.dryMain = this.git("rev-parse", "HEAD");
    b.pr = openPr({ root: this.root, repo: this.state.repo, branch: b.branch, proposal: this.proposal(b.branch), checksText: r.text, dry: this.dry, run: this.exec, say: this.say });
    b.head = this.git("rev-parse", "HEAD");
    b.phase = "opened";
    this.save();
    this.say(`  PR #${b.pr.number} ${b.pr.url}`);
    return true;
  }

  // On the last branch, because nothing may be committed on main afterwards.
  log(b) {
    const t = totals(this.state, b.migrations.filter((m) => !b.ran.includes(this.version(m))).length + 1);
    const day = new Date(this.now()).toLocaleDateString("sv-SE");
    const cell = (s) => s.replace(/\|/g, "/").replace(/\s+/g, " ");
    const row = `| ${day} | ${this.state.session} | ${this.state.branches.length} | ${t.stops} | ${t.minutes} | ${t.waiting} | ${this.state.surprises.map(cell).join("; ") || "none"} |`;
    if (this.dry) return this.say(`  would commit to ${LOG}: ${row}`);
    const file = path.join(this.root, LOG);
    const text = fs.readFileSync(file, "utf8");
    // The second time (after a failure on this branch) the row is written again, not added.
    fs.writeFileSync(file, b.row && text.includes(b.row) ? text.replace(b.row, () => row) : addLogRow(text, row));
    b.row = row;
    if (!this.git("status", "--porcelain", "--", LOG)) return;
    this.git("add", LOG);
    this.git("commit", "-q", "-m", `Log the /ship run of session ${this.state.session}`);
  }

  // The migration as it is now: one that is changed after it ran must be asked for again.
  version(m) { return `${m}@${this.git("rev-parse", `HEAD:${m}`)}`; }

  // The PR on GitHub, and what its jobs say about the exact commit that the train pushed (checksState).
  onGitHub(b) {
    const v = JSON.parse(this.gh("pr", "view", String(b.pr.number), "-R", this.state.repo, "--json", "headRefOid,mergeable,state,statusCheckRollup"));
    // Right after a push the answer can still be about the commit before.
    return { ...v, jobs: v.headRefOid === b.head ? checksState(v.statusCheckRollup ?? []) : "pending" };
  }

  waitForChecks(b) {
    if (this.dry) { this.say(`  would wait for: ${REQUIRED.join(", ")} and every other check on PR #<n>`); b.phase = "green"; return this.save(); }
    this.say("  waiting for the checks on GitHub");
    const end = this.now() + WAIT_MINUTES * 60000;
    for (;;) {
      const v = this.onGitHub(b);
      if (v.state !== "OPEN") this.fail(`PR #${b.pr.number} is ${v.state}.`, `${b.branch}: PR ${v.state.toLowerCase()} by hand`);
      if (v.mergeable === "CONFLICTING") this.fail(`GitHub says that PR #${b.pr.number} has conflicts.`, `${b.branch}: conflict on GitHub`);
      const s = v.jobs;
      if (Array.isArray(s)) this.fail(`${s.join(", ")} failed on PR #${b.pr.number}. See: gh pr checks ${b.pr.number}`, `${b.branch}: ${s.join(", ")} failed on GitHub`);
      if (s === "green") { b.phase = "green"; return this.save(); }
      if (this.now() > end) this.fail(`the checks on PR #${b.pr.number} are not finished after ${WAIT_MINUTES} minutes. "next" waits again.`, `${b.branch}: slow checks`);
      this.sleep(POLL_SECONDS);
    }
  }

  // The things that cannot be undone. The checks come first: the database job has then run
  // every migration on an empty database. False: the train waits for the user.
  stops(b) {
    for (const m of b.migrations) {
      const version = this.version(m);
      if (b.ran.includes(version)) continue;
      if (this.dry) this.say(`  would run: Set-Clipboard, with ${m} read as UTF-8`);
      else {
        process.env.SHIP_FILE = path.join(this.root, m);
        this.exec("powershell", ["-NoProfile", "-NonInteractive", "-Command", CLIPBOARD]);
      }
      b.asked = version;
      if (this.stop("done", `${this.tag(b)} Migration ${m} is on your clipboard: run it in Supabase SQL Editor, then type done`)) return false;
      b.ran.push(version);
    }
    if (this.stop("merge", `${this.tag(b)} Checks green on PR #${b.pr.number}: type merge`)) return false;
    b.phase = "merging";
    this.save();
    return true;
  }

  ranMigration() { const b = this.current; b.ran.push(b.asked); this.save(); }

  mergeWord() {
    const b = this.current;
    this.git("fetch", "-q", "origin");
    if (this.git("rev-parse", b.branch) !== b.head || !this.ok("merge-base", "--is-ancestor", "origin/main", b.head)) {
      this.say("  main or the branch changed after the checks: once more, then I ask again");
      this.state.surprises.push(`${b.branch}: main moved before the merge`);
      b.phase = "pending";
    } else b.phase = "merging";
    this.save();
  }

  merge(b) {
    const n = String(b.pr.number);
    const at = ["-R", this.state.repo];
    const merged = () => JSON.parse(this.gh("pr", "view", n, ...at, "--json", "state")).state === "MERGED";
    // Every merge passes here: a job can run again while the train waits for the word. "opened" waits for green and asks again.
    if (!this.dry && !merged() && this.onGitHub(b).jobs !== "green") {
      this.say("  a job on GitHub is not green any more: I look again, then I ask again");
      this.state.surprises.push(b.branch + ": a job changed before the merge");
      b.phase = "opened";
      return this.save();
    }
    // -R also keeps gh away from the local branches: it would try to check out main here, which
    // the main folder has. --match-head-commit: only the commit that was green can be merged.
    if (this.dry || !merged()) this.act("gh", ["pr", "merge", n, ...at, "--merge", "--delete-branch", "--match-head-commit", this.dry ? "<green commit>" : b.head]);
    if (!this.dry && !merged()) this.fail(`PR #${n} is not merged.`, `${b.branch}: merge failed`);
    b.phase = "merged";
    this.save();
    try {
      this.act("node", setDone(this.state.repo, this.proposal(b.branch), b.pr));
    } catch (e) {
      this.say(`  the board is not updated: ${e.message}`); // merged is merged: no reason to stop
      this.state.surprises.push(`${b.branch}: board not updated`);
    }
    this.say(`  ${this.dry ? "would be merged" : "merged"}: PR #${n}`);
  }

  finish() {
    const s = this.state;
    const soft = (what, fn) => { try { fn(); } catch (e) { this.say(`  not done: ${what}: ${e.message}`); } };
    this.say(`\nAll branches ${this.dry ? "would be" : "are"} merged.`);
    if (!s.nightly) {
      soft("start Nightly evals", () => { this.act("gh", ["workflow", "run", "nightly-evals.yml", "-R", s.repo, "--ref", "main"]); if (!this.dry) this.say("  Nightly evals: started once"); });
      s.nightly = true;
      this.save();
    }
    soft("main folder", () => {
      this.act("git", ["-C", s.mainFolder, "switch", "main"]);
      this.act("git", ["-C", s.mainFolder, "pull", "--ff-only", "origin", "main"]);
      if (!this.dry) this.say("  main folder: on main, up to date");
    });
    if (!this.dry) {
      soft("local branches", () => {
        this.git("fetch", "-q", "--prune", "origin");
        this.git("switch", "-q", "--detach", "origin/main");
        for (const { branch } of s.branches) this.git("branch", "-d", branch); // -d refuses an unmerged one
      });
      this.say(`  this worktree can go when you close this window: git worktree remove ${this.root}`);
    }
    const t = totals(s);
    this.say(`Your time: ${t.minutes} minutes from the first to the last stop, ${t.waiting} of them waiting for you, ${t.stops} stops. Surprises: ${s.surprises.join("; ") || "none"}`);
    this.close();
  }

  // A dry run ends where it began, with no trace, also when it stopped on an error.
  close() {
    if (this.dry) {
      const { home } = this.state;
      this.git("switch", "-q", ...(this.ok("rev-parse", "--verify", "-q", `refs/heads/${home}`) ? [] : ["--detach"]), home);
      fs.rmSync(this.file, { force: true });
    } else fs.renameSync(this.file, path.join(this.dir, `finished-okt-${this.state.session}-${this.now()}.json`));
    this.state = null;
  }

  status() {
    const s = this.state;
    this.say(`${s.dry ? "DRY RUN. " : ""}Train of okt/${s.session}`);
    for (const b of s.branches) this.say(`  ${b.branch}: ${b.phase}${b.pr ? ` (PR #${b.pr.number})` : ""}`);
    const last = s.stops.at(-1);
    this.say(last && !last.answered ? `Waits for the user: ${last.kind}` : `Next command: ${s.approved ? "next" : "propose"}`);
  }

  run(argv) {
    try {
      return this.command(argv);
    } catch (e) {
      if (this.state?.dry && this.state.approved) this.close();
      throw e;
    }
  }

  command([command, ...rest]) {
    const args = rest.filter((a) => a !== "--dry-run");
    if (command === "start") return this.start(args[0], rest.includes("--dry-run"));
    if (!["propose", "ok", "done", "merge", "next", "note", "status", "abort"].includes(command)) throw new Stopped("Usage: ship.mjs start [<n> | <okt file>] [--dry-run] | propose | ok | done | merge | next | note <text> | status | abort");
    if (!this.state) throw new Stopped('No train runs here. Begin with "start".');
    if (command === "propose") return this.propose();
    if (command === "status") return this.status();
    if (command === "abort") { this.say("The train is dropped. PRs that are open stay open."); return this.close(); }
    if (command === "note") { if (!args[0]) throw new Stopped("note needs a text."); this.state.surprises.push(args.join(" ")); return this.save(); }
    if (command !== "next") this.answer(command);
    if (command === "ok") { this.state.approved = true; this.save(); }
    if (command === "done") this.ranMigration();
    if (command === "merge") this.mergeWord();
    return this.next();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  try {
    new Train({ root: path.resolve(realExec("git", ["rev-parse", "--show-toplevel"])) }).run(process.argv.slice(2));
  } catch (e) {
    console.log(e instanceof Stopped ? e.message : `STOPPED: ${e.message}`);
    process.exit(1);
  }
}
