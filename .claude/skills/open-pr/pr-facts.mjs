// Facts for /open-pr and /ship about a branch: changed files, the labels the
// paths and branch name imply, the checks to run, migrations, and issue
// references in the commits. As JSON, from the repo (or a worktree):
//   node .claude/skills/open-pr/pr-facts.mjs
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const lines = (s) => s.split("\n").map((l) => l.trim()).filter(Boolean);

// The checked-out commit against `onto`. `branch` is the name to judge by: a /ship
// dry run works on a detached HEAD, which has none.
export function facts({ cwd = process.cwd(), branch: name = null, onto = "origin/main" } = {}) {
  const sh = (args) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1 << 28 }).trim();
  const root = sh(["rev-parse", "--show-toplevel"]);
  const main = path.dirname(sh(["rev-parse", "--path-format=absolute", "--git-common-dir"]));
  const branch = name ?? sh(["branch", "--show-current"]);
  const base = sh(["merge-base", onto, "HEAD"]);
  const files = lines(sh(["diff", "--name-only", `${base}...HEAD`]));
  const uncommitted = lines(sh(["status", "--porcelain"]));
  const commits = sh(["log", "--reverse", "--format=%h %s%n%b%n---", `${base}..HEAD`]);

  const TYPES = { feat: "feature", feature: "feature", fix: "fix", refactor: "refactor", docs: "docs", test: "test", chore: "chore", okt: "docs" };
  const prefix = branch.split("/")[0];
  const type = TYPES[prefix] ? `type: ${TYPES[prefix]}` : null;

  const AGENT_FILES = ["backend/agent.py", "backend/tools.py", "backend/chat.py", "backend/research.py", "backend/citations.py"];
  const areas = new Set();
  for (const f of files) {
    if (f.startsWith("backend/")) areas.add("area: backend");
    if (f.startsWith("backend/evals/")) areas.add("area: evals");
    if (AGENT_FILES.includes(f)) areas.add("area: agent");
    if (f.startsWith("frontend/")) areas.add("area: frontend");
    if (f.startsWith("supabase/")) areas.add("area: database");
    if (f.startsWith(".github/") || f.startsWith(".claude/")) areas.add("area: infra");
  }

  // Sports: only app code counts (backend, frontend, supabase), by path or by a
  // changed line, so docs and tooling that mention a sport don't add a label.
  const appFiles = files.filter((f) => /^(backend|frontend|supabase)\//.test(f));
  const appDiff = appFiles.length
    ? lines(sh(["diff", "-U0", `${base}...HEAD`, "--", ...appFiles]))
        .filter((l) => /^[+-](?![+-])/.test(l))
        .join("\n")
    : "";
  const CLIMB = /climb|boulder|\bgrades?\b|\bgyms?\b|\bflash/i;
  const RUN = /\brunning\b|\brun_|\bpace\b|\bkm\b|"run"|'run'/i;
  const sports = [];
  if (appFiles.some((f) => CLIMB.test(f)) || CLIMB.test(appDiff)) sports.push("sport: climbing");
  if (appFiles.some((f) => /running|pace/i.test(f)) || RUN.test(appDiff)) sports.push("sport: running");

  // The checks count uncommitted files too ("pr.mjs checks --uncommitted").
  const changed = [...files, ...uncommitted.map((l) => l.replace(/^\S+\s+/, "").replace(/^.* -> /, "").replaceAll('"', ""))];
  const backend = changed.some((f) => f.startsWith("backend/"));
  const frontend = changed.some((f) => f.startsWith("frontend/"));
  const pythonIn = (d) => path.join(d, "backend", ".venv", "Scripts", "python.exe");
  const python = [root, main].map(pythonIn).find((p) => fs.existsSync(p)) ?? null;

  const issueRefs = [...new Set([...commits.matchAll(/(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/gi)].map((m) => Number(m[1])))];
  const branchIssue = /(?:^|[/-])(\d+)(?:-|$)/.exec(branch.split("/").slice(1).join("/"))?.[1];

  return {
    branch,
    base,
    onMain: branch === "main",
    uncommitted,
    files,
    labels: { type, areas: [...areas], sports },
    checks: {
      backend: backend ? { cwd: path.join(root, "backend"), python } : null,
      frontend: frontend
        ? { cwd: path.join(root, "frontend"), nodeModules: fs.existsSync(path.join(root, "frontend", "node_modules")), mainNodeModules: path.join(main, "frontend", "node_modules") }
        : null,
      scripts: changed.some((f) => /^(\.claude|scripts|evals\/agent-team)\//.test(f)) ? { cwd: root } : null,
    },
    migrations: files.filter((f) => f.startsWith("supabase/migrations/")),
    closes: issueRefs,
    branchIssue: branchIssue ? Number(branchIssue) : null,
    commits,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) console.log(JSON.stringify(facts(), null, 2));
