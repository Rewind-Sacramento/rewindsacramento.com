# bishop catalog sync

`sync-catalog.sh` runs nightly on bishop (the Raspberry Pi) and moves the
public catalog from rewind-tracker to this repo's `catalog` branch. See the
comments at the top of the script for what it does and why.

## Layout on bishop (user `trevor`, no root needed)

| Path | What |
| --- | --- |
| `~/rewind-site-sync/sync-catalog.sh` | installed copy of the script |
| `~/rewind-site-sync/repo.git` | bare clone of this repo over SSH |
| `~/rewind-site-sync/sync.log` | one status line per run, no catalog content |
| `~/.config/rewind-site-sync/config` | `TRACKER_URL`, optional `KUMA_PUSH_URL` (mode 600, not in git) |
| `~/.ssh/rewind_site_deploy` | the deploy key for this repo only |

Crontab line:

    15 3 * * * /usr/bin/flock -n /tmp/rewind-site-sync.lock /bin/bash /home/trevor/rewind-site-sync/sync-catalog.sh

## Access

- The deploy key has write access to this repo only.
- The "Protect main" ruleset blocks every direct push to `main`, including
  the owner's: on a personal repo a deploy key acts as the owner, so an admin
  bypass for pushes would let the key through too (tested Dec 20, 2026; the
  empty commit b9fb4aa is from that test). Admins can still change `main`, but
  only by merging a pull request, which a deploy key can't do. So a stolen key
  can change the catalog but not the site's code or workflows on `main`, and
  only `main` can deploy to Pages.
- The "Protect catalog" ruleset blocks force-pushes to and deletion of the
  `catalog` branch, so its history stays a dated record of what was published.

## Setting it up again

1. `ssh-keygen -t ed25519 -N "" -f ~/.ssh/rewind_site_deploy -C "bishop catalog sync"`,
   then add the `.pub` file as a deploy key with write access (repo Settings,
   Deploy keys).
2. Add GitHub's host key to `~/.ssh/known_hosts` and check its fingerprint
   against `https://api.github.com/meta`.
3. `git clone --bare git@github.com:Rewind-Sacramento/rewindsacramento.com.git ~/rewind-site-sync/repo.git`
   (with `GIT_SSH_COMMAND` set as in the script), then set `user.name` and
   `user.email` in that repo.
4. Write the config file, copy the script in, and add the crontab line.
