// Tests for scripts/schedule.mjs. Run by `npm test`.
import { buildSchedule, readPrevious, FREEZE, HORIZON } from './schedule.mjs';

let failed = 0;
const ok = (cond, msg) => { if (!cond) { failed++; console.error('FAIL: ' + msg); } };
const copy = x => JSON.parse(JSON.stringify(x));

const tape = (id, ...secs) => ({
  id, title: 'Tape ' + id, ia_identifier: 'item-' + id,
  video: secs.map((s, i) => ({ file: `${id}${secs.length > 1 ? '.' + (i + 1) : ''}.mp4`, seconds: s }))
});
const tapes = [tape('t0001', 7200), tape('t0002', 3600), tape('c0003', 1800), tape('t0004', 5400),
  { id: 'c0005', title: 'No video', ia_identifier: 'item-c0005', video: null }];
const T0 = 1_800_000_000;
const playingAt = (s, t) => s.entries.find(e => e.start <= t && t < e.start + e.seconds);
const backToBack = s => s.entries.every((e, i) => i === 0 || e.start === s.entries[i - 1].start + Math.ceil(s.entries[i - 1].seconds));

// ---- a fresh schedule ----
const s1 = buildSchedule(null, tapes, T0);
ok(s1.entries[0].start === T0, 'fresh schedule starts at the build time');
ok(backToBack(s1), 'entries are back to back');
ok(s1.entries.at(-1).start + s1.entries.at(-1).seconds >= T0 + HORIZON, 'schedule reaches the horizon');
ok(!s1.entries.some(e => e.id === 'c0005'), 'a tape with no video is never scheduled');
ok(s1.entries.slice(0, 4).map(e => e.id).sort().join() === 'c0003,t0001,t0002,t0004', 'first four entries are one full pass');
ok(s1.entries.every((e, i) => i === 0 || e.id !== s1.entries[i - 1].id), 'no tape plays twice in a row');
ok(JSON.stringify(buildSchedule(null, tapes, T0)) === JSON.stringify(s1), 'deterministic');
ok(s1.entries.every(e => Object.keys(e).every(k => ['start', 'id', 'ia', 'file', 'seconds', 'title'].includes(k))), 'single-part entries carry only the public fields');

// ---- rebuilding keeps the frozen window exactly ----
const T1 = T0 + 3600;
const s2 = buildSchedule(copy(s1), tapes, T1);
for (let t = T1; t < T1 + FREEZE; t += 600) ok(playingAt(s1, t)?.id === playingAt(s2, t)?.id, `same tape at +${t - T1}s after a rebuild`);
ok(s2.entries.at(-1).start + s2.entries.at(-1).seconds >= T1 + HORIZON, 'rebuild reaches the new horizon');

// ---- many rebuilds: every tape plays once per pass, and passes reshuffle ----
function simulate(list, days, stepHours) {
  let s = null;
  const aired = new Map();          // start -> id, as it actually played
  for (let t = T0; t < T0 + days * 86400; t += stepHours * 3600) {
    s = buildSchedule(s && copy(s), list, t);
    for (const e of s.entries) if (e.start < t + stepHours * 3600 && (!e.part || e.part === 1)) aired.set(e.start, e.id);
  }
  return [...aired.entries()].sort((a, b) => a[0] - b[0]).map(x => x[1]);
}
const many = Array.from({ length: 60 }, (_, i) => tape('t' + String(1000 + i), 3600 + (i * 977) % 18000));
for (const [label, step] of [['daily', 24], ['hourly', 1], ['every 7 hours', 7]]) {
  const order = simulate(many, 60, step);
  const counts = {};
  order.forEach(id => { counts[id] = (counts[id] || 0) + 1; });
  const vals = Object.values(counts);
  ok(Object.keys(counts).length === many.length, `${label}: every tape airs`);
  ok(Math.max(...vals) - Math.min(...vals) <= 1, `${label}: play counts differ by at most 1 (got ${Math.min(...vals)}-${Math.max(...vals)})`);
  for (let p = 0; p + many.length <= order.length; p += many.length) {
    ok(new Set(order.slice(p, p + many.length)).size === many.length, `${label}: pass starting at airing ${p} has no repeats`);
  }
}
// A small catalog (shorter than the horizon) keeps reshuffling.
const smallOrder = simulate(tapes, 20, 1);
const passes = [];
for (let p = 0; p + 4 <= smallOrder.length; p += 4) passes.push(smallOrder.slice(p, p + 4).join());
ok(passes.every(p => new Set(p.split(',')).size === 4), 'small catalog: every pass plays each tape once');
ok(new Set(passes).size > 3, 'small catalog: passes are reshuffled');

