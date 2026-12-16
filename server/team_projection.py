"""Next season's record for every club, from its 40-man roster and each player's projection.

THE RUNS. Each player is counted for the time he is expected to get
(playing_time.py: injuries, demotions and lost jobs in), at the rate his card
projects:

    Offense     (wRC+ - 100) / 100 x league runs per PA x PA
    Fielding    his latest Defense + Legs, runs per full season, x PA / 688
    Starters    (100 - FIP-) / 100 x league runs per 9 x IP / 9, for pitchers
    Relievers   projected to start, and for the rest
    Replacement the club's plate appearances and innings nobody on the roster
                is expected to fill: rookies, call-ups, waiver claims

A roster expected to play more than a season is scaled down to one: the
league's plate appearances and innings per club last season. (Giving the
time to the best player at each position first was tried, and missed by
more.)

THE WEIGHTS. A run of each part is not worth the same next season: projected
fielding and pitching are pulled harder toward average than offense, so they
count for more, and relief runs count for most (late, close innings). Each
part's weight, the value of replacement time, and the runs per win are fitted
by scripts/backtest_team_projection.py on 2017-2026, with December's 40-man
rosters, into models/team_projection.json.

THE LEAGUE BALANCES. Every part is centred across the clubs, so projected
run differential sums to zero and wins to the league's losses. Wins are
rounded so the thirty still add up to 81 a club.

Returned with the forecast board (app.py), rebuilt each hour, so a signing or
trade reaches the standings when the roster changes.
"""

from __future__ import annotations

import json
import sys
import threading
import time
from pathlib import Path

import forecast
import forecast_pitching
import mlb_api
import playing_time

FULL_PA = 688
GAMES = 162
MODEL_PATH = Path(__file__).resolve().parent / "models" / "team_projection.json"
PARTS = ("offense", "fielding", "starters", "relievers", "replPA", "replIP")
# Which side of run differential each part lands on.
SCORING = ("offense", "replPA")
INJURED_TTL = 24 * 3600.0


def league_rates(totals: dict) -> dict:
    """League runs per PA and per 9, and PA and innings per club."""
    return {"runsPerPA": totals["runs"] / totals["pa"], "ra9": 9 * totals["runs"] / totals["ip"],
            "paPerClub": totals["pa"] / totals["clubs"], "ipPerClub": totals["ip"] / totals["clubs"],
            "runsPerClub": totals["runs"] / totals["clubs"]}


def club_parts(hitters: list[dict], pitchers: list[dict], league: dict) -> dict:
    """One club's parts in runs, before centring, and each player's share.

    hitters:  {id, name, wrcPlus, pa (expected), fielding (runs per full season)}
    pitchers: {id, name, fipMinus, ip (expected), starter (bool)}
    """
    demand_pa = sum(h["pa"] for h in hitters)
    demand_ip = sum(p["ip"] for p in pitchers)
    pa_scale = min(1.0, league["paPerClub"] / demand_pa) if demand_pa else 0.0
    ip_scale = min(1.0, league["ipPerClub"] / demand_ip) if demand_ip else 0.0
    out = {k: 0.0 for k in PARTS}
    lines_h, lines_p = [], []
    for h in hitters:
        pa = h["pa"] * pa_scale
        off = (h["wrcPlus"] - 100) / 100 * league["runsPerPA"] * pa
        fld = (h.get("fielding") or 0.0) * pa / FULL_PA
        out["offense"] += off
        out["fielding"] += fld
        lines_h.append({**h, "pa": pa, "expectedPA": h["pa"], "offense": off, "fieldingRuns": fld})
    for p in pitchers:
        ip = p["ip"] * ip_scale
        saved = (100 - p["fipMinus"]) / 100 * league["ra9"] * ip / 9
        out["starters" if p["starter"] else "relievers"] += saved
        lines_p.append({**p, "ip": ip, "expectedIP": p["ip"], "runs": saved})
    used_pa, used_ip = demand_pa * pa_scale, demand_ip * ip_scale
    out["replPA"] = max(league["paPerClub"] - used_pa, 0.0) / FULL_PA
    out["replIP"] = max(league["ipPerClub"] - used_ip, 0.0) / 9
    return {"raw": out, "hitters": lines_h, "pitchers": lines_p,
            "pa": {"expected": demand_pa, "used": used_pa, "budget": league["paPerClub"]},
            "ip": {"expected": demand_ip, "used": used_ip, "budget": league["ipPerClub"]}}


