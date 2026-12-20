// Eleventy config for rewindsacramento.com.
// Every page is built from src/_data/catalog.json (written nightly by
// rewind-tracker's data/export-public.js). Nothing here talks to the tracker.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

export default function (eleventyConfig) {
  eleventyConfig.addPassthroughCopy({ 'src/css': 'css' });

  // Written to /build.json and the footer, so a monitor can tell when the
  // nightly build last ran. CATALOG_COMMIT comes from the workflow.
  const built = new Date();
  eleventyConfig.addGlobalData('build', {
    time: built.toISOString(),
    date: built.toISOString().slice(0, 10),
    catalog_commit: /^[0-9a-f]{40}$/.test(process.env.CATALOG_COMMIT || '') ? process.env.CATALOG_COMMIT : ''
  });

  // "November 10th, 2002 (probable)"; confirmed dates show no qualifier.
  eleventyConfig.addFilter('tapeDate', t => {
    let d = t.content_date;
    if (!d && t.content_year) {
      d = (t.content_month ? MONTHS[t.content_month - 1] + ' ' : '') + t.content_year;
    }
    if (!d) return 'Date not known';
    const c = t.date_confidence;
    return c && c !== 'confirmed' && c !== 'unknown' ? `${d} (${c})` : d;
  });

  eleventyConfig.addFilter('duration', m => {
    if (!m) return '';
    const h = Math.floor(m / 60), min = m % 60;
    return h ? `${h} h${min ? ` ${min} min` : ''}` : `${min} min`;
  });

  // Plain text -> paragraphs. Escapes everything; returns safe HTML.
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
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

  return {
    // Set by the Pages workflow: "/rewindsacramento.com" while the site is on
    // github.io, empty once the custom domain is in place.
    pathPrefix: (process.env.PATH_PREFIX || '').replace(/\/?$/, '/'),
    dir: { input: 'src', output: '_site', includes: '_includes', data: '_data' },
    markdownTemplateEngine: 'njk',
    htmlTemplateEngine: 'njk'
  };
}
