// Refuses to build if catalog.json holds anything outside the public allowlist.
// The list must match PUBLIC_FIELDS in rewind-tracker's data/export-public.js.
// A failed check stops the build, so nothing deploys.

import fs from 'node:fs';

const file = process.argv[2] || 'src/_data/catalog.json';

const TOP = ['schema', 'totals', 'tapes'];
const TOTALS = ['all', 'published', 'by_type', 'by_format', 'by_stage'];
const TAPE = {
  id: 'string', type: 'string', format: 'string', title: 'string', description: 'string',
  stations: 'array', network: 'string', market: 'string', market_city: 'string',
  market_state: 'string', national: 'boolean', content_date: 'string',
  content_year: 'number|null', content_month: 'number|null', date_confidence: 'string',
  duration_minutes: 'number|null', recording_speed: 'string', digitized: 'string',
  ia_identifier: 'string', youtube: 'array'
};
const TYPES = ['off-air', 'commercial', 'home-video'];
const CONFIDENCE = ['confirmed', 'probable', 'estimated', 'unknown'];

const errors = [];
const fail = msg => errors.push(msg);
const kind = v => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

let cat;
try {
  cat = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch (e) {
  console.error(`check-catalog: cannot read ${file}: ${e.message}`);
  process.exit(1);
}

for (const k of Object.keys(cat)) if (!TOP.includes(k)) fail(`unknown top-level key "${k}"`);
if (cat.schema !== 1) fail(`unexpected schema ${cat.schema}`);
for (const k of Object.keys(cat.totals || {})) if (!TOTALS.includes(k)) fail(`unknown totals key "${k}"`);
if (!Array.isArray(cat.tapes) || cat.tapes.length === 0) fail('no tapes');
const isCount = n => Number.isInteger(n) && n >= 0;
const tot = cat.totals || {};
if (!isCount(tot.all) || !isCount(tot.published)) fail('totals.all/published should be counts');
for (const g of ['by_type', 'by_format']) {
  for (const [k, v] of Object.entries(tot[g] || {})) {
    if (typeof v !== 'object' || Object.keys(v).some(x => x !== 'all' && x !== 'published') ||
        !isCount(v.all) || !isCount(v.published)) fail(`totals.${g}.${k} should be {all, published} counts`);
  }
}
for (const [k, v] of Object.entries(tot.by_stage || {})) if (!isCount(v)) fail(`totals.by_stage.${k} should be a count`);
if (Array.isArray(cat.tapes) && tot.published !== cat.tapes.length) fail('totals.published does not match the tape count');

const seen = new Set();
for (const t of cat.tapes || []) {
  const id = typeof t.id === 'string' ? t.id : '(no id)';
  for (const k of Object.keys(t)) if (!(k in TAPE)) fail(`${id}: unknown key "${k}"`);
  for (const [k, want] of Object.entries(TAPE)) {
    if (!want.split('|').includes(kind(t[k]))) fail(`${id}: ${k} should be ${want}`);
  }
  if (!/^[tchb]\d{4}$/.test(id)) fail(`${id}: bad tape ID`);
  if (seen.has(id)) fail(`${id}: duplicate`);
  seen.add(id);
  if (!TYPES.includes(t.type)) fail(`${id}: bad type "${t.type}"`);
  if (!CONFIDENCE.includes(t.date_confidence)) fail(`${id}: bad date_confidence`);
  if (!/^[A-Za-z0-9._-]+$/.test(t.ia_identifier || '')) fail(`${id}: bad ia_identifier`);
  for (const s of t.stations || []) if (typeof s !== 'string') fail(`${id}: bad station`);
  for (const y of t.youtube || []) {
    const keys = Object.keys(y);
    if (keys.some(k => k !== 'url' && k !== 'label')) fail(`${id}: unknown YouTube link key`);
    if (!/^https:\/\/(youtu\.be|(www\.)?youtube\.com)\//.test(y.url || '')) fail(`${id}: bad YouTube URL`);
    if (typeof y.label !== 'string') fail(`${id}: YouTube label should be a string`);
  }
  if (t.type !== 'off-air' && (t.youtube || []).length) fail(`${id}: YouTube link on a non-off-air tape`);
}

if (errors.length) {
  console.error(`check-catalog: ${errors.length} problem(s) in ${file}`);
  for (const e of errors.slice(0, 50)) console.error(`  ${e}`);
  process.exit(1);
}
console.log(`check-catalog: ${cat.tapes.length} tapes OK`);
