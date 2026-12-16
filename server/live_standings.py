"""The season under way: every club's record, where it is headed, and its odds.

From Opening Day the Projections page becomes this. Three steps, each run
again whenever a game ends:

  1. RECORDS. Every regular-season game on MLB's schedule, one call for the
     season: the ones finished so far give each club's wins, losses, runs and
     head-to-head record; the rest are what is left to play.

  2. STRENGTH. How good each club really is, as a winning percentage. It
     starts at its Opening Day projection (preseason.py) and moves toward what
     it has done as the games add up:

        now = preseason + n / (n + K) x (played - preseason)

     where n is games played and "played" is its record so far read mostly
     through run differential (RUN_WEIGHT of it), which says more about a club
     than its wins do. K, how many games it takes for the season to count as
     much as the projection, is fitted on 2017-2026 by
     scripts/backtest_live_standings.py, as is how unsure the projection is
     (TAU). The uncertainty left after n games, TAU^2 x K / (n + K), goes into
     the simulation, so a club's odds carry the chance that it is better or
     worse than its numbers say.

  3. ODDS. The rest of the season is played SIMS times. In each, every club
     draws a strength from what is known about it, every remaining game is
     decided from the two clubs' strengths (log5) with the home side's edge,
     and the playoff field is set the way MLB sets it: three division winners
     and three wild cards a league, the two best division winners skipping the
     Wild Card Series, ties broken on head-to-head record and then at random.
     Then the bracket is played: best of three, five, seven and seven. A
     club's odds are the share of seasons it reached each step in.

Run as of any day (app.py's ?asOf=, development only): games after that day
count as unplayed even when they are over, so a past season can be watched
from any point in it.
"""

from __future__ import annotations

import json
import random
import sys
import threading
import time
from datetime import date
from pathlib import Path

import mlb_api

MODEL_PATH = Path(__file__).resolve().parent / "models" / "live_standings.json"
GAMES = 162
SIMS = 5000
SCHEDULE_TTL = 60.0
CANCELLED = "Cancelled"
POSTPONED = "Postponed"
# A club's strength is held to this range in any one simulated season.
STRENGTH_RANGE = (0.25, 0.75)

# Used only until the backtest has written models/live_standings.json.
DEFAULT_MODEL = {"k": 70.0, "tau": 0.045, "runWeight": 0.7, "homeWinPct": 0.535, "runsPerWin": 10.0}


def load_model() -> dict:
    try:
        return {**DEFAULT_MODEL, **json.loads(MODEL_PATH.read_text(encoding="utf-8"))}
    except (OSError, ValueError):
        return dict(DEFAULT_MODEL)


# --- the schedule -----------------------------------------------------------------

def parse_schedule(payload: dict) -> list[dict]:
    """MLB's schedule as one entry per game: {pk, date, home, away, hs, as, final}.

    A postponed game is listed twice, once on its first date (Postponed) and
    once on the date it is made up, under the same gamePk; the made-up one is
    kept. Cancelled games are dropped.
    """
    games: dict[int, dict] = {}
    for day in payload.get("dates") or []:
        for g in day.get("games") or []:
            status = g.get("status") or {}
            state = status.get("detailedState")
            if state == CANCELLED:
                continue
            teams = g.get("teams") or {}
            row = {"pk": g.get("gamePk"), "date": g.get("officialDate") or day.get("date"),
                   "home": ((teams.get("home") or {}).get("team") or {}).get("id"),
                   "away": ((teams.get("away") or {}).get("team") or {}).get("id"),
                   "hs": (teams.get("home") or {}).get("score"),
                   "as": (teams.get("away") or {}).get("score"),
                   "final": status.get("abstractGameState") == "Final" and state != POSTPONED,
                   "postponed": state == POSTPONED}
            if row["pk"] is None or row["home"] is None or row["away"] is None:
                continue
            held = games.get(row["pk"])
            if held is None or held["postponed"] or not row["postponed"]:
                games[row["pk"]] = row
    return sorted(games.values(), key=lambda g: (g["date"], g["pk"]))


_schedules: dict[int, tuple[float, list]] = {}
_schedule_lock = threading.Lock()


