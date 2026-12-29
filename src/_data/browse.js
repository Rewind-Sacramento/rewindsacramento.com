// Browse pages for rewindsacramento.com, worked out from catalog.json.
//
// Dates. Each tape's date comes from the DATE PHRASE in its IA title, never
// from any other 4-digit number in it:
//   - commercial tapes: the bracketed part, if it is only a date: "(c. 1990)",
//     "(1992/1994)", "(Early 1990s)"
//   - off-air tapes: the " — " segment that is only a date: "June 2004",
//     "Late 1994–March 1995", "Post-1983", "October 29 – November 1, 2009"
// The phrase is shown as written. The tape is FILED by its start: the first
// year (or decade, "1990s"), with the first month before that year.
// When the title has no date phrase, the tracker's content_year/content_month
// /content_date are used, then the year in the IA identifier (...-1988-c0054).
// The tracker also fills in a year when the title gives only a decade, or a
// month when the title gives a year without one.
//
// Pages: /browse/ (the hub), /browse/decade/<1990s>/, /browse/year/<2002>/,
// /browse/station/<kcra>/, /browse/market/<sacramento-ca>/,
// /browse/type/<off-air>/, /browse/format/<vhs>/.
// A tape with several stations appears under each of them once.

import fs from 'node:fs';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
const TYPE_NAMES = { 'off-air': 'Off-air recordings', commercial: 'Commercial tapes', 'home-video': 'Home video' };

const YEAR = String.raw`(?:19[5-9]\d|20[0-4]\d)`;
const MONTH = String.raw`(?:${MONTHS.join('|')})`;
// Words allowed in a date phrase besides months, days and years.
const QUALIFIER = String.raw`(?:c\.|ca\.|circa|early|mid|late|post|pre|summer|spring|fall|autumn|winter|about|around|estimated|holiday|season)`;
// One token of a date phrase. A phrase is made only of these.
const PHRASE_TOKEN = new RegExp(String.raw`^\s*(?:${YEAR}(?:'?s)?|${MONTH}\.?|\d{1,2}(?:st|nd|rd|th)?|${QUALIFIER}|[–—\-/&,.()]|to|and)`, 'i');
// The first year or decade in a phrase: "1994", "1990s", "1990's".
const START = new RegExp(String.raw`(?<![\d])(${YEAR})('?s)?(?![\d])`);
const MONTH_FIND = new RegExp(String.raw`\b(${MONTH})\b`);

const slug = s => String(s).toLowerCase().replace(/&/g, ' and ')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

// True when text is a date and nothing else, with at least one year/decade.
function isDatePhrase(text) {
  let rest = String(text || '').trim();
  if (!rest || !START.test(rest) || rest.length > 60) return false;
  while (rest.length) {
    const m = PHRASE_TOKEN.exec(rest);
    if (!m || !m[0].length) return false;
    rest = rest.slice(m[0].length).replace(/^\s+/, '');
  }
  return true;
}

// The date phrase in an IA title, or null.
function titlePhrase(t) {
  const title = String(t.title || '');
  const brackets = [...title.matchAll(/\(([^()]*)\)/g)].map(m => m[1].trim());
  // Parts of a title are joined by " — " (em dash); an en dash is a range.
  const segments = title.split(/\s+—\s+/).map(s => s.trim());
  const order = t.type === 'commercial' ? [...brackets, ...segments] : [...segments, ...brackets];
  return order.find(isDatePhrase) || null;
}

// Year, decade and month from a date phrase (its start).
function parsePhrase(text) {
  const m = START.exec(String(text || ''));
  if (!m) return null;
  const n = Number(m[1]);
  if (m[2]) return { year: null, decade: Math.floor(n / 10) * 10, month: null };
  const mm = String(text).slice(0, m.index).match(MONTH_FIND);
  return { year: n, decade: Math.floor(n / 10) * 10, month: mm ? MONTHS.indexOf(mm[1]) + 1 : null };
}

function trackerDate(t) {
  if (Number.isInteger(t.content_year)) {
    return { year: t.content_year, decade: Math.floor(t.content_year / 10) * 10,
      month: Number.isInteger(t.content_month) ? t.content_month : (parsePhrase(t.content_date) || {}).month || null };
  }
  return parsePhrase(t.content_date);
}

// "rewind-sacramento-yosemite-gift-of-creation-1988-c0054" -> 1988
function identifierDate(t) {
  const m = new RegExp(String.raw`-(${YEAR})(?:-(0[1-9]|1[0-2]))?-(?:[tchb]|vc)\d{4}$`).exec(t.ia_identifier || '');
  return m ? { year: Number(m[1]), decade: Math.floor(Number(m[1]) / 10) * 10, month: m[2] ? Number(m[2]) : null } : null;
}

function tapeDate(t) {
  const phrase = titlePhrase(t);
  const fromTitle = parsePhrase(phrase);
  const fromTracker = trackerDate(t);
  const d = { ...(fromTitle || fromTracker || identifierDate(t) || { year: null, decade: null, month: null }) };
  if (fromTitle && fromTracker && fromTracker.year && fromTracker.decade === d.decade) {
    if (!d.year) { d.year = fromTracker.year; d.month = fromTracker.month; }
    else if (!d.month && fromTracker.year === d.year) d.month = fromTracker.month;
  }
  d.phrase = phrase;
  return d;
}

