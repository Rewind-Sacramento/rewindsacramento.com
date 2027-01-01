// Which lines of a tape's show list or transcript match a search, and which
// parts of them to highlight. No DOM here: scripts/test-find.mjs tests it.
// Used by tape-find.js (tape pages) and search.js.

// Search treats curly quotes as ordinary characters, so make them straight.
export const straightQuotes = s => String(s).replace(/[“”„‟]/g, '"');

const LETTER = /[\p{L}\p{N}]/u;
const norm = w => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const wordsIn = s => s.split(/\s+/).map(norm).filter(Boolean);
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// "Words in quotes" stay together as one phrase. A quote mark without a
// partner is ignored.
export function parseTerms(query) {
  return [...straightQuotes(query).matchAll(/"([^"]*)"|[^\s"]+/g)]
    .map(m => (m[1] ?? m[0]).trim().replace(/\s+/g, ' ')).filter(Boolean)
    .map(text => ({
      text,
      words: wordsIn(text),
      re: new RegExp(escapeRe(text).replace(/['‘’]/g, "['‘’]").replace(/ /g, '\\s+'), 'gi'),
    }));
}

// A word and what it may be without its ending: skies -> sky, cooking -> cook.
// Loose, but only ever used on words that Search has already matched.
function roots(w) {
  const out = new Set([w]);
  if (w.length > 3 && /[^s]s$/.test(w) && w !== 'news') out.add(w.slice(0, -1));
  if (w.length > 4 && /es$/.test(w)) out.add(w.slice(0, -2));
  if (w.length > 4 && /ie[sd]$/.test(w)) out.add(`${w.slice(0, -3)}y`);
  const base = w.match(/^(.*[aeiouy].*)(?:ed|ing)$/)?.[1];
  if (base?.length > 2) {
    out.add(base).add(`${base}e`);
    if (base.at(-1) === base.at(-2)) out.add(base.slice(0, -1));
  }
  return out;
}
function sameRoot(a, b) {
  const r = roots(a);
  return [...roots(b)].some(x => r.has(x));
}

// What to tell the tape page about the words Search matched there: other forms
// of the query's words. If it matched neither those nor the words themselves,
// the similar words it did match ("digitized" for "digging").
export function otherForms(query, matched) {
  const asked = [...new Set(parseTerms(query).flatMap(t => t.words))];
  const found = [...new Set(matched.map(w => norm(String(w))))].filter(f => f && f.length <= 40);
  const forms = found.filter(f => !asked.includes(f) && asked.some(a => sameRoot(a, f)));
  if (forms.length || found.some(f => asked.includes(f))) return forms.slice(0, 20);
  return found.filter(f => asked.some(a => a.length > 2 && f.includes(a.slice(0, 3)))).slice(0, 20);
}

export function makeRow(raw) {
  let words = null;
  return {
    raw,
    // Every word with its place in the line, leaving out punctuation at its ends
    get words() {
      return words ??= [...raw.matchAll(/\S+/g)].map(m => {
        const lead = m[0].match(/^[^\p{L}\p{N}]*/u)[0].length;
        const tail = m[0].match(/[^\p{L}\p{N}]*$/u)[0].length;
        return { n: norm(m[0]), start: m.index + lead, end: m.index + m[0].length - tail };
      }).filter(w => w.n);
    },
  };
}

// Where a term is in a line. part: 'any', 'start' (not from the middle of a
// word) or 'whole' (whole words only).
function literal(row, term, part) {
  const splits = i => i > 0 && i < row.raw.length && LETTER.test(row.raw[i - 1]) && LETTER.test(row.raw[i]);
  return [...row.raw.matchAll(term.re)].map(m => [m.index, m.index + m[0].length])
    .filter(([s, e]) => e > s && (part === 'any' || !splits(s)) && (part !== 'whole' || !splits(e)));
}

// Joins overlapping [start, end] pairs
function merge(ranges) {
  const out = [];
  for (const [s, e] of ranges.sort((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (last && s <= last[1]) last[1] = Math.max(last[1], e); else out.push([s, e]);
  }
  return out;
}

// Each matcher returns Map(row number -> ranges to highlight), empty for none.

// Lines that have every term as typed.
export function onOneLine(rows, terms, part = 'any') {
  const hits = new Map();
  if (!terms.length) return hits;
  rows.forEach((row, i) => {
    const found = [];
    for (const t of terms) {
      const r = literal(row, t, part);
      if (!r.length) return;
      found.push(...r);
    }
    hits.set(i, merge(found));
  });
  return hits;
}

const wordTest = forms => asked => {
  const ok = new Set([asked, ...forms.filter(f => sameRoot(asked, f))]);
  return n => ok.has(n);
};

// Lines a quoted phrase covers, ignoring punctuation. In a transcript it can
// run over line ends; in the show list each entry stands alone.
export function phraseHits(rows, terms, { forms = [], acrossLines = true } = {}) {
  const hits = new Map();
  if (terms.length !== 1 || terms[0].words.length < 2) return hits;
  const tests = terms[0].words.map(wordTest(forms));
  const lines = rows.map((row, i) => row.words.map(w => ({ ...w, i })));
  for (const all of acrossLines ? [lines.flat()] : lines) {
    for (let k = 0; k + tests.length <= all.length; k++) {
      if (!tests.every((ok, j) => ok(all[k + j].n))) continue;
      for (const w of all.slice(k, k + tests.length)) hits.set(w.i, [...(hits.get(w.i) || []), [w.start, w.end]]);
    }
  }
  for (const [i, r] of hits) hits.set(i, merge(r));
  return hits;
}

// Words on their own: every word on one line, or else within a few lines.
function wordHits(rows, terms, forms) {
  const tests = [...new Set(terms.flatMap(t => t.words))].map(wordTest(forms));
  return rows.map(row => tests.map(ok => row.words.filter(w => ok(w.n)).map(w => [w.start, w.end])));
}
const collect = (found, lines) => new Map([...lines].sort((a, b) => a - b).map(i => [i, merge(found[i].flat())]));

export function wordsNearby(rows, terms, forms = [], span = 3) {
  const found = wordHits(rows, terms, forms);
  const count = found[0]?.length || 0;
  if (!count) return new Map();
  for (let size = 1; size <= span; size++) {
    const lines = new Set();
    for (let i = 0; i + size <= rows.length; i++) {
      const group = found.slice(i, i + size);
      if (!Array.from({ length: count }, (_, j) => j).every(j => group.some(g => g[j].length))) continue;
      group.forEach((g, k) => { if (g.some(r => r.length)) lines.add(i + k); });
    }
    if (lines.size) return collect(found, lines);
  }
  return new Map();
}

// The lines with the most of the words, where a word found on few lines counts
// for more than one found on many.
export function closestLines(rows, terms, forms = []) {
  const found = wordHits(rows, terms, forms);
  const count = found[0]?.length || 0;
  const weight = Array.from({ length: count }, (_, j) => {
    const n = found.filter(f => f[j].length).length;
    return n ? Math.log(1 + rows.length / n) : 0;
  });
  const scores = found.map(f => f.reduce((sum, r, j) => sum + (r.length ? weight[j] : 0), 0));
  const best = scores.reduce((a, b) => Math.max(a, b), 0);
  return best > 0 ? collect(found, scores.flatMap((s, i) => (s === best ? [i] : []))) : new Map();
}

function linesWith(rows, words) {
  const found = rows.map(row => [row.words.filter(w => words.includes(w.n)).map(w => [w.start, w.end])]);
  return collect(found, found.flatMap((f, i) => (f[0].length ? [i] : [])));
}

// Is the match in these texts (the title, facts and description)? A phrase has
// to be whole in one of them; loose words can be spread over them.
function inTexts(texts, terms, forms) {
  const rows = texts.map(makeRow);
  return terms.every(t => t.words.length > 0 && (t.words.length > 1
    ? phraseHits(rows, [t], { forms, acrossLines: false }).size
    : closestLines(rows, [t], forms).size) > 0);
}

// Where someone arriving from Search should land, best kind of match first.
// Both lists get a try at each kind before either falls back to the next.
// Returns { at: 'lines', list, transcript, kind }, { at: 'top' } when the match
// is in the title or description, or { at: 'nowhere' }.
export function landing({ list = [], transcript = [], about = [], terms, forms = [] }) {
  const none = new Map();
  const phrases = terms.some(t => t.words.length > 1);
  const symbols = terms.some(t => /[^\p{L}\p{N}\s'‘’.,!?-]/u.test(t.text));
  const same = f => [f(list), f(transcript)];
  const kinds = [
    // "C++" is more than its letters, and a phrase more than its words
    ['match', () => (phrases || symbols ? same(r => onOneLine(r, terms, 'whole')) : [none, none])],
    ['forms', () => (phrases ? [none, none] : same(r => wordsNearby(r, terms, forms, 1)))],
    ['match', () => same(r => onOneLine(r, terms, 'start'))],
    ['match', () => [phraseHits(list, terms, { acrossLines: false }), phraseHits(transcript, terms)]],
    ['forms', () => [phraseHits(list, terms, { forms, acrossLines: false }), phraseHits(transcript, terms, { forms })]],
    ['near', () => [none, phrases ? none : wordsNearby(transcript, terms, forms)]],
    ['top', () => inTexts(about, terms, forms)],
    ['close', () => same(r => closestLines(r, terms, forms))],
    ['similar', () => same(r => linesWith(r, forms))],
    // Letters inside other words, such as city in electricity
    ['inside', () => same(r => onOneLine(r, terms))],
  ];
  for (const [kind, find] of kinds) {
    const found = find();
    if (found === true) return { at: 'top' };
    if (!found || !found.some(h => h.size)) continue;
    // Call it "other forms" only if some line needed one
    const plain = kind === 'forms' && !phrases
      && [list, transcript].every((rows, i) => wordsNearby(rows, terms, [], 1).size === found[i].size);
    return { at: 'lines', list: found[0], transcript: found[1], kind: plain ? 'match' : kind };
  }
  return { at: 'nowhere' };
}

// The query as shown in a message that puts it in quotation marks itself
export const shownQuery = q => q.trim().match(/^["“”]([^"“”]+)["“”]$/)?.[1].trim() ?? q.trim();

// The status line over a list, true to the kind of match. what: "lines"
export function statusText(kind, shown, total, what, query) {
  const q = `“${shownQuery(query)}”`;
  const count = `${shown} of ${total}`;
  return {
    match: `Showing ${count} ${what} matching ${q}.`,
    forms: `Showing ${count} ${what} matching ${q} or other forms of it.`,
    near: `Showing ${count} ${what}, where the words of ${q} are close together.`,
    close: `No ${what} match all of ${q}. Showing the closest ${count}.`,
    similar: `No ${what} match ${q}. Showing ${count} with similar words that Search found.`,
    inside: `Showing ${count} ${what} containing ${q}.`,
    none: `No ${what} match ${q}.`,
  }[kind];
}
