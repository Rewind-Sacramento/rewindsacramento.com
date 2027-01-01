// Search page for rewindsacramento.com, using Pagefind's JS API.
// Everything shown comes from the index Pagefind built from the tape pages.
// Results are built with DOM methods; excerpts are parsed inertly and only
// their text and <mark> highlights are copied in.
//
// Each search gets a number (searchGen). Anything that finishes after a newer
// search has started (including a cleared box) is thrown away, so old results
// never land on screen and "Show more" can't mix two result lists.

import { straightQuotes, otherForms } from './find-lines.js';

const form = document.getElementById('search-form');
const input = document.getElementById('q');
const status = document.getElementById('search-status');
const list = document.getElementById('search-results');
const more = document.getElementById('search-more');
const starters = document.getElementById('search-starters');
const requestCta = document.getElementById('search-request-cta');
const sortSelect = document.getElementById('search-sort');
const filterSelects = [...form.querySelectorAll('select:not(#search-sort)')];
const base = form.dataset.base || '/';
const hasRequests = form.dataset.requests === '1';
const browseUrl = `${base}browse/`;
const requestUrl = `${base}request/`;
const PAGE = 30;
const IA_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

let pagefind;
let results = [];
let shown = 0;
let searchGen = 0;
let loading = false;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function setStatus(text, withBrowseLink) {
  status.replaceChildren(text);
  if (withBrowseLink) {
    const a = el('a', null, 'browse all tapes');
    a.href = browseUrl;
    status.append(' You can also ', a, '.');
  }
}

function updateRequestCta(query, count) {
  if (!requestCta || !hasRequests || !query) {
    if (requestCta) requestCta.hidden = true;
    return;
  }
  requestCta.replaceChildren();
  const lead = count === 0
    ? `Nothing online yet for “${query}”. `
    : `Didn’t find the exact tape for “${query}”? `;
  const a = el('a', null, 'Ask us to watch for it');
  a.href = `${requestUrl}?want=${encodeURIComponent(query)}`;
  requestCta.append(lead, a, ' and get an email if it turns up on a future tape.');
  requestCta.hidden = false;
}

