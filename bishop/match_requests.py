#!/usr/bin/env python3
"""Matches "Looking for something?" requests against the public catalog. Nightly on bishop.

  1. Take the catalog the website is showing right now: its build.json names the commit, and
     sync-catalog.sh keeps those in catalog.git. The emails link to the site's tape pages, so
     only tapes that already have one are matched.
  2. Get the open requests from the Cloudflare Worker (worker/worker.js). They come without email
     addresses, which never reach this house.
  3. Send back which tapes fit, and have the Worker email people.
  4. Tell the Worker the run finished, and ping Uptime Kuma if a monitor is configured.

Every run compares every open request with every tape, so a missed night only delays an email.
Settings (not in git): ~/.config/rewind-requests/config.json, mode 600:
  {"worker": "https://<name>.workers.dev", "key": "<BISHOP_KEY>", "kuma": "http://<kuma>/api/push/<token>"}
--dry-run prints how many tapes fit each request and sends nothing.
The log holds counts only, never what people asked for.
"""
import json, os, re, subprocess, sys, time, unicodedata, urllib.request

CONF = os.path.expanduser("~/.config/rewind-requests/config.json")
REPO = os.path.expanduser("~/rewind-site-sync/catalog.git")
BUILD = "https://rewindsacramento.com/build.json"
UA = "rewind-requests/1.0"

# Words that say what kind of thing it is, not which one. "Raley's commercial" means "Raley's".
FILLER = set("""a an the of on in at to for and or with from by my i me any anything some something old local
 show shows series episode episodes program programs special commercial commercials ad ads advert tv television
 channel station broadcast news newscast newscasts coverage segment video videos tape tapes vhs recording
 recordings footage clip clips looking find please about airing aired evening morning night""".split())
CALL = re.compile(r"\b[KW][A-Z]{2,3}\b")
NOT_CALL = {"KFC", "KGB", "KWH", "WBA", "WBC", "WBO", "WGA", "WMA", "WPA", "WWE", "WWF", "WWI", "WWII"}
YEAR = re.compile(r"\b(?:19[4-9]\d|20[0-3]\d)\b")
SPAN = re.compile(r"\b((?:19[4-9]|20[0-3])\d)\s*[-–—]\s*((?:19[4-9]|20[0-3])\d)\b")
BRANDS = {"KCRA": "3", "KVIE": "6", "KXTV": "10", "KOVR": "13", "KMAX": "31", "KTXL": "40", "KQCA": "58"}


def tokens(text):
    """Lowercase words; possessives and plurals reduced, accents dropped."""
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode() if not text.isascii() else text
    out = []
    for w in re.findall(r"[a-z0-9]+(?:'[a-z]+)?", text.lower()):
        w = re.sub(r"'s$", "", w).replace("'", "")
        out.append(w[:-1] if len(w) > 3 and w.endswith("s") and not w.endswith("ss") else w)
    return out


def words_in(text):
    """Every word in a text, with hyphenated words both split and joined (Banjo-Rama, Banjorama)."""
    text = text.replace("’", "'")
    return set(tokens(text)) | set(tokens(re.sub(r"(?<=\w)-(?=\w)", "", text)))


def years_in(text):
    ys = {int(y) for y in YEAR.findall(text)}
    for a, b in SPAN.findall(text):
        if int(a) <= int(b) <= int(a) + 40:
            ys |= set(range(int(a), int(b) + 1))
    return ys


def prepare(tape):
    """A tape as sections: the title, then each paragraph. A tape often holds several stations and
    years, and descriptions give each its own paragraph, so everything asked for has to fit one."""
    title, desc = tape.get("title") or "", tape.get("description") or ""
    years = years_in(title) or years_in(str(tape.get("content_date") or tape.get("content_year") or ""))
    raw_stations = [s.strip() for s in (tape.get("stations") or []) if s and s.strip()]
    networks = [n.strip() for n in re.split(r"[,;/]", tape.get("network") or "") if n.strip()]
    stations = {s for s in raw_stations if CALL.fullmatch(s) and s not in NOT_CALL}
    meta_stations = {s.lower() for s in raw_stations} | {n.lower() for n in networks}
    title_words = words_in(title)
    out = []
    for i, p in enumerate([title] + [p for p in re.split(r"\n+", desc) if p.strip()]):
        head = p[:120]
        raw_calls = {c for c in CALL.findall(head) if c not in NOT_CALL}
        head_calls = (raw_calls & stations) if stations else raw_calls
        out.append({"words": words_in(p) | (title_words if i and not head_calls else set()),
                    "years": (years_in(head) if i else set()) or years,
                    "stations": head_calls or stations,
                    "meta_stations": meta_stations})
    return out


