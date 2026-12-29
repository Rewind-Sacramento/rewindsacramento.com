# Request system (Cloudflare Worker)

Runs the site's "Looking for something?" form. `worker.js` is one file with no packages, so it can
be pasted into Cloudflare's editor. `schema.sql` makes its D1 tables.

1. The form on `/request/` posts here. The Worker stores the request and emails a confirmation link.
2. bishop's `match_requests.py` fetches confirmed requests every morning, without email addresses,
   and posts back which tapes fit.
3. The Worker emails each person at most once a night, and never about the same tape twice.

Requests are deleted when the person asks, after a year, or after five emails. Unconfirmed ones go
after two days. An address is deleted once it has no requests. The daily tidy-up does this.

## Settings in Cloudflare

| Name | Kind | What |
| --- | --- | --- |
| `DB` | D1 binding | the database made with `schema.sql` |
| `RESEND_API_KEY` | secret | Resend key with sending access only |
| `LINK_SECRET` | secret | random; signs the private links. Changing it breaks links already sent |
| `BISHOP_KEY` | secret | random; the same value as `key` in bishop's config |
| `MAIL_FROM` | variable | `Rewind Sacramento <requests@mail.rewindsacramento.com>` |
| `NOTIFY_TO` | variable, optional | where a "New website request" note goes each time a request is confirmed: what was asked, links broken, no requester address. At most one per person and 5 in all a day. Empty sends none |
| Logs | off | Cloudflare's request logs would record people's private links |
| Cron trigger | `17 9 * * *` | the daily tidy-up |

The form opens when `requests` in `src/_data/site.json` has the Worker's address
(`https://<name>.<account>.workers.dev`, no slash at the end). Empty closes it.

Limits are at the top of `worker.js`: 30 confirmations, 60 match emails and 5 new-request notes a day,
under Resend's free 100 a day and 3,000 a month. Tests: `node --no-warnings worker/test.mjs` (also part of `npm test`). They send nothing.
