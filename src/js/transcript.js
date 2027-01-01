// Finding words on /tapes/<id>/: one box for the shows and ads, one for the
// transcript. Each narrows its own lines and highlights matches safely with DOM
// nodes. Arriving from Search with #find=<query> fills in the box that has the
// best match and goes there. &words= carries other forms Search matched, such
// as "promo" for "promos". find-lines.js decides what matches.
import {
  parseTerms, makeRow, onOneLine, phraseAcrossLines, wordsNearby, closestLines, hasEveryWord, shownQuery,
} from './find-lines.js';

function highlight(span, raw, ranges) {
  const frag = document.createDocumentFragment();
  let last = 0;
  for (const [start, end] of ranges) {
    if (start > last) frag.append(raw.slice(last, start));
    const mark = document.createElement('mark');
    mark.textContent = raw.slice(start, end);
    frag.append(mark);
    last = end;
  }
  if (last < raw.length) frag.append(raw.slice(last));
  span.replaceChildren(frag);
}

// One box and its lines, or null if this page has no such list.
function finder(name, listId, what) {
  const input = document.getElementById(`${name}-filter`);
  const status = document.getElementById(`${name}-status`);
  const list = document.getElementById(listId);
  if (!input || !status || !list) return null;
  const defaultStatus = status.textContent;
  const items = [...list.children].map(li => ({ li, span: li.querySelector('.tr-text') }));
  const rows = items.map(({ span }) => makeRow(span ? span.textContent : ''));

  // hits: Map(line number -> ranges), or null to show every line
  function show(hits, message) {
    items.forEach(({ li, span }, i) => {
      const ranges = hits && hits.get(i);
      li.hidden = Boolean(hits && !ranges);
      if (!span) return;
      if (ranges) highlight(span, rows[i].raw, ranges);
      else if (span.firstElementChild) span.textContent = rows[i].raw;
    });
    status.textContent = message;
  }

  function typed() {
    const terms = parseTerms(input.value);
    if (!terms.length) { show(null, defaultStatus); return; }
    let hits = onOneLine(rows, terms);
    if (!hits.size) hits = phraseAcrossLines(rows, terms);
    const q = shownQuery(input.value);
    show(hits, hits.size
      ? `Showing ${hits.size} of ${rows.length} ${what} matching “${q}”.`
      : `No ${what} match “${q}”.`);
  }

  let timer = null;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(typed, 120);
  });
  input.addEventListener('search', () => {
    clearTimeout(timer);
    typed();
  });

  return {
    rows,
    fill(query, hits, close) {
      input.value = query;
      const q = shownQuery(query);
      show(hits, close
        ? `No ${what} have all of “${q}” together. Showing the closest ${hits.size} of ${rows.length}.`
        : `Showing ${hits.size} of ${rows.length} ${what} matching “${q}”.`);
    },
  };
}

const box = document.getElementById('transcript');
const inList = finder('on-tape', 'on-tape-list', 'entries');
const inTranscript = box && finder('tr', 'tr-lines', 'lines');

function arrive() {
  const m = /^#find=([^&]*)(?:&words=([^&]*))?/.exec(location.hash);
  if (!m) return;
  let q, forms;
  try {
    q = decodeURIComponent(m[1]).trim().slice(0, 200);
    forms = decodeURIComponent(m[2] || '').slice(0, 900).split(' ').filter(Boolean).slice(0, 20);
  } catch { return; } // malformed link
  const terms = parseTerms(q);
  if (!terms.some(t => t.words.length)) return;

  // From the best kind of match to the loosest. Both lists get a try at each
  // before either falls back to the next.
  const about = () => hasEveryWord(
    [...document.querySelectorAll('h1, .facts, .description')].map(e => e.textContent).join(' '), terms, forms);
  const none = () => new Map();
  const kinds = [
    [rows => onOneLine(rows, terms), rows => onOneLine(rows, terms)],
    [none, rows => phraseAcrossLines(rows, terms, forms)],
    [rows => wordsNearby(rows, terms, forms, 1), rows => wordsNearby(rows, terms, forms, 3)],
    // Not if the title or description has it all: then the top is the match.
    [none, rows => (about() ? none() : closestLines(rows, terms, forms)), true],
  ];
  for (const [forList, forTranscript, close] of kinds) {
    const listed = inList ? forList(inList.rows) : none();
    const said = inTranscript ? forTranscript(inTranscript.rows) : none();
    if (!listed.size && !said.size) continue;
    if (listed.size) inList.fill(q, listed, close);
    if (said.size) { inTranscript.fill(q, said, close); box.open = true; }
    // Not a smooth scroll: one that starts while the page is still loading
    // can be cancelled, which left visitors at the top.
    (listed.size ? document.getElementById('on-tape') : box).scrollIntoView({ behavior: 'instant', block: 'start' });
    return;
  }
}
arrive();
