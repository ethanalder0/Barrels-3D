"""Backtest: does a club's record follow from its players' ratings, added up in runs?

Each club-season is built from the players who actually played for it, each
counted for the time he spent there (a traded player is split by team):

    Offense      every hitter's Bat + Legs, runs above average per full season
                 (688 PA), times his PA for the club / 688.
    Defense      every hitter's Defense (fielding + position), the same way.
    Starters     every pitcher rated as a starter: (100 - his FIP-) / 100 x the
                 league's runs per 9 x his innings for the club / 9.
    Relievers    the same for pitchers rated as relievers.

FIP- here is the number behind his Overall (ability only), not the Overall
itself: Overall is measured within role, and team value is not.

ZERO-SUM. Ratings are above or below the league average, but a club's
players are not a random draw of the league's playing time, and unrated
players count as average, so each season's sums are centred across the 30
clubs. Then runs scored and allowed each total the league's real runs, run
differential totals zero, and so do wins above .500: the league's projected
wins equal its losses, game for game.

    Runs scored   = league runs per club + Offense
    Runs allowed  = league runs per club - Defense - Starters - Relievers
    Wins          = games / 2 + run differential / runs per win

Runs per win is fitted, as are free weights on the four parts, and both are
reported with leave-one-season-out checks so the fit is not grading itself.

    python scripts/backtest_team_runs.py [--from 2016 --through 2026] [--refit]

The first run rates every player of every season (a few minutes a season) and
caches each season to --cache; later runs only refit.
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
sys.dont_write_bytecode = True

import mlb_api  # noqa: E402
import ratings  # noqa: E402
import statcast  # noqa: E402

FULL_PA = 688
SKIP = {2020}  # 60 games


def get(path: str) -> dict:
    resp = mlb_api.session().get(f"{mlb_api.BASE}/v1{path}", timeout=mlb_api.TIMEOUT * 3)
    resp.raise_for_status()
    return resp.json()


def innings(text) -> float:
    whole, _, outs = str(text or "0").partition(".")
    return int(whole or 0) + int(outs or 0) / 3


def standings(season: int) -> dict[int, dict]:
    out = {}
    payload = get(f"/standings?leagueId=103,104&season={season}&standingsTypes=regularSeason")
    for record in payload["records"]:
        for t in record["teamRecords"]:
            out[t["team"]["id"]] = {"name": t["team"]["name"], "w": t["wins"], "l": t["losses"],
                                    "rs": t["runsScored"], "ra": t["runsAllowed"]}
    return out


def stints(season: int, team: int, group: str) -> list[dict]:
    payload = get(f"/stats?stats=season&group={group}&season={season}&sportId=1"
                  f"&playerPool=ALL&teamId={team}&limit=1000")
    return payload["stats"][0]["splits"] if payload.get("stats") else []


def gather(season: int) -> dict:
    """Every club's players for one season, with their ratings."""
    sc = statcast.history(season)
    if sc is None:
        raise RuntimeError(f"no Savant data for {season}")
    hitters, pitchers = ratings._models_for(sc, statcast.history(season - 1), statcast.history(season - 2))
    clubs = standings(season)
    rated_h, rated_p = {}, {}

    def hitter(pid):
        if pid not in rated_h:
            r = hitters.rate(pid) or {}
            v = r.get("value") or {}
            rated_h[pid] = None if not v else {
                "bat": v["bat"], "legs": v["legs"], "defense": v["defense"],
                "overall": (r.get("overall") or {}).get("pct")}
        return rated_h[pid]

    def pitcher(pid):
        if pid not in rated_p:
            r = pitchers.rate(pid) or {}
            v = r.get("value") or {}
            rated_p[pid] = None if not v.get("fipMinus") else {
                "fipMinus": v["fipMinus"], "role": v["role"],
                "overall": (r.get("overall") or {}).get("pct")}
        return rated_p[pid]

    for tid, club in clubs.items():
        club["hitters"] = []
        for s in stints(season, tid, "hitting"):
            pid, pa = str(s["player"]["id"]), s["stat"].get("plateAppearances") or 0
            if pa:
                club["hitters"].append({"id": pid, "name": s["player"].get("fullName"), "pa": pa,
                                        "pitcher": (s.get("position") or {}).get("abbreviation") == "P",
                                        "rating": hitter(pid)})
        club["pitchers"] = []
        for s in stints(season, tid, "pitching"):
            pid, ip = str(s["player"]["id"]), innings(s["stat"].get("inningsPitched"))
            if ip:
                club["pitchers"].append({"id": pid, "name": s["player"].get("fullName"), "ip": ip,
                                         "gs": s["stat"].get("gamesStarted") or 0,
                                         "g": s["stat"].get("gamesPlayed") or 0,
                                         "rating": pitcher(pid)})
        sys.stderr.write(f"  {season} {club['name']}: {len(club['hitters'])} hitters, "
                         f"{len(club['pitchers'])} pitchers\n")
    return {"season": season, "clubs": {str(k): v for k, v in clubs.items()}}