def wanted_words(want, station):
    """[(split, joined)] for each word that matters: 'Banjo-Rama' fits as banjo + rama or banjorama."""
    out = []
    for raw in re.findall(r"[^\W_]+(?:['’-][^\W_]+)*", want):
        split = tokens(raw.replace("’", "'"))
        if not split or YEAR.fullmatch(raw) or all(w in FILLER for w in split + [raw.lower()]):
            continue
        if raw.lower() in FILLER or (station and (raw.upper() == station or raw == BRANDS.get(station))):
            continue
        out.append((set(split), set(tokens(raw.replace("’", "'").replace("-", "")))))
    return out


def fits(req, sections):
    raw_station = (req.get("station") or "").strip()
    station = raw_station if CALL.fullmatch(raw_station) and raw_station not in NOT_CALL else ""
    if not station and not raw_station:                    # "KCRA news 1985", all in the first box
        station = next((c for c in CALL.findall(req["want"].upper()) if c in BRANDS), "")
    named_station = raw_station.lower() if (raw_station and not station) else ""
    named_tokens = set(tokens(raw_station)) if named_station else set()
    a, b = req.get("year_from"), req.get("year_to")
    asked = set(range(a, b + 1)) if a and b else years_in(req["want"])
    want = wanted_words(req["want"], station)
    if not want and not ((station or named_station) and asked):
        return False
    for s in sections:
        if asked and not (asked & s["years"]):
            continue
        if station:
            if s["stations"] and station not in s["stations"]:
                continue
            if not s["stations"] and not want:             # station unknown and nothing else to go on
                continue
        if named_station:
            if named_station not in s["meta_stations"] and not (named_tokens and named_tokens <= s["words"]):
                continue
        if all(split <= s["words"] or joined <= s["words"] for split, joined in want):
            return True
    return False


def match(requests, tapes):
    ready = [(t, prepare(t)) for t in tapes if t.get("ia_identifier")]
    out = []
    for r in requests:
        seen = set(r.get("seen") or [])
        for t, sections in ready:
            if t["ia_identifier"] not in seen and fits(r, sections):
                yt = next((m.group(1) for u in t.get("youtube") or []
                           if (m := re.search(r"(?:v=|youtu\.be/|/live/|/shorts/|/embed/)([A-Za-z0-9_-]{11})", u if isinstance(u, str) else u.get("url", "")))), "")
                out.append({"request": r["id"], "tape": t["id"], "ia": t["ia_identifier"], "title": t["title"], "youtube": yt})
    return out


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def http(url, key=None, body=None):
    headers = {"User-Agent": UA, "Cache-Control": "no-cache"}
    if key:
        headers["Authorization"] = "Bearer " + key
    data = None
    if body is not None:
        data, headers["Content-Type"] = json.dumps(body).encode(), "application/json"
    req = urllib.request.Request(url, data=data, headers=headers)
    with urllib.request.build_opener(NoRedirect).open(req, timeout=60) as r:
        return json.loads(r.read(20_000_000) or b"{}")


def git(*args):
    return subprocess.run(["git", "-C", REPO, *args], check=True, capture_output=True, text=True, timeout=60).stdout


def main():
    dry = "--dry-run" in sys.argv
    log = lambda m: print(time.strftime("%Y-%m-%d %H:%M:%S"), m, flush=True)
    try:
        conf = json.load(open(CONF))
    except FileNotFoundError:
        log("not set up yet")
        return 0
    try:
        commit = http(BUILD).get("catalog_commit") or ""
        if not re.fullmatch(r"[0-9a-f]{40}", commit):
            log("FAILED: the website doesn't say which catalog it shows")
            return 1
        tapes = json.loads(git("show", commit + ":catalog.json"))["tapes"]
        base, key = conf["worker"].rstrip("/"), conf["key"]
        requests = http(base + "/api/open", key)["requests"]
        found = match(requests, tapes)
        log(f"{len(requests)} open requests, {len(tapes)} tapes, {len(found)} new matches")
        if dry:
            for r in requests:
                print("  request", r["id"][:6], "fits", sum(m["request"] == r["id"] for m in found), "tapes")
            return 0
        for i in range(0, len(found), 500):
            http(base + "/api/matches", key, {"matches": found[i:i + 500]})
        total = {"sent": 0, "refused": 0, "unknown": 0}
        for _ in range(30):
            r = http(base + "/api/send", key, {})
            for k in total:
                total[k] += r.get(k, 0)
            if not r.get("more"):
                break
            time.sleep(1)
        http(base + "/api/done", key, {})
        log("emails: %(sent)d sent, %(refused)d refused, %(unknown)d unknown" % total)
        if conf.get("kuma") and not total["refused"] and not total["unknown"]:
            try:
                urllib.request.urlopen(conf["kuma"] + "?status=up&msg=ok", timeout=20).read()
            except Exception as ke:
                log("note: Kuma ping failed: " + type(ke).__name__)
        return 0
    except Exception as e:
        log("FAILED: " + type(e).__name__ + (" %d" % e.code if hasattr(e, "code") else ""))
        return 1


if __name__ == "__main__":
    sys.exit(main())
