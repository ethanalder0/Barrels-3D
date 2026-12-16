"""Fit and test the live standings (server/live_standings.py) on 2017-2026.

The live page judges each club by its Opening Day projection and its games so
far, and plays out the rest of the season from there. This checks, on every
season since 2017 but 2020, how much each should count, and whether the odds
it gives come true as often as they say.

  PRIORS     each club's projected wins from its 40-man roster in March, held
             out a season at a time (backtest_team_projection.py, whose cache
             this reads: run that with --when march first).
  GAMES      every regular-season game, from MLB's schedule.
  FIT        once a week through each season, a club's rest-of-season winning
             percentage is predicted from its projection and its games so far:
               prior + n / (n + K) x (played - prior)
             where "played" is RUN_WEIGHT of its run differential and the rest
             its record. K and RUN_WEIGHT minimise the miss over every club and
             week, weighted by games left. TAU, how far a club's real strength
             strays from its projection, starts from how far final records
             strayed, less what luck alone explains, and is then widened by
             whatever factor gives the best-scoring odds: strength also moves
             during a season, with injuries and trades.
  ODDS       on the first of each month the rest of the season is simulated
             with the fitted model, the code the site runs, and the playoff and
             division odds are scored against what happened (Brier score),
             beside the projection alone and the standings alone.

    python scripts/backtest_live_standings.py --cache DIR [--sims 1000] [--write]

--write stores the fitted model in server/models/live_standings.json.
"""

from __future__ import annotations

import argparse
import json
import math
import random
import statistics as st
import sys
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "server"))
sys.path.insert(0, str(ROOT / "scripts"))
sys.dont_write_bytecode = True

import backtest_team_projection as btp  # noqa: E402
import live_standings as ls  # noqa: E402
import mlb_api  # noqa: E402

TARGETS = btp.TARGETS
K_GRID = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 70, 80, 90, 100, 120, 140, 170, 200, 250, 300]
RW_GRID = [i / 10 for i in range(11)]
CHECK_DAYS = 7
TAU_SCALES = (1.0, 1.25, 1.5, 1.75, 2.0)


def priors(cache: Path) -> dict[tuple[int, int], float]:
    """(season, team id) -> projected winning percentage, held out by season."""
    rows, keys = [], []
    for target in TARGETS:
        path = cache / f"proj_march_{target}.json"
        if not path.exists():
            sys.exit(f"missing {path}: run backtest_team_projection.py --cache {cache} --when march first")
        season = json.loads(path.read_text(encoding="utf-8"))
        got = btp.parts(season, btp.fielding_ratings(cache, target - 1), "model")
        rows += got
        keys += [(target, int(tid)) for tid in season["rosters"]]
    pred, _ = btp.held_out(rows, btp.FINAL)
    return {k: p / r["g"] for k, p, r in zip(keys, pred, rows)}


def season_games(season: int, cache: Path) -> list[dict]:
    path = cache / f"schedule_{season}.json"
    if not path.exists():
        resp = mlb_api.session().get(f"{mlb_api.BASE}/v1/schedule", timeout=60, params={
            "sportId": 1, "season": season, "gameType": "R",
            "fields": "dates,date,games,gamePk,officialDate,status,abstractGameState,detailedState,"
                      "teams,away,home,team,id,score"})
        resp.raise_for_status()
        path.write_text(json.dumps(ls.parse_schedule(resp.json())), encoding="utf-8")
    return [g for g in json.loads(path.read_text(encoding="utf-8")) if g["final"]]


def checkpoints(games: list[dict], every: int) -> list[date]:
    first = date.fromisoformat(games[0]["date"])
    last = date.fromisoformat(games[-1]["date"])
    out, day = [], first + timedelta(days=every)
    while day < last - timedelta(days=3):
        out.append(day)
        day += timedelta(days=every)
    return out


def observations(prior: dict, schedules: dict) -> list[dict]:
    """One row per club per week: games so far, and how the rest went."""
    rows = []
    for season, games in schedules.items():
        teams = sorted({g["home"] for g in games} | {g["away"] for g in games})
        for day in checkpoints(games, CHECK_DAYS):
            played, remaining = ls.split(games, day)
            rec, _ = ls.records(played, teams)
            later, _ = ls.records(remaining, teams)
            for t in teams:
                n = rec[t]["w"] + rec[t]["l"]
                left = later[t]["w"] + later[t]["l"]
                if not left or (season, t) not in prior:
                    continue
                rows.append({"season": season, "day": day, "team": t, "n": n, "prior": prior[(season, t)],
                             "w": rec[t]["w"], "rd": rec[t]["rs"] - rec[t]["ra"], "left": left,
                             "restW": later[t]["w"], "finalW": rec[t]["w"] + later[t]["w"]})
    return rows


