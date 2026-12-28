"""How many runs would they score? The numbers behind the page where you pick
nine hitters and put them in order.

The page plays the innings out itself (src/data/runScoring.js), so a pick or a
new order answers at once. This gathers what it needs, for everyone and for
each club:

  THE MIX. What each man's plate appearances turn into (EVENTS): an out, a
  strikeout, a walk, a hit of each kind. Two hitters worth the same can be made
  differently, and it matters who bats behind them. His last three seasons, each
  against its own league, pulled toward average by how little that kind of
  result carries over (`shrink`): strikeouts hardly at all, doubles nearly all
  the way.
  HOW GOOD HE IS. The mix is then moved until it is worth his projected wRC+
  (forecast.py), the number on his card: everything but his outs is scaled by
  one factor, so he keeps his shape.
  HIS LEGS. Projected baserunning runs per plate appearance (forecast_war.py).
  wRC+ leaves them out, so they are added on top.
  THE BASES (`moves`): from each of the 24 bases-and-outs situations, where each
  kind of result really led and how many scored, over five seasons. Steals, wild
  pitches, errors and double plays are in it, at the league's rates.
  WHERE HE CAN PLAY: positions he has played enough in three years; anyone can
  be the designated hitter. Gloves do not count here. That is the other page.

Everything fitted is in models/run_scoring.json, by
scripts/build_run_scoring.py, with how it tested.
"""

from __future__ import annotations

from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import forecast
import mlb_api
import model_files
import run_prevention
import statcast

EVENTS = ("out", "strikeout", "walk", "single", "double", "triple", "homeRun")
OUTS = 2                       # the first this many of them are his outs
POSITIONS = (*run_prevention.POSITIONS, "DH")
SEASONS = 3
MODEL_PATH = Path(__file__).resolve().parent / "models" / "run_scoring.json"


def load_model() -> dict | None:
    return model_files.load_json(MODEL_PATH, "run_scoring")


# --- a hitter's mix ----------------------------------------------------------------------

def season_lines(season: int) -> dict[str, list[float]]:
    """person id -> how many of each of EVENTS he had. Pitchers batting are left out."""
    out: dict[str, list[float]] = {}
    for split in mlb_api.get_season_stats_all("season", season):
        stat, pid = split["stat"], str(split["player"]["id"])
        if (split.get("position") or {}).get("abbreviation") == "P":
            continue
        n = lambda key: stat.get(key) or 0
        double, triple, homer = n("doubles"), n("triples"), n("homeRuns")
        reached = [n("baseOnBalls") + n("hitByPitch") + n("catchersInterference"),
                   n("hits") - double - triple - homer, double, triple, homer]
        line = [n("plateAppearances") - n("strikeOuts") - sum(reached), n("strikeOuts"), *reached]
        if n("plateAppearances"):
            out[pid] = [a + b for a, b in zip(out.get(pid, [0] * len(EVENTS)), line)]
    return out


def league_mix(lines: dict) -> list[float]:
    total = [sum(line[i] for line in lines.values()) for i in range(len(EVENTS))]
    return [t / sum(total) for t in total]


def mix(pid: str, seasons: list[tuple[dict, list]], fit: dict) -> list[float]:
    """His share of each result next season, before his wRC+ has its say.
    seasons: (season_lines, league_mix) of the last ones, latest first."""
    over, pa = [0.0] * len(EVENTS), 0.0
    for weight, (lines, league) in zip(fit["lags"], seasons):
        line = lines.get(pid)
        if line:
            n = sum(line)
            pa += weight * n
            over = [o + weight * (x - n * lg) for o, x, lg in zip(over, line, league)]
    got = [max(lg + o / (pa + fit["shrink"][e]), 0.0) for e, o, lg in zip(EVENTS, over, seasons[0][1])]
    return [g / sum(got) for g in got]


def worth(shares: list[float], league: list[float], value: list[float]) -> float:
    """Runs per plate appearance above the league's."""
    return sum((s - lg) * v for s, lg, v in zip(shares, league, value))


