#!/usr/bin/env bash
# Nightly catalog sync for rewindsacramento.com. Runs on bishop (the Pi) from
# a non-root user's crontab at 3:15 AM, after the NAS writes the catalog at 2:45 AM.
#
#   1. Fetch catalog.json from rewind-tracker's /api/public/catalog.json.
#   2. Run the site repo's scripts/check-catalog.js (from main, fetched
#      read-only over HTTPS) on it, in a throwaway container with no network.
#      If it fails, nothing is pushed. The check has to happen here: the
#      catalog repo is public, so anything pushed is public at once.
#   3. If it changed, commit it as the ONLY file in Rewind-Sacramento/
#      rewind-catalog (built with git plumbing, no working tree) and push with
#      that repo's deploy key. That repo has Actions turned off, and the key
#      has no access to the site repo, so a stolen key can only change the
#      catalog, which the site's build checks again.
#   4. Ping the Uptime Kuma push monitor, if one is configured.
#
# The site's workflow picks the catalog up at 3:40 AM.
#
# Settings (not in git): ~/.config/rewind-site-sync/config, mode 600, with
#   TRACKER_URL=http://<nas>:3456
#   NODE_IMAGE=node:22-alpine@sha256:<digest>   (pulled by hand, never here)
#   KUMA_PUSH_URL=http://<kuma>/api/push/<token> (optional, no "?" part)
# DRY_RUN=1 in the environment does everything except push and ping.
# The log never holds catalog content: status lines and counts only.

set -euo pipefail
umask 077

BASE="$HOME/rewind-site-sync"
CONF="$HOME/.config/rewind-site-sync/config"
CATALOG_REPO="$BASE/catalog.git"   # bare clone of rewind-catalog (SSH, deploy key)
SITE_REPO="$BASE/site.git"         # bare clone of rewindsacramento.com (HTTPS, read-only)
LOG="$BASE/sync.log"
KEY="$HOME/.ssh/rewind_catalog_deploy"
MAX_BYTES=10485760                 # same cap as check-catalog.js
export GIT_SSH_COMMAND="ssh -i $KEY -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o BatchMode=yes -o ConnectTimeout=20"
export GIT_TERMINAL_PROMPT=0

log()  { printf '%s %s\n' "$(date -Iseconds)" "$*" >> "$LOG"; }
fail() { trap - ERR; log "FAILED: $*"; exit 1; }
trap 'log "FAILED: unexpected error at line $LINENO"' ERR
ping_kuma() {
  [ -n "${KUMA_PUSH_URL:-}" ] && [ -z "${DRY_RUN:-}" ] || return 0
  curl -fsS --max-time 20 -o /dev/null "${KUMA_PUSH_URL}?status=up&msg=$1" || log "note: Kuma ping failed"
}

[ -f "$CONF" ] || fail "no config at $CONF"
# shellcheck source=/dev/null
. "$CONF"
[ -n "${TRACKER_URL:-}" ] || fail "TRACKER_URL not set in $CONF"
case "${NODE_IMAGE:-}" in
  *@sha256:*) ;;
  *) fail "NODE_IMAGE in $CONF must be pinned by digest (name@sha256:...)" ;;
esac
[ -d "$CATALOG_REPO" ] && [ -d "$SITE_REPO" ] || fail "repos missing under $BASE (see bishop/README.md)"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# 1. fetch (no redirects, size-capped, fails on HTTP errors)
curl -fsS --max-time 120 --max-filesize "$MAX_BYTES" -o "$WORK/catalog.json" \
  "$TRACKER_URL/api/public/catalog.json" || fail "couldn't fetch the catalog from the tracker"

# 2. check, with the site's own check-catalog.js from main
git -C "$SITE_REPO" fetch --quiet --no-tags origin '+refs/heads/main:refs/remotes/origin/main' \
  || fail "couldn't fetch the site repo"
git -C "$SITE_REPO" show origin/main:scripts/check-catalog.js > "$WORK/check-catalog.mjs" \
  || fail "couldn't read check-catalog.js from the site repo"
chmod 644 "$WORK/catalog.json" "$WORK/check-catalog.mjs"
chmod 755 "$WORK"
# The check prints "N tapes OK" on stdout, or "N problem(s)" and details on
# stderr. Docker's own warnings also go to stderr, so the two are kept apart,
# and only those two fixed lines are ever read: details stay out of the log.
# (`|| status=$?` rather than set +e: the ERR trap would fire on a failure.)
status=0
docker run --rm --pull never --network none --read-only \
  --user 65534:65534 --cap-drop ALL --security-opt no-new-privileges \
  --pids-limit 64 --memory 512m \
  -v "$WORK:/w:ro" "$NODE_IMAGE" node /w/check-catalog.mjs /w/catalog.json \
  > "$WORK/check.out" 2> "$WORK/check.err" || status=$?
if [ "$status" -ne 0 ]; then
  problems="$(grep -m1 -oE '^check-catalog: [0-9]+ problem\(s\)' "$WORK/check.err" || true)"
  fail "catalog check failed, nothing pushed (${problems:-exit $status})"
fi
result="$(head -n 1 "$WORK/check.out")"
[[ "$result" =~ ^check-catalog:\ ([0-9]+)\ tapes\ OK$ ]] || fail "unexpected check result, nothing pushed"
summary="${BASH_REMATCH[1]} tapes"

# 3. commit and push only when it changed
rc=0
git -C "$CATALOG_REPO" ls-remote --exit-code --heads origin main >/dev/null || rc=$?
case $rc in
  0) has_main=1
     git -C "$CATALOG_REPO" fetch --quiet --no-tags origin '+refs/heads/main:refs/remotes/origin/main' \
       || fail "couldn't fetch the catalog repo" ;;
  2) has_main=0 ;;
  *) fail "git ls-remote on the catalog repo failed ($rc)" ;;
esac

if [ "$has_main" = 1 ] && git -C "$CATALOG_REPO" show origin/main:catalog.json | cmp -s - "$WORK/catalog.json"; then
  log "unchanged ($summary)${DRY_RUN:+ [dry run]}"
  ping_kuma unchanged
  exit 0
fi

if [ -n "${DRY_RUN:-}" ]; then
  log "would push a new catalog ($summary) [dry run]"
  exit 0
fi

blob="$(git -C "$CATALOG_REPO" hash-object -w "$WORK/catalog.json")"
tree="$(printf '100644 blob %s\tcatalog.json\n' "$blob" | git -C "$CATALOG_REPO" mktree)"
parents=()
[ "$has_main" = 1 ] && parents=(-p "$(git -C "$CATALOG_REPO" rev-parse origin/main)")
commit="$(git -C "$CATALOG_REPO" commit-tree "$tree" "${parents[@]}" -m "Catalog $(date +%F): $summary")"
git -C "$CATALOG_REPO" push --quiet origin "$commit:refs/heads/main" || fail "git push failed"
git -C "$CATALOG_REPO" update-ref refs/remotes/origin/main "$commit"

log "pushed $commit ($summary)"
ping_kuma pushed
