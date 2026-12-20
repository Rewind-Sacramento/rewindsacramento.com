# rewindsacramento.com

Public catalog of Rewind Sacramento tapes that are live on the Internet Archive.
A static Eleventy site with no client-side framework, no analytics and no
third-party scripts. The only outside content is the IA and YouTube
(youtube-nocookie) players on tape pages, plus IA thumbnails.

## Data

Every page is built from `src/_data/catalog.json`, which is written by
`data/export-public.js` in the rewind-tracker repo. That script:

- includes only tapes whose IA upload status is uploaded or verified
- takes titles and descriptions from the IA items themselves
- names every public field (an allowlist), so new tracker columns stay private

`scripts/check-catalog.js` runs before every build and fails it if the catalog
has any key outside the same allowlist, so nothing private can deploy by
accident. Keep the two lists in step.

`catalog.json` is git-ignored for now. It will be committed nightly by the
bishop sync job once that exists (see the build plan).

## Build

No Node on the Mac mini, so build in a container:

    docker run --rm -v "$PWD":/site -w /site node:22-alpine sh -c 'npm ci || npm install; npm run build'

Output goes to `_site/`.

## Pages so far

- `/`: intro, progress counts, recently digitized, all tapes
- `/tapes/<id>/`: one page per tape (IDs are never reused, so URLs are permanent)

## Deploy

`.github/workflows/deploy.yml` runs on every push to main (and by hand). It
checks the catalog, builds with Eleventy and deploys to GitHub Pages, at
https://rewind-sacramento.github.io/rewindsacramento.com/ until the custom
domain is set. The Pages path prefix comes from `configure-pages`, so links
work on both addresses. With no `catalog.json` committed it builds and deploys
nothing. Actions are pinned to commit SHAs.

Still to come: browse by year/station/type/format, About, Pagefind search,
the bishop sync job that commits the catalog, and the custom domain.