def scaled(shares: list[float], league: list[float], value: list[float], target: float) -> list[float]:
    """The mix with everything but his outs times one factor, so that it is
    worth `target` runs per plate appearance above the league's."""
    goal = target + sum(lg * v for lg, v in zip(league, value))
    good, bad = shares[OUTS:], shares[:OUTS]
    top = goal * sum(bad) - sum(s * v for s, v in zip(bad, value))
    k = max(top / (sum(s * v for s, v in zip(good, value[OUTS:])) - goal * sum(good)), 0.0)
    whole = sum(bad) + k * sum(good)
    return [s / whole for s in bad] + [k * s / whole for s in good]


# --- the page ----------------------------------------------------------------------------

def bats(hitters: list[dict], plans: dict) -> dict[str, dict[str, float]]:
    """What nine() picks from: his wRC+ wherever he can play."""
    return run_prevention.planned({h["id"]: {p: h["wrcPlus"] for p in h["at"]} for h in hitters}, plans)


def club_picks(hitters: list[dict], last: dict, plans: dict) -> dict:
    """One club's nine as {best, regulars}. last: last season's fielding board.
    plans: person id -> the position he is moving to."""
    best = run_prevention.nine(bats(hitters, plans), POSITIONS)
    fields = {h["id"]: {p: 0 for p in h["at"] if p != "DH"} for h in hitters}
    regulars = run_prevention.regulars(fields, last, plans)
    # Whoever is left and bats most is the designated hitter.
    left = [h for h in hitters if h["id"] not in regulars.values()]
    if left:
        regulars["DH"] = max(left, key=lambda h: (h["pa"], h["id"]))["id"]
    return {"best": best, "regulars": regulars}


def board(season_year: int, people: list[dict], births: dict, clubs: dict, plans: dict) -> dict:
    """people: [{id, name}], everyone who may bat. clubs: person id -> (club, in
    its minors). plans: person id -> the position he is moving to."""
    model = load_model()
    if model is None:
        raise RuntimeError("no run scoring model")
    with ThreadPoolExecutor(SEASONS) as pool:
        lines = list(pool.map(season_lines, [season_year - k for k in range(SEASONS)]))
    seasons = [(got, league_mix(got)) for got in lines]
    league, value = seasons[0][1], [model["value"][e] for e in EVENTS]
    fielded = [statcast.fielding_by_position(season_year - k) for k in range(SEASONS)]
    totals = mlb_api.get_league_totals(season_year)
    per_pa = totals["runs"] / totals["pa"]

    hitters = []
    for person in people:
        pid = person["id"]
        f = forecast.forecast(pid, births.get(pid), season_year) if births.get(pid) else None
        if not f or f.get("wrcPlus") is None or not f.get("pa"):
            continue
        outs = defaultdict(float)
        for season in fielded:
            for pos, (_, n) in season.get(pid, {}).items():
                outs[pos] += n
        team, minors = clubs.get(pid, (None, False))
        shares = scaled(mix(pid, seasons, model["mix"]), league, value, per_pa * (f["wrcPlus"] / 100 - 1))
        hitters.append({"id": pid, "name": person["name"], "team": team, "minors": minors, "wrcPlus": f["wrcPlus"],
                        "pa": f["pa"], "mix": [round(s, 4) for s in shares],
                        "legs": round(f["warParts"]["baserunning"] / f["pa"], 5),
                        "at": [p for p in POSITIONS if p == "DH" or outs[p] >= run_prevention.MIN_OUTS
                               or plans.get(pid) == p]})
    hitters.sort(key=lambda h: (-h["wrcPlus"], h["name"]))
    park = run_prevention.parks(season_year, run_prevention.load_model()["park"])
    teams = {abbr: {**club_picks([h for h in hitters if h["team"] == abbr and not h["minors"]], fielded[0], plans),
                    **park[abbr]} for abbr in sorted(park)}
    return {"season": season_year + 1, "runsPerNine": round(9 * totals["runs"] / totals["ip"], 3),
            "league": [round(s, 5) for s in league], "moves": model["moves"], "hitters": hitters, "teams": teams,
            "everyone": {"best": run_prevention.nine(
                run_prevention.shortlist(bats(hitters, plans), positions=POSITIONS), POSITIONS)}}
