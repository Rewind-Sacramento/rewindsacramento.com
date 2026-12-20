// Search page for rewindsacramento.com, using Pagefind's JS API.
// Everything shown comes from the index Pagefind built from the tape pages.
// Results are built with DOM methods; excerpts are parsed inertly and only
// their text and <mark> highlights are copied in.

const form = document.getElementById('search-form');
const input = document.getElementById('q');
const status = document.getElementById('search-status');
const list = document.getElementById('search-results');
const more = document.getElementById('search-more');
const selects = [...form.querySelectorAll('select')];
const base = form.dataset.base || '/';
const PAGE = 30;

let results = [];
let shown = 0;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

// Copy only text and <mark> from a Pagefind excerpt.
function excerptNode(html) {
  const out = el('span', 'row-excerpt');
  const doc = new DOMParser().parseFromString(`<p>${html || ''}</p>`, 'text/html');
  for (const n of doc.body.firstChild.childNodes) {
    if (n.nodeType === Node.TEXT_NODE) out.append(n.textContent);
    else if (n.nodeName === 'MARK') out.append(el('mark', null, n.textContent));
    else out.append(n.textContent || '');
  }
  return out;
}

function safeUrl(u) {
  try {
    const url = new URL(u, location.href);
    return url.origin === location.origin ? url.href : null;
  } catch { return null; }
}

function row(d) {
  const href = safeUrl(d.url);
  if (!href) return null;
  const li = el('li', 'tape-row');
  const a = el('a');
  a.href = href;
  const img = el('img');
  img.alt = '';
  img.width = 80; img.height = 60; img.loading = 'lazy';
  const src = d.meta.image || '';
  if (/^https:\/\/archive\.org\/services\/img\/[A-Za-z0-9._-]+$/.test(src)) img.src = src;
  const text = el('span', 'row-text');
  text.append(el('span', 'row-title', d.meta.title || d.url));
  text.append(el('span', 'row-meta', [d.meta.tape, d.meta.date].filter(Boolean).join(' · ')));
  if (d.excerpt) text.append(excerptNode(d.excerpt));
  a.append(img, text);
  li.append(a);
  return li;
}

async function showMore() {
  const batch = await Promise.all(results.slice(shown, shown + PAGE).map(r => r.data()));
  for (const d of batch) { const r = row(d); if (r) list.append(r); }
  shown += batch.length;
  more.hidden = shown >= results.length;
}

function currentFilters() {
  const f = {};
  for (const s of selects) if (s.value) f[s.name] = s.value;
  return f;
}

function syncUrl() {
  const p = new URLSearchParams();
  if (input.value.trim()) p.set('q', input.value.trim());
  for (const [k, v] of Object.entries(currentFilters())) p.set(k, v);
  const qs = p.toString();
  history.replaceState(null, '', qs ? `?${qs}` : location.pathname);
}

let pagefind;
async function run() {
  syncUrl();
  const q = input.value.trim();
  const filters = currentFilters();
  if (!q && !Object.keys(filters).length) {
    list.replaceChildren(); more.hidden = true; status.textContent = '';
    return;
  }
  // With words, best matches first; with filters only, oldest first.
  const opts = q ? { filters } : { filters, sort: { date: 'asc' } };
  const search = await pagefind.debouncedSearch(q || null, opts, 250);
  if (search === null) return; // a newer search replaced this one
  results = search.results;
  shown = 0;
  list.replaceChildren();
  status.textContent = results.length === 1 ? '1 tape' : `${results.length} tapes`;
  await showMore();
}

function fill(select, counts, order) {
  const entries = Object.entries(counts || {}).sort(order);
  for (const [value, n] of entries) {
    const o = el('option', null, `${value} (${n})`);
    o.value = value;
    select.append(o);
  }
}

async function start() {
  try {
    pagefind = await import(`${base}pagefind/pagefind.js`);
    await pagefind.options({ baseUrl: base });
    await pagefind.init();
  } catch (e) {
    status.textContent = 'Search isn’t available right now. You can still browse all tapes.';
    return;
  }
  const f = await pagefind.filters();
  const byName = (a, b) => a[0].localeCompare(b[0]);
  const byCount = (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]);
  for (const s of selects) fill(s, f[s.name], s.name === 'station' ? byCount : byName);

  const p = new URLSearchParams(location.search);
  input.value = p.get('q') || '';
  for (const s of selects) if (p.get(s.name) && [...s.options].some(o => o.value === p.get(s.name))) s.value = p.get(s.name);

  form.addEventListener('submit', e => { e.preventDefault(); run(); });
  input.addEventListener('input', run);
  for (const s of selects) s.addEventListener('change', run);
  more.addEventListener('click', showMore);
  if (input.value || Object.keys(currentFilters()).length) run();
  input.focus();
}

start();
