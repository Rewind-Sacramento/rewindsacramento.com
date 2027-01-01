// Which lines of a tape's show list or transcript match a search, and which
// parts of them to highlight. No DOM here: scripts/test-find.mjs tests it.
// Used by transcript.js (tape pages) and search.js.

// Search treats curly quotes as ordinary characters, so make them straight.
export const straightQuotes = s => String(s).replace(/[“”„‟]/g, '"');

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

// Is b another form of a, such as promo and promos? Only used to sort out
// words Search has already matched, so it can be loose.
function sameRoot(a, b) {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n >= 3 && n >= Math.min(a.length, b.length) - 1;
}

// The other forms of the query's words among the words Search matched.
export function otherForms(query, matched) {
  const asked = [...new Set(parseTerms(query).flatMap(t => t.words))];
  const out = new Set();
  for (const w of matched) {
    const f = norm(String(w));
    if (f && f.length <= 40 && !asked.includes(f) && asked.some(a => sameRoot(a, f))) out.add(f);
    if (out.size === 20) break;
  }
  return [...out];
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

const literal = (row, t) => [...row.raw.matchAll(t.re)].filter(m => m[0]).map(m => [m.index, m.index + m[0].length]);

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
export function onOneLine(rows, terms) {
  const hits = new Map();
  if (!terms.length) return hits;
  rows.forEach((row, i) => {
    const found = [];
    for (const t of terms) {
      const r = literal(row, t);
      if (!r.length) return;
      found.push(...r);
    }
    hits.set(i, merge(found));
  });
  return hits;
}

const wordTest = forms => {
  const extra = forms.map(norm).filter(Boolean);
  return asked => {
    const ok = new Set([asked, ...extra.filter(f => sameRoot(asked, f))]);
    return n => ok.has(n);
  };
};

// Lines a quoted phrase covers, ignoring punctuation and line ends.
export function phraseAcrossLines(rows, terms, forms = []) {
  const hits = new Map();
  if (terms.length !== 1 || terms[0].words.length < 2) return hits;
  const tests = terms[0].words.map(wordTest(forms));
  const all = rows.flatMap((row, i) => row.words.map(w => ({ ...w, i })));
  for (let k = 0; k + tests.length <= all.length; k++) {
    if (!tests.every((ok, j) => ok(all[k + j].n))) continue;
    for (const w of all.slice(k, k + tests.length)) hits.set(w.i, [...(hits.get(w.i) || []), [w.start, w.end]]);
  }
  for (const [i, r] of hits) hits.set(i, merge(r));
  return hits;
}

// Words on their own: every word on one line, or else within three lines.
function wordHits(rows, terms, forms) {
  const asked = [...new Set(terms.flatMap(t => t.words))];
  const test = wordTest(forms);
  const tests = asked.map(test);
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

// Last resort: the lines with the most of the words, where a word found on few
// lines counts for more than one found on many.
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

// Does this text have every word? Then the match is there, not in a list.
export const hasEveryWord = (text, terms, forms = []) => {
  const found = wordHits([makeRow(text)], terms, forms)[0];
  return found.length > 0 && found.every(r => r.length);
};

// The query as shown in a message that puts it in quotation marks itself
export const shownQuery = q => q.trim().match(/^["“”]([^"“”]+)["“”]$/)?.[1].trim() ?? q.trim();
