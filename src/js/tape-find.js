// Finding words on /tapes/<id>/: one box for the shows and ads, one for the
// transcript. Each narrows its own lines and highlights matches safely with DOM
// nodes. Arriving from Search with #find=<query> fills in the boxes that have
// the best match and goes there. &words= carries other forms Search matched,
// such as "promo" for "promos". find-lines.js decides what matches.
// It replaces transcript.js, which stays for now because tape pages that
// browsers saved before the change still load it, and not as a module.
import { parseTerms, makeRow, onOneLine, phraseHits, landing, shownQuery, statusText } from './find-lines.js';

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
function finder(name, listId, what, acrossLines) {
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

  // What arriving filled in. Its matches can be looser than typing finds, so
  // the same text (after pressing Enter, say) brings the same lines back.
  let filled = null;

  function typed() {
    if (filled && input.value === filled.query) { show(filled.hits, filled.message); return; }
    const terms = parseTerms(input.value);
    if (!terms.length) { show(null, defaultStatus); return; }
    let hits = onOneLine(rows, terms);
    if (!hits.size) hits = phraseHits(rows, terms, { acrossLines });
    show(hits, statusText(hits.size ? 'match' : 'none', hits.size, rows.length, what, input.value));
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
    fill(query, hits, kind) {
      filled = { query, hits, message: statusText(kind, hits.size, rows.length, what, query) };
      input.value = query;
      typed();
    },
  };
}

const box = document.getElementById('transcript');
const inList = finder('on-tape', 'on-tape-list', 'entries', false);
const inTranscript = box && finder('tr', 'tr-lines', 'lines', true);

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

  const texts = [...document.querySelectorAll('h1, .facts dd, .description > *')].map(e => e.textContent);
  const found = landing({ list: inList?.rows, transcript: inTranscript?.rows, about: texts, terms, forms });
  if (found.at === 'lines') {
    if (found.list.size) inList.fill(q, found.list, found.kind);
    if (found.transcript.size) { inTranscript.fill(q, found.transcript, found.kind); box.open = true; }
    // Not a smooth scroll: one that starts while the page is still loading
    // can be cancelled, which left visitors at the top.
    (found.list.size ? document.getElementById('on-tape') : box).scrollIntoView({ behavior: 'instant', block: 'start' });
  } else if (found.at === 'nowhere') {
    const note = document.createElement('p');
    note.className = 'tr-status';
    note.setAttribute('role', 'status');
    note.textContent = `Search suggested this tape for “${shownQuery(q)}”, but no show, ad or transcript line here matches it.`;
    document.querySelector('h1')?.after(note);
  }
}
arrive();