// The date shown on the site: the title's date phrase as written; without
// one, the tracker's content_date; then the filed date. Non-confirmed dates
// carry their confidence unless the phrase already says so.
function displayDate(t, d) {
  let text = d.phrase || (parsePhrase(t.content_date) ? String(t.content_date).trim() : '');
  if (!text && d.year) text = (d.month ? MONTHS[d.month - 1] + ' ' : '') + d.year;
  if (!text && d.decade) text = `${d.decade}s`;
  if (!text) return 'Date not known';
  const c = t.date_confidence;
  const already = /estimat|probabl|circa|\bc\.|\bca\./i.test(text);
  return c && c !== 'confirmed' && c !== 'unknown' && !already ? `${text} (${c})` : text;
}

// Some tracker entries separate stations with ";" rather than ",". Names
// that give the same slug are one station; a name with no letters or digits
// a slug can use is still shown, just without a page.
function stationList(t) {
  const seen = new Set(), out = [];
  for (const name of t.stations.flatMap(s => s.split(';')).map(s => s.trim()).filter(Boolean)) {
    const sl = slug(name);
    if (sl && seen.has(sl)) continue;
    if (sl) seen.add(sl);
    out.push({ name, slug: sl });
  }
  return out;
}

// Sort: by decade, then year (a decade-only tape after its decade's years),
// then month; undated last; then by tape ID.
const byDate = (a, b) =>
  (a.b.decade ?? 9999) - (b.b.decade ?? 9999) ||
  (a.b.year ?? 9999) - (b.b.year ?? 9999) ||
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

// Up to 4 related tapes per tape, scored by shared stations, year/decade, market and type.
function buildRelated(tapes) {
  const related = {};
  for (const a of tapes) {
    const aStations = new Set(a.b.stations.map(s => s.slug).filter(Boolean));
    const scored = [];
    for (const o of tapes) {
      if (o.id === a.id) continue;
      let score = 0;
      for (const s of o.b.stations) if (s.slug && aStations.has(s.slug)) score += 3;
      if (a.b.year && o.b.year === a.b.year) score += 2;
      else if (a.b.decade && o.b.decade === a.b.decade) score += 1;
      if (a.b.marketSlug && o.b.marketSlug === a.b.marketSlug) score += 1;
      if (a.type === o.type) score += 1;
      if (score > 0) scored.push({ score, tape: o });
    }
    scored.sort((x, y) => y.score - x.score || (y.tape.digitized || '').localeCompare(x.tape.digitized || '') || x.tape.id.localeCompare(y.tape.id));
    related[a.id] = scored.slice(0, 4).map(x => x.tape);
  }
  return related;
}

export default function browseData() {
  const file = new URL('./catalog.json', import.meta.url);
  if (!fs.existsSync(file)) return { pages: [], hub: null, tapes: {}, related: {} };
  const catalog = JSON.parse(fs.readFileSync(file, 'utf8'));

  const tapes = catalog.tapes.map(t => {
    const d = tapeDate(t);
    d.display = displayDate(t, d);
    // For sorting search results by date: "1994-03-t0050"; a decade-only tape
    // sorts mid-decade, an undated one last; ties go by tape ID.
    d.sortKey = `${d.year ?? (d.decade ? d.decade + 5 : 9999)}-${String(d.month ?? 6).padStart(2, '0')}-${t.id}`;
    const marketName = String(t.market || '').trim();
    const marketSlug = marketName ? slug(marketName) : '';
    return {
      ...t,
      b: {
        ...d,
        stations: stationList(t),
        marketName,
        marketSlug,
        typeName: TYPE_NAMES[t.type] || t.type,
        formatSlug: slug(t.format)
      }
    };
  }).sort(byDate);

  const add = (map, key, extra, t) => {
    if (!map.has(key)) map.set(key, { ...extra, tapes: [] });
    map.get(key).tapes.push(t);
  };
  const decades = new Map(), years = new Map(), stations = new Map(), markets = new Map(), types = new Map(), formats = new Map();
  for (const t of tapes) {
    if (t.b.decade) add(decades, t.b.decade, { name: `${t.b.decade}s` }, t);
    if (t.b.year) add(years, t.b.year, { name: String(t.b.year) }, t);
    for (const s of t.b.stations) if (s.slug) add(stations, s.slug, { name: s.name }, t);
    if (t.b.marketSlug) add(markets, t.b.marketSlug, { name: t.b.marketName }, t);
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
    pages.push({ url: `/browse/station/${s}/`, title: `${v.name} tapes`, name: v.name, kind: 'station',
      count: v.tapes.length, groups: groupBy(v.tapes, yearLabel) });
  }
  for (const [m, v] of [...markets].sort((a, b) => a[1].name.localeCompare(b[1].name))) {
    pages.push({ url: `/browse/market/${m}/`, title: `${v.name} tapes`, name: v.name, kind: 'market',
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

  const link = kind => pages.filter(p => p.kind === kind).map(p => ({ url: p.url, name: p.name || p.title, count: p.count }));
  const hub = {
    decades: [...decades].sort((a, b) => a[0] - b[0]).map(([d, v]) => ({
      url: `/browse/decade/${d}s/`, name: v.name, count: v.tapes.length,
      years: [...years].filter(([y]) => Math.floor(y / 10) * 10 === d).sort((a, b) => a[0] - b[0])
        .map(([y, yv]) => ({ url: `/browse/year/${y}/`, name: String(y), count: yv.tapes.length }))
    })),
    stations: link('station').sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    markets: link('market').sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    types: link('type'),
    formats: link('format'),
    undated: tapes.filter(t => !t.b.decade).length
  };

  // Per-tape browse info for the tape pages, keyed by tape ID.
  const byId = Object.fromEntries(tapes.map(t => [t.id, t.b]));
  const related = buildRelated(tapes);
  return { pages, hub, tapes: byId, related };
}

// For tests only (a named export would confuse Eleventy's data loader).
browseData._test = { isDatePhrase, titlePhrase, parsePhrase, tapeDate, displayDate, stationList, slug };