def schedule(season: int, ttl: float = SCHEDULE_TTL) -> list[dict]:
    """Every regular-season game of a season, cached for a minute."""
    with _schedule_lock:
        hit = _schedules.get(season)
        if hit and time.monotonic() - hit[0] < ttl:
            return hit[1]
    try:
        resp = mlb_api.session().get(f"{mlb_api.BASE}/v1/schedule", timeout=mlb_api.TIMEOUT * 3, params={
            "sportId": 1, "season": season, "gameType": "R",
            "fields": "dates,date,games,gamePk,officialDate,status,abstractGameState,detailedState,"
                      "teams,away,home,team,id,score"})
        resp.raise_for_status()
        games = parse_schedule(resp.json())
    except Exception:
        if hit:
            sys.stderr.write(f"[live_standings] schedule {season} failed; serving the last copy\n")
            return hit[1]
        raise
    with _schedule_lock:
        _schedules[season] = (time.monotonic(), games)
    return games


def split(games: list[dict], as_of: date) -> tuple[list[dict], list[dict]]:
    """(played, remaining) as of the end of `as_of`. A game counts as played
    once it is final and its date has come, so a past season can be replayed
    from any day in it."""
    day = as_of.isoformat()
    played, remaining = [], []
    for g in games:
        (played if g["final"] and g["date"] <= day else remaining).append(g)
    return played, remaining


def fingerprint(played: list[dict]) -> tuple:
    """Changes whenever a game ends (or a result is corrected)."""
    return len(played), sum(g["pk"] for g in played), sum((g["hs"] or 0) + (g["as"] or 0) for g in played)


def records(played: list[dict], team_ids) -> tuple[dict, dict]:
    """({team: {w, l, rs, ra}}, {(winner, loser): games}) from the games played."""
    rec = {t: {"w": 0, "l": 0, "rs": 0, "ra": 0} for t in team_ids}
    h2h: dict[tuple, int] = {}
    for g in played:
        h, a, hs, as_ = g["home"], g["away"], g["hs"] or 0, g["as"] or 0
        if h not in rec or a not in rec or hs == as_:
            continue
        rec[h]["rs"] += hs
        rec[h]["ra"] += as_
        rec[a]["rs"] += as_
        rec[a]["ra"] += hs
        win, lose = (h, a) if hs > as_ else (a, h)
        rec[win]["w"] += 1
        rec[lose]["l"] += 1
        h2h[(win, lose)] = h2h.get((win, lose), 0) + 1
    return rec, h2h


# --- strength ------------------------------------------------------------------

def observed(rec: dict, model: dict) -> float | None:
    """What a club's games so far say its winning percentage is: mostly its run
    differential, the rest its record."""
    n = rec["w"] + rec["l"]
    if not n:
        return None
    by_runs = 0.5 + (rec["rs"] - rec["ra"]) / n / model["runsPerWin"]
    return model["runWeight"] * by_runs + (1 - model["runWeight"]) * rec["w"] / n


def strength(prior: float, rec: dict, model: dict) -> tuple[float, float]:
    """(winning percentage, its standard deviation) after the games played."""
    n = rec["w"] + rec["l"]
    k, tau = model["k"], model["tau"]
    obs = observed(rec, model)
    mean = prior if obs is None else prior + n / (n + k) * (obs - prior)
    return mean, tau * (k / (n + k)) ** 0.5


def game_odds(p_home: float, p_away: float, home_edge: float) -> float:
    """The home side's chance, from the two strengths (log5) and the home edge
    as an odds ratio."""
    num = p_home * (1 - p_away)
    den = num + p_away * (1 - p_home)
    q = num / den if den else 0.5
    odds = q / (1 - q) * home_edge
    return odds / (1 + odds)


# --- the playoff field -----------------------------------------------------------

def playoff_format(season: int) -> dict:
    """Six clubs a league from 2022, two of them with byes; five before, with
    the two wild cards meeting in one game."""
    if season >= 2022:
        return {"wildcards": 3, "byes": 2, "bracket": True}
    return {"wildcards": 2, "byes": 0, "bracket": False}


