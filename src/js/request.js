// Progressive enhancement for /request/: pre-fill "want" when linked from Search.
(() => {
  const want = document.getElementById('want');
  if (!want || want.value) return;
  const q = new URLSearchParams(location.search).get('want');
  if (q) want.value = q.trim().slice(0, 200);
})();
