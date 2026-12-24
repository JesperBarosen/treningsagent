#!/bin/sh
# Git's pre-push hook: a dream goes only to the private repo treningsagent-dreams.
# Install it once per clone, for every worktree: node scripts/agent-team/publish-dream.mjs --install-hook
# Arguments: the remote's name and address. Input: <local ref> <local sha> <remote ref> <remote sha>.
# It refuses the name dream/*, and every other name for a commit that is only on a dream branch.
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
refs=$(git for-each-ref --format='%(refname)' refs/heads/dream refs/remotes/dreams)
dream=
if [ -n "$refs" ]; then
  # shellcheck disable=SC2086
  dream=$(git rev-list $refs --not --remotes=origin) || { echo "pre-push: refused, git could not list the dream commits" >&2; exit 1; }
fi
while read -r local_ref local_sha remote_ref remote_sha; do
  case "$local_sha" in *[!0]*) ;; *) continue ;; esac # a deleted branch sends nothing
  case "$local_ref $remote_ref" in *refs/heads/dream/* | *refs/tags/dream*) stop "$remote_ref" ;; esac
  [ -n "$dream" ] || continue
  new=$(git rev-list "$local_sha" --not --remotes=origin) || stop "$remote_ref"
  for c in $new; do
    case "
$dream
" in *"
$c
"*) stop "$remote_ref" ;; esac
  done
done
exit 0
