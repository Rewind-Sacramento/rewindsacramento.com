// Finding words on /tapes/<id>/: one box for the shows and ads, one for the
// transcript. Each narrows its own lines and highlights matches safely with DOM
// nodes. Arriving from Search with #find=<query> fills in both and goes to the
// first that has it.
(() => {
  const plain = s => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"');

  // The words to look for. "Words in quotes" stay together as one phrase, and
  // a quote mark without a partner is ignored.
  const parseTerms = q => [...plain(q).matchAll(/"([^"]*)"|[^\s"]+/g)]
    .map(m => (m[1] ?? m[0]).trim().replace(/\s+/g, ' ')).filter(Boolean);

  function renderHighlighted(span, raw, terms) {
    if (!terms.length) { span.textContent = raw; return; }
    const sorted = [...new Set(terms)].sort((a, b) => b.length - a.length);
    const escaped = sorted.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, "['‘’]"));
    const re = new RegExp(`(${escaped.join('|')})`, 'gi');
    const frag = document.createDocumentFragment();
    let last = 0;
    for (const m of raw.matchAll(re)) {
      if (m.index > last) frag.append(raw.slice(last, m.index));
      const mark = document.createElement('mark');
      mark.textContent = m[0];
      frag.append(mark);
      last = m.index + m[0].length;
    }
    if (last < raw.length) frag.append(raw.slice(last));
    span.replaceChildren(frag);
  }

  // Returns a function that shows only the lines with every word of a query and
  // says how many there are, or null if this page has no such list.
  function finder(name, listId, what) {
    const input = document.getElementById(`${name}-filter`);
    const status = document.getElementById(`${name}-status`);
    const list = document.getElementById(listId);
    if (!input || !status || !list) return null;
    const defaultStatus = status.textContent;
    const rows = [...list.children].map(li => {
      const span = li.querySelector('.tr-text');
      const raw = span ? span.textContent : '';
      return { li, span, raw, lower: plain(raw) };
    });

    function apply(query) {
      const q = query.trim();
      const terms = parseTerms(q);
      let matched = 0;
      for (const r of rows) {
        const ok = !terms.length || terms.every(t => r.lower.includes(t));
        r.li.hidden = !ok;
        if (ok) {
          matched++;
          if (r.span) renderHighlighted(r.span, r.raw, terms);
        } else if (r.span && r.span.firstElementChild) {
          r.span.textContent = r.raw;
        }
      }
      const shown = q.replace(/^["“”]+|["“”]+$/g, '');
      if (!terms.length) status.textContent = defaultStatus;
      else if (matched === 0) status.textContent = `No ${what} match “${shown}”.`;
      else status.textContent = `Showing ${matched} of ${rows.length} ${what} matching “${shown}”.`;
      return matched;
    }

    let timer = null;
    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => apply(input.value), 120);
    });
    input.addEventListener('search', () => {
      clearTimeout(timer);
      apply(input.value);
    });
    return query => {
      const hits = apply(query);
      if (hits) input.value = query; else apply('');
      return hits;
    };
  }

  const box = document.getElementById('transcript');
  const inList = finder('on-tape', 'on-tape-list', 'entries');
  const inTranscript = finder('tr', 'tr-lines', 'lines');

  const hash = location.hash || '';
  if (!hash.startsWith('#find=')) return;
  try {
    const q = decodeURIComponent(hash.slice(6)).trim().slice(0, 200);
    if (!q) return;
    let listed = false, said = false;
    // A phrase can run over two transcript lines, so if neither list has it on
    // one line, look for its words instead.
    for (const words of new Set([q, q.replace(/["“”]/g, ' ').trim()])) {
      if (!words || listed || said) continue;
      listed = Boolean(inList && inList(words));
      said = Boolean(box && inTranscript && inTranscript(words));
    }
    if (said) box.open = true;
    const to = listed ? document.getElementById('on-tape') : said ? box : null;
    // Not a smooth scroll: browsers cancel one that starts while the page is
    // still loading, which left visitors at the top.
    if (to) to.scrollIntoView({ behavior: 'instant', block: 'start' });
  } catch { /* ignore malformed hash */ }
})();