# --- the runs ---------------------------------------------------------------

def parts(season: dict) -> list[dict]:
    """Each club's four parts in runs, centred across the league that season."""
    clubs = list(season["clubs"].values())
    runs = sum(c["rs"] for c in clubs)
    ip = sum(p["ip"] for c in clubs for p in c["pitchers"])
    ra9 = 9 * runs / ip
    rows = []
    for c in clubs:
        off = dfn = sp = rp = 0.0
        pa = sum(h["pa"] for h in c["hitters"])
        unrated_pa = 0
        for h in c["hitters"]:
            r = h["rating"]
            if r is None:
                unrated_pa += h["pa"]
                continue
            share = h["pa"] / FULL_PA
            off += (r["bat"] + r["legs"]) * share
            dfn += r["defense"] * share
        for p in c["pitchers"]:
            r = p["rating"]
            if r is None:
                continue
            saved = (100 - r["fipMinus"]) / 100 * ra9 * p["ip"] / 9
            if r["role"] == "SP":
                sp += saved
            else:
                rp += saved
        rows.append({"season": season["season"], "team": c["name"], "w": c["w"], "l": c["l"],
                     "g": c["w"] + c["l"], "rs": c["rs"], "ra": c["ra"],
                     "off": off, "def": dfn, "sp": sp, "rp": rp,
                     "unratedPA": unrated_pa / max(pa, 1),
                     "spIP": sum(p["ip"] for p in c["pitchers"] if (p["rating"] or {}).get("role") == "SP"),
                     "ip": sum(p["ip"] for p in c["pitchers"])})
    for key in ("off", "def", "sp", "rp"):
        mean = st.fmean(r[key] for r in rows)
        for r in rows:
            r[key] -= mean
    per_club = runs / len(rows)
    for r in rows:
        r["rsHat"] = per_club + r["off"]
        r["raHat"] = per_club - r["def"] - r["sp"] - r["rp"]
    return rows


def corr(xs, ys):
    mx, my = st.fmean(xs), st.fmean(ys)
    sxy = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    return sxy / math.sqrt(sum((x - mx) ** 2 for x in xs) * sum((y - my) ** 2 for y in ys))


def rmse(xs, ys):
    return math.sqrt(st.fmean((x - y) ** 2 for x, y in zip(xs, ys)))


def ols(X, y):
    """Least squares with no intercept (every column is centred per season)."""
    k = len(X[0])
    a = [[sum(r[i] * r[j] for r in X) for j in range(k)] for i in range(k)]
    b = [sum(r[i] * t for r, t in zip(X, y)) for i in range(k)]
    for i in range(k):  # Gauss-Jordan
        piv = a[i][i]
        for j in range(k):
            a[i][j] /= piv
        b[i] /= piv
        for m in range(k):
            if m != i:
                f = a[m][i]
                for j in range(k):
                    a[m][j] -= f * a[i][j]
                b[m] -= f * b[i]
    return b


def wins(rows, rpw, w=(1, 1, 1, 1)):
    """Projected wins: games/2 + run differential / runs per win. Zero-sum by construction."""
    return [r["g"] / 2 + (w[0] * r["off"] + w[1] * r["def"] + w[2] * r["sp"] + w[3] * r["rp"]) / rpw
            for r in rows]