def rank(teams: list, wins: dict, h2h, rng: random.Random) -> list:
    """Best first. Ties go to the better record in games among the tied clubs,
    then to chance."""
    groups: dict[int, list] = {}
    for t in teams:
        groups.setdefault(wins[t], []).append(t)
    out = []
    for w in sorted(groups, reverse=True):
        tied = groups[w]
        if len(tied) > 1:
            def among(t, tied=tied):
                won = sum(h2h(t, o) for o in tied if o != t)
                lost = sum(h2h(o, t) for o in tied if o != t)
                return won / (won + lost) if won + lost else 0.5
            keyed = {t: (among(t), rng.random()) for t in tied}
            tied = sorted(tied, key=lambda t: keyed[t], reverse=True)
        out.extend(tied)
    return out


def series(a, b, need: int, p: dict, rng: random.Random):
    """A best-of-(2 x need - 1) series on neutral strengths; the winner."""
    pa, pb = p[a], p[b]
    q = game_odds(pa, pb, 1.0)
    wa = wb = 0
    while wa < need and wb < need:
        if rng.random() < q:
            wa += 1
        else:
            wb += 1
    return a if wa == need else b


# --- one run of the rest of the season --------------------------------------------

def simulate(clubs: dict, remaining: list[dict], played_h2h: dict, season: int, model: dict,
             sims: int = SIMS, seed: int = 0, bracket: bool = True) -> dict:
    """The rest of the season, `sims` times.

    clubs: team id -> {league, division, w, l, mean, sd}
    Returns team id -> {wins: [final wins per sim, sorted], division, playoffs,
    bye, pennant, ws} with the odds as shares of the simulated seasons.
    bracket=False leaves out the postseason (pennant, ws).
    """
    rng = random.Random(seed)
    fmt = dict(playoff_format(season))
    fmt["bracket"] = fmt["bracket"] and bracket
    home_edge = model["homeWinPct"] / (1 - model["homeWinPct"])
    pairs: dict[tuple, int] = {}
    for g in remaining:
        if g["home"] in clubs and g["away"] in clubs:
            key = (g["home"], g["away"])
            pairs[key] = pairs.get(key, 0) + 1
    pair_list = list(pairs.items())
    ids = list(clubs)
    leagues: dict[int, dict[int, list]] = {}
    for t in ids:
        leagues.setdefault(clubs[t]["league"], {}).setdefault(clubs[t]["division"], []).append(t)
    lo, hi = STRENGTH_RANGE
    tally = {t: {"wins": [], "division": 0, "playoffs": 0, "bye": 0, "pennant": 0, "ws": 0} for t in ids}

    for _ in range(sims):
        p = {t: min(max(rng.gauss(clubs[t]["mean"], clubs[t]["sd"]), lo), hi) for t in ids}
        wins = {t: clubs[t]["w"] for t in ids}
        sim_h2h: dict[tuple, int] = {}
        for (h, a), n in pair_list:
            q = game_odds(p[h], p[a], home_edge)
            hw = 0
            for _ in range(n):
                if rng.random() < q:
                    hw += 1
            if hw:
                wins[h] += hw
                sim_h2h[(h, a)] = sim_h2h.get((h, a), 0) + hw
            if n - hw:
                wins[a] += n - hw
                sim_h2h[(a, h)] = sim_h2h.get((a, h), 0) + n - hw

        def h2h(x, y):
            return played_h2h.get((x, y), 0) + sim_h2h.get((x, y), 0)

        champs = {}
        for league, divisions in leagues.items():
            winners = []
            for teams in divisions.values():
                top = rank(teams, wins, h2h, rng)[0]
                winners.append(top)
                tally[top]["division"] += 1
            winners = rank(winners, wins, h2h, rng)
            rest = rank([t for d in divisions.values() for t in d if t not in winners], wins, h2h, rng)
            seeds = winners + rest[:fmt["wildcards"]]
            for t in seeds:
                tally[t]["playoffs"] += 1
            for t in winners[:fmt["byes"]]:
                tally[t]["bye"] += 1
            if fmt["bracket"] and len(seeds) == 6:
                s1, s2, s3, s4, s5, s6 = seeds
                w45 = series(s4, s5, 2, p, rng)
                w36 = series(s3, s6, 2, p, rng)
                a = series(s1, w45, 3, p, rng)
                b = series(s2, w36, 3, p, rng)
                champs[league] = series(a, b, 4, p, rng)
                tally[champs[league]]["pennant"] += 1
        if len(champs) == 2:
            l1, l2 = champs.values()
            tally[series(l1, l2, 4, p, rng)]["ws"] += 1
        for t in ids:
            tally[t]["wins"].append(wins[t])

    out = {}
    for t, row in tally.items():
        row["wins"].sort()
        out[t] = {"wins": row["wins"], **{k: row[k] / sims for k in ("division", "playoffs", "bye")},
                  **({k: row[k] / sims for k in ("pennant", "ws")} if fmt["bracket"] else {})}
    return out


