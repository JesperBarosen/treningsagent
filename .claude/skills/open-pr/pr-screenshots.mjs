// Puts qa's screenshots where a PR can show them: the orphan branch
// pr-screenshots, one folder per feature branch. Run from the feature worktree:
//   node .claude/skills/open-pr/pr-screenshots.mjs          lists the files, changes nothing
//   node .claude/skills/open-pr/pr-screenshots.mjs --push   commits and pushes them, prints the table
// The screenshots are public once pushed. They come from frontend/.qa/<branch>/shots/,
// which qa fills from mocked data. No checkout and no worktree: git plumbing on a
// temporary index.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const BRANCH = "pr-screenshots";

function git(args, { dir, env, allowFail = false } = {}) {
  try {
    return execFileSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], timeout: 60000 }).trim();
  } catch (e) {
    if (allowFail) return null;
    throw new Error(`git ${args.join(" ")}: ${String(e.stderr || e.message).trim()}`);
  }
}

export const slug = (branch) => branch.replace(/\//g, "-");

// "https://github.com/o/r.git" or "git@github.com:o/r.git" to "o/r".
export function repoName(url) {
  const m = /github\.com[:/]([^/]+\/[^/]+?)(\.git)?\/?$/.exec(url);
  return m ? m[1] : null;
}

// Rows by screen, columns by width: files are <screen>-<width>.png (e2e/qa/harness.ts).
export function table(files, base) {
  const rows = new Map();
  const widths = new Set();
  for (const f of files) {
    const m = /^(.*)-(\d+)\.png$/.exec(f);
    const [screen, width] = m ? [m[1], Number(m[2])] : [f.replace(/\.png$/, ""), 0];
    widths.add(width);
    if (!rows.has(screen)) rows.set(screen, new Map());
    rows.get(screen).set(width, f);
  }
  const cols = [...widths].sort((a, b) => a - b);
  const cell = (f) => {
    if (!f) return "";
    const url = `${base}/${encodeURIComponent(f)}`;
    return `<a href="${url}"><img src="${url}" alt="${f}" width="260"></a>`;
  };
  return [
    `| Screen | ${cols.map((w) => (w ? `${w} px` : "Image")).join(" | ")} |`,
    `| --- |${cols.map(() => " --- |").join("")}`,
    ...[...rows].sort().map(([screen, by]) => `| ${screen} | ${cols.map((w) => cell(by.get(w))).join(" | ")} |`),
  ].join("\n");
}

export function shotFiles(root, branch) {
  const dir = path.join(root, "frontend", ".qa", slug(branch), "shots");
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".png")).sort() : [];
  return { dir, files };
}

// Commits the folder on top of origin/pr-screenshots (or as its first commit) and
// pushes. The folder is replaced, the other folders stay. Returns the commit.
export function push(root, branch, { dir, files }) {
  const at = { dir: root };
  git(["fetch", "-q", "origin", BRANCH], { ...at, allowFail: true });
  const remote = git(["ls-remote", "--heads", "origin", BRANCH], at);
  const parent = remote ? remote.split(/\s+/)[0] : null;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pr-shots-"));
  const env = { GIT_INDEX_FILE: path.join(tmp, "index") };
  const plumb = { dir: root, env };
  try {
    if (parent) {
      git(["read-tree", parent], plumb);
      git(["rm", "-r", "-q", "--cached", "--ignore-unmatch", "--", `${slug(branch)}/`], plumb);
    }
    for (const f of files) {
      const blob = git(["hash-object", "-w", "--no-filters", path.join(dir, f)], at);
      git(["update-index", "--add", "--cacheinfo", `100644,${blob},${slug(branch)}/${f}`], plumb);
    }
    const tree = git(["write-tree"], plumb);
    if (parent && tree === git(["rev-parse", `${parent}^{tree}`], at)) return parent;
    const commit = git(["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", `Add screenshots for ${branch}`], at);
    git(["push", "-q", "origin", `${commit}:refs/heads/${BRANCH}`], at);
    return commit;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function main(argv) {
  const root = git(["rev-parse", "--show-toplevel"]);
  const branch = git(["branch", "--show-current"], { dir: root });
  const shots = shotFiles(root, branch);
  if (!shots.files.length) return console.log(`No screenshots in ${shots.dir}. Run the qa agent first.`);
  const repo = repoName(git(["remote", "get-url", "origin"], { dir: root }));
  if (!repo) throw new Error("origin is not a GitHub repository");
  if (!argv.includes("--push")) {
    console.log(`${shots.files.length} screenshots in ${shots.dir}:`);
    for (const f of shots.files) console.log(`  ${f}`);
    return console.log(`\nNothing is pushed. With --push they go public to ${repo}, branch ${BRANCH}, folder ${slug(branch)}/.`);
  }
  const commit = push(root, branch, shots);
  // The commit, not the branch name, so a later push cannot change an old PR.
  console.log(table(shots.files, `https://raw.githubusercontent.com/${repo}/${commit}/${slug(branch)}`));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) main(process.argv.slice(2));
