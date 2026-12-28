"""Fit what the run scoring page needs (server/run_scoring.py).

  THE BASES. Five seasons of plays, first nine innings: from each of the 24
  bases-and-outs situations, where each kind of result led and how many scored.
  What happened between two plate appearances (a steal, a pickoff) goes with the
  first of them, so nothing that scores a run is left out.
  WHAT EACH RESULT IS WORTH, from the same plays: the runs that followed from
  where it left things, against where it found them.
  THE MIX. How much of each kind of result carries over to the next season.

Then two tests. Of the arithmetic: each team season's real results by spot in
the order, played out, against the runs it really scored. And of the whole
thing: the hitters who started, on what was known the winter before.

Output: server/models/run_scoring.json, and src/data/runScoringReport.json,
the figures in the How page's text and a lineup for the page's own test.

    python scripts/build_run_scoring.py --cache DIR [--through 2026]

The first run downloads about 12,000 games into DIR, in five minutes or so;
after that it takes a minute or two.
"""

from __future__ import annotations

import argparse
import gzip
import json
import sys
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "server"))
sys.dont_write_bytecode = True

import forecast  # noqa: E402
import forecast_war  # noqa: E402
import mlb_api  # noqa: E402
import run_prevention  # noqa: E402
import run_scoring as rs  # noqa: E402

REPORT_PATH = ROOT / "src" / "data" / "runScoringReport.json"
SEASONS = 5
MIX_FROM = 2018                # the first season the mixes are tested on
MIN_PA = 150
END = 24                       # the inning is over; otherwise outs * 8 + bases
KIND = {"strikeout": 1, "strikeout_double_play": 1, "walk": 2, "intent_walk": 2, "hit_by_pitch": 2,
        "catcher_interf": 2, "single": 3, "double": 4, "triple": 5, "home_run": 6}
# Not the end of a batter's turn.
BETWEEN = ("caught_stealing", "pickoff", "stolen_base", "wild_pitch", "passed_ball", "runner_double_play", "other_out",
           "game_advisory", "balk", "defensive_indiff", "ejection")


# --- the plays ---------------------------------------------------------------------------


def games(cache: Path, season: int) -> dict:
    """gamePk -> {away, home: club ids, plays}, from the cache. A play is
    [inning, top half, batter, event, outs after, bases after, runs after]:
    bases as bits (1 first, 2 second, 4 third), runs the batting club's."""
    path = cache / f"scoring_{season}.json.gz"
    if path.exists():
        return json.loads(gzip.decompress(path.read_bytes()))
    get = lambda url, params: mlb_api.session().get(f"{mlb_api.BASE}{url}", params=params, timeout=60)
    days = get("/v1/schedule", {"sportId": 1, "season": season, "gameType": "R", "fields":
                                "dates,games,gamePk,status,codedGameState,teams,away,home,team,id"}).json()["dates"]
    todo = {g["gamePk"]: g["teams"] for d in days for g in d["games"] if g["status"]["codedGameState"] == "F"}

    def one(pk):
        resp = get(f"/v1/game/{pk}/playByPlay", {
            "fields": "allPlays,result,eventType,awayScore,homeScore,about,inning,isTopInning,isComplete,count,outs,"
                      "matchup,batter,id,postOnFirst,postOnSecond,postOnThird"})
        resp.raise_for_status()
        plays = []
        for p in resp.json()["allPlays"]:
            a, m, r = p["about"], p["matchup"], p["result"]
            if a.get("isComplete"):
                bases = sum(bit for bit, k in ((1, "postOnFirst"), (2, "postOnSecond"), (4, "postOnThird")) if m.get(k))
                plays.append([a["inning"], int(a["isTopInning"]), m["batter"]["id"], r.get("eventType"), p["count"]["outs"],
                              bases, r["awayScore" if a["isTopInning"] else "homeScore"]])
        return str(pk), {"away": todo[pk]["away"]["team"]["id"], "home": todo[pk]["home"]["team"]["id"], "plays": plays}
    with ThreadPoolExecutor(8) as pool:
        out = dict(pool.map(one, sorted(todo)))
    path.write_bytes(gzip.compress(json.dumps(out).encode()))
    print(f"  {season}: {len(out)} games", flush=True)
    return out


def appearances(cache: Path, season: int) -> tuple[np.ndarray, list]:
    """Every plate appearance as [season, club, inning, situation before, after,
    runs, result, spot in the order, half-inning's number], and every starting
    nine as (season, club, [person ids])."""
    out, nines, half_id = [], [], 0
    for game in games(cache, season).values():
        halves = defaultdict(list)
        for play in game["plays"]:
            halves[play[0], play[1]].append(play)
        scored, spot, order = [0, 0], [0, 0], [[], []]
        for (inning, top), plays in sorted(halves.items(), key=lambda h: (h[0][0], -h[0][1])):
            half_id += 1
            before, row = 0, None
            for _, _, batter, event, outs, bases, runs in plays:
                after = END if outs >= 3 else outs * 8 + bases
                gain, scored[top] = runs - scored[top], runs
                if not event or event.startswith(BETWEEN):
                    if row:
                        row[4], row[5] = after, row[5] + gain
                else:
                    row = [season, game["away" if top else "home"], inning, before, after, gain, KIND.get(event, 0),
                           spot[top], half_id]
                    out.append(row)
                    spot[top] = (spot[top] + 1) % 9
                    if len(order[top]) < 9:
                        order[top].append(str(batter))
                before = 0 if after == END else after
        nines += [(season, game["away" if top else "home"], order[top]) for top in (0, 1)]
    return np.array(out), nines


