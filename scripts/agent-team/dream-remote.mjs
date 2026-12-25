// Where a dream branch may go: the private repo, and nowhere else. The public repo gets a dream only as
// memory/<date>, through publish-dream.mjs. Used by the PR step, the publish script, the guard hook and
// open-pr. The git hook (pre-push.sh) holds the same rule for every shell.
import { git } from "./lib.mjs";

export const PRIVATE_REMOTE = "dreams";
export const PRIVATE_NAME = "treningsagent-dreams";

// { host, owner, name } of a remote's address (https, ssh, scp form or a local folder), or null.
// A list of addresses is null too: a push goes to all of them.
function parts(url) {
  if (/[\r\n]/.test(String(url ?? "").trim())) return null;
  const m = /^(.*?)([^/\\:]*)[/\\]([^/\\:]+?)(?:\.git)?[/\\]*$/.exec(String(url ?? "").trim());
  return m && { host: m[1].replace(/^\w+:\/\//, "").replace(/^[^@/]*@/, "").replace(/[:/]+$/, "").toLowerCase(), owner: m[2], name: m[3] };
}
export const isPrivateUrl = (url) => parts(url)?.name === PRIVATE_NAME;

// Why this remote is not a safe place for a dream, or null. `url`: the push address, `origin`: the public one.
export function privateRemoteProblem(url, origin) {
  if (!url) return `there is no remote named ${PRIVATE_REMOTE}`;
  if (/[\r\n]/.test(String(url).trim())) return `the remote ${PRIVATE_REMOTE} pushes to more than one address`;
  if (!isPrivateUrl(url)) return `the remote ${PRIVATE_REMOTE} does not point to ${PRIVATE_NAME}`;
  const [a, b] = [parts(url), parts(origin)];
  if (b?.name === PRIVATE_NAME) return "origin points to the private repo, so the public one is unknown";
  if (b && /github\.com$/.test(b.host) && (a.host !== b.host || a.owner.toLowerCase() !== b.owner.toLowerCase())) return `the remote ${PRIVATE_REMOTE} belongs to another account than origin`;
  return null;
}
export const slugOf = (url) => `${parts(url).owner}/${parts(url).name}`;

// Does `rev` hold a dream's commit that is not on origin yet? Then a push of `rev` under any name would
// publish the dream. The commit is known by its subject (commitMessage in run-dream.mjs), so a renamed branch
// and a cherry-pick are found too, and the branch that a dream started from is not taken for a dream.
// false also when `rev` is no commit here (then git has nothing to push).
export const DREAM_SUBJECT = /^Dream \d{4}-\d{2}-\d{2}(?!\d)/m;
export const holdsDream = (dir, rev) => DREAM_SUBJECT.test(git(dir, ["log", "--format=%s", "--not", "--remotes=origin", "--not", "--end-of-options", rev]) ?? "");
