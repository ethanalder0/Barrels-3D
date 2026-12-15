"""Backtest and fit next season's records from 40-man rosters and player projections.

For each target season T (2017-2026, not 2020), using nothing from T itself:

  ROSTER       every club's 40-man roster on a date before T (--when: March,
               the eve of the season, or December, the winter before).
  PROJECTIONS  each player's projection for T, as on his card: wRC+
               (forecast.py) for hitters; FIP- and role (forecast_pitching.py)
               for pitchers. Defense and Legs come from his latest ratings
               (backtest_team_runs.py's cache).
  PLAYING TIME expected PA and innings (playing_time.py, its weights fitted
               without T), or, to compare, the simple versions: a 5/3/2
               average of past PA and the card's healthy innings.
  RUNS         server/team_projection.py's club_parts(), the code the site
               runs: offense, fielding, starters, relievers, and the PA and
               innings left to replacement.
  ZERO-SUM     every part is centred across the clubs each season, so run
               differential sums to zero and projected wins to the league's
               losses.

Weights on the parts and runs per win are fitted leaving each target season
out, and scored against two baselines: last season's wins and last season's
run differential. With --write, the weights fitted on every season go to
server/models/team_projection.json for the site (use December rosters: that is
what the site projects from all winter).

Tried and dropped: handing plate appearances to the best hitter at each
position first, and innings to the best five starters (a depth chart). It
missed by more than scaling everyone down to the budget, with either
playing-time model.

    python scripts/backtest_team_projection.py --cache DIR [--when march|december] [--write]

The first run projects every rostered player of every season and caches it.
"""

from __future__ import annotations

import argparse
import json
import math
import statistics as st
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "server"))
sys.path.insert(0, str(ROOT / "scripts"))
sys.dont_write_bytecode = True

import forecast  # noqa: E402
import forecast_pitching  # noqa: E402
import mlb_api  # noqa: E402
import playing_time as pt  # noqa: E402
import team_projection as tp  # noqa: E402
from backtest_team_runs import corr, get, innings, ols, rmse, standings  # noqa: E402

FULL_PA = 688
PA_WEIGHTS = (5, 3, 2)
STRETCH = {2020: 162 / 60}
TARGETS = [y for y in range(2017, 2027) if y != 2020]


def roster_date(target: int, when: str) -> str:
    return f"{target}-03-20" if when == "march" else f"{target - 1}-12-15"


def births(ids: list[str]) -> dict[str, dict]:
    out = {}
    for i in range(0, len(ids), 150):
        chunk = ",".join(ids[i:i + 150])
        for p in get(f"/people?personIds={chunk}")["people"]:
            out[str(p["id"])] = {"birth": p.get("birthDate"),
                                 "pos": (p.get("primaryPosition") or {}).get("abbreviation")}
    return out


def league_totals(season: int) -> dict:
    """League runs per PA, runs per 9, and PA and innings per club, for one season."""
    clubs = standings(season)
    runs = sum(c["rs"] for c in clubs.values())
    hit = get(f"/teams/stats?stats=season&group=hitting&season={season}&sportId=1")["stats"][0]["splits"]
    pit = get(f"/teams/stats?stats=season&group=pitching&season={season}&sportId=1")["stats"][0]["splits"]
    pa = sum(s["stat"]["plateAppearances"] for s in hit)
    ip = sum(innings(s["stat"]["inningsPitched"]) for s in pit)
    stretch = STRETCH.get(season, 1)
    return {"runsPerPA": runs / pa, "ra9": 9 * runs / ip,
            "paPerClub": pa / len(hit) * stretch, "ipPerClub": ip / len(pit) * stretch}


def gather(target: int, when: str) -> dict:
    base = target - 1
    clubs = standings(target)
    rosters, ids = {}, set()
    for tid in clubs:
        got = get(f"/teams/{tid}/roster?rosterType=40Man&date={roster_date(target, when)}").get("roster", [])
        rosters[tid] = [str(r["person"]["id"]) for r in got]
        ids.update(rosters[tid])
    people = births(sorted(ids))
    bats = forecast.history(base)
    projected = {}
    for pid in sorted(ids):
        info = people.get(pid) or {}
        if not info.get("birth"):
            continue
        row = {"pos": info["pos"]}
        if info["pos"] != "P":
            f = forecast.forecast(pid, info["birth"], base)
            if f and f.get("wrcPlus") is not None:
                pa = [(bats.get(base - k).rows.get(pid) or {}).get("pa") or 0 if bats.get(base - k) else 0
                      for k in range(3)]
                pa = [p * STRETCH.get(base - k, 1) for k, p in enumerate(pa)]
                row["hit"] = {"wrcPlus": f["wrcPlus"],
                              "pa": sum(w * p for w, p in zip(PA_WEIGHTS, pa)) / sum(PA_WEIGHTS)}
        if info["pos"] in ("P", "TWP"):
            f = forecast_pitching.forecast(pid, info["birth"], base)
            if f and f.get("fipMinus") is not None:
                row["pitch"] = {"fipMinus": f["fipMinus"], "ip": f["ip"], "role": f["role"]}
        projected[pid] = row
    sys.stderr.write(f"  {target}: {len(ids)} rostered, {sum('hit' in r for r in projected.values())} hitters "
                     f"and {sum('pitch' in r for r in projected.values())} pitchers projected\n")
    return {"target": target, "when": when, "league": league_totals(base),
            "actual": {str(k): {"name": v["name"], "w": v["w"], "l": v["l"], "rs": v["rs"], "ra": v["ra"]}
                       for k, v in clubs.items()},
            "last": {str(k): {"w": v["w"], "l": v["l"], "rs": v["rs"], "ra": v["ra"]}
                     for k, v in standings(base).items()},
            "rosters": {str(k): v for k, v in rosters.items()}, "players": projected}


