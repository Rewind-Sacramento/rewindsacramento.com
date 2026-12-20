// Rewind TV's schedule (the channel): which tape plays when, for the website's /channel/
// page and bishop's channel view. Both play from the same published file,
// /channel/schedule.json, so they always show the same tape at the same moment.
//
// Rules:
//   - Tapes play whole, back to back, in a shuffled order. Every tape with a
//     playable video plays once before any tape repeats (a "pass").
//   - The schedule is extended at each build from the one already published,
//     never redrawn. Anything starting within FREEZE of the build stays exactly
//     as it was, so a viewer's copy can't go out of date while they watch.
//     Later entries are planned again from the same queue, so new tapes join
//     at the start of the next pass.
//   - A tape that left the catalog, or whose video file or length changed, is
//     dropped. Inside FREEZE that leaves a gap (the players show a station
//     break); later it is simply planned around.
//   - The schedule reaches HORIZON past the build, so players keep going for
//     days if builds stop.
//
// Times are Unix seconds (UTC). Pure functions only; the build wraps them.

export const SCHEMA = 1;
export const FREEZE = 6 * 3600;
export const HORIZON = 3 * 86400;
export const KEEP_PAST = 3600;
export const MAX_SECONDS = 12 * 3600;

// Same rule as export-public.js and check-catalog.js.
export const VIDEO_FILE = /^[A-Za-z0-9._()\- ]+(?:\/[A-Za-z0-9._()\- ]+)*\.mp4$/;

// Tapes the channel can play: those with a valid video, as schedule rows.
export function playable(tapes) {
  const out = [];
  for (const t of tapes || []) {
    const v = t && t.video;
    if (!v || typeof v.file !== 'string' || !VIDEO_FILE.test(v.file) || v.file.includes('..')) continue;
    if (!(typeof v.seconds === 'number' && v.seconds >= 60 && v.seconds <= MAX_SECONDS)) continue;
    out.push({ id: t.id, ia: t.ia_identifier, file: v.file, seconds: v.seconds, title: t.title });
  }
  return out;
}

// A small seeded PRNG, so a pass's order can be reproduced from its number.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(ids, pass) {
  const out = [...ids].sort();
  const rand = mulberry32(Math.imul(pass + 1, 2654435761));
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const isStr = v => typeof v === 'string' && v.length > 0 && v.length <= 600;

// A previously published schedule, or null if it isn't one we can trust.
export function readPrevious(prev) {
  if (!prev || typeof prev !== 'object' || prev.schema !== SCHEMA) return null;
  if (!Number.isInteger(prev.pass) || prev.pass < 0) return null;
  if (!Array.isArray(prev.queue) || !prev.queue.every(isStr)) return null;
  if (!Array.isArray(prev.entries)) return null;
  for (const e of prev.entries) {
    if (!e || !Number.isInteger(e.start) || typeof e.seconds !== 'number' || !(e.seconds > 0) ||
        !isStr(e.id) || !isStr(e.ia) || !isStr(e.file)) return null;
  }
  return prev;
}

export function buildSchedule(previous, tapes, now) {
  now = Math.floor(now);
  const pool = new Map(playable(tapes).map(t => [t.id, t]));
  const prev = readPrevious(previous);
  const unchanged = e => {
    const t = pool.get(e.id);
    return t && t.ia === e.ia && t.file === e.file && Math.abs(t.seconds - e.seconds) < 0.5;
  };

  let pass = prev ? prev.pass : 0;
  const kept = [];
  const replan = [];
  for (const e of prev ? [...prev.entries].sort((a, b) => a.start - b.start) : []) {
    if (e.start + e.seconds <= now - KEEP_PAST) continue;            // long over
    if (e.start < now + FREEZE) {                                     // frozen
      if (unchanged(e)) kept.push({ ...e, title: pool.get(e.id).title });
      continue;
    }
    if (pool.has(e.id) && !replan.includes(e.id)) replan.push(e.id); // plan again
  }
  let queue = [...replan, ...(prev ? prev.queue : []).filter(id => !replan.includes(id))]
    .filter((id, i, a) => pool.has(id) && a.indexOf(id) === i);

  const last = kept[kept.length - 1];
  let t = last ? Math.max(last.start + Math.ceil(last.seconds), now) : now;
  let lastId = last ? last.id : null;
  const added = [];
  while (t < now + HORIZON && pool.size) {
    if (!queue.length) {
      pass++;
      queue = shuffle([...pool.keys()], pass);
      if (queue.length > 1 && queue[0] === lastId) [queue[0], queue[1]] = [queue[1], queue[0]];
    }
    const v = pool.get(queue.shift());
    added.push({ start: t, id: v.id, ia: v.ia, file: v.file, seconds: v.seconds, title: v.title });
    t += Math.ceil(v.seconds);
    lastId = v.id;
  }
  return { schema: SCHEMA, generated: now, pass, queue, entries: [...kept, ...added] };
}
