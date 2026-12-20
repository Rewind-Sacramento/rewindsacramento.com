#!/usr/bin/env bash
# Nightly catalog sync for rewindsacramento.com. Runs on bishop (the Pi) from
# trevor's crontab at 3:15 AM, after the NAS writes the catalog at 2:45 AM.
#
#   1. Fetch catalog.json from rewind-tracker's /api/public/catalog.json.
#   2. Run main's scripts/check-catalog.js on it in a throwaway container with
#      no network. If it fails, nothing is pushed. This check has to happen
#      here: the repo is public, so anything pushed is public at once.
#   3. If it differs from the catalog branch, commit it as the ONLY file on
#      the `catalog` branch (built with git plumbing, no working tree) and
#      push with this repo's deploy key. The key can't push to main.
#   4. Ping the Uptime Kuma push monitor, if one is configured.
#
# The GitHub Actions workflow on main picks the catalog up at 3:40 AM.
#
# Settings (not in git): ~/.config/rewind-site-sync/config, mode 600, with
#   TRACKER_URL=http://<nas>:3456
#   KUMA_PUSH_URL=http://<kuma>/api/push/<token>      (optional, no "?" part)
# The log never holds catalog content: only status lines and tape counts.

set -euo pipefail
umask 077

BASE="$HOME/rewind-site-sync"
CONF="$HOME/.config/rewind-site-sync/config"
REPO="$BASE/repo.git"
LOG="$BASE/sync.log"
KEY="$HOME/.ssh/rewind_site_deploy"
NODE_IMAGE="node:22-alpine"
export GIT_SSH_COMMAND="ssh -i $KEY -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o BatchMode=yes -o ConnectTimeout=20"

log()  { printf '%s %s\n' "$(date -Iseconds)" "$*" >> "$LOG"; }
fail() { log "FAILED: $*"; exit 1; }
ping_kuma() {
  [ -n "${KUMA_PUSH_URL:-}" ] || return 0
  curl -fsS --max-time 20 -o /dev/null "${KUMA_PUSH_URL}?status=up&msg=$1" || log "note: Kuma ping failed"
}

[ -f "$CONF" ] || fail "no config at $CONF"
# shellcheck source=/dev/null
. "$CONF"
[ -n "${TRACKER_URL:-}" ] || fail "TRACKER_URL not set in $CONF"
[ -d "$REPO" ] || fail "no repo at $REPO (see bishop/README.md)"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# 1. fetch
curl -fsS --max-time 120 -o "$WORK/catalog.json" "$TRACKER_URL/api/public/catalog.json" \
  || fail "couldn't fetch the catalog from the tracker"

git -C "$REPO" fetch --quiet --no-tags origin '+refs/heads/main:refs/remotes/origin/main' \
  || fail "git fetch of main failed"
set +e
git -C "$REPO" ls-remote --exit-code --heads origin catalog >/dev/null
rc=$?
set -e
case $rc in
  0) has_branch=1
     git -C "$REPO" fetch --quiet --no-tags origin '+refs/heads/catalog:refs/remotes/origin/catalog' \
       || fail "git fetch of catalog failed" ;;
  2) has_branch=0 ;;
  *) fail "git ls-remote failed ($rc)" ;;
esac

# 2. check, with main's own check-catalog.js, in a container with no network
git -C "$REPO" show origin/main:scripts/check-catalog.js > "$WORK/check-catalog.mjs" \
  || fail "couldn't read check-catalog.js from main"
chmod 644 "$WORK/catalog.json" "$WORK/check-catalog.mjs"
chmod 755 "$WORK"
# Only the first line ("N problem(s)" or "N tapes OK") goes to the log.
if ! result="$(docker run --rm --network none --read-only --user 65534:65534 \
      -v "$WORK:/w:ro" "$NODE_IMAGE" node /w/check-catalog.mjs /w/catalog.json 2>&1 | head -n 1)"; then
  fail "catalog check failed, nothing pushed: ${result}"
fi
case "$result" in
  "check-catalog: "*" tapes OK") ;;
  *) fail "catalog check gave an unexpected result, nothing pushed" ;;
esac

# 3. commit and push only when it changed
if [ "$has_branch" = 1 ] && git -C "$REPO" show origin/catalog:catalog.json | cmp -s - "$WORK/catalog.json"; then
  log "unchanged (${result#check-catalog: })"
  ping_kuma unchanged
  exit 0
fi

blob="$(git -C "$REPO" hash-object -w "$WORK/catalog.json")"
tree="$(printf '100644 blob %s\tcatalog.json\n' "$blob" | git -C "$REPO" mktree)"
parents=()
[ "$has_branch" = 1 ] && parents=(-p "$(git -C "$REPO" rev-parse origin/catalog)")
commit="$(git -C "$REPO" commit-tree "$tree" "${parents[@]}" -m "Catalog $(date +%F): ${result#check-catalog: }")"
git -C "$REPO" push --quiet origin "$commit:refs/heads/catalog" || fail "git push failed"
git -C "$REPO" update-ref refs/remotes/origin/catalog "$commit"

log "pushed $commit (${result#check-catalog: })"
ping_kuma pushed
