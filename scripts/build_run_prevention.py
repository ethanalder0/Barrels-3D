"""Fit what the run prevention page needs (server/run_prevention.py).

  TIRING. How a pitcher's results change as he faces more batters, and what the
  same man gains by relieving. Every plate appearance of five seasons, in runs,
  each set against that pitcher's and that hitter's own season, so good
  pitchers lasting longer and the top of the order batting first are both out
  of it. What cannot be taken out: managers leave in the man who has it that
  day, so the real fade is, if anything, a little steeper.
  THE GLOVE AT EACH POSITION, from Savant's fielding run value one position at a
  time: how fast to trust it, how much a man's work at the positions around it
  adds, and what moving there is worth. Tested on the season after.
  PARKS. How much of a park's past gap between home and road scoring is real.

Output: server/models/run_prevention.json, and src/data/runPreventionReport.json,
the figures in the How page's text.

    python scripts/build_run_prevention.py --cache DIR [--through 2026]

The first run downloads about 12,000 games' plate appearances into DIR, in four
minutes or so; after that it takes about a minute.
"""

from __future__ import annotations

import argparse
import gzip
import itertools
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

import mlb_api  # noqa: E402
import run_prevention as rp  # noqa: E402
import statcast  # noqa: E402

REPORT_PATH = ROOT / "src" / "data" / "runPreventionReport.json"
SEASONS = 5
REAL_START = 15                # batters: a pitcher whose usual start is shorter is an opener
# Runs above an average plate appearance, near enough; an out is OUT.
VALUE = {"home_run": 1.40, "triple": 1.05, "double": 0.77, "single": 0.46, "walk": 0.32, "hit_by_pitch": 0.34}
OUT = -0.27
# Not the pitcher's doing, or not a batter finishing his turn.
SKIP = ("intent_walk", "sac_bunt", "catcher_interf", "caught_stealing", "pickoff", "stolen_base", "wild_pitch",
        "passed_ball", "runner_double_play", "other_out", "game_advisory", "balk")
FIRST_GLOVE = 2018


# --- tiring ------------------------------------------------------------------------------

def plate_appearances(cache: Path, season: int) -> dict:
    """gamePk -> [[top half, pitcher, batter, event], ...], from the cache."""
    path = cache / f"{season}.json.gz"
    if path.exists():
        return json.loads(gzip.decompress(path.read_bytes()))
    get = lambda url, params: mlb_api.session().get(f"{mlb_api.BASE}{url}", params=params, timeout=60)
    days = get("/v1/schedule", {"sportId": 1, "season": season, "gameType": "R",
                                "fields": "dates,games,gamePk,status,codedGameState"}).json()["dates"]
    games = sorted({g["gamePk"] for d in days for g in d["games"] if g["status"]["codedGameState"] == "F"})

    def one(pk):
        resp = get(f"/v1/game/{pk}/playByPlay", {
            "fields": "allPlays,result,eventType,about,isTopInning,isComplete,matchup,batter,id,pitcher"})
        resp.raise_for_status()
        return str(pk), [[int(p["about"]["isTopInning"]), p["matchup"]["pitcher"]["id"], p["matchup"]["batter"]["id"],
                          p["result"].get("eventType")] for p in resp.json()["allPlays"] if p["about"].get("isComplete")]
    with ThreadPoolExecutor(8) as pool:
        out = dict(pool.map(one, games))
    path.write_bytes(gzip.compress(json.dumps(out).encode()))
    print(f"  {season}: {len(out)} games", flush=True)
    return out


