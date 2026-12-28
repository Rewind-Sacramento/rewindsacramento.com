// Eleventy config for rewindsacramento.com.
// Every page is built from src/_data/catalog.json (written nightly by
// rewind-tracker's data/export-public.js). Nothing here talks to the tracker.

const IA_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
// Matches lines starting with a timestamp like "0:00:03 ...", "0:28 — ...",
// or "00:22–07:23 — ...".
const CUE_LINE = /^(\d{1,2}:\d{2}(?::\d{2})?)(?:\s*[–—-]\s*(\d{1,2}:\d{2}(?::\d{2})?))?(?:\s*[–—-]\s*|\s+)(.+)$/;
const CLOCK_AMPM = /^(?:a\.?m\.?|p\.?m\.?)\b/i;
const CUE_HEADING = /^(?:program start times|tape contents|contents|timestamps|segments|chapter list)\s*:$/i;

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function toSeconds(ts) {
  const parts = String(ts).split(':').map(Number);
  if (parts.some(Number.isNaN)) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return 0;
}

// Parse a paragraph into structured cue entries if it has >= 3 timestamped lines.
// Continuation lines (soft-wrapped text without a leading timestamp) attach to
// the preceding entry.
export function parseCueBlock(block) {
  const rawLines = String(block || '').split('\n').map(l => l.trim()).filter(Boolean);
  if (!rawLines.length) return null;
  let heading = '';
  let startIdx = 0;
  if (CUE_HEADING.test(rawLines[0])) {
    heading = rawLines[0].replace(/:$/, '');
    startIdx = 1;
  }
  const entries = [];
  for (let i = startIdx; i < rawLines.length; i++) {
    const m = CUE_LINE.exec(rawLines[i]);
    if (m && !CLOCK_AMPM.test(m[3].trim())) {
      entries.push({
        time: m[1],
        endTime: m[2] || '',
        seconds: toSeconds(m[1]),
        text: m[3].trim()
      });
    } else if (entries.length && !m) {
      entries[entries.length - 1].text += ' ' + rawLines[i];
    } else {
      return null;
    }
  }
  return entries.length >= 3 ? { heading, entries } : null;
}

export function hasTimestamps(text) {
  if (!text) return false;
  return String(text).split(/\n{2,}/).some(b => parseCueBlock(b.trim()) !== null);
}

export function renderDescription(text, iaIdentifier) {
  const safeIa = IA_ID.test(iaIdentifier || '') ? iaIdentifier : '';
  const blocks = String(text || '').split(/\n{2,}/).map(b => b.trim()).filter(Boolean);
  return blocks.map(block => {
    const cues = parseCueBlock(block);
    if (!cues) return `<p>${esc(block).replace(/\n/g, '<br>')}</p>`;
    const head = cues.heading ? `<h3 class="cue-heading">${esc(cues.heading)}</h3>\n` : '';
    const items = cues.entries.map(c => {
      const label = c.endTime ? `${c.time}–${c.endTime}` : c.time;
      const timeHtml = safeIa
        ? `<a class="cue-time" href="https://archive.org/details/${esc(safeIa)}?start=${c.seconds}" target="_blank" rel="noopener" title="Jump to ${esc(c.time)} on the Internet Archive">${esc(label)}</a>`
        : `<span class="cue-time">${esc(label)}</span>`;
      return `<li>${timeHtml} <span class="cue-text">${esc(c.text)}</span></li>`;
    }).join('\n');
    return `${head}<ol class="cue-sheet">\n${items}\n</ol>`;
  }).join('\n');
}

export function xmlEscape(s) {
  return String(s ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

export default function (eleventyConfig) {
  eleventyConfig.addPassthroughCopy({ 'src/css': 'css' });
  eleventyConfig.addPassthroughCopy({ 'src/js': 'js' });
  eleventyConfig.addPassthroughCopy({ 'src/fonts': 'fonts' });
  eleventyConfig.addPassthroughCopy({ 'src/img': 'img' });

  // Written to /build.json and the footer, so a monitor can tell when the
  // nightly build last ran. CATALOG_COMMIT comes from the workflow.
  const built = new Date();
  eleventyConfig.addGlobalData('build', {
    time: built.toISOString(),
    date: built.toISOString().slice(0, 10),
    catalog_commit: /^[0-9a-f]{40}$/.test(process.env.CATALOG_COMMIT || '') ? process.env.CATALOG_COMMIT : ''
  });

  eleventyConfig.addFilter('duration', m => {
    if (!m) return '';
    const h = Math.floor(m / 60), min = m % 60;
    return h ? `${h} h${min ? ` ${min} min` : ''}` : `${min} min`;
  });

  eleventyConfig.addFilter('hoursTotal', tapes => {
    let secs = 0;
    for (const t of tapes || []) {
      if (Array.isArray(t.video) && t.video.length) {
        secs += t.video.reduce((a, v) => a + (Number(v.seconds) || 0), 0);
      } else if (t.duration_minutes) {
        secs += t.duration_minutes * 60;
      }
    }
    return Math.round(secs / 3600);
  });

  // 3723 -> 1:02:03
  eleventyConfig.addFilter('clock', s => [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60]
    .map((n, i) => (i ? String(n).padStart(2, '0') : n)).join(':'));
  eleventyConfig.addFilter('hasTimestamps', hasTimestamps);
  eleventyConfig.addFilter('renderDescription', renderDescription);

  // Plain text -> paragraphs. Escapes everything; returns safe HTML.
  eleventyConfig.addFilter('paragraphs', text => (text || '')
    .split(/\n{2,}/).map(p => p.trim()).filter(Boolean)
    .map(p => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('\n'));

  eleventyConfig.addFilter('youtubeId', url => {
    const m = /^https:\/\/(?:youtu\.be\/|(?:www\.)?youtube\.com\/(?:watch\?v=|embed\/|live\/|shorts\/))([A-Za-z0-9_-]{11})/.exec(url || '');
    return m ? m[1] : '';
  });

  eleventyConfig.addFilter('typeLabel', t =>
    ({ 'off-air': 'Off-air recording', commercial: 'Commercial release', 'home-video': 'Home video' })[t] || t);

  eleventyConfig.addFilter('newest', (tapes, n) =>
    [...tapes].filter(t => t.digitized).sort((a, b) => b.digitized.localeCompare(a.digitized) || b.id.localeCompare(a.id)).slice(0, n));

  eleventyConfig.addFilter('xmlEscape', xmlEscape);

  eleventyConfig.addFilter('oneLine', s =>
    String(s ?? '').replace(/\s+/g, ' ').trim());

  eleventyConfig.addFilter('jsonLd', obj =>
    JSON.stringify(obj).replace(/</g, '\\u003c'));

  eleventyConfig.addFilter('isoDuration', m => {
    if (!m) return '';
    const h = Math.floor(m / 60), min = m % 60;
    return `PT${h ? `${h}H` : ''}${min ? `${min}M` : ''}`;
  });

  return {
    // Set by the Pages workflow: "/rewindsacramento.com" while the site is on
    // github.io, empty once the custom domain is in place.
    pathPrefix: (process.env.PATH_PREFIX || '').replace(/\/?$/, '/'),
    dir: { input: 'src', output: '_site', includes: '_includes', data: '_data' },
    markdownTemplateEngine: 'njk',
    htmlTemplateEngine: 'njk'
  };
}