def round_wins(raw: dict[str, float], total: int) -> dict[str, int]:
    """Whole wins that still add up to `total`: largest remainders get the spare ones."""
    floors = {k: int(v // 1) for k, v in raw.items()}
    spare = total - sum(floors.values())
    for k in sorted(raw, key=lambda k: raw[k] - floors[k], reverse=True)[:max(spare, 0)]:
        floors[k] += 1
    return floors


def standings(clubs: dict[str, dict], model: dict, league: dict, games: int = GAMES) -> dict[str, dict]:
    """Centre every part across the clubs, weigh it, and turn it into a record."""
    mean = {k: sum(c["raw"][k] for c in clubs.values()) / len(clubs) for k in PARTS}
    weights, rpw = model["weights"], model["runsPerWin"]
    raw_wins, out = {}, {}
    for key, club in clubs.items():
        runs = {k: weights[k] * (club["raw"][k] - mean[k]) for k in PARTS}
        diff = sum(runs.values())
        scored = sum(runs[k] for k in SCORING)
        raw_wins[key] = games / 2 + diff / rpw
        out[key] = {"runs": runs, "centred": {k: club["raw"][k] - mean[k] for k in PARTS},
                    "runDiff": diff, "rs": league["runsPerClub"] + scored,
                    "ra": league["runsPerClub"] - (diff - scored), "winsExact": raw_wins[key]}
    wins = round_wins(raw_wins, round(games / 2 * len(clubs)))
    for key in out:
        out[key]["w"], out[key]["l"] = wins[key], games - wins[key]
    return out


def load_model() -> dict | None:
    try:
        return json.loads(MODEL_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        sys.stderr.write(f"[team_projection] no model at {MODEL_PATH}: {exc}\n")
        return None


_injured: dict[int, tuple[float, set]] = {}
_injured_lock = threading.Lock()


def _injured_list(season: int) -> set[str]:
    with _injured_lock:
        hit = _injured.get(season)
        if hit and time.monotonic() - hit[0] < INJURED_TTL:
            return hit[1]
        try:
            got = mlb_api.get_injured_list(season)
        except Exception as exc:
            sys.stderr.write(f"[team_projection] injured list {season} failed: {type(exc).__name__}\n")
            return hit[1] if hit else set()
        _injured[season] = (time.monotonic(), got)
        return got


def build(base: int, teams: dict, fielding_of, on: str | None = None) -> dict | None:
    """Every club's projected record for the season after `base`.

    teams: team id -> MLB team record (abbreviation, name, division).
    fielding_of: person id -> Defense + Legs in runs per full season, or None.
    on: read the 40-man rosters as of this date (YYYY-MM-DD) instead of today,
    which is how the Opening Day projection is made again (preseason.py).
    None if a model is missing; raises if MLB's API does.
    """
    model, pt_model = load_model(), playing_time.load_model()
    if model is None or pt_model is None:
        return None
    target = base + 1
    league = league_rates(mlb_api.get_league_totals(base))
    rosters = {tid: mlb_api.get_roster(tid, on=on) for tid in teams}
    ids = sorted({pid for r in rosters.values() for pid in r})
    people = mlb_api.get_people(ids)
    bats = forecast.history(base)
    arms = forecast_pitching.lags_for(target)
    hurt = _injured_list(base)

    players: dict[str, dict] = {}
    for pid in ids:
        info = people.get(pid) or {}
        age = forecast.age_on(info["birth"], target) if info.get("birth") else None
        if age is None:
            continue
        row = {"id": pid, "name": info.get("name"), "pos": info.get("pos"), "age": age}
        if info.get("pos") != "P":
            f = forecast.forecast(pid, info["birth"], base)
            x = playing_time.hitter_features(bats, pid, target, age, pid in hurt)
            if f and f.get("wrcPlus") is not None and x:
                row["hit"] = {"wrcPlus": f["wrcPlus"], "pa": playing_time.expected_pa(pt_model, x),
                              "fielding": fielding_of(pid)}
        if info.get("pos") in ("P", "TWP"):
            f = forecast_pitching.forecast(pid, info["birth"], base)
            share = forecast_pitching.starter_share(arms, pid, target)
            x = playing_time.pitcher_features(arms, pid, target, age, pid in hurt, share)
            if f and f.get("fipMinus") is not None and x:
                row["pitch"] = {"fipMinus": f["fipMinus"], "ip": playing_time.expected_ip(pt_model, x),
                                "starter": f["role"] == "starter"}
        players[pid] = row

    clubs = {}
    for tid, roster in rosters.items():
        abbr = teams[tid].get("abbreviation")
        hitters = [{"id": pid, "name": players[pid]["name"], "pos": players[pid]["pos"],
                    "age": players[pid]["age"], **players[pid]["hit"]}
                   for pid in roster if "hit" in players.get(pid, {})]
        pitchers = [{"id": pid, "name": players[pid]["name"], "age": players[pid]["age"], **players[pid]["pitch"]}
                    for pid in roster if "pitch" in players.get(pid, {})]
        club = club_parts(hitters, pitchers, league)
        club["roster"] = len(roster)
        club["unprojected"] = [{"id": pid, "name": (people.get(pid) or {}).get("name"),
                                "pos": (people.get(pid) or {}).get("pos")}
                               for pid in roster if not ({"hit", "pitch"} & set(players.get(pid, {})))]
        clubs[abbr] = club
    table = standings(clubs, model, league)

    def rounded(d, places=1):
        return {k: (round(v, places) if isinstance(v, float) else v) for k, v in d.items()}

    out = {}
    for abbr, club in clubs.items():
        rec = table[abbr]
        out[abbr] = {
            "w": rec["w"], "l": rec["l"], "winsExact": round(rec["winsExact"], 1),
            "runDiff": round(rec["runDiff"]), "rs": round(rec["rs"]), "ra": round(rec["ra"]),
            "runs": rounded(rec["runs"]), "raw": rounded(club["raw"], 2), "centred": rounded(rec["centred"], 2),
            "pa": rounded(club["pa"], 0), "ip": rounded(club["ip"], 0), "roster": club["roster"],
            "hitters": sorted(({"id": h["id"], "name": h["name"], "pos": h["pos"], "age": h["age"],
                                "wrcPlus": h["wrcPlus"], "expectedPA": round(h["expectedPA"]),
                                "pa": round(h["pa"]), "offense": round(h["offense"], 1),
                                "fielding": None if h.get("fielding") is None else round(h["fielding"], 1),
                                "fieldingRuns": round(h["fieldingRuns"], 1)} for h in club["hitters"]),
                              key=lambda h: -h["pa"]),
            "pitchers": sorted(({"id": p["id"], "name": p["name"], "age": p["age"], "fipMinus": p["fipMinus"],
                                 "role": "SP" if p["starter"] else "RP", "expectedIP": round(p["expectedIP"]),
                                 "ip": round(p["ip"]), "runs": round(p["runs"], 1)} for p in club["pitchers"]),
                               key=lambda p: -p["ip"]),
            "unprojected": club["unprojected"],
        }
    return {"season": base, "target": target, "games": GAMES,
            "league": rounded(league, 4), "weights": model["weights"], "runsPerWin": model["runsPerWin"],
            "fit": model.get("fit"), "clubs": out}
