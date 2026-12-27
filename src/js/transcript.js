// In-page transcript filter for /tapes/<id>/.
// Supports typing into #tr-filter to narrow lines and highlight matches safely
// with DOM nodes, and auto-opens when arriving from Search with #find=<query>.
(() => {
  const box = document.getElementById('transcript');
  const input = document.getElementById('tr-filter');
  const status = document.getElementById('tr-status');
  const list = document.getElementById('tr-lines');
  if (!box || !input || !status || !list) return;

  const defaultStatus = status.textContent;
  const rows = [...list.children].map(li => {
    const span = li.querySelector('.tr-text');
    const raw = span ? span.textContent : '';
    return { li, span, raw, lower: raw.toLowerCase() };
  });

  function renderHighlighted(span, raw, terms) {
    if (!terms.length) { span.textContent = raw; return; }
    const sorted = [...new Set(terms)].sort((a, b) => b.length - a.length);
    const escaped = sorted.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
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

  function applyFilter(query) {
    const q = query.trim();
    const terms = q ? q.toLowerCase().split(/\s+/).filter(Boolean) : [];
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
    if (!terms.length) {
      status.textContent = defaultStatus;
    } else if (matched === 0) {
      status.textContent = `No transcript lines match “${q}”.`;
    } else {
      status.textContent = `Showing ${matched} of ${rows.length} lines matching “${q}”.`;
    }
    return matched;
  }

  let timer = null;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => applyFilter(input.value), 120);
  });
  input.addEventListener('search', () => {
    clearTimeout(timer);
    applyFilter(input.value);
  });

  // If linked from Search with #find=<query>, open and filter when lines match.
  const hash = location.hash || '';
  if (hash.startsWith('#find=')) {
    try {
      const q = decodeURIComponent(hash.slice(6)).trim().slice(0, 200);
      if (q) {
        const hits = applyFilter(q);
        if (hits > 0) {
          input.value = q;
          box.open = true;
          box.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } else {
          applyFilter('');
        }
      }
    } catch { /* ignore malformed hash */ }
  }
})();