def fit_moves(rows: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """[result, before, after] shares, and [result, before] runs."""
    P, r = np.zeros((7, 24, 25)), np.zeros((7, 24))
    np.add.at(P, (rows[:, 6], rows[:, 3], rows[:, 4]), 1)
    np.add.at(r, (rows[:, 6], rows[:, 3]), rows[:, 5])
    n = P.sum(axis=2)
    return P / n[..., None], r / n


def play_out(mixes: np.ndarray, P: np.ndarray, r: np.ndarray) -> tuple[float, np.ndarray]:
    """(runs in nine innings, plate appearances by spot) for nine mixes in order.
    The page's own arithmetic, src/data/runScoring.js."""
    Pb, rb = np.einsum("be,est->bst", mixes, P), mixes @ r
    runs, then, seen = np.zeros(9), np.zeros((9, 9)), np.zeros((9, 9))
    for first in range(9):
        v = np.eye(24)[0]
        for k in range(60):
            b = (first + k) % 9
            seen[first, b] += v.sum()
            runs[first] += v @ rb[b]
            w = v @ Pb[b]
            then[first, (b + 1) % 9] += w[END]
            v = w[:END]
    lead, total, pa = np.eye(9)[0], 0.0, np.zeros(9)
    for _ in range(9):
        total, pa, lead = total + lead @ runs, pa + lead @ seen, lead @ then
    return float(total), pa


def fit_value(rows: np.ndarray, P: np.ndarray, r: np.ndarray) -> np.ndarray:
    """Runs each result is worth, on average over the situations it came in."""
    share = np.bincount(rows[:, 6], minlength=7) / len(rows)
    T, rate = np.einsum("e,est->st", share, P), share @ r
    ahead = np.append(np.linalg.solve(np.eye(24) - T[:, :END], rate), 0.0)   # to come, from each situation
    situation = np.bincount(rows[:, 3], minlength=24) / len(rows)
    return np.array([situation @ (r[e] + P[e] @ ahead - ahead[:END]) for e in range(7)])


# --- the mixes ---------------------------------------------------------------------------

def fit_mix(through: int, lines: dict) -> tuple[dict, dict]:
    leagues = {y: rs.league_mix(got) for y, got in lines.items()}
    past = {y: [(lines[y - k], leagues[y - k]) for k in (1, 2, 3)] for y in range(MIX_FROM, through + 1)}

    def score(event, lags, shrink):
        i, actual, said, weight = rs.EVENTS.index(event), [], [], []
        for year, seasons in past.items():
            for pid, line in lines[year].items():
                pa = sum(line)
                if pa < MIN_PA:
                    continue
                over = n = 0.0
                for w, (got, league) in zip(lags, seasons):
                    if pid in got:
                        n += w * sum(got[pid])
                        over += w * (got[pid][i] - sum(got[pid]) * league[i])
                if n:
                    actual.append(line[i] / pa - leagues[year][i]), said.append(over / (n + shrink)), weight.append(pa)
        a, s, w = map(np.array, (actual, said, weight))
        return 1 - np.average((a - s) ** 2, weights=w) / np.average(a ** 2, weights=w), len(a)

    best = None
    for lags in ((1, .5, .25), (1, .7, .5), (1, .85, .7)):
        shrink = {e: max((50, 100, 200, 300, 500, 800, 1200, 2000, 3000), key=lambda k: score(e, lags, k)[0]) for e in rs.EVENTS}
        got = {e: round(float(score(e, lags, k)[0]), 3) for e, k in shrink.items()}
        if best is None or sum(got.values()) > sum(best[2].values()):
            best = lags, shrink, got
    return {"lags": best[0], "shrink": best[1]}, {"n": score("walk", best[0], 200)[1], "r2": best[2]}


# --- the tests ---------------------------------------------------------------------------

def against(said, actual) -> dict:
    said, actual = np.array(said), np.array(actual)
    miss = actual - said
    return {"n": len(said), "r": round(float(np.corrcoef(said, actual)[0, 1]), 2), "bias": round(float(miss.mean()), 3),
            "rmse": round(float(np.sqrt(((miss - miss.mean()) ** 2).mean())), 3), "spread": round(float(actual.std()), 3)}


def test_lineups(rows, nines, lines, P, r, model) -> dict:
    """Each club's season from its starting nines, as projected the winter
    before, against the runs it scored a nine-inning game, park taken out. Both
    are against an average team that season: how much the whole league will score
    is nobody's to know in the winter."""
    value = [model["value"][e] for e in rs.EVENTS]
    leagues = {y: rs.league_mix(got) for y, got in lines.items()}
    said, bats_only, actual, real = [], [], [], []
    for season in sorted({s for s, _, _ in nines}):
        base, clubs = season - 1, defaultdict(list)
        for s, club, order in nines:
            if s == season:
                clubs[club].append(order)
        births = mlb_api.get_birth_dates(sorted({pid for orders in clubs.values() for o in orders for pid in o}))
        seasons = [(lines[base - k], leagues[base - k]) for k in range(3)]
        totals = mlb_api.get_league_totals(base)
        per_pa, league = totals["runs"] / totals["pa"], seasons[0][1]
        average, cards = play_out(np.array([league] * 9), P, r)[0], {}
        for pid, birth in births.items():
            f = forecast.forecast(pid, birth, base)
            if f and f.get("wrcPlus") is not None and f.get("pa"):
                cards[pid] = (rs.scaled(rs.mix(pid, seasons, model["mix"]), league, value, per_pa * (f["wrcPlus"] / 100 - 1)),
                              f["warParts"]["baserunning"] / f["pa"])
        teams, park = mlb_api.get_teams(season), run_prevention.parks(season, run_prevention.load_model()["park"])
        for club, orders in clubs.items():
            spots = [[cards.get(o[i], (league, 0.0)) for o in orders if len(o) == 9] for i in range(9)]
            total, pa = play_out(np.array([np.mean([c[0] for c in s], axis=0) for s in spots]), P, r)
            total -= average
            mine = rows[(rows[:, 0] == season) & (rows[:, 1] == club)]
            half = (1 + park[teams[club]["abbreviation"]]["park"]) / 2     # half its games are at home
            real.append(9 * mine[:, 5].sum() / len(np.unique(mine[:, 8])) / half)
            bats_only.append(total)
            said.append(total + sum(n * np.mean([c[1] for c in s]) for n, s in zip(pa, spots)))
        actual += list(np.array(real) - np.mean(real))
        real.clear()
    return {**against(said, actual), "rWithoutLegs": against(bats_only, actual)["r"]}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", type=Path, required=True)
    ap.add_argument("--through", type=int, default=datetime.now().year)
    args = ap.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    years = range(args.through - SEASONS + 1, args.through + 1)
    got = [appearances(args.cache, y) for y in years]
    rows, nines = np.concatenate([g[0] for g in got]), [n for g in got for n in g[1]]
    rows = rows[rows[:, 2] <= 9]                                # extra innings start with a man on
    with ThreadPoolExecutor(6) as pool:
        span = range(MIX_FROM - 3, args.through + 1)
        lines = dict(zip(span, pool.map(rs.season_lines, span)))

    P, r = fit_moves(rows)
    value = fit_value(rows, P, r)
    mixes, mix_test = fit_mix(args.through, lines)
    moves = {e: [[round(float(r[i, s]), 4), *(x for t in np.flatnonzero(P[i, s] > 0.0005) for x in (int(t), round(float(P[i, s, t]), 4)))]
                 for s in range(24)] for i, e in enumerate(rs.EVENTS)}
    model = {"mix": mixes, "value": {e: round(float(v), 3) for e, v in zip(rs.EVENTS, value)}}
    print(json.dumps(model), "\n ", json.dumps(mix_test), flush=True)

    # The arithmetic, on what really happened.
    share = lambda part: np.bincount(part[:, 6], minlength=7) / len(part)
    said, actual = [], []
    for season in years:
        for club in np.unique(rows[rows[:, 0] == season][:, 1]):
            mine = rows[(rows[:, 0] == season) & (rows[:, 1] == club)]
            said.append(play_out(np.array([share(mine[mine[:, 7] == i]) for i in range(9)]), P, r)[0])
            actual.append(9 * mine[:, 5].sum() / len(np.unique(mine[:, 8])))
    tests = {"seasons": [years[0], years[-1]], "plateAppearances": len(rows), "mix": mix_test, "arithmetic": against(said, actual)}
    print("arithmetic", tests["arithmetic"], flush=True)
    forecast_war.LIGHT = True
    tests["projected"] = test_lineups(rows, nines, lines, P, r, model)
    print("projected ", tests["projected"], flush=True)

    out = {**model, "moves": moves, "fitted": date.today().isoformat(), "through": args.through, "tests": tests}
    rs.MODEL_PATH.write_text(json.dumps(out) + "\n", encoding="utf-8", newline="\n")
    # Nine unlike hitters, for the page's arithmetic to agree on.
    league = np.array(rs.league_mix(lines[args.through]))
    sample = np.array([league * np.where(np.arange(7) == i % 7, 1.5, 1.0) for i in range(9)])
    sample /= sample.sum(axis=1, keepdims=True)
    total, pa = play_out(sample, P, r)
    report = {**model, "tests": tests, "minInnings": run_prevention.MIN_OUTS // 3, "league": [round(float(x), 5) for x in league],
              "check": {"mixes": sample.round(5).tolist(), "runs": round(total, 3), "pa": pa.round(3).tolist()}}
    REPORT_PATH.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"wrote {rs.MODEL_PATH.relative_to(ROOT)} ({rs.MODEL_PATH.stat().st_size // 1024} KB) and {REPORT_PATH.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
