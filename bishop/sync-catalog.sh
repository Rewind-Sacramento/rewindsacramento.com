#!/usr/bin/env bash
# Nightly catalog sync for rewindsacramento.com. Runs on bishop (the Pi) from
# a non-root user's crontab at 3:15 AM, after the NAS writes the catalog at 2:45 AM.
#
#   1. Fetch catalog.json from rewind-tracker's /api/public/catalog.json, plus
#      any opted-in public transcripts listed with has_transcript=true from
#      /api/public/transcripts/<id>.txt (verifying text/plain Content-Type).
#   2. Run the site repo's scripts/check-catalog.js (from main, fetched
#      read-only over HTTPS) on them, in a throwaway container with no network.
#      If it fails, nothing is pushed. The check has to happen here: the
#      catalog repo is public, so anything pushed is public at once.
#   3. If the tree changed, commit catalog.json (and transcripts/*.txt, if any)
#      in Rewind-Sacramento/rewind-catalog (built with git plumbing, no working
#      tree) and push with that repo's deploy key. That repo has Actions turned
#      off, and the key has no access to the site repo, so a stolen key can only
#      change the catalog, which the site's build checks again.
#   4. Ping the Uptime Kuma push monitor, if one is configured.
#
# The site's workflow picks the catalog up at 3:40 AM.
#
# Settings (not in git): ~/.config/rewind-site-sync/config, mode 600, with
#   TRACKER_URL=http://<nas>:3456
#   NODE_IMAGE=node:22-alpine@sha256:<digest>   (pulled by hand, never here)
#   KUMA_PUSH_URL=http://<kuma>/api/push/<token> (optional, no "?" part)
# DRY_RUN=1 in the environment does everything except write/push and ping.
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
MAX_TRANSCRIPT_BYTES=5242880       # 5 MB per public transcript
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

# 1. fetch catalog (no redirects, size-capped, fails on HTTP errors)
curl -fsS --max-time 120 --max-filesize "$MAX_BYTES" -o "$WORK/catalog.json" \
  "$TRACKER_URL/api/public/catalog.json" || fail "couldn't fetch the catalog from the tracker"
mkdir -p "$WORK/transcripts"
chmod 755 "$WORK" "$WORK/transcripts"
chmod 644 "$WORK/catalog.json"

# 1b. fetch any opted-in public transcripts listed in catalog.json
mapfile -t transcript_ids < <(
  docker run --rm --pull never --network none --read-only \
    --user 65534:65534 --cap-drop ALL --security-opt no-new-privileges \
    --pids-limit 64 --memory 256m \
    -v "$WORK:/w:ro" "$NODE_IMAGE" node -e \
    'const c=JSON.parse(require("fs").readFileSync("/w/catalog.json","utf8"));for(const t of c.tapes||[])if(t&&t.has_transcript===true&&t.type!=="home-video"&&/^(?:[tcb]|vc)\d{4}$/.test(t.id))console.log(t.id);' \
    2>/dev/null || true
)
for tid in "${transcript_ids[@]}"; do
  [[ "$tid" =~ ^([tcb]|vc)[0-9]{4}$ ]] || fail "unexpected transcript id, nothing pushed"
  ctype="$(curl -fsS --max-time 60 --max-filesize "$MAX_TRANSCRIPT_BYTES" \
    -w '%{content_type}' -o "$WORK/transcripts/$tid.txt" \
    "$TRACKER_URL/api/public/transcripts/$tid.txt")" || fail "couldn't fetch transcript $tid from the tracker"
  case "${ctype,,}" in
    text/plain*) ;;
    *) fail "transcript $tid returned unexpected Content-Type, nothing pushed" ;;
  esac
  chmod 644 "$WORK/transcripts/$tid.txt"
done

# 2. check, with the site's own check-catalog.js from main
git -C "$SITE_REPO" fetch --quiet --no-tags origin '+refs/heads/main:refs/remotes/origin/main' \
  || fail "couldn't fetch the site repo"
