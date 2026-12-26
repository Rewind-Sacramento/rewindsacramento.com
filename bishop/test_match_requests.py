#!/usr/bin/env python3
"""Tests for match_requests.py. With a catalog.json path, also tries requests against the real catalog.
Run: python3 bishop/test_match_requests.py [src/_data/catalog.json]"""
import json, os, sys
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from match_requests import match

def q(want, station="", years=None, seen=()):
    return {"id": "r", "want": want, "station": station, "year_from": years and years[0], "year_to": years and years[-1], "seen": list(seen)}
def ids(req, tapes):
    return {m["tape"] for m in match([req], tapes)}

T = [{"id": "t0001", "ia_identifier": "ia1", "title": "Sacramento Television — 1989–2003 — KXTV / KOVR", "stations": ["KXTV", "KOVR"], "youtube": [{"url": "https://youtu.be/abcdefghijk", "label": "Full tape"}],
      "description": "KXTV 10 (ABC), December 19, 2003: Nightline, with ads for Mervyn's.\n\nKOVR 13 (CBS), December 17, 2003: 60 Minutes II, with ads for Raley's and Bel Air.\n\nJCPenney Grand Opening Sale, KFC, and WWII documentary promo."},
     {"id": "t0002", "ia_identifier": "ia3", "title": "Cable Broadcast — 1998", "stations": ["HBO", "Showtime"], "network": "PBS", "youtube": [],
      "description": "Late-night movie broadcast."},
     {"id": "c0001", "ia_identifier": "ia2", "title": "Banjorama 2000 (2000)", "stations": [], "description": "A banjo festival."}]
checks = [
    (q("Raley's commercial", "KOVR", (2003,)), {"t0001"}), (q("Raleys ad", "KOVR"), {"t0001"}),
    (q("Raley's commercial", "KXTV"), set()),              # the ad is in the KOVR part
    (q("Raley's", "KOVR", (1989,)), set()),                # and that part is from 2003
    (q("anything", "KXTV", (2003,)), {"t0001"}), (q("anything", "KXTV"), set()), (q("news"), set()),
    (q("Banjo-Rama"), {"c0001"}), (q("banjorama", "", (2000,)), {"c0001"}), (q("Banjorama", "", (1999,)), set()),
    (q("Raley's", "KOVR", seen=["ia1"]), set()), (q("Mervyn’s", "KXTV", (2000, 2005)), {"t0001"}), (q("Nightline", "ABC"), {"t0001"}),
    (q("Raley's ad KOVR 2003"), {"t0001"}), (q("raleys kovr 1989"), set()), (q("kxtv 2003"), {"t0001"}),
    (q("JCPenney", "KXTV"), {"t0001"}),                    # KFC/WWII in paragraph head must not overwrite tape stations
    (q("anything", "HBO", (1998,)), {"t0002"}),            # non-callsign station metadata
    (q("anything", "PBS", (1998,)), {"t0002"}),            # network metadata
]
bad = [(r["want"], r["station"], got) for r, exp in checks if (got := ids(r, T)) != exp]
if match([q("Nightline")], T)[0]["youtube"] != "abcdefghijk":
    bad.append("youtube id")
print("test-match:", "all %d passed" % (len(checks) + 1) if not bad else "FAILED %s" % bad)

if len(sys.argv) > 1:
    tapes = json.load(open(sys.argv[1]))["tapes"]
    # Judged by reading the descriptions (Dec 2026). None = not online; it should find nothing.
    real = [(q("KCRA 3 Reports from November 10 2002", "KCRA", (2002,)), None), (q("KCRA evening news with John Alston", "KCRA", (2003,)), "t0016"),
            (q("Newswatch 13", "KOVR", (1985,)), "t0188"), (q("Stan Atkinson news", "KCRA", (1984, 1987)), "t0188"), (q("Raley's commercial", "KXTV", (1989, 2003)), None),
            (q("John L. Sullivan Chevrolet commercial", "", (1985, 1986)), "t0188"), (q("Antiques Roadshow", "KVIE", (2002,)), "t0067"),
            (q("The New Yankee Workshop episodes", "KVIE", (2005,)), "t0034"), (q("Svengoolie on MeTV", "", (2013,)), "t0046"), (q("Big Spin lottery show", "KCRA", (1985,)), "t0188"),
            (q("Banjo-Rama 2000", "", (2000,)), "c0015"), (q("California recall election coverage", "", (2003,)), "t0015"), (q("KTXL Fox 40 1989", "KTXL", (1989,)), None), (q("anything", "KCRA", (1985,)), "t0188")]
    found = wrong = 0
    for r, want in real:
        got = ids(r, tapes); hit = want in got; found += hit; extra = sorted(got - {want}); wrong += bool(extra)
        if extra or (want and not hit):
            print("  %-42s %-5s %s" % (r["want"], "found" if hit else "MISS" if want else "", "also " + ", ".join(extra) if extra else ""))
    print("real catalog: found %d of %d, extra matches on %d of %d requests" % (found, sum(w is not None for _, w in real), wrong, len(real)))
sys.exit(bool(bad))
