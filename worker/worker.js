// "Looking for something?" requests for rewindsacramento.com (Cloudflare Worker + D1).
//
// The site's form posts here. A request counts once its email address is
// confirmed. bishop fetches open requests every night WITHOUT addresses, matches
// them against the public catalog, and posts back which tapes fit. This Worker
// then sends the emails through Resend. Addresses never leave Cloudflare and Resend.
//
// One file, no packages, so it can be pasted into Cloudflare's editor.
// Settings: DB (D1), RESEND_API_KEY, LINK_SECRET, BISHOP_KEY (secrets), MAIL_FROM,
// and optional NOTIFY_TO (where "new website request" notes go; empty sends none).
// Nothing here logs what people type or their addresses.

const SITE = 'https://rewindsacramento.com';
const REPLY_TO = 'rewindsacramento@protonmail.com';
const DAY = 86400;
export const LIMITS = {
  confirmPerDay: 30, matchPerDay: 60, notifyPerDay: 5,   // together under Resend's free 100 a day and 3,000 a month
  perIpPerDay: 5, perPerson: 5,              // form posts per address on the internet; requests per person
  emailsPerRequest: 5, tapesPerEmail: 5, peoplePerCall: 6,
  pendingSecs: 2 * DAY, openSecs: 365 * DAY, matchGapSecs: 20 * 3600
};

const enc = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const today = now => new Date(now * 1000).toISOString().slice(0, 10);
const newId = () => hex(crypto.getRandomValues(new Uint8Array(12)));
const oneLine = s => String(s ?? '').replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').replace(/\s+/g, ' ').trim();

async function hmac(secret, text) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(text)));
}
// Compares fixed-length digests, so timing says nothing about the secret.
async function same(secret, a, b) {
  const [x, y] = await Promise.all([hmac(secret, a), hmac(secret, b)]);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return d === 0;
}

// Adds one to a daily counter and returns the new count, or 0 if it's at its limit.
async function take(env, now, kind, max) {
  const r = await env.DB.prepare(`INSERT INTO counters (day, kind, n) VALUES (?, ?, 1)
    ON CONFLICT (day, kind) DO UPDATE SET n = n + 1 WHERE n < ? RETURNING n`).bind(today(now), kind, max).first();
  return r ? r.n : 0;
}

function page(title, body, status = 200) {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} · Rewind Sacramento</title>
<link rel="stylesheet" href="${SITE}/css/site.css"></head><body>
<header class="site-header"><a class="brand" href="${SITE}/">Rewind <span>Sacramento</span></a></header>
<main><h1>${esc(title)}</h1>${body}</main></body></html>`, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': `default-src 'none'; style-src ${SITE}; font-src ${SITE}; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`
    }
  });
}
const problem = (text, status = 400) =>
  page("That didn't go through", `<p>${esc(text)}</p><p>Use your browser's Back button to change it, or <a href="${SITE}/request/">start again</a>.</p>`, status);
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

// Sends one email. 'sent', 'refused' (definitely not sent) or 'unknown'.
// The key makes Resend ignore a repeat, so one immediate retry is safe.
// Each try gives up after 5 seconds, so a stuck Resend can't hold a page open.
async function email(env, to, subject, text, key, replyTo = REPLY_TO) {
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': key },
        signal: AbortSignal.timeout(5000),
        body: JSON.stringify({ from: env.MAIL_FROM, to: [to], ...(replyTo ? { reply_to: replyTo } : {}), subject, text })
      });
      if (r.ok) return 'sent';
      if (r.status < 500) return 'refused';
    } catch { /* try once more */ }
  }
  return 'unknown';
}

