"""Projected bouncebacks: players the projection expects to be clearly better
next season than last, for the Projections page's Bouncebacks tab.

Nothing new is projected here. A bounceback is the gap between two numbers the
page already has: what he did last season, and his projection (forecast.py's
wRC+ for a hitter, forecast_pitching.py's FIP- for a pitcher). The projection
reads three seasons, his underlying contact or pitches and his age, so when
last season was the outlier it says so.

WHO MAKES THE LIST
  Hitters:   250+ PA last season; projected wRC+ 100 or better and 15+ above
             last season's.
  Starters:  60+ innings last season; projected FIP- 100 or better and 12+
             better than last season's.
  Relievers: 30+ innings last season; projected FIP- 100 or better and 15+
             better than last season's.
Rate stats, not WAR: WAR mixes in playing time, and a projection's WAR is
pulled toward the middle so hard that almost no pitcher is projected to gain a
win. The playing-time floors keep out seasons too short to call a slump. The
"projected 100 or better" floor keeps it to players expected to be at least
average, not bad ones expected to be less bad.

HOW THE RULES DID (backtest, 2018-2026, 2020 skipped; hitters on held-out
projections, pitchers on the fitted model's): picks improved on last season
66% of the time (hitters, about 13 a season), 88% (starters, 5) and 78%
(relievers, 16). They improve less than projected: hitters went 88 -> 101 wRC+
against 110 projected; starters 111 -> 96 FIP- against 92; relievers 119 -> 95
against 94.

WHY, for each one (shown beside him, so the pick can be checked):
  hurt     an injured-list stint last season (mlb_api.injured_list)
  track    a season in the two before it at least as good as the projection
  unlucky  (hitters) his xwOBA beat his wOBA by .020 or more: the contact was
           better than the results, and the projection reads the contact
  stuff    (pitchers) his Stuff (stuff_model.py: runs per 100 pitches from
           velocity, shape and release alone) was 0.2 or more better than the
           league's: the pitches were good even when the results were not
"""

from __future__ import annotations

import sys

import forecast
import forecast_pitching
import mlb_api

HITTER_MIN_PA = 250
HITTER_MIN_PROJECTED = 100      # wRC+
HITTER_GAP = 15
STARTER_MIN_IP = 60
RELIEVER_MIN_IP = 30
PITCHER_MAX_PROJECTED = 100     # FIP-
STARTER_GAP = 12
RELIEVER_GAP = 15
UNLUCKY = 0.020                 # xwOBA over wOBA
GOOD_STUFF = -0.2               # Stuff against the league, runs per 100 pitches (lower is better)
TRACK_PA = 200                  # a past season counts toward "track" with this much playing time
TRACK_IP = {"starter": 50, "reliever": 20}
BEFORE_PA, BEFORE_IP = 50, 10   # seasons shorter than this are left out of "before": too few to read


def _seasons(load, year: int) -> dict:
    """Last season and the two before it, keyed by year; missing seasons left out."""
    out = {}
    for y in (year, year - 1, year - 2):
        try:
            got = load(y)
        except Exception:
            got = None
        if got is not None:
            out[y] = got
    return out


