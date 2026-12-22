// Counts visits with GoatCounter (cookie-free), using its public /count address.
// This is our own script, so no third-party code runs on the site. It sends
// the page's path and title and the site that linked here. It never sends the
// query string, so searches stay private.
//
// GoatCounter counts a person once per path per session, so its total adds up
// pages, not people. The extra "visit" event has the same name on every page,
// so it counts once per session. bishop reads that one. A session lasts until
// 8 hours pass with no page opened, and a "person" is an IP address and browser.
(() => {
  const endpoint = document.currentScript.dataset.endpoint;
  if (location.hostname !== 'rewindsacramento.com' || window !== window.top || !navigator.sendBeacon) return;

  let from = '';
  try {
    const u = new URL(document.referrer);
    if (u.hostname !== location.hostname) from = u.protocol + '//' + u.host; // not u.origin: "null" for android-app:
  } catch { /* no referrer */ }

  const send = fields => navigator.sendBeacon(endpoint + '?' + new URLSearchParams({
    ...fields, ...(from && { r: from }), ...(navigator.webdriver && { b: '153' }), rnd: Math.random().toString(36).slice(2, 7)
  }));

  const count = () => {
    send({ p: location.pathname, t: document.title });
    send({ p: 'visit', t: 'Visit', e: 'true' });
  };

  // A tab opened in the background counts when it's first looked at.
  if (document.visibilityState === 'visible') count();
  else document.addEventListener('visibilitychange', function seen() {
    if (document.visibilityState !== 'visible') return;
    document.removeEventListener('visibilitychange', seen);
    count();
  });
})();