def predict(row: dict, k: float, rw: float, rpw: float) -> float:
    n = row["n"]
    if not n:
        return row["prior"]
    obs = rw * (0.5 + row["rd"] / n / rpw) + (1 - rw) * row["w"] / n
    return row["prior"] + n / (n + k) * (obs - row["prior"])


def loss(rows, k, rw, rpw) -> float:
    return sum(r["left"] * (r["restW"] / r["left"] - predict(r, k, rw, rpw)) ** 2 for r in rows) / len(rows)


def final_rmse(rows, k, rw, rpw) -> float:
    return math.sqrt(st.fmean((r["w"] + r["left"] * predict(r, k, rw, rpw) - r["finalW"]) ** 2 for r in rows))


def runs_per_win(schedules: dict) -> float:
    num = den = 0.0
    for games in schedules.values():
        teams = {g["home"] for g in games} | {g["away"] for g in games}
        rec, _ = ls.records(games, teams)
        for r in rec.values():
            diff, above = r["rs"] - r["ra"], r["w"] - (r["w"] + r["l"]) / 2
            num += diff * diff
            den += diff * above
    return num / den


def actual_field(season: int, games: list[dict]) -> tuple[set, set]:
    """(division winners, playoff clubs) from the final standings."""
    teams_rec = mlb_api.get_teams(season)
    teams = {g["home"] for g in games} | {g["away"] for g in games}
    rec, h2h = ls.records(games, teams)
    wins = {t: rec[t]["w"] for t in teams}
    rng = random.Random(0)
    fmt = ls.playoff_format(season)
    leagues: dict = {}
    for t in teams:
        team = teams_rec.get(t) or {}
        leagues.setdefault((team.get("league") or {}).get("id"), {}).setdefault(
            (team.get("division") or {}).get("id"), []).append(t)
    winners, field = set(), set()
    pair = lambda x, y: h2h.get((x, y), 0)  # noqa: E731
    for divisions in leagues.values():
        tops = [ls.rank(d, wins, pair, rng)[0] for d in divisions.values()]
        rest = ls.rank([t for d in divisions.values() for t in d if t not in tops], wins, pair, rng)
        winners.update(tops)
        field.update(tops + rest[:fmt["wildcards"]])
    return winners, field


def score_odds(prior, schedules, model, sims, only_live: bool = False) -> dict:
    """Brier scores of playoff and division odds on the first of each month."""
    variants = {"live model": model}
    if not only_live:
        variants["projection alone"] = {**model, "k": 1e9}
        variants["standings alone"] = {**model, "k": 1e-6, "runWeight": 0.0}
    out = {name: {"playoffs": [], "division": []} for name in variants}
    buckets = [[0, 0.0, 0] for _ in range(10)]   # per decile: count, predicted, happened
    for season, games in schedules.items():
        teams_rec = mlb_api.get_teams(season)
        teams = sorted({g["home"] for g in games} | {g["away"] for g in games})
        winners, field = actual_field(season, games)
        first = date.fromisoformat(games[0]["date"])
        days = [date(season, m, 1) for m in (5, 6, 7, 8, 9) if date(season, m, 1) > first]
        for day in days:
            played, remaining = ls.split(games, day)
            rec, h2h = ls.records(played, teams)
            for name, m in variants.items():
                clubs = {}
                for t in teams:
                    mean, sd = ls.strength(prior.get((season, t), 0.5), rec[t], m)
                    team = teams_rec.get(t) or {}
                    clubs[t] = {"league": (team.get("league") or {}).get("id"),
                                "division": (team.get("division") or {}).get("id"),
                                "w": rec[t]["w"], "l": rec[t]["l"], "mean": mean,
                                "sd": sd if m["k"] < 1e8 else m["tau"]}
                odds = ls.simulate(clubs, remaining, h2h, season, m, sims=sims, seed=season * 100 + day.month,
                                   bracket=False)
                for t in teams:
                    p_off, p_div = odds[t]["playoffs"], odds[t]["division"]
                    out[name]["playoffs"].append((p_off - (t in field)) ** 2)
                    out[name]["division"].append((p_div - (t in winners)) ** 2)
                    if name == "live model":
                        b = buckets[min(int(p_off * 10), 9)]
                        b[0] += 1
                        b[1] += p_off
                        b[2] += t in field
        sys.stderr.write(f"  scored {season}\n")
    return {"brier": {name: {k: round(st.fmean(v), 4) for k, v in d.items()} for name, d in out.items()},
            "calibration": [{"predicted": round(b[1] / b[0], 3), "happened": round(b[2] / b[0], 3), "clubs": b[0]}
                            for b in buckets if b[0]],
            "checkpoints": "the 1st of May to September"}


