// Where a dream branch may go: the private repo, and nowhere else. The public repo gets a dream only as
// memory/<date>, through publish-dream.mjs. Used by the PR step, the publish script, the guard hook and
// open-pr. The git hook (pre-push.sh) holds the same rule for every shell.
import { git } from "./lib.mjs";

export const PRIVATE_REMOTE = "dreams";
export const PRIVATE_NAME = "treningsagent-dreams";

// { host, owner, name } of a remote's address (https, ssh, scp form or a local folder), or null.
function parts(url) {
  const m = /^(.*?)([^/\\:]*)[/\\]([^/\\:]+?)(?:\.git)?[/\\]*$/.exec(String(url ?? "").trim());
  return m && { host: m[1].replace(/^\w+:\/\//, "").replace(/^[^@/]*@/, "").replace(/[:/]+$/, "").toLowerCase(), owner: m[2], name: m[3] };
}
export const isPrivateUrl = (url) => parts(url)?.name === PRIVATE_NAME;

// Why this remote is not a safe place for a dream, or null. `url`: the push address, `origin`: the public one.
export function privateRemoteProblem(url, origin) {
  if (!url) return `there is no remote named ${PRIVATE_REMOTE}`;
  if (!isPrivateUrl(url)) return `the remote ${PRIVATE_REMOTE} does not point to ${PRIVATE_NAME}`;
  const [a, b] = [parts(url), parts(origin)];
  if (b?.name === PRIVATE_NAME) return "origin points to the private repo, so the public one is unknown";
  if (b && /github\.com$/.test(b.host) && (a.host !== b.host || a.owner.toLowerCase() !== b.owner.toLowerCase())) return `the remote ${PRIVATE_REMOTE} belongs to another account than origin`;
  return null;
}
export const slugOf = (url) => `${parts(url).owner}/${parts(url).name}`;

// Is a commit of a dream branch in `rev`, and not on origin yet? Then a push of `rev` under any name
// would publish the dream. false also when `rev` is no commit here (then git has nothing to push).
export function holdsDream(dir, rev) {
  const list = (...a) => (git(dir, ["rev-list", ...a, "--not", "--remotes=origin"]) ?? "").split("\n").filter(Boolean);
  const refs = (git(dir, ["for-each-ref", "--format=%(refname)", "refs/heads/dream", `refs/remotes/${PRIVATE_REMOTE}`]) ?? "").split("\n").filter(Boolean);
  if (!refs.length) return false;
  const dream = new Set(list(...refs));
  return list(rev).some((c) => dream.has(c));
}
