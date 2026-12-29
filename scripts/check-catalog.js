// Refuses to build if catalog.json holds anything outside the public allowlist
// or any value outside the expected shape, or if checked transcript files fail
// validation. The tape-field list must match PUBLIC_FIELDS in rewind-tracker's
// data/export-public.js.
//
// Usage: node scripts/check-catalog.js <catalog.json> [transcripts_dir]
//
// This protects the SITE: a failed check means nothing deploys. It cannot
// un-publish a bad catalog that was already pushed to this public repo, so the
// job that commits catalog.json must run this same check BEFORE committing.

import fs from 'node:fs';
import path from 'node:path';

const file = process.argv[2] || 'src/_data/catalog.json';
const transcriptsDir = process.argv[3] || '';
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_TRANSCRIPT_BYTES = 5 * 1024 * 1024;
const MAX_TOTAL_TRANSCRIPT_BYTES = 200 * 1024 * 1024;
const PUBLIC_TRANSCRIPT_FILE = /^((?:[tcb]|vc)\d{4})\.txt$/;

const TOP = ['schema', 'totals', 'tapes'];
const TOTALS = ['all', 'published', 'by_type', 'by_format', 'by_stage'];
const TYPES = ['off-air', 'commercial', 'home-video'];
const FORMATS = ['VHS', 'Betamax', 'VHS-C', 'S-VHS', 'Video8', 'Hi8', 'Audio Cassette', '8-Track'];
const STAGES = ['Labeled', 'Captured', 'Metadata Identified', 'Internet Archive Edit',
  'Internet Archive Uploaded', 'YouTube Commercial Segments Edit',
  'YouTube Individual Commercial Edit', 'Workflow Completed', 'Unknown'];
const CONFIDENCE = ['confirmed', 'probable', 'estimated', 'unknown'];
const SPEEDS = ['', 'SP', 'LP', 'EP', 'SLP', 'Beta I', 'Beta II', 'Beta III', 'unknown'];

// field: [type, max length for strings]
const TAPE = {
  id: ['string'], type: ['string'], format: ['string'],
  title: ['string', 500], description: ['string', 20000],
  stations: ['array'], network: ['string', 200], market: ['string', 200],
  market_city: ['string', 100], market_state: ['string', 50], national: ['boolean'],
  content_date: ['string', 100], content_year: ['number|null'], content_month: ['number|null'],
  date_confidence: ['string'], duration_minutes: ['number|null'], recording_speed: ['string'],
  digitized: ['string'], ia_identifier: ['string'], youtube: ['array']
};
// Optional fields: may be missing (older catalogs), but if present must be valid.
// video: the MP4s on IA that Rewind TV plays, as parts in order, with lengths in seconds.
// has_transcript: true when a checked public transcript exists in transcripts/<id>.txt.
// contents: the shows and ads named in that transcript's checked list, with times in seconds.
const OPTIONAL = { video: ['array|null'], has_transcript: ['boolean'], contents: ['array'] };
const CONTENTS_KEYS = ['t', 'end', 'kind', 'text'];
const isTime = n => Number.isInteger(n) && n >= 0 && n <= 86400;
const VIDEO_FILE = /^[A-Za-z0-9._()\- ]+(?:\/[A-Za-z0-9._()\- ]+)*\.mp4$/;
// Only the video URL forms the site knows how to embed.
const YOUTUBE_URL = /^https:\/\/(?:youtu\.be\/[A-Za-z0-9_-]{11}(?:\?t=\d+s?)?|(?:www\.)?youtube\.com\/(?:watch\?v=[A-Za-z0-9_-]{11}(?:&t=\d+s?)?|(?:embed|live|shorts)\/[A-Za-z0-9_-]{11}))$/;

const errors = [];
const fail = msg => errors.push(msg);
const own = (o, k) => o !== null && typeof o === 'object' && Object.hasOwn(o, k);
const kind = v => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
const isCount = n => Number.isInteger(n) && n >= 0 && n < 1e6;
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

