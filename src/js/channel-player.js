// Rewind TV player (Rewind Sacramento's channel), shared by the website's /channel/ page and
// bishop's channel view (copy kept in Rewind-Sacramento/bishop-kiosk; keep the
// two the same). It plays whatever /channel/schedule.json says is on now,
// starting partway through the tape, like tuning in to a TV channel.
//
// RewindChannel.createPlayer(video, { getEntries, onState }) drives a <video>.
// getEntries() returns the schedule's entries (latest copy); onState(state) is
// called every tick with { mode, now, next, error }:
//   mode "playing"  a tape is on (now = its entry)
//        "break"    between tapes, or the video ended before its slot did
//        "off"      the schedule has nothing now or later
//        "trouble"  the video failed to load or stalled; retrying
// Times in entries are Unix seconds; the clock is the viewer's own.

(function (root) {
  'use strict';

  const TICK_MS = 2000;
  const MAX_DRIFT = 10;        // seconds off schedule before seeking back
  const STALL_MS = 30000;      // no progress this long while playing = trouble
  const RETRY_MS = 15000;

  function videoUrl(e) {
    return 'https://archive.org/download/' + encodeURIComponent(e.ia) + '/' +
      String(e.file).split('/').map(encodeURIComponent).join('/');
  }

  // The entry on at `t` and the first one after it.
  function locate(entries, t) {
    let now = null, next = null;
    for (const e of entries || []) {
      if (e.start <= t && t < e.start + e.seconds) now = e;
      else if (e.start > t && (!next || e.start < next.start)) next = e;
    }
    if (now) {
      next = null;
      for (const e of entries) if (e.start >= now.start + now.seconds - 1 && e !== now && (!next || e.start < next.start)) next = e;
    }
    return { now, next };
  }

  function createPlayer(video, opts) {
    let timer = null;
    let key = null;            // the entry the <video> holds
    let current = null;        // ... and the entry itself
    let blocked = false;       // the browser refused to play even muted: wait for a play event
    let troubleUntil = 0;
    let lastPos = -1, lastMove = 0;
    let error = '';
    const clock = () => Date.now() / 1000;

    function emit(mode, now, next) { if (opts.onState) opts.onState({ mode, now, next, error }); }

    function unload() {
      key = null;
      current = null;
      if (video.getAttribute('src')) { video.removeAttribute('src'); video.load(); }
    }

    function load(e) {
      key = e.start + ':' + e.id + ':' + e.file;
      current = e;
      lastPos = -1; lastMove = Date.now();
      video.preload = 'auto';            // with preload="none" the metadata never arrives
      video.src = videoUrl(e);
      video.load();
    }

    // One listener for the player's life: seek into whatever entry is loaded.
    function onMetadata() {
      if (!current) return;
      video.currentTime = Math.max(0, Math.min(clock() - current.start, (video.duration || Infinity) - 1));
      play();
    }

    function play() {
      if (blocked) return;
      const p = video.play();
      if (p && p.catch) p.catch(err => {
        if (!err || err.name !== 'NotAllowedError') return;
        if (!video.muted) {
          // Autoplay with sound refused: play muted rather than not at all.
          video.muted = true;
          if (opts.onMutedByBrowser) opts.onMutedByBrowser();
          video.play().catch(e2 => { if (e2 && e2.name === 'NotAllowedError') block(); });
        } else {
          block();
        }
      });
    }

    // Even muted autoplay refused (data saver, low power): stop seeking and
    // retrying until the viewer starts it (a play event clears this).
    function block() {
      blocked = true;
      if (opts.onBlocked) opts.onBlocked();
    }
    function onPlay() { blocked = false; lastMove = Date.now(); }

    function tick() {
      const t = clock();
      const { now, next } = locate(opts.getEntries(), t);
      if (Date.now() < troubleUntil) { emit('trouble', now, next); return; }
      if (!now) { unload(); emit(next ? 'break' : 'off', null, next); return; }
      if (key !== now.start + ':' + now.id + ':' + now.file) { error = ''; load(now); emit('playing', now, next); return; }

      if (video.ended) { emit('break', null, next); return; }   // video shorter than its slot
      if (blocked) { lastMove = Date.now(); emit('playing', now, next); return; }
      if (video.readyState >= 1 && !video.seeking) {
        const want = t - now.start;
        if (Math.abs(video.currentTime - want) > MAX_DRIFT && want < (video.duration || Infinity)) video.currentTime = want;
        if (video.paused) play();
      }
      if (video.currentTime !== lastPos) { lastPos = video.currentTime; lastMove = Date.now(); }
      else if (Date.now() - lastMove > STALL_MS) { trouble('The video stopped loading.'); return; }
      emit('playing', now, next);
    }

    function trouble(msg) {
      error = msg;
      troubleUntil = Date.now() + RETRY_MS;
      unload();
      emit('trouble', null, null);
    }

    function onError() { if (key) trouble('The video could not be loaded.'); }

    return {
      start() {
        if (timer) return;
        video.addEventListener('error', onError);
        video.addEventListener('ended', tick);
        video.addEventListener('loadedmetadata', onMetadata);
        video.addEventListener('play', onPlay);
        tick();
        timer = setInterval(tick, TICK_MS);
      },
      stop() {
        clearInterval(timer); timer = null;
        video.removeEventListener('error', onError);
        video.removeEventListener('ended', tick);
        video.removeEventListener('loadedmetadata', onMetadata);
        video.removeEventListener('play', onPlay);
        troubleUntil = 0;
        blocked = false;
        unload();
      },
      tick
    };
  }

  root.RewindChannel = { videoUrl, locate, createPlayer };
})(typeof window !== 'undefined' ? window : globalThis);
