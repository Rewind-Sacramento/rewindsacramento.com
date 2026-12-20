// Rewind TV's schedule (the channel): which tape plays when, for the website's
// /channel/ page and bishop's channel view. Both play from the same published
// file, /channel/schedule.json, so they always show the same tape at the same
// moment.
//
// Rules:
//   - Tapes play whole, back to back, in a shuffled order. A tape whose video
//     is in several parts plays them in order, one entry per part. Every tape
//     plays once before any tape repeats (a "pass").
//   - The schedule is extended at each build from the one already published,
//     never redrawn. Anything starting within FREEZE of the build stays exactly
//     as it was, so a viewer's copy can't go out of date while they watch.
//     Later entries are planned again from the same queue, so new tapes join
//     at the start of the next pass.
//   - A tape that left the catalog, or whose video changed, can't keep its
//     frozen slot. From that point the schedule is planned again (there is no
//     gap), and viewers' copies catch up at their next refresh.
//   - A tape missing from one night's catalog keeps its place in the current
//     pass, and plays when it's back. Tapes still missing at the end of the
//     pass are dropped from the queue.
//   - The schedule reaches HORIZON past the build, so players keep going for
//     days if builds stop.
//
// Times are Unix seconds (UTC). Pure functions only; the build wraps them.

export const SCHEMA = 1;
export const FREEZE = 6 * 3600;
export const HORIZON = 3 * 86400;
export const KEEP_PAST = 3600;
export const MAX_SECONDS = 12 * 3600;
export const MAX_PARTS = 20;

// Same rule as export-public.js, check-catalog.js and bishop's rewind_tv_stats.py.
export const VIDEO_FILE = /^[A-Za-z0-9._()\- ]+(?:\/[A-Za-z0-9._()\- ]+)*\.mp4$/;
const goodPart = p => p && typeof p.file === 'string' && VIDEO_FILE.test(p.file) && !p.file.includes('..') &&
  typeof p.seconds === 'number' && p.seconds >= 60 && p.seconds <= MAX_SECONDS;

// Tapes the channel can play, with their video parts.
export function playable(tapes) {
  const out = [];
  for (const t of tapes || []) {
    const v = t && t.video;
    if (!Array.isArray(v) || !v.length || v.length > MAX_PARTS || !v.every(goodPart)) continue;
    out.push({ id: t.id, ia: t.ia_identifier, title: t.title, parts: v.map(p => ({ file: p.file, seconds: p.seconds })) });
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
const isPartNo = v => v === undefined || (Number.isInteger(v) && v >= 1 && v <= MAX_PARTS);

// A previously published schedule, or null if it isn't one we can trust.
export function readPrevious(prev) {
  if (!prev || typeof prev !== 'object' || prev.schema !== SCHEMA) return null;
  if (!Number.isInteger(prev.pass) || prev.pass < 0) return null;
  if (!Array.isArray(prev.queue) || !prev.queue.every(isStr)) return null;
  if (!Array.isArray(prev.entries)) return null;
  for (const e of prev.entries) {
    if (!e || !Number.isInteger(e.start) || typeof e.seconds !== 'number' || !(e.seconds > 0) ||
        !isStr(e.id) || !isStr(e.ia) || !isStr(e.file) || !isPartNo(e.part) || !isPartNo(e.parts)) return null;
  }
  return prev;
}

// Entries grouped into airings: one per tape played, holding its parts.
function airings(entries) {
  const out = [];
  for (const e of [...entries].sort((a, b) => a.start - b.start)) {
    const cur = out[out.length - 1];
    if (cur && e.id === cur[0].id && e.part > 1 && e.part === cur[cur.length - 1].part + 1) cur.push(e);
    else out.push([e]);
  }
  return out;
}

const endOf = a => a[a.length - 1].start + Math.ceil(a[a.length - 1].seconds);

// Only these fields are ever published.
function entry(start, item, i) {
  const p = item.parts[i];
  const e = { start, id: item.id, ia: item.ia, file: p.file, seconds: p.seconds, title: item.title };
  if (item.parts.length > 1) { e.part = i + 1; e.parts = item.parts.length; }
  return e;
}

export function buildSchedule(previous, tapes, now) {
  now = Math.floor(now);
  const pool = new Map(playable(tapes).map(t => [t.id, t]));
  const prev = readPrevious(previous);
  const unchanged = a => {
    const t = pool.get(a[0].id);
    return t && t.ia === a[0].ia && t.parts.length === a.length &&
      a.every((e, i) => e.file === t.parts[i].file && Math.abs(e.seconds - t.parts[i].seconds) < 0.5);
  };

  let pass = prev ? prev.pass : 0;
  const kept = [];
  const replan = [];
  let hole = null;      // start of the first frozen airing that can't stay
  for (const a of prev ? airings(prev.entries) : []) {
    if (endOf(a) <= now - KEEP_PAST) continue;                  // long over
    const frozen = a[0].start < now + FREEZE && hole === null;
    if (frozen && unchanged(a)) {
      a.forEach((e, i) => kept.push(entry(e.start, pool.get(e.id), i)));
      continue;
    }
    if (frozen && endOf(a) <= now) continue;                    // already over: no need to replan
    if (frozen) hole = a[0].start;
    replan.push(a[0].id);                                        // plan this airing again
  }
  // One airing in the schedule or one id in the queue per play still owed: never de-duplicate.
  let queue = [...replan, ...(prev ? prev.queue : [])];

  const last = kept[kept.length - 1];
  let t = hole !== null ? hole : last ? last.start + Math.ceil(last.seconds) : now;
  t = Math.max(t, now);
  let lastId = last ? last.id : null;
  let missing = [];      // queued tapes not in tonight's catalog: kept for later in this pass
  const added = [];
  while (t < now + HORIZON && pool.size) {
    if (!queue.length) {
      pass++;
      missing = [];        // tapes still missing at the end of a pass are dropped
      queue = shuffle([...pool.keys()], pass);
      if (queue.length > 1 && queue[0] === lastId) [queue[0], queue[1]] = [queue[1], queue[0]];
    }
    const id = queue.shift();
    const item = pool.get(id);
    if (!item) { missing.push(id); continue; }
    item.parts.forEach((p, i) => {
      added.push(entry(t, item, i));
      t += Math.ceil(p.seconds);
    });
    lastId = id;
  }
  return { schema: SCHEMA, generated: now, pass, queue: [...missing, ...queue], entries: [...kept, ...added] };
}