function fail() {
  searchGen++;
  list.replaceChildren();
  more.hidden = true;
  if (requestCta) requestCta.hidden = true;
  setStatus('Search isn’t available right now.', true);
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

// The tape page, told what to look for: the query, and any other forms of its
// words that Search matched there ("promo" for "promos").
function findLink(href, q, d) {
  const words = String(d.content || '').split(/\s+/);
  const forms = otherForms(q, (d.locations || []).map(i => words[i] || ''));
  return `${href}#find=${encodeURIComponent(q)}${forms.length ? `&words=${encodeURIComponent(forms.join(' '))}` : ''}`;
}

function row(d) {
  const href = safeUrl(d.url);
  if (!href) return null;
  const q = input.value.trim();
  const li = el('li', 'tape-row');
  const a = el('a');
  a.href = q && d.meta.transcript ? findLink(href, q, d) : href;
  const img = el('img');
  img.alt = '';
  img.width = 88; img.height = 66; img.loading = 'lazy';
  if (IA_ID.test(d.meta.ia || '')) img.src = `https://archive.org/services/img/${d.meta.ia}`;
  const text = el('span', 'row-text');
  text.append(el('span', 'row-title', d.meta.title || d.url));

  const meta = el('span', 'row-meta');
  if (d.meta.tape) meta.append(el('span', 'row-id', d.meta.tape));
  const rest = [d.meta.date, d.meta.duration].filter(Boolean).join(' · ');
  if (rest) meta.append((d.meta.tape ? ' · ' : '') + rest);
  if (d.meta.youtube) meta.append(el('span', 'pill-tag yt', 'YouTube'));
  if (d.meta.cues) meta.append(el('span', 'pill-tag cue', 'Cue sheet'));
  if (d.meta.transcript) meta.append(el('span', 'pill-tag tr', 'Transcript'));
  text.append(meta);

  if (d.excerpt) text.append(excerptNode(d.excerpt));
  a.append(img, text);
  li.append(a);
  return li;
}

function countText() {
  const n = results.length;
  const total = n === 1 ? '1 tape' : `${n} tapes`;
  return shown < n ? `${total}, showing ${shown}` : total;
}

// Load the next page of results. fromButton: move focus to the first new
// result, so keyboard users keep their place when the button disappears.
async function showMore(fromButton) {
  if (loading || shown >= results.length) return;
  const gen = searchGen;
  const start = shown;
  const end = Math.min(start + PAGE, results.length);
  loading = true;
  more.disabled = true;
  try {
    const batch = await Promise.all(results.slice(start, end).map(r => r.data()));
    if (gen !== searchGen) return;
    const rows = batch.map(row).filter(Boolean);
    list.append(...rows);
    shown = end;
    setStatus(countText());
    more.hidden = shown >= results.length;
    if (fromButton && rows[0]) rows[0].querySelector('a').focus();
  } catch {
    if (gen === searchGen) fail();
  } finally {
    if (gen === searchGen) {
      loading = false;
      more.disabled = false;
    }
  }
}

function currentFilters() {
  const f = {};
  for (const s of filterSelects) if (s.value) f[s.name] = s.value;
  return f;
}

function sortOption(hasQuery) {
  const v = sortSelect ? sortSelect.value : '';
  if (v === 'date-asc') return { date: 'asc' };
  if (v === 'date-desc') return { date: 'desc' };
  if (v === 'digitized-desc') return { digitized: 'desc' };
  return hasQuery ? undefined : { date: 'asc' };
}

function syncUrl() {
  const p = new URLSearchParams();
  if (input.value.trim()) p.set('q', input.value.trim());
  for (const [k, v] of Object.entries(currentFilters())) p.set(k, v);
  if (sortSelect && sortSelect.value) p.set('sort', sortSelect.value);
  const qs = p.toString();
  history.replaceState(null, '', qs ? `?${qs}` : location.pathname);
}

async function run() {
  const gen = ++searchGen;
  syncUrl();
  const q = input.value.trim();
  const filters = currentFilters();
  const active = Boolean(q || Object.keys(filters).length);
  if (starters) starters.hidden = active;
  if (!active) {
    results = []; shown = 0;
    list.replaceChildren(); more.hidden = true; setStatus('');
    updateRequestCta('', 0);
    return;
  }
  try {
    const sort = sortOption(Boolean(q));
    const opts = sort ? { filters, sort } : { filters };
    const search = await pagefind.debouncedSearch(straightQuotes(q) || null, opts, 250);
    if (search === null || gen !== searchGen) return; // a newer search took over
    results = search.results;
    shown = 0;
    loading = false;
    list.replaceChildren();
    more.hidden = true;
    updateRequestCta(q, results.length);
    if (!results.length) { setStatus('No tapes match.', true); return; }
    await showMore(false);
  } catch {
    if (gen === searchGen) fail();
  }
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
  form.addEventListener('submit', e => { e.preventDefault(); if (pagefind) run(); });
  try {
    pagefind = await import(`${base}pagefind/pagefind.js`);
    await pagefind.options({ baseUrl: base });
    await pagefind.init();
    const f = await pagefind.filters();
    const byName = (a, b) => a[0].localeCompare(b[0]);
    const byCount = (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]);
    for (const s of filterSelects) {
      fill(s, f[s.name], s.name === 'station' || s.name === 'market' ? byCount : byName);
    }
  } catch {
    fail();
    return;
  }

  const p = new URLSearchParams(location.search);
  if (!input.value && p.get('q')) input.value = p.get('q');
  for (const s of filterSelects) if (p.get(s.name) && [...s.options].some(o => o.value === p.get(s.name))) s.value = p.get(s.name);
  if (sortSelect && p.get('sort') && [...sortSelect.options].some(o => o.value === p.get('sort'))) sortSelect.value = p.get('sort');

  input.addEventListener('input', run);
  for (const s of filterSelects) s.addEventListener('change', run);
  if (sortSelect) sortSelect.addEventListener('change', run);
  more.addEventListener('click', () => showMore(true));

  if (starters) {
    starters.addEventListener('click', e => {
      const btn = e.target.closest('button[data-query], button[data-decade]');
      if (!btn) return;
      input.value = btn.dataset.query || '';
      for (const s of filterSelects) s.value = '';
      if (btn.dataset.decade) {
        const dec = form.querySelector('select[name="decade"]');
        if (dec && [...dec.options].some(o => o.value === btn.dataset.decade)) dec.value = btn.dataset.decade;
      }
      run();
    });
  }

  if (input.value || Object.keys(currentFilters()).length) run();
  else input.focus(); // only on a fresh visit; a shared search keeps focus at the top
}

start();