def _pct(sorted_values: list, q: float) -> float:
    i = min(len(sorted_values) - 1, max(0, round(q * (len(sorted_values) - 1))))
    return sorted_values[i]


# --- the page --------------------------------------------------------------------

def build(season: int, as_of: date, teams: dict, priors: dict | None, dates: dict | None = None,
          sims: int = SIMS) -> dict:
    """Live standings and odds as of the end of `as_of`.

    teams: team id -> MLB team record. priors: club abbreviation -> projected
    wins on Opening Day (preseason.py's winsExact), or None, in which case
    every club starts from .500 and the page says so.
    """
    model = load_model()
    games = schedule(season)
    played, remaining = split(games, as_of)
    rec, h2h = records(played, teams)
    clubs = {}
    for tid, team in teams.items():
        abbr = team.get("abbreviation")
        prior = (priors or {}).get(abbr)
        p0 = prior / GAMES if prior is not None else 0.5
        mean, sd = strength(p0, rec[tid], model)
        clubs[tid] = {"abbr": abbr, "league": (team.get("league") or {}).get("id"),
                      "division": (team.get("division") or {}).get("id"),
                      "divisionName": (team.get("division") or {}).get("name"),
                      "prior": p0, "mean": mean, "sd": sd, **rec[tid]}
    fp = fingerprint(played)
    # Once the regular season is over the field is set: one pass seeds it, and
    # the postseason itself is not modelled, so no pennant or title odds.
    sims = sims if remaining else 1
    bracket = playoff_format(season)["bracket"] and bool(remaining)
    odds = simulate(clubs, remaining, h2h, season, model, sims=sims, seed=hash(fp) & 0xFFFFFFFF,
                    bracket=bracket)
    fmt = playoff_format(season)

    left = {t: 0 for t in teams}
    for g in remaining:
        for side in ("home", "away"):
            if g[side] in left:
                left[g[side]] += 1

    out_clubs = {}
    for tid, c in clubs.items():
        o = odds[tid]
        w = o["wins"]
        out_clubs[c["abbr"]] = {
            "w": c["w"], "l": c["l"], "rs": c["rs"], "ra": c["ra"], "runDiff": c["rs"] - c["ra"],
            "remaining": left[tid], "division": c["divisionName"],
            "strength": {"preseason": round(c["prior"] * GAMES, 1), "now": round(c["mean"] * GAMES, 1)},
            "projected": {"w": round(sum(w) / len(w), 1), "low": _pct(w, 0.1), "high": _pct(w, 0.9)},
            "odds": {k: round(o[k], 4) for k in ("division", "playoffs", "bye", "pennant", "ws") if k in o},
        }
    last = max((g["date"] for g in played), default=None)
    return {"mode": "live", "season": season, "asOf": as_of.isoformat(), "throughDate": last,
            "openingDay": (dates or {}).get("openingDay"), "regularSeasonEnd": (dates or {}).get("regularSeasonEnd"),
            "gamesPlayed": len(played), "gamesRemaining": len(remaining), "final": not remaining,
            "sims": sims, "bracket": bracket, "playoffTeams": 3 + fmt["wildcards"],
            "prior": "preseason" if priors else "even",
            "model": {k: model[k] for k in ("k", "tau", "runWeight", "homeWinPct", "runsPerWin")},
            "fit": model.get("fit"), "clubs": out_clubs, "fingerprint": list(fp)}


def records_by_abbr(season: int, as_of: date, teams: dict) -> dict[str, dict]:
    """Each club's record so far, by abbreviation, for the preseason page."""
    played, _ = split(schedule(season), as_of)
    rec, _ = records(played, teams)
    return {teams[t].get("abbreviation"): r for t, r in rec.items()}