// ---- a tape removed from the catalog (or missing for a night) ----
const gone = s1.entries[1].id;
const s3 = buildSchedule(copy(s1), tapes.filter(t => t.id !== gone), T0 + 60);
ok(!s3.entries.some(e => e.id === gone), 'removed tape is gone from the schedule');
ok(s3.entries[0].id === s1.entries[0].id && s3.entries[0].start === s1.entries[0].start, 'tape playing now is untouched');
ok(backToBack(s3), 'no gap where the removed tape was');
// With a catalog longer than the horizon (like the real one, ~380 hours), a tape
// missing for a night keeps its place in the pass and plays once it's back.
const m1 = buildSchedule(null, many, T0);
const away = m1.entries[1].id;
const m2 = buildSchedule(copy(m1), many.filter(t => t.id !== away), T0 + 60);
ok(!m2.entries.some(e => e.id === away) && m2.queue.includes(away), 'a missing tape keeps its place in the pass');
const m3 = buildSchedule(copy(m2), many, T0 + 86400);
ok(m3.entries.some(e => e.id === away), 'when it comes back, it plays in the same pass');
ok(backToBack(m2), 'no gap where the missing tape was');

// ---- a tape whose video changed length while frozen ----
const changed = s1.entries[0].id;
const s4 = buildSchedule(copy(s1), tapes.map(t => t.id === changed ? tape(changed, 999) : t), T0 + 60);
ok(!s4.entries.some(e => e.id === changed && e.seconds !== 999), 'changed video is not kept at its old length');
ok(s4.entries[0].start === T0 + 60 && backToBack(s4), 'the schedule is planned again from now, with no gap');

// ---- multi-part tapes ----
const parts = [tape('c0052', 2253, 1485), tape('t0002', 3600)];
const s5 = buildSchedule(null, parts, T0);
const c52 = s5.entries.filter(e => e.id === 'c0052');
ok(c52[0].part === 1 && c52[1].part === 2 && c52[0].parts === 2, 'parts are numbered');
ok(c52[1].start === c52[0].start + 2253, 'part 2 follows part 1 directly');
ok(c52[0].file === 'c0052.1.mp4' && c52[1].file === 'c0052.2.mp4', 'parts play in order');
const p1 = c52[0];
const s6 = buildSchedule(copy(s5), parts, p1.start + 60);
ok(s6.entries.some(e => e.id === 'c0052' && e.part === 2 && e.start === p1.start + 2253), 'a frozen airing keeps all its parts');
const sim = simulate(parts, 10, 5);
ok(sim.filter(id => id === 'c0052').length >= sim.filter(id => id === 't0002').length - 1, 'multi-part tapes keep their share of airings');

// ---- new tapes join later, not inside the frozen window ----
const s7 = buildSchedule(copy(s1), [...tapes, tape('t0099', 600)], T0 + 60);
ok(!s7.entries.some(e => e.id === 't0099' && e.start < T0 + 60 + FREEZE), 'new tape does not appear inside the frozen window');
const s7b = buildSchedule(copy(s7), [...tapes, tape('t0099', 600)], T0 + 2 * 86400);
ok(s7b.entries.some(e => e.id === 't0099'), 'new tape joins at the next pass');

// ---- untrusted input ----
ok(readPrevious({ schema: 1, pass: 0, queue: [], entries: [{ start: 'x' }] }) === null, 'bad previous schedule rejected');
ok(readPrevious({ schema: 2, pass: 0, queue: [], entries: [] }) === null, 'unknown schema rejected');
const extra = copy(s1); extra.entries[0].evil = '<script>';
ok(!('evil' in buildSchedule(extra, tapes, T0 + 60).entries[0]), 'extra keys in the published schedule are not carried over');
const evil = [{ ...tape('t0010', 3600), video: [{ file: '../../x.mp4', seconds: 3600 }] },
  { ...tape('t0011', 3600), video: [{ file: 'a.mp4?x=1', seconds: 3600 }] },
  { ...tape('t0012', 3600), video: [{ file: 'ok.mp4', seconds: 10 }] },
  { ...tape('t0013', 3600), video: [{ file: 'ok.mp4', seconds: 'long' }] },
  { ...tape('t0014', 3600), video: { file: 'ok.mp4', seconds: 3600 } }];
ok(buildSchedule(null, evil, T0).entries.length === 0, 'bad file names, lengths and shapes are refused');

// ---- after builds stop for longer than the horizon, it restarts at the build time ----
const s8 = buildSchedule(copy(s1), tapes, T0 + 10 * 86400);
ok(s8.entries[0].start === T0 + 10 * 86400, 'restarts at the build time after the old schedule ran out');

if (failed) { console.error(`test-schedule: ${failed} failed`); process.exit(1); }
console.log('test-schedule: all passed');