def hitter(row: dict, bats: dict, year: int, hurt: set) -> dict | None:
    """A board hitter's bounceback entry, or None if he is not one."""
    pid, last = str(row["id"]), bats.get(year)
    if last is None or row.get("wrcPlus") is None:
        return None
    line, wrc = last.rows.get(pid) or {}, last.wrc.get(pid)
    pa = line.get("pa") or 0
    if wrc is None or pa < HITTER_MIN_PA:
        return None
    proj = row["wrcPlus"]
    if proj < HITTER_MIN_PROJECTED or proj - wrc < HITTER_GAP:
        return None
    before = []
    for y in (year - 1, year - 2):
        s = bats.get(y)
        if s is None:
            continue
        v, n = s.wrc.get(pid), (s.rows.get(pid) or {}).get("pa") or 0
        if v is not None and n >= BEFORE_PA:
            before.append({"season": y, "value": round(v), "pa": round(n)})
    why = []
    if pid in hurt:
        why.append("hurt")
    if any(b["pa"] >= TRACK_PA and b["value"] >= proj for b in before):
        why.append("track")
    if line.get("xwoba") is not None and line.get("woba") is not None and line["xwoba"] - line["woba"] >= UNLUCKY:
        why.append("unlucky")
    war = (last.parts.get(pid) or {}).get("war")
    return {"id": row["id"], "name": row["name"], "team": row.get("team"), "pos": row.get("pos"),
            "minors": row.get("minors", False),
            "age": row.get("age"), "projected": proj, "war": row.get("war"),
            "last": {"season": year, "value": round(wrc), "pa": round(pa),
                     "war": None if war is None else round(war, 1),
                     "xwoba": line.get("xwoba"), "woba": line.get("woba")},
            "before": before, "change": round(proj - wrc), "why": why}


def pitcher(row: dict, arms: dict, year: int, hurt: set) -> dict | None:
    """A board pitcher's bounceback entry, or None if he is not one."""
    pid, last, role = str(row["id"]), arms.get(year), row.get("role")
    if last is None or row.get("fipMinus") is None or role not in TRACK_IP:
        return None
    line = last.rows.get(pid) or {}
    fip, ip = line.get("fipMinus"), line.get("ip") or 0
    floor, gap = (STARTER_MIN_IP, STARTER_GAP) if role == "starter" else (RELIEVER_MIN_IP, RELIEVER_GAP)
    if fip is None or ip < floor:
        return None
    proj = row["fipMinus"]
    if proj > PITCHER_MAX_PROJECTED or fip - proj < gap:
        return None
    before = []
    for y in (year - 1, year - 2):
        s = arms.get(y)
        r = (s.rows.get(pid) or {}) if s is not None else {}
        if r.get("fipMinus") is not None and (r.get("ip") or 0) >= BEFORE_IP:
            before.append({"season": y, "value": round(r["fipMinus"]), "ip": round(r["ip"])})
    why = []
    if pid in hurt:
        why.append("hurt")
    if any(b["ip"] >= TRACK_IP[role] and b["value"] <= proj for b in before):
        why.append("track")
    stuff = last.dev(pid, "stuff")
    if stuff is not None and stuff <= GOOD_STUFF:
        why.append("stuff")
    return {"id": row["id"], "name": row["name"], "team": row.get("team"), "pos": row.get("pos"),
            "minors": row.get("minors", False),
            "age": row.get("age"), "role": role, "projected": proj, "war": row.get("war"),
            "last": {"season": year, "value": round(fip), "ip": round(ip),
                     "war": None if line.get("war") is None else round(line["war"], 1)},
            "before": before, "change": round(fip - proj), "why": why}


def build(board: dict, season_year: int) -> dict | None:
    """board: forecast_board.build()'s, projecting the season after `season_year`.

    Each list is sorted by how much better the projection is than last season.
    Never raises: the tab is a supporting part of the page.
    """
    try:
        try:
            hurt = mlb_api.injured_list(season_year)
        except Exception:
            hurt = set()
        bats = _seasons(forecast.season, season_year)
        arms = _seasons(forecast_pitching.season, season_year)
        hitters = [h for h in (hitter(r, bats, season_year, hurt) for r in board.get("hitters", [])) if h]
        pitchers = [p for p in (pitcher(r, arms, season_year, hurt) for r in board.get("pitchers", [])) if p]
        out = {"season": season_year, "target": season_year + 1,
               "hitters": sorted(hitters, key=lambda r: -r["change"]),
               "starters": sorted((p for p in pitchers if p["role"] == "starter"), key=lambda r: -r["change"]),
               "relievers": sorted((p for p in pitchers if p["role"] == "reliever"), key=lambda r: -r["change"])}
        return out
    except Exception as exc:
        sys.stderr.write(f"[bouncebacks] {season_year}: {type(exc).__name__}: {exc}\n")
        return None