def main():
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except AttributeError:
            pass
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--cache", type=Path, required=True)
    ap.add_argument("--sims", type=int, default=1000)
    ap.add_argument("--write", action="store_true")
    args = ap.parse_args()

    prior = priors(args.cache)
    schedules = {s: season_games(s, args.cache) for s in TARGETS}
    rpw = runs_per_win(schedules)
    home = [g["hs"] > g["as"] for games in schedules.values() for g in games if g["hs"] != g["as"]]
    home_pct = sum(home) / len(home)
    print(f"{len(prior)} club-seasons, runs per win {rpw:.2f}, home sides won {home_pct:.3f}")

    # How far real strength strays from the projection: final records' spread
    # around it, less the spread luck alone gives a season of games.
    finals = {}
    for season, games in schedules.items():
        teams = {g["home"] for g in games} | {g["away"] for g in games}
        rec, _ = ls.records(games, teams)
        for t, r in rec.items():
            if (season, t) in prior:
                finals[(season, t)] = r
    miss = st.fmean((r["w"] / (r["w"] + r["l"]) - prior[k]) ** 2 for k, r in finals.items())
    luck = st.fmean(prior[k] * (1 - prior[k]) / (r["w"] + r["l"]) for k, r in finals.items())
    tau = math.sqrt(max(miss - luck, 1e-6))
    print(f"projection miss {math.sqrt(miss) * 162:.1f} wins a club, luck {math.sqrt(luck) * 162:.1f}, "
          f"so real strength strays {tau * 162:.1f} wins (tau {tau:.4f})")

    rows = observations(prior, schedules)
    best = min(((loss(rows, k, rw, rpw), k, rw) for k in K_GRID for rw in RW_GRID))
    _, k, rw = best
    print(f"\n{len(rows)} club-weeks. Best K {k} games, run weight {rw}")
    print("  final wins, typical miss (RMSE), by how far into the season:")
    stages = [(0, 20), (20, 50), (50, 90), (90, 130), (130, 163)]
    variants = [("live model", k, rw), ("projection alone", 1e9, rw),
                ("record pace alone", 1e-6, 0.0), ("run differential alone", 1e-6, 1.0)]
    table = {}
    print("    " + "".join(f"{f'{lo}-{hi - 1} G':>12}" for lo, hi in stages) + "   all")
    for name, kk, ww in variants:
        cells = []
        for lo, hi in stages:
            part = [r for r in rows if lo <= r["n"] < hi]
            cells.append(round(final_rmse(part, kk, ww, rpw), 2))
        overall = round(final_rmse(rows, kk, ww, rpw), 2)
        table[name] = {"byGames": dict(zip([f"{lo}-{hi - 1}" for lo, hi in stages], cells)), "all": overall}
        print(f"    {name:<24}" + "".join(f"{c:>12.2f}" for c in cells) + f"{overall:>8.2f}")

    # The odds need more doubt than the projection's miss alone: a club's real
    # strength also moves during the season (injuries, trades, call-ups). How
    # much more is chosen by the odds themselves, on the Brier score.
    model = {"k": k, "tau": tau, "runWeight": rw, "homeWinPct": round(home_pct, 4), "runsPerWin": round(rpw, 3)}
    print("\nwidening the doubt for the odds (Brier, playoffs + division):")
    scales = {}
    for scale in TAU_SCALES:
        got = score_odds(prior, schedules, {**model, "tau": tau * scale}, max(args.sims // 2, 200),
                         only_live=True)
        scales[scale] = got["brier"]["live model"]["playoffs"] + got["brier"]["live model"]["division"]
        print(f"  x{scale:.2f}: {scales[scale]:.4f}")
    scale = min(scales, key=scales.get)
    model["tau"] = round(tau * scale, 4)
    print(f"  chose x{scale:.2f}: tau {model['tau']} ({model['tau'] * 162:.1f} wins)")
    print("\nscoring the odds...")
    scored = score_odds(prior, schedules, model, args.sims)
    scored["tauScale"] = scale
    for name, b in scored["brier"].items():
        print(f"  {name:<20} Brier: playoffs {b['playoffs']:.4f}, division {b['division']:.4f}")
    print("  playoff odds, predicted against happened:")
    for b in scored["calibration"]:
        print(f"    {b['predicted']:>6.1%}  {b['happened']:>6.1%}  ({b['clubs']} clubs)")

    if args.write:
        model["fit"] = {"seasons": [TARGETS[0], TARGETS[-1]], "skipped": [2020], "clubWeeks": len(rows),
                        "finalWinsRmse": table, **scored}
        ls.MODEL_PATH.write_text(json.dumps(model, indent=1) + "\n", encoding="utf-8")
        print(f"\nwrote {ls.MODEL_PATH.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
