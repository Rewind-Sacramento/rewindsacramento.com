// Browse pages for rewindsacramento.com, worked out from catalog.json.
//
// Each tape gets a year, month and decade, from the first date in its IA
// title ("— June 2004"; for commercial tapes the bracketed release year,
// "(1990)"), with the tracker's content_year/content_month/content_date
// filling in what the title doesn't say (see tapeDate below).
// "1990s" or "late 1980s" gives a decade with no year. A range gives its
// start ("Late 1994–March 1995" files under 1994).
//
// Pages: /browse/ (the hub), /browse/decade/<1990s>/, /browse/year/<2002>/,
// /browse/station/<kcra>/, /browse/type/<off-air>/, /browse/format/<vhs>/.
// A tape with several stations appears under each of them.

import fs from 'node:fs';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
const TYPE_NAMES = { 'off-air': 'Off-air recordings', commercial: 'Commercial tapes', 'home-video': 'Home video' };

// A year (1950–2049) or a decade ("1990s"), whichever comes first.
const DATE_TOKEN = /(?<!\d)(19[5-9]\d|20[0-4]\d)(s?)(?!\d)/g;
const MONTH_RE = new RegExp(`\\b(${MONTHS.join('|')})\\b`);

const slug = s => String(s).toLowerCase().replace(/&/g, ' and ')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

function dateFrom(text) {
  if (!text) return null;
  DATE_TOKEN.lastIndex = 0;
  const m = DATE_TOKEN.exec(text);
  if (!m) return null;
  const n = Number(m[1]);
  if (m[2]) return { year: null, decade: Math.floor(n / 10) * 10, month: null };
  // A month name shortly before the year belongs to it ("June 2004",
  // "November 10th, 2002", "January–May 2005" -> January).
  const before = text.slice(Math.max(0, m.index - 24), m.index);
  const mm = before.match(MONTH_RE);
  return { year: n, decade: Math.floor(n / 10) * 10, month: mm ? MONTHS.indexOf(mm[1]) + 1 : null };
}

// The bracketed part of a commercial title holds its release year:
// "Your Wonderful Year 1950 (1991)" is a 1991 tape.
function bracketed(title) {
  const m = /\(([^()]*(?<!\d)(?:19[5-9]\d|20[0-4]\d)[^()]*)\)/.exec(title || '');
  return m ? m[1] : null;
}

// The IA title is the curated public text, so it comes first; the tracker's
// fields fill in when the title has no date, or only a decade or no month.
// (The tracker's free-text content_date has typos, e.g. 2025 for 2005.)
function tapeDate(t) {
  const fromTitle = (t.type === 'commercial' && dateFrom(bracketed(t.title))) || dateFrom(t.title);
  const fromTracker = Number.isInteger(t.content_year)
    ? { year: t.content_year, decade: Math.floor(t.content_year / 10) * 10,
        month: Number.isInteger(t.content_month) ? t.content_month : (dateFrom(t.content_date) || {}).month || null }
    : dateFrom(t.content_date);
  const d = { ...(fromTitle || fromTracker || { year: null, decade: null, month: null }) };
  if (fromTitle && fromTracker && fromTracker.year && fromTracker.decade === d.decade) {
    if (!d.year) { d.year = fromTracker.year; d.month = fromTracker.month; }
    else if (!d.month && fromTracker.year === d.year) d.month = fromTracker.month;
  }
  return d;
}

// The date shown on the site. The tracker's wording ("November 10th, 2002")
// is kept when it agrees with the date worked out above; otherwise, or when
// there is none, that date is shown ("June 2004", "1990", "1990s").
// Non-confirmed dates carry their confidence: "October 2002 (probable)".
function displayDate(t, d) {
  const cd = (t.content_date || '').trim();
  const cdDate = dateFrom(cd);
  let text;
  if (cd && cdDate && d.decade && (cdDate.year ? cdDate.year === d.year : cdDate.decade === d.decade)) text = cd;
  else if (d.year) text = (d.month ? MONTHS[d.month - 1] + ' ' : '') + d.year;
  else if (d.decade) text = `${d.decade}s`;
  else return 'Date not known';
  const c = t.date_confidence;
  return c && c !== 'confirmed' && c !== 'unknown' ? `${text} (${c})` : text;
}

// Some tracker entries separate stations with ";" rather than ",".
const stationNames = t => t.stations.flatMap(s => s.split(';')).map(s => s.trim()).filter(Boolean);

