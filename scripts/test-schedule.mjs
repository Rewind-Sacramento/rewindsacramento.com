// Tests for scripts/schedule.mjs. Run by `npm test`.
import { buildSchedule, readPrevious, FREEZE, HORIZON } from './schedule.mjs';

let failed = 0;
const ok = (cond, msg) => { if (!cond) { failed++; console.error('FAIL: ' + msg); } };

const tape = (id, seconds, extra = {}) => ({
  id, title: 'Tape ' + id, ia_identifier: 'item-' + id,
  video: { file: id + '.mp4', seconds }, ...extra
});
const tapes = [tape('t0001', 7200), tape('t0002', 3600), tape('c0003', 1800), tape('t0004', 5400),
  { id: 'c0005', title: 'No video', ia_identifier: 'item-c0005', video: null }];
const T0 = 1_800_000_000;

// Fresh schedule: starts now, back to back, covers the horizon, skips tapes without video.
const s1 = buildSchedule(null, tapes, T0);
ok(s1.entries[0].start === T0, 'fresh schedule starts at the build time');
ok(s1.entries.every((e, i) => i === 0 || e.start === s1.entries[i - 1].start + Math.ceil(s1.entries[i - 1].seconds)), 'entries are back to back');
const end1 = s1.entries.at(-1).start + s1.entries.at(-1).seconds;
ok(end1 >= T0 + HORIZON, 'schedule reaches the horizon');
ok(!s1.entries.some(e => e.id === 'c0005'), 'a tape with no video is never scheduled');
// Each pass plays every tape once before repeats.
const firstPass = s1.entries.slice(0, 4).map(e => e.id).sort().join();
ok(firstPass === 'c0003,t0001,t0002,t0004', 'first four entries are one full pass');
ok(s1.entries.every((e, i) => i === 0 || e.id !== s1.entries[i - 1].id), 'no tape plays twice in a row');

// Rebuild an hour later: everything inside the freeze window is unchanged.
const T1 = T0 + 3600;
const s2 = buildSchedule(JSON.parse(JSON.stringify(s1)), tapes, T1);
const frozen1 = s1.entries.filter(e => e.start < T1 + FREEZE && e.start + e.seconds > T1 - 3600);
ok(JSON.stringify(s2.entries.slice(0, frozen1.length)) === JSON.stringify(frozen1), 'frozen entries kept exactly');
const playingAt = (s, t) => s.entries.find(e => e.start <= t && t < e.start + e.seconds);
for (let t = T1; t < T1 + FREEZE; t += 600) ok(playingAt(s1, t)?.id === playingAt(s2, t)?.id, `same tape at +${t - T1}s after a rebuild`);
ok(s2.entries.at(-1).start + s2.entries.at(-1).seconds >= T1 + HORIZON, 'rebuild reaches the new horizon');

// Same inputs, same schedule.
ok(JSON.stringify(buildSchedule(null, tapes, T0)) === JSON.stringify(s1), 'deterministic');

// A tape removed from the catalog: dropped from the frozen window (gap), never scheduled again.
const gone = s1.entries[1].id;
const s3 = buildSchedule(JSON.parse(JSON.stringify(s1)), tapes.filter(t => t.id !== gone), T0 + 60);
ok(!s3.entries.some(e => e.id === gone), 'removed tape is gone from the schedule');
ok(s3.entries[0].id === s1.entries[0].id && s3.entries[0].start === s1.entries[0].start, 'tape playing now is untouched');
ok(!s3.queue.includes(gone), 'removed tape is gone from the queue');

// A tape whose video changed length is dropped from the frozen window.
const changed = s1.entries[0].id;
const s4 = buildSchedule(JSON.parse(JSON.stringify(s1)), tapes.map(t => t.id === changed ? tape(changed, 999) : t), T0 + 60);
ok(!(s4.entries[0].id === changed && s4.entries[0].start === T0), 'changed video is not kept at its old length');

// A new tape joins later, not inside the frozen window.
const s5 = buildSchedule(JSON.parse(JSON.stringify(s1)), [...tapes, tape('t0099', 600)], T0 + 60);
ok(!s5.entries.some(e => e.id === 't0099' && e.start < T0 + 60 + FREEZE - 7200), 'new tape does not appear inside the frozen window');
ok(s5.entries.some(e => e.id === 't0099'), 'new tape is scheduled within the horizon');

// A broken previous schedule is ignored (fresh start), not trusted.
ok(readPrevious({ schema: 1, pass: 0, queue: [], entries: [{ start: 'x' }] }) === null, 'bad previous schedule rejected');
ok(readPrevious({ schema: 2, pass: 0, queue: [], entries: [] }) === null, 'unknown schema rejected');
ok(buildSchedule({ junk: true }, tapes, T0).entries[0].start === T0, 'junk previous schedule means a fresh start');

// Bad video data never reaches the schedule.
const evil = [tape('t0010', 3600, { video: { file: '../../x.mp4', seconds: 3600 } }),
  tape('t0011', 3600, { video: { file: 'a.mp4?x=1', seconds: 3600 } }),
  tape('t0012', 3600, { video: { file: 'ok.mp4', seconds: 10 } }),
  tape('t0013', 3600, { video: { file: 'ok.mp4', seconds: 'long' } })];
ok(buildSchedule(null, evil, T0).entries.length === 0, 'bad file names and lengths are refused');

// After a long pause in builds (schedule ran out), it restarts at the build time.
const s6 = buildSchedule(JSON.parse(JSON.stringify(s1)), tapes, T0 + 10 * 86400);
ok(s6.entries[0].start === T0 + 10 * 86400, 'restarts at the build time after the old schedule ran out');

if (failed) { console.error(`test-schedule: ${failed} failed`); process.exit(1); }
console.log('test-schedule: all passed');
