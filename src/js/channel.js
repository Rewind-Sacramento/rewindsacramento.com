// The home page and /channel/ (Rewind TV): plays the channel with RewindChannel (channel-player.js)
// and shows what's on now and coming up. The schedule is fetched on load and
// every 15 minutes; a failed fetch keeps the copy already loaded (or, with none
// yet, tries again in 30 seconds).
// The home page's TV set adds on-screen text, fullscreen, power and a clock;
// each of those is skipped where its element is missing, as is the coming-up list.
(() => {
  const root = document.getElementById('channel');
  const video = document.getElementById('channel-video');
  if (!root || !video || !window.RewindChannel) return;

  const SCHEDULE = root.dataset.schedule;
  const TAPES = root.dataset.tapes;
  const REFRESH_MS = 15 * 60 * 1000;
  const RETRY_MS = 30 * 1000;     // until the first schedule arrives
  const OSD_MS = 8000;
  const HIDDEN_MS = 60 * 1000;    // a muted, hidden tab stops streaming after this
  const card = document.getElementById('channel-card');
  const cardText = document.getElementById('channel-card-text');
  const nowEl = document.getElementById('channel-now');
  const nextEl = document.getElementById('channel-next');
  const later = document.getElementById('channel-later');
  const sound = document.getElementById('channel-sound');
  const start = document.getElementById('channel-start');
  const osd = document.getElementById('channel-osd');
  const counter = document.getElementById('channel-counter');
  const mute = document.getElementById('channel-mute');
  const screen = document.getElementById('channel-screen');
  const fullSound = document.getElementById('channel-full-sound');
  const full = document.getElementById('channel-full');
  const power = document.getElementById('channel-power');
  const clock = document.getElementById('channel-clock');
  const ID = /^(?:[tchb]|vc)\d{4}$/;

  let entries = [];
  let loaded = false;
  let failed = false;     // the last try failed and there is no schedule yet
  let on = false;         // the TV's power; always on where there is no power button
  let resting = false;    // on, but stopped because the tab is hidden
  let mode = '';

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
    small.textContent = (osd ? '' : ' · ') + when;   // on its own line in the home page's guide
    el.append(a, small);
  }

  function renderLater(after) {
    if (!later) return;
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

  // On-screen text shows for a few seconds after a tape change or any
  // pointer or key activity, like a VCR's. MUTE stays while muted.
  let osdTimer = null;
  function wakeOsd() {
    if (!osd) return;
    screen.classList.remove('idle');
    clearTimeout(osdTimer);
    osdTimer = setTimeout(() => screen.classList.add('idle'), OSD_MS);
  }

  // Written only when the words change, so screen readers don't repeat them.
  function showCard(text) {
    if (cardText.textContent !== text) cardText.textContent = text;
    card.hidden = false;
  }

  // No "PLAY" while the browser is refusing to (the start button is up).
  function showOsd() {
    if (osd) osd.hidden = !on || mode !== 'playing' || !start.hidden;
  }

  let lastKey = '';
  function onState(s) {
    mode = s.mode;
    if (mode === 'playing') card.hidden = true;
    else if (mode === 'break') showCard(s.next ? `Station break. Next up at ${time(s.next.start)}.` : 'Station break.');
    else if (mode === 'trouble') showCard(`Technical difficulties: ${s.error} Trying again shortly.`);
    else if (loaded) showCard('Off the air. The schedule has run out; check back soon.');
    else showCard(failed ? 'The schedule could not be loaded. Trying again shortly.' : 'Tuning in…');
    showOsd();
    showGuide(s, (s.now ? s.now.start + s.now.id : '') + (s.next ? s.next.start : ''));
  }

  function showGuide(s, key) {
    if (key === lastKey) return;
    lastKey = key;
    wakeOsd();
    describe(nowEl, s.now, s.now ? `${s.now.id} · started ${time(s.now.start)}, ends ${time(s.now.start + s.now.seconds)}` : '');
    describe(nextEl, s.next, s.next ? `${day(s.next.start)}${time(s.next.start)}` : '');
    renderLater(s.next ? s.next.start + 1 : Date.now() / 1000);
  }

  async function fetchSchedule() {
    try {
      const res = await fetch(SCHEDULE, { cache: 'no-cache' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (data && data.schema === 1 && Array.isArray(data.entries)) { entries = data.entries; loaded = true; lastKey = ''; }
    } catch (e) { /* keep what we have */ }
    failed = !loaded;
    if (on && !resting) player.tick();
    else guideWhileOff();
    setTimeout(fetchSchedule, loaded ? REFRESH_MS : RETRY_MS);
  }

  const player = RewindChannel.createPlayer(video, {
    getEntries: () => entries,
    onState,
    onMutedByBrowser: () => showSound(),
    onBlocked: () => { start.hidden = false; showOsd(); }
  });

  function toggleSound() {
    video.muted = !video.muted;
    showSound();   // now, not on volumechange: turning the TV off can swallow that event
    // Not once it has ended: play() would start the tape over.
    if (on && video.paused && !video.ended) video.play().catch(() => {});
  }
  sound.addEventListener('click', toggleSound);
  if (fullSound) fullSound.addEventListener('click', toggleSound);

  // Some browsers refuse even muted autoplay (data saver, low power). Offer a
  // button; when it goes, keyboard focus moves on instead of being lost.
  function hideStart() {
    const focused = document.activeElement === start;
    start.hidden = true;
    if (focused) (power || sound).focus();
  }
  video.addEventListener('play', () => { hideStart(); showOsd(); });
  start.addEventListener('click', () => { if (on) video.play().catch(() => {}); else setPower(true); });

  // Follows every change, including the browser's own and iPhone's fullscreen controls.
  function showSound() {
    for (const b of [sound, fullSound]) {
      if (!b) continue;
      b.textContent = video.muted ? 'Turn sound on' : 'Turn sound off';
      b.setAttribute('aria-pressed', String(!video.muted));
    }
    if (mute) mute.hidden = !video.muted;
  }
  video.addEventListener('volumechange', showSound);
  showSound();

  // With the TV off the player isn't running, so the guide follows the schedule itself.
  function guideWhileOff() {
    if (on || !loaded) return;
    const s = RewindChannel.locate(entries, Date.now() / 1000);
    showGuide(s, (s.now ? s.now.start + s.now.id : '') + (s.next ? s.next.start : ''));
  }
  if (power) setInterval(guideWhileOff, 5000);

  function setPower(want) {
    on = want;
    resting = false;
    root.classList.toggle('off', !on);
    if (power) power.textContent = on ? 'Turn TV off' : 'Turn TV on';
    if (on) {
      hideStart();
      lastKey = '';
      showCard('Tuning in…');
      player.start();
    } else {
      player.stop();
      start.hidden = false;
      showCard('The TV is off.');
    }
    showOsd();
    showFull();
  }
  if (power) power.addEventListener('click', () => setPower(!on));

  // A forgotten tab would stream all day. Muted and hidden for a minute, it
  // stops; coming back tunes in again at the right moment. With the sound on
  // someone may be listening, so that keeps playing.
  let hiddenTimer = null;
  document.addEventListener('visibilitychange', () => {
    clearTimeout(hiddenTimer);
    if (document.hidden) {
      hiddenTimer = setTimeout(() => {
        const elsewhere = document.pictureInPictureElement === video || video.webkitDisplayingFullscreen;
        if (!on || !video.muted || elsewhere) return;
        resting = true;
        player.stop();
      }, HIDDEN_MS);
    } else if (resting) {
      resting = false;
      showCard('Tuning in…');
      player.start();
    }
  });

  if (counter) {
    const two = n => String(n).padStart(2, '0');
    setInterval(() => {
      const s = Math.floor(video.currentTime || 0);
      counter.textContent = `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
    }, 500);
  }
  if (clock) {
    const tell = () => { clock.textContent = time(Date.now() / 1000); };
    tell();
    setInterval(tell, 5000);
  }
  if (screen) for (const type of ['pointermove', 'pointerdown']) screen.addEventListener(type, wakeOsd);
  document.addEventListener('keydown', e => {
    wakeOsd();
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '')) return;
    const k = e.key.toLowerCase();
    if (k === 'm') { toggleSound(); }
    else if (k === 'f' && full && !full.hidden && !full.disabled) { full.click(); }
  });

  // The whole screen goes fullscreen, so the on-screen text comes along.
  // iPhones only allow the video itself, in Apple's player, and only once it
  // has loaded. There's nothing to show with the TV off, so no button then.
  const wholeScreen = document.fullscreenEnabled;
  function showFull() {
    if (!full) return;
    full.hidden = !on || !(wholeScreen || video.webkitEnterFullscreen);
    full.disabled = !wholeScreen && video.readyState < 1;
  }
  for (const type of ['loadedmetadata', 'emptied']) video.addEventListener(type, showFull);
  if (full) full.addEventListener('click', () => {
    if (wholeScreen) screen.requestFullscreen().catch(() => {});
    else try { video.webkitEnterFullscreen(); } catch (e) { showFull(); }
  });

  // The home page's set stays off until asked for people who want less motion or data.
  const quiet = power && (matchMedia('(prefers-reduced-motion: reduce)').matches ||
    (navigator.connection && navigator.connection.saveData));
  setPower(!quiet);
  fetchSchedule();
})();
