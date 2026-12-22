# rewindsacramento.com

Public catalog of Rewind Sacramento tapes that are live on the Internet Archive.
A static Eleventy site with no client-side framework and no third-party
scripts. Visits are counted with GoatCounter, without cookies, by our own
`src/js/visits.js`; bishop's kiosk reads its `visit` event, which counts each
person once until they've been away for 8 hours. The only outside content is Rewind TV's IA video (the
home page and `/channel/`, playing on load), the IA and YouTube
(youtube-nocookie) players on tape pages, and IA thumbnails.

## Data

Every page is built from `src/_data/catalog.json`, which is written by
`data/export-public.js` in the rewind-tracker repo. That script:

- includes only tapes whose IA upload status is uploaded or verified
- takes titles and descriptions from the IA items themselves
- names every public field (an allowlist), so new tracker columns stay private

`scripts/check-catalog.js` runs before every build and fails it if the catalog
has any key or value outside the same allowlist, so a bad catalog never
reaches the site. Keep the two lists in step.

That check protects the site, not the data: this repo is public, so anything
pushed here is public at once, whether or not the build passes. Whatever
commits `catalog.json` must run `node scripts/check-catalog.js <file>` first,
refuse to commit if it fails, and stage only that one path (never `git add -A`).

`catalog.json` never lives in this repo (it's git-ignored here). It has its
own public repo, [Rewind-Sacramento/rewind-catalog](https://github.com/Rewind-Sacramento/rewind-catalog),
which holds only that file and has Actions turned off. bishop's nightly job
(`bishop/sync-catalog.sh`) fetches it from the tracker, runs this repo's
`check-catalog.js` on it, and pushes it there with a deploy key that has no
access to this repo. The workflow here pulls it at build time.

## Build

No Node on the Mac mini, so build in a container:

    docker run --rm -v "$PWD":/site -w /site node:22-alpine sh -c 'npm ci || npm install; npm run build'

Output goes to `_site/`.

## Pages

- `/`: Rewind TV in a retro TV set, now and next, tape count, recently added.
  Styles are in `src/css/home.css`; the VT323 font is self-hosted (OFL, `src/fonts/`)
- `/channel/`: Rewind TV with the longer schedule
- `/tapes/<id>/`: one page per tape (IDs are never reused, so URLs are permanent)
- `/browse/`: by decade, year, station, type and format
- `/search/`: Pagefind search with filters
- `/give/`, `/lend/`: giving tapes, lending them (not open yet)
- `/request/`: "Looking for something?", which posts to the Cloudflare Worker in `worker/`
  (see `worker/README.md`). Closed until `requests` in `src/_data/site.json` has its address
- `/about/`: the project, donations and loans, rights and removal

## Deploy

`.github/workflows/deploy.yml` runs nightly at 3:40 AM Pacific (after
bishop's sync), on every push to main, and by hand. It fetches the catalog
repo, checks the catalog, builds with Eleventy and deploys to GitHub Pages at
https://rewindsacramento.com/ (custom domain since Dec 20, 2026, verified on
the Rewind-Sacramento account, HTTPS enforced). The path prefix comes from
`configure-pages`: empty on the custom domain, `/rewindsacramento.com` if the
domain is ever removed and the site falls back to github.io. With no catalog yet it builds and deploys nothing;
any other fetch failure fails the run. Each build writes `/build.json` (build
time and catalog commit) for an Uptime Kuma monitor.

`main` is protected: no direct pushes, including the owner's. Changes go in
through a pull request that an admin merges. Actions are pinned to commit SHAs, and Dependabot proposes updates
to them (and to npm packages) weekly. `npm ci` runs with `--ignore-scripts`.

DNS lives at Spaceship: four A and four AAAA records for GitHub Pages on the
root, `www` as a CNAME to `rewind-sacramento.github.io`, and the
`_github-pages-challenge-Rewind-Sacramento` TXT record, which must stay.