def fit_tiring(cache: Path, seasons: range) -> tuple[dict, dict]:
    pitcher, batter, man, started, nth, value, ip_batters = [], [], [], [], [], [], [0, 0]
    for season in seasons:
        starts = defaultdict(list)
        rows = []
        for plays in plate_appearances(cache, season).values():
            for half in (0, 1):
                side = [p for p in plays if p[0] == half]
                if not side:
                    continue
                first, seen = side[0][1], defaultdict(int)
                for _, pid, bid, event in side:
                    seen[pid] += 1
                    if event and not event.startswith(SKIP):
                        rows.append((pid, bid, pid == first, seen[pid], VALUE.get(event, OUT)))
                starts[first].append(seen[first])
        opener = {pid for pid, ns in starts.items() if np.median(ns) < REAL_START}
        for pid, bid, first, n, v in rows:
            if first and pid in opener:
                continue
            pitcher.append(pid * 10000 + season), batter.append(bid * 10000 + season), man.append(pid)
            started.append(first), nth.append(n), value.append(v)
        totals = mlb_api.get_league_totals(season)
        ip_batters[0] += totals["pa"]
        ip_batters[1] += totals["ip"]
    ids = lambda a: np.unique(np.array(a), return_inverse=True)[1]
    P, B, M = ids(pitcher), ids(batter), ids(man)
    S, N, V = np.array(started), np.array(nth), np.array(value)
    per_inning = ip_batters[0] / ip_batters[1]
    per9 = 9 * per_inning

    def against_himself(who, keep, columns):
        """Least squares with every pitcher and every hitter his own average."""
        A = np.column_stack([V[keep], *(c[keep] for c in columns)]).astype(float)
        a, b = ids(who[keep]), ids(B[keep])
        na, nb = np.bincount(a), np.bincount(b)
        for _ in range(25):
            for c in range(A.shape[1]):
                A[:, c] -= (np.bincount(a, A[:, c]) / na)[a]
                A[:, c] -= (np.bincount(b, A[:, c]) / nb)[b]
        y, X = A[:, 0], A[:, 1:]
        inv = np.linalg.inv(X.T @ X)
        coef = inv @ (X.T @ y)
        se = np.sqrt(np.diag(inv) * ((y - X @ coef) ** 2).mean())
        return coef * per9, se * per9

    all_ = np.ones(len(V), bool)
    mid = N[S].mean()
    (slope, edge), (slope_se, edge_se) = against_himself(P, all_, [S * (N - mid), ~S])
    curve = against_himself(P, all_, [S * (N - mid), S * ((N - mid) ** 2), ~S])
    # The same gain from men who started one season and relieved in another, so a
    # man sent to the bullpen for bad luck does not count his luck evening out.
    both = np.zeros(P.max() + 1, bool)
    both[np.intersect1d(P[S], P[~S])] = True
    across = against_himself(M, ~both[P], [S * (N - mid), ~S])
    bins = lambda mask, edges: [(lo, hi, mask & (N >= lo) & (N <= hi)) for lo, hi in edges]
    steps = [*(("start", *b) for b in bins(S, ((5, 9), (10, 13), (14, 18), (19, 22), (23, 26), (27, 40)))),
             *(("relief", *b) for b in bins(~S, ((1, 4), (5, 8), (9, 12), (13, 40))))]
    got = against_himself(P, all_, [s[3] for s in steps])
    table = [{"as": s[0], "batters": [s[1], s[2]], "runs": round(float(c), 2), "se": round(float(e), 2), "n": int(s[3].sum())}
             for s, c, e in zip(steps, *got)]
    # The k-th inning's middle batter is per_inning * (k - 1) + (per_inning + 1) / 2.
    fit = {"perInning": round(float(slope * per_inning), 3),
           "middle": round(float((mid - (per_inning + 1) / 2) / per_inning + 1), 2),
           "relief": round(float(-across[0][1]), 2)}
    test = {"seasons": [seasons[0], seasons[-1]], "plateAppearances": len(V), "battersPerInning": round(per_inning, 2),
            "perInningSE": round(float(slope_se * per_inning), 3), "reliefSE": round(float(across[1][1]), 2),
            "bend": [round(float(curve[0][1] * per_inning ** 2), 3), round(float(curve[1][1] * per_inning ** 2), 3)],
            "reliefSameSeason": [round(float(-edge), 2), round(float(edge_se), 2)],
            "againstFirstFour": table}
    return fit, test


# --- the glove ---------------------------------------------------------------------------

