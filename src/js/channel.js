// The /channel/ page (Rewind TV): plays the channel with RewindChannel (channel-player.js)
// and shows what's on now and coming up. The schedule is fetched on load and
// every 15 minutes; a failed fetch keeps the copy already loaded.
(() => {
  const root = document.getElementById('channel');
  const video = document.getElementById('channel-video');
  if (!root || !video || !window.RewindChannel) return;

  const SCHEDULE = root.dataset.schedule;
  const TAPES = root.dataset.tapes;
  const REFRESH_MS = 15 * 60 * 1000;
  const card = document.getElementById('channel-card');
  const cardText = document.getElementById('channel-card-text');
  const nowEl = document.getElementById('channel-now');
  const nextEl = document.getElementById('channel-next');
  const later = document.getElementById('channel-later');
  const sound = document.getElementById('channel-sound');
  const start = document.getElementById('channel-start');
  const ID = /^[tchb]\d{4}$/;

  let entries = [];
  let loaded = false;

  const time = s => new Date(s * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const day = s => {
    const d = new Date(s * 1000), today = new Date();
    return d.toDateString() === today.toDateString() ? '' : d.toLocaleDateString([], { weekday: 'short' }) + ' ';
  };

  const titleOf = e => e.title + (e.parts > 1 ? ` (part ${e.part} of ${e.parts})` : '');

  // "Title" linked to the tape page, plus a time line. Built with DOM nodes, never HTML.
  function describe(el, e, when) {
    el.replaceChildren();
    if (!e) { el.textContent = '—'; return; }
    const a = document.createElement('a');
    a.textContent = titleOf(e);
    if (ID.test(e.id)) a.href = TAPES + e.id + '/';
    const small = document.createElement('span');
    small.className = 'row-meta';
    small.textContent = ' ' + when;
    el.append(a, small);
  }

  function renderLater(after) {
    const items = entries.filter(e => e.start >= after).sort((a, b) => a.start - b.start).slice(0, 6);
    later.replaceChildren(...items.map(e => {
      const li = document.createElement('li');
      li.className = 'later-row';
      const t = document.createElement('span');
      t.className = 'later-time';
      t.textContent = day(e.start) + time(e.start);
      const a = document.createElement('a');
      a.textContent = titleOf(e);
      if (ID.test(e.id)) a.href = TAPES + e.id + '/';
      li.append(t, a);
      return li;
    }));
  }

  let lastKey = '';
  function onState(s) {
    const showCard = text => { cardText.textContent = text; card.hidden = false; };
    if (s.mode === 'playing') card.hidden = true;
    else if (s.mode === 'break') showCard(s.next ? `Station break. Next up at ${time(s.next.start)}.` : 'Station break.');
    else if (s.mode === 'off') showCard(loaded ? 'Off the air. The schedule has run out; check back soon.' : 'Tuning in…');
    else if (s.mode === 'trouble') showCard(`Technical difficulties: ${s.error} Trying again shortly.`);

    const key = s.mode + (s.now ? s.now.start + s.now.id : '') + (s.next ? s.next.start : '');
    if (key === lastKey) return;
    lastKey = key;
    describe(nowEl, s.now, s.now ? `· ${s.now.id} · started ${time(s.now.start)}, ends ${time(s.now.start + s.now.seconds)}` : '');
    describe(nextEl, s.next, s.next ? `· ${day(s.next.start)}${time(s.next.start)}` : '');
    renderLater(s.next ? s.next.start + 1 : Date.now() / 1000);
  }

  async function fetchSchedule() {
    try {
      const res = await fetch(SCHEDULE, { cache: 'no-cache' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (data && data.schema === 1 && Array.isArray(data.entries)) { entries = data.entries; loaded = true; lastKey = ''; }
    } catch (e) {
      if (!loaded) { cardText.textContent = 'The schedule could not be loaded. Try reloading the page.'; card.hidden = false; }
    }
  }

  const player = RewindChannel.createPlayer(video, {
    getEntries: () => entries,
    onState,
    onMutedByBrowser: () => { sound.textContent = 'Turn sound on'; sound.setAttribute('aria-pressed', 'false'); },
    onBlocked: () => { start.hidden = false; }
  });

  sound.addEventListener('click', () => {
    video.muted = !video.muted;
    sound.textContent = video.muted ? 'Turn sound on' : 'Turn sound off';
    sound.setAttribute('aria-pressed', String(!video.muted));
    if (video.paused) video.play().catch(() => {});
  });
  // Some browsers refuse even muted autoplay (data saver, low power). Offer a button.
  video.addEventListener('play', () => { start.hidden = true; });
  start.addEventListener('click', () => { video.play().catch(() => {}); });

  fetchSchedule().then(() => player.start());
  setInterval(fetchSchedule, REFRESH_MS);
})();
