// Tests for worker.js: real SQLite standing in for D1, a fake Resend and DNS. Sends nothing.
// Run: node worker/test.mjs (Node 22.13 or newer)
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import worker, { handle, tidy, cleanMatch, readForm, defang, LIMITS } from './worker.js';

const schema = fs.readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
let queries = 0;
function d1() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(schema);
  const exec = (sql, args) => {
    queries++;
    const st = db.prepare(sql);
    if (/^\s*SELECT|RETURNING/i.test(sql)) return { results: st.all(...args).map(r => ({ ...r })), meta: { changes: 0 } };
    return { results: [], meta: { changes: Number(st.run(...args).changes) } };
  };
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a), run: async () => exec(sql, args), all: async () => exec(sql, args),
    first: async () => exec(sql, args).results[0] ?? null, _go: () => exec(sql, args)
  });
  return { raw: db, prepare: s => stmt(s), batch: async list => {
    db.exec('BEGIN'); try { const r = list.map(s => s._go()); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  } };
}
let mail, resend, noMail;
globalThis.fetch = async (url, opts) => {
  if (String(url).startsWith('https://cloudflare-dns.com/')) {
    const dead = noMail.has(new URL(url).searchParams.get('name'));
    return Response.json(dead ? { Status: 3 } : { Status: 0, Answer: [{ type: 15, data: '10 mx.example.' }] });
  }
  assert.equal(url, 'https://api.resend.com/emails');
  const r = resend();
  if (r === 'down') throw new Error('network');
  if (r === 'hang') return new Promise(() => {});                       // Resend never answers
  assert(opts.signal instanceof AbortSignal, 'no time limit on the Resend call');
  if (r === 200) mail.push({ ...JSON.parse(opts.body), key: opts.headers['Idempotency-Key'] });
  return new Response('{}', { status: r });
};
const T0 = 1798000000, DAY = 86400, O = 'https://w.example.workers.dev';
let env, ipn = 0;
const reset = () => { env = { DB: d1(), RESEND_API_KEY: 'k', LINK_SECRET: 'secret', BISHOP_KEY: 'bee', MAIL_FROM: 'Rewind <r@mail.example>' }; mail = []; resend = () => 200; noMail = new Set(); };
const post = (fields, now = T0, h = {}) => handle(new Request(O + '/request', { method: 'POST', body: new URLSearchParams(fields).toString(),
  headers: { Origin: 'https://rewindsacramento.com', 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': `10.0.0.${++ipn}`, ...h } }), env, now);
const ask = { want: 'Banjo-Rama festival', station: 'kcra', from: '1985', to: '', email: 'Ann@Example.com' };
const link = m => /https:\S+\/mine\/\S+/.exec(m.text)[0];
const act = (url, body, now = T0) => handle(new Request(url, { method: 'POST', body: new URLSearchParams(body).toString() }), env, now);
const api = async (path, body, now = T0, key = 'bee') => { const r = await handle(new Request(O + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { Authorization: `Bearer ${key}` } }), env, now); return { code: r.status, ...(await r.json()) }; };
const rows = (sql, ...a) => env.DB.raw.prepare(sql).all(...a);
const confirmed = async (o = {}, now = T0) => { const n = mail.length; await post({ ...ask, ...o }, now); const u = link(mail[n]); const id = rows('SELECT id FROM requests ORDER BY rowid DESC LIMIT 1')[0].id; await act(u, { do: 'confirm', id }, now); return { u, id }; };
const tests = [];
const test = (n, f) => tests.push([n, f]);

test('ask, confirm, match, email, never repeat', async () => {
  let r = await post(ask); assert.equal(r.status, 303); assert.equal(r.headers.get('location'), 'https://rewindsacramento.com/request/sent/');
  assert.equal(mail.length, 1); assert.deepEqual(mail[0].to, ['ann@example.com']);
  assert(!/banjo|kcra|1985/i.test(mail[0].text + mail[0].subject), 'confirmation repeats what was typed');
  assert.deepEqual((await api('/api/open')).requests, []);                       // not confirmed yet
  const u = link(mail[0]); r = await handle(new Request(u), env, T0); const html = await r.text();
  assert.match(html, /Banjo-Rama/); assert.deepEqual((await api('/api/open')).requests, []);    // opening the link confirms nothing
  const id = rows('SELECT id FROM requests')[0].id; await act(u, { do: 'confirm', id });
  let open = await api('/api/open'); assert.equal(open.requests.length, 1); assert(!JSON.stringify(open).includes('example.com'), 'address given to bishop');
  assert.deepEqual({ s: open.requests[0].station, f: open.requests[0].year_from, t: open.requests[0].year_to }, { s: 'KCRA', f: 1985, t: 1985 });
  const m = { request: id, tape: 't0188', ia: 'rewind-t0188', title: 'Sacramento Television', youtube: 'abcdefghijk' };
  assert.equal((await api('/api/matches', { matches: [m] })).added, 1); assert.equal((await api('/api/matches', { matches: [m] })).added, 0);
  assert.equal((await api('/api/send', {})).sent, 1); const e = mail[1];
  for (const t of ['Banjo-Rama festival', 'KCRA, 1985', 'tapes/t0188/', 'archive.org/details/rewind-t0188', 'watch?v=abcdefghijk', '/mine/']) assert(e.text.includes(t), t);
  assert.equal(e.reply_to, 'rewindsacramento@protonmail.com');
  assert.equal((await api('/api/send', {}, T0 + 2 * DAY)).sent, 0); assert.deepEqual((await api('/api/open')).requests[0].seen, ['rewind-t0188']);
});
test('one email per person per night, two requests in one email', async () => {
  const a = await confirmed(); await post({ ...ask, want: 'Raleys jingle' }, T0 + 60); assert.equal(mail.length, 1);  // no second confirmation that day
  const id2 = rows(`SELECT id FROM requests WHERE want LIKE 'Ral%'`)[0].id; await act(a.u, { do: 'confirm', id: id2 });
  await api('/api/matches', { matches: [a.id, id2].map((r, i) => ({ request: r, tape: 't000' + i, ia: 'x' + i, title: 'T' + i })) });
  assert.equal((await api('/api/send', {})).sent, 1); assert.equal(mail.length, 2); assert.equal(mail[1].subject, 'We may have found what you asked for');
  await api('/api/matches', { matches: [{ request: a.id, tape: 't0009', ia: 'x9', title: 'T9' }] });
  assert.equal((await api('/api/send', {}, T0 + 3600)).sent, 0); assert.equal((await api('/api/send', {}, T0 + DAY)).sent, 1);
});
test('five emails, then the request is deleted and says so', async () => {
  const { id } = await confirmed();
  for (let i = 0; i < 6; i++) { await api('/api/matches', { matches: [{ request: id, tape: 't000' + i, ia: 'x' + i, title: 'T' }] }); await api('/api/send', {}, T0 + (i + 1) * DAY); }
  assert.equal(mail.length, 6); assert.match(mail[5].text, /last email/); assert(!/keep watching/.test(mail[5].text)); assert.match(mail[4].text, /keep watching/); assert.equal(rows('SELECT * FROM requests').length, 0);
});
test('many matches: five listed, all marked', async () => {
  const { id } = await confirmed();
  await api('/api/matches', { matches: Array.from({ length: 30 }, (_, i) => ({ request: id, tape: 't' + String(i).padStart(4, '0'), ia: 'x' + i, title: 'T' })) });
  await api('/api/send', {}); assert.equal(mail[1].text.match(/About the tape/g).length, 5); assert.match(mail[1].text, /25 more may match/);
  assert.equal((await api('/api/send', {}, T0 + DAY)).sent, 0);
});
test('email service trouble', async () => {
  const { id } = await confirmed(); const m = i => ({ matches: [{ request: id, tape: 't0001', ia: 'x' + i, title: 'T' }] });
  await api('/api/matches', m(1)); resend = () => 429;
  for (let d = 1; d <= 3; d++) assert.equal((await api('/api/send', {}, T0 + d * DAY)).refused, 1);
  assert.equal((await api('/api/status', null, T0 + 3 * DAY)).failed, 1);
  await api('/api/matches', m(2), T0 + 4 * DAY); resend = () => 'down'; assert.equal((await api('/api/send', {}, T0 + 4 * DAY)).unknown, 1);
  resend = () => 200; assert.equal((await api('/api/send', {}, T0 + 6 * DAY)).sent, 0);                   // may have arrived: never resent
  assert.equal((await api('/api/status', null, T0 + 6 * DAY)).stuck, 1); assert.equal(mail.length, 1);
  await api('/api/matches', m(3), T0 + 7 * DAY); let n = 0; resend = () => (n++ ? 200 : 500); assert.equal((await api('/api/send', {}, T0 + 7 * DAY)).sent, 1);
});
test('refused confirmation leaves nothing behind and can be tried again', async () => {
  resend = () => 403; assert.equal((await post(ask)).status, 502); assert.equal(rows('SELECT * FROM requests').length, 0);
  resend = () => 200; assert.equal((await post(ask)).status, 303); assert.equal(mail.length, 1);
});
test('limits on strangers, bots and floods', async () => {
  for (let i = 0; i < 9; i++) assert.equal((await post({ ...ask, want: 'thing number ' + i })).status, 303);
  assert.equal(mail.length, 1); assert.equal(rows('SELECT * FROM requests').length, LIMITS.perPerson);
  assert.equal((await post({ ...ask, leave_empty: 'x', email: 'bot@example.com' })).status, 303); assert.equal(mail.length, 1);
  assert.equal((await post(ask, T0, { Origin: 'https://evil.example' })).status, 403);
  for (let i = 0; i < 7; i++) { const r = await post({ ...ask, email: `p${i}@example.com` }, T0, { 'CF-Connecting-IP': '9.9.9.9' }); assert.equal(r.status, i < LIMITS.perIpPerDay ? 303 : 429); }
  let last; for (let i = 0; i < 40; i++) last = await post({ ...ask, email: `q${i}@example.com` });
  assert.equal(last.status, 503); assert.equal(mail.length, LIMITS.confirmPerDay);
  noMail.add('gmial.example'); assert.equal((await post({ ...ask, email: 'a@gmial.example' })).status, 400);
});
test('deleting does not reopen the confirmation limit; tidy-up', async () => {
  const { u } = await confirmed(); await act(u, { do: 'delete-all' }); assert.equal(rows('SELECT * FROM requests').length, 0);
  await tidy(env, T0 + 60); await post(ask, T0 + 120); assert.equal(mail.length, 1);
  await tidy(env, T0 + 3 * DAY); assert.equal(rows('SELECT * FROM people').length, 0);                    // unconfirmed gone, address gone
  await confirmed({}, T0 + 4 * DAY); await tidy(env, T0 + 300 * DAY); assert.equal(rows('SELECT * FROM requests').length, 1);
  await tidy(env, T0 + 371 * DAY); assert.equal(rows('SELECT * FROM people').length, 0);
});
test('private links and keys', async () => {
  const a = await confirmed(); const b = await confirmed({ email: 'bob@example.com' });
  await act(b.u, { do: 'delete', id: a.id }); assert.equal(rows('SELECT * FROM requests WHERE id = ?', a.id).length, 1, "deleted someone else's request");
  assert.equal((await handle(new Request(a.u.slice(0, -1) + (a.u.endsWith('0') ? '1' : '0')), env, T0)).status, 404);
  assert.equal((await api('/api/open', null, T0, 'wrong')).code, 401);
});
test('text people type is escaped; titles cannot carry links', async () => {
  const { u } = await confirmed({ want: '<script>alert(1)</script> tape' }); const h = await (await handle(new Request(u), env, T0)).text(); assert(!h.includes('<script>'));
  await confirmed({ want: 'news\r\nBcc: x@y.z show', email: 'c@example.com' }); assert(rows(`SELECT want FROM requests WHERE want LIKE 'news%'`)[0].want.indexOf('\n') < 0);
  const m = { request: 'a'.repeat(24), tape: 't0001', ia: 'x' }; assert.equal(cleanMatch({ ...m, title: 'win at www.evil.com' }).title, 'Tape t0001'); assert.equal(cleanMatch({ ...m, title: 'ok', ia: '../x' }), null); assert.equal(cleanMatch(null), null);
});
test('form rules', async () => {
  const f = o => readForm(new URLSearchParams({ ...ask, ...o }));
  assert(f({ want: 'Friends', station: '', from: '' }).error); assert(!f({ want: 'Friends' }).error); assert(f({ from: '85' }).error); assert(f({ email: 'a@b' }).error);
  assert.deepEqual([f({ from: '1990', to: '1985' }).from, f({ from: '1990', to: '1985' }).to], [1985, 1990]); assert(f({ want: 'x'.repeat(201) }).error);
});
test('stays under free D1 limit of 50 queries a call', async () => {
  for (let i = 0; i < 14; i++) await confirmed({ email: `p${i}@example.com` });
  const ids = rows('SELECT id FROM requests').map(r => r.id); await api('/api/matches', { matches: ids.map(r => ({ request: r, tape: 't0001', ia: 'x', title: 'T' })) });
  let sent = 0, more = true, calls = 0; while (more) { queries = 0; const r = await api('/api/send', {}); assert(queries < 50, `${queries} queries`); sent += r.sent; more = r.more; assert(++calls < 10); } assert.equal(sent, 14);
});
test('not set up, unknown addresses', async () => {
  assert.equal((await worker.fetch(new Request(O + '/request'), {})).status, 503); assert.equal((await handle(new Request(O + '/'), env, T0)).status, 302);
  await api('/api/done', {}); const s = await api('/api/status'); assert.equal(s.last_run, T0); assert.equal(s.open, 0);
});
test('duplicate and over-limit requests do not send spurious confirmation emails', async () => {
  await confirmed({}, T0);
  assert.equal(mail.length, 1);
  // Same request 2 days later (> 24h cooldown): still returns 303, inserts nothing, sends no email
  let r = await post(ask, T0 + 2 * DAY);
  assert.equal(r.status, 303);
  assert.equal(rows('SELECT * FROM requests').length, 1);
  assert.equal(mail.length, 1);
  // Fill up to 5 requests, then submit a 6th after > 24h cooldown: no email sent
  for (let i = 2; i <= LIMITS.perPerson; i++) await post({ ...ask, want: `Unique tape request ${i}` }, T0 + 2 * DAY);
  assert.equal(rows('SELECT * FROM requests').length, LIMITS.perPerson);
  const sentBefore = mail.length;
  r = await post({ ...ask, want: 'Sixth unique tape request' }, T0 + 4 * DAY);
  assert.equal(r.status, 303);
  assert.equal(rows('SELECT * FROM requests').length, LIMITS.perPerson);
  assert.equal(mail.length, sentBefore);
});
test('new-request note to the project: once, no address, never blocks the confirm', async () => {
  env.NOTIFY_TO = 'project@example.org';
  const notes = () => mail.filter(m => m.to[0] === 'project@example.org');
  const { u, id } = await confirmed();
  assert.equal(notes().length, 1); const n = notes()[0];
  assert.equal(n.subject, 'New website request'); assert.equal(n.key, `notify-${id}`); assert.equal(n.reply_to, undefined);
  for (const x of ['Banjo-Rama festival', 'KCRA', '1985', id]) assert(n.text.includes(x), x);
  assert(!/example\.com|\/mine\//i.test(n.text), 'address or private link in the note');
  await act(u, { do: 'confirm', id });                                   // confirming twice sends one note
  assert.equal(notes().length, 1);
  await post({ ...ask, email: 'bo@example.com' }); const u2 = link(mail.at(-1));
  const id2 = rows(`SELECT r.id FROM requests r JOIN people p ON p.id = r.person WHERE p.email = 'bo@example.com'`)[0].id;
  resend = () => 'down';                                                 // Resend unreachable: the confirm still works
  const r = await act(u2, { do: 'confirm', id: id2 }); assert.match(await r.text(), /Confirmed/);
  assert.equal(rows('SELECT status FROM requests WHERE id = ?', id2)[0].status, 'open');
});
test('note: visitor text quoted with links broken, Pacific times, confirmation keeps its reply-to', async () => {
  env.NOTIFY_TO = 'project@example.org';
  await confirmed({ want: 'see https://rewindsacramento.com.evil.example/x now' });
  assert.equal(mail[0].reply_to, 'rewindsacramento@protonmail.com');            // the confirmation email
  const n = mail.find(m => m.to[0] === 'project@example.org');
  assert.match(n.text, /Looking for: "see hxxps\[:\/\/\]rewindsacramento\[\.\]com\[\.\]evil\[\.\]example\/x now"/);
  assert(!/https?:\/\//i.test(/Looking for: .*/.exec(n.text)[0]), 'a live link in the visitor text');
  assert(n.text.indexOf('typed by a visitor') < n.text.indexOf('Looking for'), 'warning comes after the visitor text');
  assert.match(n.text, /Confirmed: .* (PST|PDT)\n/);
  assert.equal(defang('HTTP://a.b and www.c.d'), 'hxxp[://]a[.]b and www[.]c[.]d');
});
test('note: one per person a day, and the last one of the day says so', async () => {
  env.NOTIFY_TO = 'project@example.org';
  const notes = () => mail.filter(m => m.to[0] === 'project@example.org');
  const a = await confirmed(); await post({ ...ask, want: 'Raleys jingle' }, T0 + 60);
  const id2 = rows(`SELECT id FROM requests WHERE want LIKE 'Ral%'`)[0].id; await act(a.u, { do: 'confirm', id: id2 }, T0 + 60);
  assert.equal(notes().length, 1);                                              // same person, same day
  for (let i = 1; i < LIMITS.notifyPerDay; i++) await confirmed({ want: `Tape number ${i}`, email: `p${i}@example.com` });
  assert.equal(notes().length, LIMITS.notifyPerDay);
  assert(!/last note/.test(notes().at(-2).text)); assert.match(notes().at(-1).text, /today's last note/);
});
test('a stuck Resend does not hold up the confirm page', async () => {
  env.NOTIFY_TO = 'project@example.org';
  await post(ask); const u = link(mail[0]); const id = rows('SELECT id FROM requests')[0].id;
  const jobs = []; resend = () => 'hang';
  const r = await handle(new Request(u, { method: 'POST', body: new URLSearchParams({ do: 'confirm', id }).toString() }), env, T0, { waitUntil: p => jobs.push(p) });
  assert.match(await r.text(), /Confirmed/); assert.equal(jobs.length, 1);
  assert.equal(rows('SELECT status FROM requests')[0].status, 'open');
});
test('no NOTIFY_TO means no note; the daily cap holds', async () => {
  await confirmed(); assert.equal(mail.length, 1);
  env.NOTIFY_TO = 'project@example.org';
  for (let i = 0; i < LIMITS.notifyPerDay + 2; i++) await confirmed({ want: `Tape number ${i}`, email: `p${i}@example.com` });
  assert.equal(mail.filter(m => m.to[0] === 'project@example.org').length, LIMITS.notifyPerDay);
});
let bad = 0;
for (const [n, f] of tests) { reset(); try { await f(); } catch (e) { bad++; console.error(`FAIL ${n}\n  ${e.stack.split('\n').slice(0, 4).join('\n  ')}`); } }
console.log(bad ? `test-worker: ${bad} of ${tests.length} failed` : `test-worker: all ${tests.length} passed`);
process.exit(bad ? 1 : 0);