git -C "$SITE_REPO" show origin/main:scripts/check-catalog.js > "$WORK/check-catalog.mjs" \
  || fail "couldn't read check-catalog.js from the site repo"
chmod 644 "$WORK/check-catalog.mjs"
# The check prints "N tapes OK" (or "N tapes OK (M transcripts)") on stdout, or
# "N problem(s)" and details on stderr. Docker's own warnings also go to stderr,
# so the two are kept apart, and only those fixed lines are ever read.
status=0
docker run --rm --pull never --network none --read-only \
  --user 65534:65534 --cap-drop ALL --security-opt no-new-privileges \
  --pids-limit 64 --memory 512m \
  -v "$WORK:/w:ro" "$NODE_IMAGE" node /w/check-catalog.mjs /w/catalog.json /w/transcripts \
  > "$WORK/check.out" 2> "$WORK/check.err" || status=$?
if [ "$status" -ne 0 ]; then
  problems="$(grep -m1 -oE '^check-catalog: [0-9]+ problem\(s\)' "$WORK/check.err" || true)"
  fail "catalog check failed, nothing pushed (${problems:-exit $status})"
fi
result="$(head -n 1 "$WORK/check.out")"
[[ "$result" =~ ^check-catalog:\ ([0-9]+)\ tapes\ OK(\ \(([0-9]+)\ transcripts\))?$ ]] || fail "unexpected check result, nothing pushed"
summary="${BASH_REMATCH[1]} tapes${BASH_REMATCH[2]:-}"

# 3. fetch catalog repo and skip writing loose git objects on DRY_RUN
rc=0
git -C "$CATALOG_REPO" ls-remote --exit-code --heads origin main >/dev/null || rc=$?
case $rc in
  0) has_main=1
     git -C "$CATALOG_REPO" fetch --quiet --no-tags origin '+refs/heads/main:refs/remotes/origin/main' \
       || fail "couldn't fetch the catalog repo" ;;
  2) has_main=0 ;;
  *) fail "git ls-remote on the catalog repo failed ($rc)" ;;
esac

if [ -n "${DRY_RUN:-}" ]; then
  log "validated ($summary) [dry run]"
  exit 0
fi

blob="$(git -C "$CATALOG_REPO" hash-object -w "$WORK/catalog.json")"
tree_entries="$(printf '100644 blob %s\tcatalog.json\n' "$blob")"
if [ "${#transcript_ids[@]}" -gt 0 ]; then
  tr_entries=""
  for tid in $(printf '%s\n' "${transcript_ids[@]}" | LC_ALL=C sort); do
    tblob="$(git -C "$CATALOG_REPO" hash-object -w "$WORK/transcripts/$tid.txt")"
    tr_entries+="$(printf '100644 blob %s\t%s.txt\n' "$tblob" "$tid")"$'\n'
  done
  tr_tree="$(printf '%s' "$tr_entries" | git -C "$CATALOG_REPO" mktree)"
  tree_entries+=$'\n'"$(printf '040000 tree %s\ttranscripts\n' "$tr_tree")"
fi
tree="$(printf '%s\n' "$tree_entries" | git -C "$CATALOG_REPO" mktree)"

if [ "$has_main" = 1 ] && [ "$(git -C "$CATALOG_REPO" rev-parse 'origin/main^{tree}')" = "$tree" ]; then
  log "unchanged ($summary)"
  ping_kuma unchanged
  exit 0
fi

parents=()
[ "$has_main" = 1 ] && parents=(-p "$(git -C "$CATALOG_REPO" rev-parse origin/main)")
commit="$(git -C "$CATALOG_REPO" commit-tree "$tree" "${parents[@]}" -m "Catalog $(date +%F): $summary")"
git -C "$CATALOG_REPO" push --quiet origin "$commit:refs/heads/main" || fail "git push failed"
git -C "$CATALOG_REPO" update-ref refs/remotes/origin/main "$commit"

log "pushed $commit ($summary)"
ping_kuma pushed