def report(rows):
    seasons = sorted({r["season"] for r in rows})
    diff = [r["rs"] - r["ra"] for r in rows]
    hat = [r["off"] + r["def"] + r["sp"] + r["rp"] for r in rows]
    actual_w = [r["w"] for r in rows]

    # Runs per win from the real seasons: wins above .500 against run differential.
    rpw = sum(d * d for d in diff) / sum(d * (w - r["g"] / 2) for d, w, r in zip(diff, actual_w, rows))
    print(f"\n{len(rows)} club-seasons, {seasons[0]}-{seasons[-1]} (no 2020)")
    print(f"runs per win (actual run differential -> wins): {rpw:.2f}")
    print(f"ceiling, actual run differential -> wins: r {corr(diff, actual_w):.3f}, "
          f"RMSE {rmse(wins_from(diff, rows, rpw), actual_w):.1f} wins")

    print("\n-- equal weights, all in runs --")
    w_hat = wins(rows, rpw)
    print(f"run differential: r {corr(hat, diff):.3f}, slope {sum(h*d for h,d in zip(hat,diff))/sum(h*h for h in hat):.2f}")
    print(f"runs scored:  r {corr([r['rsHat'] for r in rows], [r['rs'] for r in rows]):.3f}")
    print(f"runs allowed: r {corr([r['raHat'] for r in rows], [r['ra'] for r in rows]):.3f}")
    print(f"wins: r {corr(w_hat, actual_w):.3f}, RMSE {rmse(w_hat, actual_w):.1f}")
    for s in seasons:
        idx = [i for i, r in enumerate(rows) if r["season"] == s]
        tot_w = sum(w_hat[i] for i in idx)
        tot_l = sum(rows[i]["g"] - w_hat[i] for i in idx)
        print(f"  {s}: projected W {tot_w:.1f} = L {tot_l:.1f}; best {max(w_hat[i] for i in idx):.0f}, "
              f"worst {min(w_hat[i] for i in idx):.0f}; r {corr([w_hat[i] for i in idx], [actual_w[i] for i in idx]):.3f}")

    print("\n-- free weights on Offense, Defense, Starters, Relievers (run differential) --")
    X = [[r["off"], r["def"], r["sp"], r["rp"]] for r in rows]
    full = ols(X, diff)
    print("all seasons: " + ", ".join(f"{k} {v:.2f}" for k, v in zip(("off", "def", "sp", "rp"), full)))
    loo_hat, loo_eq = [None] * len(rows), [None] * len(rows)
    for s in (seasons if len(seasons) > 1 else ()):
        train = [i for i, r in enumerate(rows) if r["season"] != s]
        wt = ols([X[i] for i in train], [diff[i] for i in train])
        d_train = [diff[i] for i in train]
        g_train = [rows[i]["g"] / 2 for i in train]
        rpw_s = sum(d * d for d in d_train) / sum(d * (actual_w[i] - g) for d, i, g in zip(d_train, train, g_train))
        for i, r in enumerate(rows):
            if r["season"] == s:
                loo_hat[i] = r["g"] / 2 + sum(a * b for a, b in zip(wt, X[i])) / rpw_s
                loo_eq[i] = r["g"] / 2 + sum(X[i]) / rpw_s
        print(f"  without {s}: " + ", ".join(f"{v:.2f}" for v in wt))
    if len(seasons) > 1:
        print(f"held-out wins, free weights:  r {corr(loo_hat, actual_w):.3f}, RMSE {rmse(loo_hat, actual_w):.1f}")
        print(f"held-out wins, equal weights: r {corr(loo_eq, actual_w):.3f}, RMSE {rmse(loo_eq, actual_w):.1f}")

    sd = {k: st.pstdev(r[k] for r in rows) for k in ("off", "def", "sp", "rp")}
    print("\nspread across clubs (SD, runs): " + ", ".join(f"{k} {v:.1f}" for k, v in sd.items()))
    hit = st.pvariance([r["off"] + r["def"] for r in rows])
    pit = st.pvariance([r["sp"] + r["rp"] for r in rows])
    print(f"share of team variance (hitters incl. defense vs pitchers): {hit/(hit+pit):.0%} / {pit/(hit+pit):.0%}")
    print(f"unrated PA share: mean {st.fmean(r['unratedPA'] for r in rows):.1%}, "
          f"starters' share of innings: {st.fmean(r['spIP']/r['ip'] for r in rows):.1%}")

    misses = sorted(rows, key=lambda r: abs(r["w"] - (r["g"] / 2 + (r["off"] + r["def"] + r["sp"] + r["rp"]) / rpw)),
                    reverse=True)[:8]
    print("\nbiggest misses (equal weights):")
    for r in misses:
        p = r["g"] / 2 + (r["off"] + r["def"] + r["sp"] + r["rp"]) / rpw
        print(f"  {r['season']} {r['team']:<24} projected {p:5.1f}, actual {r['w']}, "
              f"Pythag-from-actual {r['g']/2 + (r['rs']-r['ra'])/rpw:5.1f}")
    return {"rpw": rpw, "weights": full}


def wins_from(diff, rows, rpw):
    return [r["g"] / 2 + d / rpw for d, r in zip(diff, rows)]


def main():
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except AttributeError:
            pass
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--from", dest="start", type=int, default=2016)
    ap.add_argument("--through", type=int, default=2026)
    ap.add_argument("--cache", type=Path, required=True)
    ap.add_argument("--refit", action="store_true", help="only use cached seasons")
    args = ap.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    rows = []
    for season in range(args.start, args.through + 1):
        if season in SKIP:
            continue
        path = args.cache / f"teams_{season}.json"
        if not path.exists():
            if args.refit:
                continue
            sys.stderr.write(f"rating {season}...\n")
            path.write_text(json.dumps(gather(season)), encoding="utf-8")
        rows += parts(json.loads(path.read_text(encoding="utf-8")))
    report(rows)


if __name__ == "__main__":
    main()