// Sort: dated tapes by year and month, undated last, then by tape ID.
const byDate = (a, b) =>
  (a.b.year ?? 9999) - (b.b.year ?? 9999) ||
  (a.b.decade ?? 9999) - (b.b.decade ?? 9999) ||
  (a.b.month ?? 13) - (b.b.month ?? 13) ||
  a.id.localeCompare(b.id);

// Group a sorted list under headings.
function groupBy(tapes, keyFn) {
  const groups = [];
  for (const t of tapes) {
    const label = keyFn(t);
    if (!groups.length || groups[groups.length - 1].label !== label) groups.push({ label, tapes: [] });
    groups[groups.length - 1].tapes.push(t);
  }
  return groups;
}
const yearLabel = t => t.b.year ? String(t.b.year) : t.b.decade ? `${t.b.decade}s, year not known` : 'Date not known';
const monthLabel = t => t.b.month ? MONTHS[t.b.month - 1] : 'Month not known';

export default function () {
  const file = new URL('./catalog.json', import.meta.url);
  if (!fs.existsSync(file)) return { pages: [], hub: null, tapes: {} };
  const catalog = JSON.parse(fs.readFileSync(file, 'utf8'));

  const tapes = catalog.tapes.map(t => {
    const d = tapeDate(t);
    d.display = displayDate(t, d);
    const stations = stationNames(t).map(name => ({ name, slug: slug(name) })).filter(s => s.slug);
    return { ...t, b: { ...d, stations, typeName: TYPE_NAMES[t.type] || t.type, formatSlug: slug(t.format) } };
  }).sort(byDate);

  const add = (map, key, extra, t) => {
    if (!map.has(key)) map.set(key, { ...extra, tapes: [] });
    map.get(key).tapes.push(t);
  };
  const decades = new Map(), years = new Map(), stations = new Map(), types = new Map(), formats = new Map();
  for (const t of tapes) {
    if (t.b.decade) add(decades, t.b.decade, { name: `${t.b.decade}s` }, t);
    if (t.b.year) add(years, t.b.year, { name: String(t.b.year) }, t);
    for (const s of t.b.stations) add(stations, s.slug, { name: s.name }, t);
    add(types, t.type, { name: t.b.typeName }, t);
    add(formats, t.b.formatSlug, { name: t.format }, t);
  }

  const pages = [];
  for (const [d, v] of [...decades].sort((a, b) => a[0] - b[0])) {
    pages.push({ url: `/browse/decade/${d}s/`, title: `Tapes from the ${v.name}`, kind: 'decade',
      count: v.tapes.length, groups: groupBy(v.tapes, yearLabel) });
  }
  for (const [y, v] of [...years].sort((a, b) => a[0] - b[0])) {
    pages.push({ url: `/browse/year/${y}/`, title: `Tapes from ${y}`, kind: 'year', decade: Math.floor(y / 10) * 10,
      count: v.tapes.length, groups: groupBy(v.tapes, monthLabel) });
  }
  for (const [s, v] of [...stations].sort((a, b) => a[1].name.localeCompare(b[1].name))) {
    pages.push({ url: `/browse/station/${s}/`, title: v.name, kind: 'station',
      count: v.tapes.length, groups: groupBy(v.tapes, yearLabel) });
  }
  for (const [k, v] of types) {
    pages.push({ url: `/browse/type/${k}/`, title: v.name, kind: 'type',
      count: v.tapes.length, groups: groupBy(v.tapes, yearLabel) });
  }
  for (const [k, v] of formats) {
    pages.push({ url: `/browse/format/${k}/`, title: `${v.name} tapes`, kind: 'format',
      count: v.tapes.length, groups: groupBy(v.tapes, yearLabel) });
  }

  const link = kind => pages.filter(p => p.kind === kind).map(p => ({ url: p.url, name: p.title, count: p.count }));
  const hub = {
    decades: [...decades].sort((a, b) => a[0] - b[0]).map(([d, v]) => ({
      url: `/browse/decade/${d}s/`, name: v.name, count: v.tapes.length,
      years: [...years].filter(([y]) => Math.floor(y / 10) * 10 === d).sort((a, b) => a[0] - b[0])
        .map(([y, yv]) => ({ url: `/browse/year/${y}/`, name: String(y), count: yv.tapes.length }))
    })),
    stations: link('station').sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    types: link('type'),
    formats: link('format'),
    undated: tapes.filter(t => !t.b.decade).length
  };

  // Per-tape browse info for the tape pages, keyed by tape ID.
  const byId = Object.fromEntries(tapes.map(t => [t.id, t.b]));
  return { pages, hub, tapes: byId };
}
