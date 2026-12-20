// 404 page helper. Before Dec 20, 2026 the site lived under the
// /rewindsacramento.com/ path on github.io, so stale cached pages and copied
// links can still point at /rewindsacramento.com/<page>/ on the custom domain.
// Send those to the same page without the prefix. Only runs when the site is
// served from the root, and only ever redirects within this origin.
(() => {
  const OLD = '/rewindsacramento.com';
  const base = document.currentScript?.dataset.base;
  const path = location.pathname;
  if (base !== '/' || !(path === OLD || path.startsWith(OLD + '/'))) return;

  // Strip the prefix and collapse leading slashes so "//host" can't appear.
  const rest = path.slice(OLD.length).replace(/^[/\\]+/, '');
  const dest = new URL('/' + rest + location.search + location.hash, location.origin);
  if (dest.origin !== location.origin) return;

  const link = document.getElementById('moved-link');
  if (link) {
    link.href = dest.href;
    document.getElementById('moved').hidden = false;
  }
  location.replace(dest.href);
})();