let cat;
try {
  if (fs.statSync(file).size > MAX_BYTES) throw new Error(`larger than ${MAX_BYTES} bytes`);
  cat = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch (e) {
  console.error(`check-catalog: cannot read ${file}: ${e.message}`);
  process.exit(1);
}
if (!isObj(cat)) { console.error('check-catalog: catalog is not an object'); process.exit(1); }

for (const k of Object.keys(cat)) if (!TOP.includes(k)) fail(`unknown top-level key "${k}"`);
if (cat.schema !== 1) fail(`unexpected schema ${cat.schema}`);
if (!Array.isArray(cat.tapes) || cat.tapes.length === 0) fail('no tapes');

// ---- totals: fixed keys only, counts only ----
const tot = isObj(cat.totals) ? cat.totals : (fail('totals missing'), {});
for (const k of Object.keys(tot)) if (!TOTALS.includes(k)) fail(`unknown totals key "${k}"`);
if (!isCount(tot.all) || !isCount(tot.published)) fail('totals.all/published should be counts');
const groups = { by_type: TYPES, by_format: FORMATS };
for (const [g, allowed] of Object.entries(groups)) {
  const grp = isObj(tot[g]) ? tot[g] : (fail(`totals.${g} missing`), {});
  for (const [k, v] of Object.entries(grp)) {
    if (!allowed.includes(k)) fail(`totals.${g} has unknown key "${k}"`);
    if (!isObj(v) || Object.keys(v).some(x => x !== 'all' && x !== 'published') ||
        !isCount(v.all) || !isCount(v.published)) fail(`totals.${g}.${k} should be {all, published} counts`);
  }
}
const stages = isObj(tot.by_stage) ? tot.by_stage : (fail('totals.by_stage missing'), {});
for (const [k, v] of Object.entries(stages)) {
  if (!STAGES.includes(k)) fail(`totals.by_stage has unknown key "${k}"`);
  if (!isCount(v)) fail(`totals.by_stage.${k} should be a count`);
}
if (Array.isArray(cat.tapes) && tot.published !== cat.tapes.length) fail('totals.published does not match the tape count');

// ---- tapes ----
const seen = new Set();
const expectedTranscripts = new Set();
for (const t of Array.isArray(cat.tapes) ? cat.tapes : []) {
  if (!isObj(t)) { fail('a tape entry is not an object'); continue; }
  const id = typeof t.id === 'string' && /^(?:[tchb]|vc)\d{4}$/.test(t.id) ? t.id : '(bad id)';
  for (const k of Object.keys(t)) if (!own(TAPE, k) && !own(OPTIONAL, k)) fail(`${id}: unknown key "${k}"`);
  for (const k of Object.keys(TAPE)) {
    const [want, max] = TAPE[k];
    if (!own(t, k) || !want.split('|').includes(kind(t[k]))) { fail(`${id}: ${k} should be ${want}`); continue; }
    if (max && t[k].length > max) fail(`${id}: ${k} longer than ${max}`);
  }
  if (id === '(bad id)') fail('bad tape ID');
  if (seen.has(id)) fail(`${id}: duplicate`);
  seen.add(id);
  if (!TYPES.includes(t.type)) fail(`${id}: bad type`);
  // rewind-tracker leaves these out; a vc or b ID doesn't show one, so check here too
  if (t.type === 'home-video') fail(`${id}: home video can't be in the public catalog`);
  if (!FORMATS.includes(t.format)) fail(`${id}: bad format`);
  if (!CONFIDENCE.includes(t.date_confidence)) fail(`${id}: bad date_confidence`);
  if (!SPEEDS.includes(t.recording_speed)) fail(`${id}: bad recording_speed`);
  if (t.content_year !== null && !(Number.isInteger(t.content_year) && t.content_year >= 1950 && t.content_year <= 2100)) fail(`${id}: bad content_year`);
  if (t.content_month !== null && !(Number.isInteger(t.content_month) && t.content_month >= 1 && t.content_month <= 12)) fail(`${id}: bad content_month`);
  if (t.duration_minutes !== null && !(Number.isInteger(t.duration_minutes) && t.duration_minutes > 0 && t.duration_minutes <= 1440)) fail(`${id}: bad duration_minutes`);
  if (t.digitized !== '' && !(/^\d{4}-\d{2}-\d{2}$/.test(t.digitized) && !Number.isNaN(Date.parse(t.digitized)))) fail(`${id}: digitized should be YYYY-MM-DD`);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(t.ia_identifier || '')) fail(`${id}: bad ia_identifier`);
  if (Array.isArray(t.stations)) {
    if (t.stations.length > 30) fail(`${id}: too many stations`);
    for (const s of t.stations) if (typeof s !== 'string' || !s || s.length > 60) fail(`${id}: bad station`);
  }
  if (own(t, 'video') && t.video !== null) {
    if (!Array.isArray(t.video) || t.video.length < 1 || t.video.length > 20) fail(`${id}: video should be a list of 1 to 20 parts`);
    else for (const v of t.video) {
      if (!isObj(v) || Object.keys(v).some(k => k !== 'file' && k !== 'seconds')) { fail(`${id}: bad video part`); continue; }
      if (typeof v.file !== 'string' || v.file.length > 300 || !VIDEO_FILE.test(v.file) || v.file.includes('..')) fail(`${id}: bad video file`);
      if (typeof v.seconds !== 'number' || !(v.seconds >= 60 && v.seconds <= 12 * 3600)) fail(`${id}: bad video length`);
    }
  }
  if (own(t, 'has_transcript')) {
    if (typeof t.has_transcript !== 'boolean') fail(`${id}: has_transcript should be boolean`);
    else if (t.has_transcript) {
      if (t.type === 'home-video' || id.startsWith('h')) fail(`${id}: home-video tape cannot have a public transcript`);
      else if (id !== '(bad id)') expectedTranscripts.add(id);
    }
  }
  if (own(t, 'contents')) {
    const list = t.contents;
    if (t.has_transcript !== true) fail(`${id}: contents without a public transcript`);
    if (!Array.isArray(list) || list.length < 1 || list.length > 2000) fail(`${id}: contents should be a list of 1 to 2000 entries`);
    else {
      let last = 0;
      for (const c of list) {
        if (!isObj(c) || Object.keys(c).some(k => !CONTENTS_KEYS.includes(k))) { fail(`${id}: bad contents entry`); continue; }
        if (!isTime(c.t) || c.t < last) fail(`${id}: contents times should be in order`); else last = c.t;
        if (c.kind === 'ads' ? !isTime(c.end) || c.end < c.t : c.kind !== 'show' || own(c, 'end')) fail(`${id}: bad contents kind or end`);
        if (typeof c.text !== 'string' || !c.text.trim() || c.text.length > 1100 || /[\x00-\x1f]/.test(c.text)) fail(`${id}: bad contents text`);
        // Guesses stay private. Keep this the same as UNSURE in rewind-tracker's export-public.js
        else if (/\(\s*check\b|\bunidentified ad\b/i.test(c.text)) fail(`${id}: contents has an unchecked entry`);
      }
    }
  }
  if (Array.isArray(t.youtube)) {
    if (t.youtube.length > 50) fail(`${id}: too many YouTube links`);
    for (const y of t.youtube) {
      if (!isObj(y) || Object.keys(y).some(k => k !== 'url' && k !== 'label')) { fail(`${id}: bad YouTube link entry`); continue; }
      if (typeof y.url !== 'string' || !YOUTUBE_URL.test(y.url)) fail(`${id}: YouTube URL isn't a plain video link`);
      if (typeof y.label !== 'string' || y.label.length > 100) fail(`${id}: bad YouTube label`);
    }
    if (t.type !== 'off-air' && t.youtube.length) fail(`${id}: YouTube link on a non-off-air tape`);
  }
}

// ---- checked transcripts (optional separate directory) ----
let transcriptCount = 0;
if (transcriptsDir) {
  const exists = fs.existsSync(transcriptsDir);
  if (!exists) {
    if (expectedTranscripts.size) fail(`transcripts directory missing (${expectedTranscripts.size} expected)`);
  } else {
    let entries;
    try { entries = fs.readdirSync(transcriptsDir, { withFileTypes: true }); }
    catch (e) { fail(`cannot read transcripts directory: ${e.message}`); entries = []; }
    let totalBytes = 0;
    const found = new Set();
    for (const ent of entries) {
      if (!ent.isFile()) { fail(`transcripts/${ent.name}: must be a regular file`); continue; }
      const m = PUBLIC_TRANSCRIPT_FILE.exec(ent.name);
      if (!m) { fail(`transcripts/${ent.name}: disallowed filename`); continue; }
      const id = m[1];
      if (!expectedTranscripts.has(id)) { fail(`transcripts/${ent.name}: not marked has_transcript in catalog`); continue; }
      const p = path.join(transcriptsDir, ent.name);
      let stat;
      try { stat = fs.statSync(p); } catch (e) { fail(`transcripts/${ent.name}: ${e.message}`); continue; }
      if (stat.size === 0 || stat.size > MAX_TRANSCRIPT_BYTES) { fail(`transcripts/${ent.name}: bad size (${stat.size})`); continue; }
      totalBytes += stat.size;
      const buf = fs.readFileSync(p);
      if (buf.includes(0)) { fail(`transcripts/${ent.name}: contains NUL byte`); continue; }
      const text = buf.toString('utf8');
      if (!text.trim()) { fail(`transcripts/${ent.name}: empty text`); continue; }
      found.add(id);
      transcriptCount++;
    }
    if (totalBytes > MAX_TOTAL_TRANSCRIPT_BYTES) fail(`transcripts exceed ${MAX_TOTAL_TRANSCRIPT_BYTES} bytes total`);
    for (const id of expectedTranscripts) {
      if (!found.has(id)) fail(`transcripts/${id}.txt: missing for tape with has_transcript=true`);
    }
  }
}

if (errors.length) {
  console.error(`check-catalog: ${errors.length} problem(s) in ${file}`);
  for (const e of errors.slice(0, 50)) console.error(`  ${e}`);
  process.exit(1);
}
console.log(`check-catalog: ${cat.tapes.length} tapes OK${transcriptCount ? ` (${transcriptCount} transcripts)` : ''}`);