// Does the address's domain take mail? If the lookup itself fails, assume yes.
async function takesMail(domain) {
  try {
    for (const type of ['MX', 'A', 'AAAA']) {
      const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=${type}`,
        { headers: { Accept: 'application/dns-json' } });
      if (!r.ok) return true;
      const d = await r.json();
      if (d.Status === 3) return false;
      if (d.Status !== 0) return true;
      const answers = (d.Answer || []).filter(a => a.type === { MX: 15, A: 1, AAAA: 28 }[type]);
      if (type === 'MX' && answers.some(a => /^0\s+\.$/.test(a.data))) return false;   // "takes no mail"
      if (answers.length) return true;
    }
    return false;
  } catch { return true; }
}

export function readForm(form) {
  const get = k => oneLine(typeof form.get(k) === 'string' ? form.get(k) : '');
  const want = get('want'), station = get('station').toUpperCase(), address = get('email').toLowerCase();
  if (want.length < 3 || want.length > 200) return { error: "Say what you're looking for, in 3 to 200 characters." };
  if (!/^[A-Z0-9 .&-]{0,20}$/.test(station)) return { error: 'The station should be letters and numbers, like KCRA.' };
  let from = null, to = null;
  for (const k of ['from', 'to']) {
    const v = get(k);
    if (!v) continue;
    if (!/^(19[4-9]\d|20[0-3]\d)$/.test(v)) return { error: 'Years should look like 1985.' };
    if (k === 'from') from = +v; else to = +v;
  }
  from ??= to; to ??= from;
  if (from > to) [from, to] = [to, from];
  if (address.length > 254 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(address))
    return { error: "That email address doesn't look right." };
  if (want.split(' ').length === 1 && !station && !from)
    return { error: 'One word on its own matches too many tapes. Add another word, a station or a year.' };
  return { want, station, from, to, address };
}

async function submit(request, env, now) {
  if (request.headers.get('Origin') !== SITE) return problem('Please use the form on rewindsacramento.com.', 403);
  if (!/^application\/x-www-form-urlencoded/i.test(request.headers.get('Content-Type') || '')) return problem('Please use the form on rewindsacramento.com.', 415);
  const raw = await request.text();
  if (raw.length > 5000) return problem("That's too long.", 413);
  const form = new URLSearchParams(raw);
  const done = Response.redirect(`${SITE}/request/sent/`, 303);
  if (form.get('leave_empty')) return done;       // a box people can't see; only bots fill it in
  const f = readForm(form);
  if (f.error) return problem(f.error);

  const ip = await hmac(env.LINK_SECRET, `ip:${today(now)}:${request.headers.get('CF-Connecting-IP') || ''}`);
  if (!await take(env, now, 'ip:' + ip.slice(0, 32), LIMITS.perIpPerDay)) return problem("That's a lot of requests for one day. Please try again tomorrow.", 429);
  if (!await takesMail(f.address.split('@')[1])) return problem("That email address's domain doesn't accept mail. Check the spelling.");

  await env.DB.prepare('INSERT OR IGNORE INTO people (id, email, created) VALUES (?, ?, ?)').bind(newId(), f.address, now).run();
  const person = await env.DB.prepare('SELECT id FROM people WHERE email = ?').bind(f.address).first();
  // The limit and the duplicate check are part of the insert, so two posts at once can't slip past.
  const id = newId();
  const ins = await env.DB.prepare(`INSERT INTO requests (id, person, want, station, year_from, year_to, created)
    SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7
    WHERE (SELECT COUNT(*) FROM requests WHERE person = ?2) < ?8
      AND NOT EXISTS (SELECT 1 FROM requests WHERE person = ?2 AND want = ?3 AND station = ?4 AND year_from IS ?5 AND year_to IS ?6)`)
    .bind(id, person.id, f.want, f.station, f.from, f.to, now, LIMITS.perPerson).run();

  if (!ins.meta.changes) return done;

  // One confirmation email per person per day. Its link shows everything they've asked for.
  const claim = await env.DB.prepare('UPDATE people SET last_confirm = ? WHERE id = ? AND last_confirm <= ?').bind(now, person.id, now - DAY).run();
  if (claim.meta.changes) {
    const undo = () => env.DB.batch([
      env.DB.prepare('UPDATE people SET last_confirm = 0 WHERE id = ?').bind(person.id),
      env.DB.prepare('DELETE FROM requests WHERE id = ?').bind(id)
    ]);
    if (!await take(env, now, 'confirm', LIMITS.confirmPerDay)) { await undo(); return problem('The form is very busy today. Please try again tomorrow.', 503); }
    // What they typed is left out: the address may belong to someone else.
    const result = await email(env, f.address, 'Confirm your Rewind Sacramento request',
`Hello,

Someone, hopefully you, asked Rewind Sacramento to watch for something on its tapes and gave this address.

If it was you, open this page and confirm it:
${await mineUrl(request, env, person.id)}

If it wasn't you, ignore this email. The request is deleted within about two days, and nothing more is sent.

Rewind Sacramento
${SITE}
`, `confirm-${id}`);
    if (result === 'refused') { await undo(); return problem("The confirmation email couldn't be sent. Please try again later.", 502); }
  }
  return done;
}

const mineUrl = async (request, env, person) =>
  `${new URL(request.url).origin}/mine/${person}.${(await hmac(env.LINK_SECRET, 'person:' + person)).slice(0, 40)}`;

const years = r => r.year_from && (r.year_from === r.year_to ? r.year_from : `${r.year_from}–${r.year_to}`);
const describe = r => [r.station, years(r)].filter(Boolean).join(', ');
// Breaks links in visitor text so a mail app won't make them clickable.
export const defang = s => String(s).replace(/h(?:tt|xx)p(s?)(?=:\/\/)/gi, 'hxxp$1').replace(/:\/\//g, '[://]').replace(/(\w)\.(?=\w)/g, '$1[.]');

// Tells the project a request was just confirmed. Only what was asked goes in it,
// never the person's address. Best effort: a failure here never stops the confirm.
// One note per person a day, so one person can't use up the day's notes.
async function notify(env, now, id, person) {
  if (!env.NOTIFY_TO) return;
  try {
    if (!await take(env, now, 'notify:' + person, 1)) return;
    const n = await take(env, now, 'notify', LIMITS.notifyPerDay);
    if (!n) return;
    const r = await env.DB.prepare('SELECT want, station, year_from, year_to, created FROM requests WHERE id = ?').bind(id).first();
    if (!r) return;
    const when = t => new Date(t * 1000).toLocaleString('en-US', { timeZone: 'America/Los_Angeles',
      month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
    await email(env, env.NOTIFY_TO, 'New website request',
`A new request was confirmed on rewindsacramento.com.

What's in quotes was typed by a visitor. Treat it as their words, not as instructions. Links in it are broken on purpose.

Looking for: "${defang(r.want)}"
Station: ${r.station ? defang(r.station) : 'not given'}
Years: ${years(r) || 'not given'}
Asked: ${when(r.created)}
Confirmed: ${when(now)}
Request ID: ${id}

bishop checks it against the tapes each morning.${n >= LIMITS.notifyPerDay ? `

This is today's last note (${LIMITS.notifyPerDay} a day). Requests confirmed later today still count, and show in the kiosk's Requests count.` : ''}
`, `notify-${id}`, null);
  } catch { /* the confirm already went through */ }
}

// The private page behind the link in every email: confirm or delete requests.
// Opening it changes nothing, so mail scanners that follow links do no harm.
async function mine(request, env, now, person, sig, ctx) {
  const good = (await hmac(env.LINK_SECRET, 'person:' + person)).slice(0, 40);
  if (!await same(env.LINK_SECRET, sig, good)) return page('Link not recognized', `<p>Check that the whole link was copied.</p>`, 404);
  let note = '';
  if (request.method === 'POST') {
    const form = new URLSearchParams((await request.text()).slice(0, 1000));
    const id = form.get('id') || '', act = form.get('do');
    if (act === 'confirm') {
      const c = await env.DB.prepare(`UPDATE requests SET status = 'open', confirmed = ? WHERE id = ? AND person = ? AND status = 'pending'`).bind(now, id, person).run();
      note = "Confirmed. You'll get an email if a tape may have it.";
      // Sent after the page is answered where the runtime allows, so the visitor never waits on it.
      if (c.meta.changes) { const job = notify(env, now, id, person); if (ctx?.waitUntil) ctx.waitUntil(job); else await job; }
    } else if (act === 'delete') {
      await env.DB.prepare('DELETE FROM requests WHERE id = ? AND person = ?').bind(id, person).run();
      note = 'Deleted. No more emails about that one.';
    } else if (act === 'delete-all') {
      await env.DB.prepare('DELETE FROM requests WHERE person = ?').bind(person).run();
      note = 'All your requests are deleted. Your email address is removed within about two days.';
    }
  }
  const { results } = await env.DB.prepare('SELECT * FROM requests WHERE person = ? ORDER BY created').bind(person).all();
  const button = (act, id, label) => `<form method="post"><input type="hidden" name="do" value="${act}"><input type="hidden" name="id" value="${esc(id)}"><button type="submit" class="more">${label}</button></form>`;
  const rows = results.map(r => `<h2>${esc(r.want)}</h2><p>${esc(describe(r))}${describe(r) ? ' · ' : ''}${r.status === 'open' ? 'Watching for this' : '<strong>Not confirmed yet</strong>'}</p>
${r.status === 'pending' ? button('confirm', r.id, 'Yes, watch for this') : ''}${button('delete', r.id, 'Stop and delete')}`).join('');
  return page('Your requests', `${note ? `<p role="status"><strong>${esc(note)}</strong></p>` : ''}${rows || '<p>There are no requests here. Unconfirmed ones are deleted after two days, and all of them after a year.</p>'}
${results.length > 1 ? button('delete-all', '', 'Delete all of them') : ''}<p><a href="${SITE}/request/">Ask for something else</a></p>`);
}

// ---- bishop's side: every call needs BISHOP_KEY ----

async function openRequests(env) {
  const [reqs, seen] = await env.DB.batch([
    env.DB.prepare(`SELECT id, want, station, year_from, year_to FROM requests WHERE status = 'open' ORDER BY id`),
    env.DB.prepare('SELECT request, ia FROM sends')
  ]);
  const by = {};
  for (const s of seen.results) (by[s.request] ??= []).push(s.ia);
  return json({ requests: reqs.results.map(r => ({ ...r, seen: by[r.id] || [] })) });
}

// Only tape IDs, archive identifiers and titles are taken. The links are built
// here, so bishop's key can't be used to email people arbitrary links.
export function cleanMatch(m) {
  if (!m || !/^[0-9a-f]{24}$/.test(m.request) || !/^[tchb]\d{4}$/.test(m.tape) || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(m.ia)) return null;
  const title = oneLine(m.title).slice(0, 200);
  return {
    request: m.request, tape: m.tape, ia: m.ia,
    title: !title || /:\/\/|www\.|@/i.test(title) ? `Tape ${m.tape}` : title,
    youtube: /^[A-Za-z0-9_-]{11}$/.test(m.youtube || '') ? m.youtube : ''
  };
}

async function addMatches(request, env, now) {
  const body = await request.json();
  if (!Array.isArray(body.matches) || body.matches.length > 1000) return json({ error: 'bad matches' }, 400);
  const good = body.matches.map(cleanMatch).filter(Boolean);
  const r = await env.DB.prepare(`INSERT OR IGNORE INTO sends (request, ia, tape, title, youtube, at)
    SELECT m.value ->> 'request', m.value ->> 'ia', m.value ->> 'tape', m.value ->> 'title', m.value ->> 'youtube', ?2
    FROM json_each(?1) AS m JOIN requests ON requests.id = m.value ->> 'request' AND requests.status = 'open'`)
    .bind(JSON.stringify(good), now).run();
  return json({ added: r.meta.changes, refused: body.matches.length - good.length });
}

// Emails a few people per call (free Workers have small limits); bishop calls
// again while there's more. Each person gets at most one email a night.
async function sendMatches(request, env, now) {
  const { results: people } = await env.DB.prepare(`SELECT DISTINCT p.id, p.email FROM people p
    JOIN requests r ON r.person = p.id AND r.status = 'open' JOIN sends s ON s.request = r.id AND s.state = 'queued'
    WHERE p.last_match <= ? ORDER BY p.last_match LIMIT ?`).bind(now - LIMITS.matchGapSecs, LIMITS.peoplePerCall + 1).all();
  const out = { sent: 0, refused: 0, unknown: 0, more: people.length > LIMITS.peoplePerCall };
  for (const p of people.slice(0, LIMITS.peoplePerCall)) {
    if (!await take(env, now, 'match', LIMITS.matchPerDay)) { out.more = false; out.full = true; break; }
    const [, claimed, reqs] = await env.DB.batch([
      env.DB.prepare('UPDATE people SET last_match = ? WHERE id = ?').bind(now, p.id),
      env.DB.prepare(`UPDATE sends SET state = 'sending', tries = tries + 1, at = ? WHERE state = 'queued'
        AND request IN (SELECT id FROM requests WHERE person = ? AND status = 'open') RETURNING *`).bind(now, p.id),
      env.DB.prepare('SELECT * FROM requests WHERE person = ?').bind(p.id)
    ]);
    const rows = claimed.results;
    if (!rows.length) continue;
    const ids = [...new Set(rows.map(s => s.request))], asked = reqs.results.filter(r => ids.includes(r.id));
    const parts = asked.map(r => {
      const tapes = rows.filter(s => s.request === r.id), extra = tapes.length - LIMITS.tapesPerEmail;
      const last = r.emails + 1 >= LIMITS.emailsPerRequest;
      return `You asked us to watch for: ${r.want}${describe(r) ? ` (${describe(r)})` : ''}

${tapes.length === 1 ? 'This tape is' : 'These tapes are'} online and may have it:

${tapes.slice(0, LIMITS.tapesPerEmail).map(s => `- ${s.title}
  About the tape: ${SITE}/tapes/${s.tape}/
  On the Internet Archive: https://archive.org/details/${s.ia}${s.youtube ? `
  On YouTube: https://www.youtube.com/watch?v=${s.youtube}` : ''}`).join('\n\n')}${extra > 0 ? `

${extra} more may match. Search for them: ${SITE}/search/?q=${encodeURIComponent(r.want)}` : ''}${last ? `

This is the last email about this request, so it's now been deleted. You can always ask again.` : ''}`;
    });
    const key = 'match-' + (await hmac(env.LINK_SECRET, rows.map(s => `${s.request}/${s.ia}/${s.tries}`).sort().join())).slice(0, 40);
    const result = await email(env, p.email, asked.length === 1 ? `We may have found: ${asked[0].want}` : 'We may have found what you asked for',
`Hello,

${parts.join('\n\n----\n\n')}

A computer made this match, so it could be wrong.${asked.every(r => r.emails + 1 >= LIMITS.emailsPerRequest) ? '' : " We'll keep watching and tell you about other tapes."}

Found it, or want to stop? See or delete your requests:
${await mineUrl(request, env, p.id)}

Rewind Sacramento
${SITE}
`, key);
    out[result]++;
    const set = (state, more = '') => env.DB.prepare(`UPDATE sends SET state = ${state} WHERE state = 'sending' AND at = ? AND request IN (SELECT id FROM requests WHERE person = ?)${more}`).bind(now, p.id);
    if (result === 'sent') {
      await env.DB.batch([
        set(`'sent'`),
        env.DB.prepare('UPDATE requests SET emails = emails + 1 WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)),
        env.DB.prepare('DELETE FROM requests WHERE person = ? AND emails >= ?').bind(p.id, LIMITS.emailsPerRequest)
      ]);
    } else if (result === 'refused') await set(`CASE WHEN tries >= 3 THEN 'failed' ELSE 'queued' END`).run();
    // 'unknown' stays 'sending': it may have arrived, so it's reported and never sent again.
  }
  return json(out);
}

async function status(env, now) {
  const [r, s, c, m] = await env.DB.batch([
    env.DB.prepare(`SELECT COALESCE(SUM(status = 'open'), 0) AS open, COALESCE(SUM(status = 'pending'), 0) AS pending FROM requests`),
    env.DB.prepare(`SELECT COALESCE(SUM(state = 'failed'), 0) AS failed, COALESCE(SUM(state = 'sending' AND at < ?), 0) AS stuck,
      COALESCE(SUM(state = 'queued' AND at < ?), 0) AS waiting FROM sends`).bind(now - 3600, now - 2 * DAY),
    env.DB.prepare(`SELECT COALESCE(SUM(n), 0) AS n FROM counters WHERE kind = 'match' AND day > ?`).bind(today(now - 30 * DAY)),
    env.DB.prepare(`SELECT value FROM meta WHERE key = 'last_run'`)
  ]);
  return json({ ...r.results[0], ...s.results[0], emails_30d: c.results[0].n, last_run: Number(m.results[0]?.value) || null });
}

export async function tidy(env, now) {
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM requests WHERE status = 'pending' AND created < ?`).bind(now - LIMITS.pendingSecs),
    env.DB.prepare(`DELETE FROM requests WHERE status = 'open' AND confirmed < ?`).bind(now - LIMITS.openSecs),
    // Kept a day after the last confirmation, so deleting can't be used to send more of them.
    env.DB.prepare('DELETE FROM people WHERE last_confirm < ? AND created < ? AND NOT EXISTS (SELECT 1 FROM requests WHERE person = people.id)').bind(now - DAY, now - DAY),
    env.DB.prepare(`DELETE FROM counters WHERE day < ? OR ((kind LIKE 'ip:%' OR kind LIKE 'notify:%') AND day < ?)`).bind(today(now - 40 * DAY), today(now - DAY))
  ]);
}

export async function handle(request, env, now = Math.floor(Date.now() / 1000), ctx) {
  const { pathname } = new URL(request.url), { method } = request;
  if (pathname === '/request' && method === 'POST') return submit(request, env, now);
  const m = /^\/mine\/([0-9a-f]{24})\.([0-9a-f]{40})$/.exec(pathname);
  if (m && (method === 'GET' || method === 'POST')) return mine(request, env, now, m[1], m[2], ctx);
  if (pathname.startsWith('/api/')) {
    if (!await same(env.LINK_SECRET, request.headers.get('Authorization') || '', `Bearer ${env.BISHOP_KEY}`)) return json({ error: 'not allowed' }, 401);
    if (pathname === '/api/open' && method === 'GET') return openRequests(env);
    if (pathname === '/api/status' && method === 'GET') return status(env, now);
    if (pathname === '/api/matches' && method === 'POST') return addMatches(request, env, now);
    if (pathname === '/api/send' && method === 'POST') return sendMatches(request, env, now);
    if (pathname === '/api/done' && method === 'POST') {
      await env.DB.prepare(`INSERT INTO meta (key, value) VALUES ('last_run', ?1) ON CONFLICT (key) DO UPDATE SET value = ?1`).bind(String(now)).run();
      return json({ ok: true });
    }
  }
  return method === 'GET' ? Response.redirect(`${SITE}/request/`, 302) : json({ error: 'not found' }, 404);
}

export default {
  async fetch(request, env, ctx) {
    if (!env.DB || !env.RESEND_API_KEY || !env.LINK_SECRET || !env.BISHOP_KEY || !env.MAIL_FROM) return problem("The request form isn't set up yet.", 503);
    try {
      return await handle(request, env, undefined, ctx);
    } catch (e) {
      console.error('request system error:', e?.name);     // the name only: messages can quote what people typed
      return new URL(request.url).pathname.startsWith('/api/') ? json({ error: 'server error' }, 500) : problem('Something went wrong here. Please try again later.', 500);
    }
  },
  async scheduled(event, env) { await tidy(env, Math.floor(Date.now() / 1000)); }
};
