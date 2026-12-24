#!/bin/sh
# Git's pre-push hook: a dream goes only to the private repo treningsagent-dreams.
# Install it once per clone, for every worktree: node scripts/agent-team/publish-dream.mjs --install-hook
# Arguments: the remote's name and address. Input: <local ref> <local sha> <remote ref> <remote sha>.
# It refuses the names dream/* and base/* (the merged dream), and every other name for a commit that a dream made and that is not on origin
# yet: its subject starts with "Dream <date>" (commitMessage in run-dream.mjs), also after a rename or a cherry-pick.
url=${2%/}
url=${url%.git}
case "$url" in
  */treningsagent-dreams | *\\treningsagent-dreams) exit 0 ;;
esac
stop() {
  echo "pre-push: refused. $1 holds a dream, and this remote is not the private repo treningsagent-dreams." >&2
  echo "A dream reaches the public repo only through: node scripts/agent-team/publish-dream.mjs" >&2
  exit 1
}
while read -r local_ref local_sha remote_ref remote_sha; do
  case "$local_sha" in *[!0]*) ;; *) continue ;; esac # a deleted branch sends nothing
  case "$local_ref $remote_ref" in *refs/heads/dream/* | *refs/heads/base/* | *refs/tags/dream*) stop "$remote_ref" ;; esac
  new=$(git log --format=%s "$local_sha" --not --remotes=origin) || stop "$remote_ref"
  if printf '%s\n' "$new" | grep -Eq '^Dream [0-9]{4}-[0-9]{2}-[0-9]{2}'; then stop "$remote_ref"; fi
done
exit 0