def fielding_ratings(cache: Path, base: int) -> dict[str, float]:
    """Defense + Legs per full season, from the latest rated season at or before `base`."""
    for year in range(base, base - 3, -1):
        path = cache / f"teams_{year}.json"
        if path.exists():
            data = json.loads(path.read_text(encoding="utf-8"))
            out = {}
            for club in data["clubs"].values():
                for h in club["hitters"]:
                    if h["rating"]:
                        out[h["id"]] = h["rating"]["defense"] + h["rating"]["legs"]
            return out
    return {}


_hist: dict = {}


def histories(through: int):
    """Seasons of bats, arms and injured lists, loaded once per run."""
    if "bats" not in _hist:
        forecast_pitching.LIGHT = True
        _hist["bats"] = forecast.history(through)
        _hist["arms"] = {y: forecast_pitching.season(y) for y in range(forecast_pitching.FIRST_SEASON, through + 1)}
        _hist["injured"] = {}
    return _hist


def injured(year: int, cache: Path) -> set[str]:
    path = cache / f"injured_{year}.json"
    if not path.exists():
        path.write_text(json.dumps(sorted(mlb_api.get_injured_list(year))), encoding="utf-8")
    return set(json.loads(path.read_text(encoding="utf-8")))


def enrich(season: dict, cache: Path) -> bool:
    """Add expected PA and innings (playing_time.py, with weights fitted without
    this season) to a cached season. False if it already had them."""
    if "pt" in season:
        return False
    target = season["target"]
    model = pt.load_model()
    loo = model["loo"].get(str(target)) or model
    h = histories(max(TARGETS))
    bats = {y: h["bats"][y] for y in range(target - 3, target) if y in h["bats"]}
    arms = {y: h["arms"][y] for y in range(target - 3, target) if h["arms"].get(y)}
    hurt = injured(target - 1, cache)
    ids = sorted(season["players"])
    born = mlb_api.get_birth_dates(ids)
    out = {}
    for pid in ids:
        age = forecast.age_on(born[pid], target) if pid in born else None
        if age is None:
            continue
        row = {}
        x = pt.hitter_features(bats, pid, target, age, pid in hurt)
        if x:
            row["pa"] = pt.expected_pa({"hitters": loo["hitters"]}, x)
        share = forecast_pitching.starter_share(arms, pid, target)
        x = pt.pitcher_features(arms, pid, target, age, pid in hurt, share)
        if x:
            row["ip"] = pt.expected_ip({"pitchers": loo["pitchers"]}, x)
        out[pid] = row
    season["pt"] = out
    return True


def parts(season: dict, fielding: dict, time: str = "model") -> list[dict]:
    """Each club's parts, before centring, from team_projection.club_parts().
    time: "simple" (5/3/2 PA, healthy innings) or "model" (playing_time.py)."""
    lg = season["league"]
    players, expect = season["players"], season.get("pt", {})
    rows = []
    for tid, roster in season["rosters"].items():
        hitters, pitchers = [], []
        for pid in roster:
            p = players.get(pid, {})
            if "hit" in p:
                pa = p["hit"]["pa"] if time == "simple" else expect.get(pid, {}).get("pa", 0.0)
                hitters.append({"id": pid, "wrcPlus": p["hit"]["wrcPlus"], "pa": pa, "fielding": fielding.get(pid)})
            if "pitch" in p:
                ip = p["pitch"]["ip"] if time == "simple" else expect.get(pid, {}).get("ip", 0.0)
                pitchers.append({"id": pid, "fipMinus": p["pitch"]["fipMinus"], "ip": ip,
                                 "starter": p["pitch"]["role"] == "starter"})
        club = tp.club_parts(hitters, pitchers, lg)
        actual, last = season["actual"][tid], season["last"].get(tid, {})
        rows.append({"season": season["target"], "team": actual["name"], "w": actual["w"],
                     "g": actual["w"] + actual["l"], "diff": actual["rs"] - actual["ra"],
                     **club["raw"],
                     "lastW": last.get("w", 81) - (last.get("w", 81) + last.get("l", 81)) / 2,
                     "lastDiff": last.get("rs", 0) - last.get("ra", 0),
                     "paFill": club["pa"]["expected"] / lg["paPerClub"],
                     "ipFill": club["ip"]["expected"] / lg["ipPerClub"]})
    for key in (*tp.PARTS, "lastW", "lastDiff"):
        mean = st.fmean(r[key] for r in rows)
        for r in rows:
            r[key] -= mean
    return rows