def fit_glove(through: int) -> tuple[dict, dict]:
    years = range(FIRST_GLOVE, through + 1)
    with ThreadPoolExecutor(4) as pool:
        boards = dict(zip(years, pool.map(statcast.fielding_by_position, years)))
    near = {p: [q for q in rp.POSITIONS if q != p and rp.GROUP[q] == rp.GROUP[p]] for p in rp.POSITIONS}

    # What moving is worth: men who played both that season, each against the
    # average man at that position. One number a position, by least squares.
    A, y, w = [], [], []
    for board in boards.values():
        mean = rp.position_means(board)
        for p, q in itertools.combinations(rp.POSITIONS, 2):
            if rp.GROUP[p] != rp.GROUP[q]:
                continue
            for pid, at in board.items():
                (a, m), (b, n) = at.get(p, (0, 0)), at.get(q, (0, 0))
                if m >= 100 and n >= 100:
                    A.append([(r == p) - (r == q) for r in rp.POSITIONS])
                    y.append((a / m - mean[p]) - (b / n - mean[q]))
                    w.append(1 / (1 / m + 1 / n))
    A, y, w = np.array(A, float), np.array(y), np.sqrt(np.array(w))
    ease = np.linalg.lstsq(A * w[:, None], y * w, rcond=None)[0]
    ease = {p: float(v) for p, v in zip(rp.POSITIONS, ease)}

    def score(group, model):
        actual, said, weight = [], [], []
        for target in range(2021, through + 1):
            past = [boards.get(target - k, {}) for k in (1, 2, 3)]
            means = [rp.position_means(b) for b in past]
            now = rp.position_means(boards[target])
            for pid, at in boards[target].items():
                for p, (runs, outs) in at.items():
                    if rp.GROUP[p] != group or outs < 200 or not any(p2 in b.get(pid, {}) for b in past for p2 in (p, *near[p])):
                        continue
                    actual.append(runs / outs - now[p]), weight.append(outs)
                    said.append(rp.glove(pid, p, past, means, model))
        actual, said, weight = map(np.array, (actual, said, weight))
        return 1 - np.average((actual - said) ** 2, weights=weight) / np.average(actual ** 2, weights=weight), len(actual)

    fits, test = {}, {}
    for group in ("C", "IF", "OF"):
        best = max((dict(lags=lags, near=other, shrink=shrink, ease=ease)
                    for lags in ((1, .5, .25), (1, .7, .5)) for other in ((0,) if group == "C" else (0, .5, .75, 1))
                    for shrink in (1000, 1500, 2500, 4000)), key=lambda m: score(group, m)[0])
        fits[group] = {k: v for k, v in best.items() if k != "ease"}
        r2, n = score(group, best)
        test[group] = {"n": n, "r2": round(float(r2), 3), "r2OwnPositionOnly": round(float(max(
            score(group, {**best, "near": 0, "shrink": s})[0] for s in (1000, 1500, 2500, 4000))), 3)}
    return {**fits, "ease": {p: round(v * rp.SEASON_OUTS, 1) for p, v in ease.items()}}, test


# --- parks -------------------------------------------------------------------------------

def fit_parks(through: int) -> tuple[dict, dict]:
    years = [y for y in range(2012, through + 1) if y != 2020]
    with ThreadPoolExecutor(4) as pool:
        gaps = dict(zip(years, pool.map(rp.park_gaps, years)))
    x, y = [], []
    for year in years:
        for club, (venue, gap) in gaps[year].items():
            past = [gaps[b][club][1] for b in range(year - rp.PARK_SEASONS, year)
                    if b in gaps and club in gaps[b] and gaps[b][club][0] == venue]
            if len(past) == rp.PARK_SEASONS:
                x.append(np.mean(past)), y.append(gap)
    x, y = np.array(x), np.array(y)
    keep = float((x * y).sum() / (x * x).sum())
    # Trust n / (n + k) of n seasons' average; the slope above is for PARK_SEASONS.
    k = rp.PARK_SEASONS * (1 - keep) / keep
    return {"seasons": round(k, 2)}, {"n": len(x), "r": round(float(np.corrcoef(x, y)[0, 1]), 2), "keep": round(keep, 2)}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", type=Path, required=True)
    ap.add_argument("--through", type=int, default=datetime.now().year)
    args = ap.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    seasons = range(args.through - SEASONS + 1, args.through + 1)
    model, tests = {}, {}
    for name, fit in (("glove", lambda: fit_glove(args.through)), ("park", lambda: fit_parks(args.through)),
                      ("tiring", lambda: fit_tiring(args.cache, seasons))):
        model[name], tests[name] = fit()
        print(name, json.dumps(model[name]), "\n  ", json.dumps(tests[name]), flush=True)
    out = {**model, "fitted": date.today().isoformat(), "through": args.through, "tests": tests}
    rp.MODEL_PATH.write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8", newline="\n")
    report = {**model, "tests": tests, "short": rp.SHORT, "long": rp.LONG, "minInnings": rp.MIN_OUTS // 3,
              "parkSeasons": rp.PARK_SEASONS}
    REPORT_PATH.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"wrote {rp.MODEL_PATH.relative_to(ROOT)} and {REPORT_PATH.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
