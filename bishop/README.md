# bishop catalog sync

`sync-catalog.sh` runs nightly on bishop (the Raspberry Pi) and moves the
public catalog from rewind-tracker to the public repo
[Rewind-Sacramento/rewind-catalog](https://github.com/Rewind-Sacramento/rewind-catalog). See the
comments at the top of the script for what it does and why.

## Layout on bishop (user `trevor`, no root needed)

| Path | What |
| --- | --- |
| `~/rewind-site-sync/sync-catalog.sh` | installed copy of the script |
| `~/rewind-site-sync/catalog.git` | bare clone of rewind-catalog over SSH (deploy key) |
| `~/rewind-site-sync/site.git` | bare clone of this repo over HTTPS, read-only, for `check-catalog.js` |
| `~/rewind-site-sync/sync.log` | one status line per run, no catalog content |
| `~/rewind-site-sync/cron.log` | anything the script prints, from cron |
| `~/.config/rewind-site-sync/config` | `TRACKER_URL`, `NODE_IMAGE` (pinned by digest), optional `KUMA_PUSH_URL` (mode 600, not in git) |
| `~/.ssh/rewind_catalog_deploy` | the deploy key for rewind-catalog only |

Crontab line:

    15 3 * * * /usr/bin/flock -n /tmp/rewind-site-sync.lock /bin/bash /home/trevor/rewind-site-sync/sync-catalog.sh >> /home/trevor/rewind-site-sync/cron.log 2>&1

Test without pushing: `DRY_RUN=1 ~/rewind-site-sync/sync-catalog.sh; tail -1 ~/rewind-site-sync/sync.log`

## Access

- The deploy key has write access to rewind-catalog only, and none to this
  repo. rewind-catalog has Actions turned off, so nothing pushed there runs
  code. A stolen key can change the catalog, which this repo's build checks
  again, but not the site's code. (An earlier setup pushed to a branch of this
  repo instead; a review found the key could then push workflow files that
  GitHub would run. The empty commit b9fb4aa on main is from testing that.)
- rewind-catalog's main can't be force-pushed or deleted, so its history stays
  a dated record of what was published.
- This repo's main takes no direct pushes at all, so changes go through pull
  requests an admin merges. On a personal repo a deploy key acts as the owner,
  so any admin push bypass would also let a deploy key through.
- The check runs in `node:22-alpine` pinned by digest, never pulled by the
  script, with no network, a read-only filesystem, no capabilities and a
  read-only mount of the work folder. Update it by hand:
  `docker pull node:22-alpine`, then put the new digest in the config.

## Matching requests

`match_requests.py` runs nightly at 6:30 AM, after the site's rebuild. It compares the open
"Looking for something?" requests with the tapes the website shows, and has the Cloudflare
Worker (`../worker/`) email people. It needs only python3 and `catalog.git` above.

| Path | What |
| --- | --- |
| `~/rewind-requests/match_requests.py` | installed copy of the script |
| `~/rewind-requests/match.log` | counts per run, never what people asked for |
| `~/.config/rewind-requests/config.json` | `worker`, `key`, optional `kuma` (mode 600, not in git) |

Crontab line:

    30 6 * * * /usr/bin/flock -n /tmp/rewind-requests.lock /usr/bin/python3 /home/trevor/rewind-requests/match_requests.py >> /home/trevor/rewind-requests/match.log 2>&1

Try it without sending: `python3 ~/rewind-requests/match_requests.py --dry-run`.
After changing the matching rules, run `python3 bishop/test_match_requests.py src/_data/catalog.json`.
The kiosk reads the same config file and warns if the match stops.

## Setting it up again

1. `ssh-keygen -t ed25519 -N "" -f ~/.ssh/rewind_catalog_deploy -C "bishop catalog sync"`,
   then add the `.pub` file as a deploy key with write access on rewind-catalog.
2. Add GitHub's host key to `~/.ssh/known_hosts` and check its fingerprint
   against `https://api.github.com/meta`.
3. `git clone --bare git@github.com:Rewind-Sacramento/rewind-catalog.git ~/rewind-site-sync/catalog.git`
   (with `GIT_SSH_COMMAND` set as in the script), then set `user.name` and
   `user.email` in it. `git clone --bare https://github.com/Rewind-Sacramento/rewindsacramento.com.git ~/rewind-site-sync/site.git`.
4. `docker pull node:22-alpine` and note its digest.
5. Write the config file, copy the script in, and add the crontab line.