def held_out(rows, design):
    """Leave-one-season-out wins from a design matrix fitted to run differential."""
    seasons = sorted({r["season"] for r in rows})
    X = [design(r) for r in rows]
    pred = [None] * len(rows)
    for s in seasons:
        train = [i for i, r in enumerate(rows) if r["season"] != s]
        w = ols([X[i] for i in train], [rows[i]["diff"] for i in train])
        rpw = runs_per_win([rows[i] for i in train])
        for i, r in enumerate(rows):
            if r["season"] == s:
                pred[i] = r["g"] / 2 + sum(a * b for a, b in zip(w, X[i])) / rpw
    return pred, ols(X, [r["diff"] for r in rows])


def runs_per_win(rows) -> float:
    """Run differential per win above .500, from the real seasons."""
    return sum(r["diff"] ** 2 for r in rows) / sum(r["diff"] * (r["w"] - r["g"] / 2) for r in rows)


FINAL = lambda r: [r[k] for k in tp.PARTS]  # noqa: E731


def report(rows):
    W = [r["w"] for r in rows]
    seasons = sorted({r["season"] for r in rows})
    designs = {
        "last season's wins": lambda r: [r["lastW"]],
        "last season's run differential": lambda r: [r["lastDiff"]],
        "projection, one weight": lambda r: [r["offense"] + r["fielding"] + r["starters"] + r["relievers"]],
        "projection, each part its weight": FINAL,
    }
    for name, design in designs.items():
        pred, w = held_out(rows, design)
        mae = st.fmean(abs(a - b) for a, b in zip(pred, W))
        print(f"  {name:<34} held-out r {corr(pred, W):.3f}  RMSE {rmse(pred, W):5.2f}  MAE {mae:4.2f}  "
              f"range {min(pred):.0f}-{max(pred):.0f}  weights {[round(x, 3) for x in w]}")
    best, weights = held_out(rows, FINAL)
    for s in seasons:
        idx = [i for i, r in enumerate(rows) if r["season"] == s]
        tw = sum(best[i] for i in idx)
        print(f"    {s}: projected W {tw:.1f} = L {sum(rows[i]['g'] for i in idx) - tw:.1f}  "
              f"r {corr([best[i] for i in idx], [W[i] for i in idx]):.3f}")
    print(f"  expected PA {st.fmean(r['paFill'] for r in rows):.0%} of the budget, "
          f"innings {st.fmean(r['ipFill'] for r in rows):.0%}")
    misses = sorted(range(len(rows)), key=lambda i: -abs(W[i] - best[i]))[:6]
    print("  biggest misses: " + "; ".join(f"{rows[i]['season']} {rows[i]['team']} {best[i]:.0f} vs {W[i]}"
                                          for i in misses))
    return {"weights": dict(zip(tp.PARTS, weights)), "runsPerWin": runs_per_win(rows),
            "heldOut": {"r": round(corr(best, W), 3), "rmse": round(rmse(best, W), 2),
                        "mae": round(st.fmean(abs(a - b) for a, b in zip(best, W)), 2),
                        "within10": round(st.fmean(abs(a - b) <= 10 for a, b in zip(best, W)), 3)},
            "seasons": [seasons[0], seasons[-1]], "clubSeasons": len(rows)}


def main():
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except AttributeError:
            pass
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--cache", type=Path, required=True)
    ap.add_argument("--when", choices=("march", "december"), default="december")
    ap.add_argument("--refit", action="store_true", help="only use cached seasons")
    ap.add_argument("--write", action="store_true", help="write the fitted weights for the site")
    args = ap.parse_args()
    seasons = {}
    for target in TARGETS:
        path = args.cache / f"proj_{args.when}_{target}.json"
        if not path.exists():
            if args.refit:
                continue
            sys.stderr.write(f"projecting {target} ({args.when} rosters)...\n")
            path.write_text(json.dumps(gather(target, args.when)), encoding="utf-8")
        season = json.loads(path.read_text(encoding="utf-8"))
        if enrich(season, args.cache):
            path.write_text(json.dumps(season), encoding="utf-8")
        seasons[target] = season
    fit = None
    for time in ("simple", "model"):
        rows = []
        for target, season in seasons.items():
            rows += parts(season, fielding_ratings(args.cache, target - 1), time)
        print(f"\n{len(rows)} club-seasons, {args.when} rosters, playing time: {time}")
        fit = report(rows)
    if args.write:
        model = {"weights": {k: round(v, 4) for k, v in fit["weights"].items()},
                 "runsPerWin": round(fit["runsPerWin"], 3),
                 "fit": {"rosters": args.when, "playingTime": "playing_time.py",
                         "seasons": fit["seasons"], "clubSeasons": fit["clubSeasons"], **fit["heldOut"]}}
        tp.MODEL_PATH.write_text(json.dumps(model, indent=1) + "\n", encoding="utf-8")
        print(f"\nwrote {tp.MODEL_PATH.relative_to(ROOT)}: {model}")


if __name__ == "__main__":
    main()
