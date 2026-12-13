"""Fit the wRC+ projection, backtest it, and score it against published projections.

Builds every hitter-season since 2015 with server/forecast.py's own loaders and
features, then:

  1. BACKTEST. Each season from 2018 on (2020 skipped: 60 games) is projected
     twice -- with the weights fitted on every other season (leave-one-out),
     and with the weights fitted only on seasons before it (past-only, the
     strict version: nothing it could not have known that March). Scored on
     hitters with MIN_TARGET_PA or more, weighted by PA.
  2. FIT the final weights on all of those seasons, and the band: the squared
     misses against 1/PA (the season's luck). Coverage is checked overall and
     by career length.
  3. COMPARE with the preseason projections MLB's stats API publishes
     (`projected`, 2022 on, system not named; `projected_Zips`, 2026 only) and
     a simple three-season projection on actual wRC+, all on the same hitters.

Output:
    server/models/forecast_hitting.json   the weights and the band
    src/data/forecastReport.json          the backtest and the comparison

    python scripts/build_forecast.py [--through 2026]

The first run fetches 12 seasons of two Savant boards and MLB's wRC+ (a few
minutes); a rebuild after a new season is all the model needs.
"""

from __future__ import annotations

import argparse
import json
import math
import random
import sys
from datetime import date, datetime
from pathlib import Path
from statistics import NormalDist

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "server"))
sys.dont_write_bytecode = True

import forecast  # noqa: E402
import mlb_api  # noqa: E402

REPORT = ROOT / "src" / "data" / "forecastReport.json"
MIN_TARGET_PA = 100
FIRST_TARGET = forecast.FIRST_SEASON + 3      # three seasons behind it
SKIP = {2020}


# --- small linear algebra ----------------------------------------------------------

def wls(rows: list[list[float]], ys: list[float], ws: list[float]) -> list[float]:
    """Weighted least squares with an intercept, by the normal equations."""
    xs = [[1.0, *r] for r in rows]
    k = len(xs[0])
    a = [[sum(w * x[i] * x[j] for x, w in zip(xs, ws)) for j in range(k)] for i in range(k)]
    b = [sum(w * x[i] * y for x, y, w in zip(xs, ys, ws)) for i in range(k)]
    for c in range(k):                       # Gaussian elimination, partial pivoting
        p = max(range(c, k), key=lambda r: abs(a[r][c]))
        a[c], a[p], b[c], b[p] = a[p], a[c], b[p], b[c]
        for r in range(c + 1, k):
            f = a[r][c] / a[c][c]
            a[r] = [x - f * y for x, y in zip(a[r], a[c])]
            b[r] -= f * b[c]
    beta = [0.0] * k
    for r in range(k - 1, -1, -1):
        beta[r] = (b[r] - sum(a[r][j] * beta[j] for j in range(r + 1, k))) / a[r][r]
    return beta


def apply(beta, row):
    return beta[0] + sum(b * v for b, v in zip(beta[1:], row))


def rmse(pairs):
    """pairs: (actual, projected, weight)."""
    sw = sum(w for *_, w in pairs)
    return math.sqrt(sum(w * (y - p) ** 2 for y, p, w in pairs) / sw)


def bias(pairs):
    sw = sum(w for *_, w in pairs)
    return sum(w * (y - p) for y, p, w in pairs) / sw


def corr(pairs):
    ys, ps = [y for y, _, _ in pairs], [p for _, p, _ in pairs]
    my, mp = sum(ys) / len(ys), sum(ps) / len(ps)
    sy = math.sqrt(sum((y - my) ** 2 for y in ys))
    sp = math.sqrt(sum((p - mp) ** 2 for p in ps))
    return sum((y - my) * (p - mp) for y, p in zip(ys, ps)) / (sy * sp)


# --- examples -------------------------------------------------------------------------

def marcel(seasons, pid, target, age):
    """The simple projection: the last three seasons of actual wRC+, weighted
    1 / .8 / .6 by PA with 400 PA of average blended in, times Marcel's age
    factor. A baseline, calibrated like the rest."""
    num, den = 0.0, 0.0
    for k, w in zip(forecast.LAGS, (1.0, 0.8, 0.6)):
        s = seasons.get(target - k)
        row = s.rows.get(pid) if s else None
        if row and row.get("pa") and s.wrc.get(pid) is not None:
            num += w * row["pa"] * s.wrc[pid]
            den += w * row["pa"]
    if not den:
        return None
    rate = (num + 400 * 100) / (den + 400)
    return rate * (1 + (0.006 * (29 - age) if age < 29 else 0.003 * (29 - age)))


def examples(seasons, births, through):
    out = []
    for target in range(FIRST_TARGET, through + 1):
        if target in SKIP or target not in seasons:
            continue
        s = seasons[target]
        for pid, row in s.rows.items():
            pa, actual = row.get("pa") or 0, s.wrc.get(pid)
            if pa < MIN_TARGET_PA or actual is None or pid not in births:
                continue
            age = forecast.age_on(births[pid], target)
            got = forecast.features(seasons, pid, target, age) if age is not None else None
            if got is None:
                continue
            out.append({"pid": pid, "target": target, "age": age, "pa": pa, "y": actual,
                        "x": got[0], "careerPA": got[1], "marcel": marcel(seasons, pid, target, age)})
    return out


def fit_on(exs):
    return wls([e["x"] for e in exs], [e["y"] for e in exs], [e["pa"] for e in exs])


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--through", type=int, default=datetime.now().year)
    args = parser.parse_args()
    through = args.through

    print(f"loading {forecast.FIRST_SEASON}-{through} ...", flush=True)
    seasons = forecast.history(through)
    missing = [y for y in range(forecast.FIRST_SEASON, through + 1) if y not in seasons]
    if missing:
        sys.exit(f"seasons failed to load: {missing}")
    ids = sorted({p for y, s in seasons.items() if y >= FIRST_TARGET for p, r in s.rows.items()
                  if (r.get("pa") or 0) >= MIN_TARGET_PA})
    births = mlb_api.get_birth_dates(ids)
    exs = examples(seasons, births, through)
    targets = sorted({e["target"] for e in exs})
    print(f"{len(exs)} hitter-seasons, targets {targets}", flush=True)

    # 1. Backtest: leave-one-season-out and past-only.
    for t in targets:
        held = [e for e in exs if e["target"] == t]
        beta = fit_on([e for e in exs if e["target"] != t])
        past = [e for e in exs if e["target"] < t]
        beta_past = fit_on(past) if len(past) >= 200 else None
        m_beta = wls([[e["marcel"]] for e in exs if e["target"] != t],
                     [e["y"] for e in exs if e["target"] != t], [e["pa"] for e in exs if e["target"] != t])
        for e in held:
            e["loo"] = apply(beta, e["x"])
            e["past"] = apply(beta_past, e["x"]) if beta_past else None
            e["simple"] = apply(m_beta, [e["marcel"]])

    # 2. Final weights, and the band from the leave-one-out misses.
    beta = fit_on(exs)
    resid = [(e["y"] - e["loo"]) ** 2 for e in exs]
    band = wls([[1 / e["pa"]] for e in exs], resid, [1.0] * len(exs))
    model = {"coef": {"const": beta[0], **dict(zip(forecast.FEATURES, beta[1:]))},
             "band": {"c0": band[0], "c1": band[1]},
             "fitted": date.today().isoformat(), "targets": targets, "examples": len(exs)}
    z = NormalDist().inv_cdf(0.5 + forecast.BAND / 2)
    def covered(subset):
        return sum(abs(e["y"] - e["loo"]) <= z * forecast.band_sd(model, e["pa"]) for e in subset) / len(subset)
    coverage = covered(exs)
    by_career = {f"{lo}-{hi}": round(covered([e for e in exs if lo <= e["careerPA"] < hi]), 3)
                 for lo, hi in ((0, 500), (500, 1500), (1500, 3000), (3000, 99999))}

    # 3. Published projections, on the same hitters.
    published = {}
    for t in targets:
        for kind in ("projected", "projected_Zips"):
            try:
                splits = mlb_api.get_season_stats_all(kind, t)
            except Exception:
                splits = []
            vals = {str(s["player"]["id"]): s["stat"].get("wRcPlus") for s in splits}
            if any(v is not None for v in vals.values()):
                published[(kind, t)] = vals
    for e in exs:
        e["mlb"] = (published.get(("projected", e["target"])) or {}).get(e["pid"])
        e["zips"] = (published.get(("projected_Zips", e["target"])) or {}).get(e["pid"])

    def score(key, subset):
        pairs = [(e["y"], e[key], e["pa"]) for e in subset if e.get(key) is not None]
        return {"n": len(pairs), "rmse": round(rmse(pairs), 2), "bias": round(bias(pairs), 2),
                "r": round(corr(pairs), 3)} if pairs else None

    backtest = {str(t): {k: score(k, [e for e in exs if e["target"] == t]) for k in ("past", "loo", "simple")}
                for t in targets}
    backtest["all"] = {k: score(k, exs) for k in ("past", "loo", "simple")}

    # MLB.com's projections run high by a few points every season; the fair
    # comparison also scores them with that offset removed, measured on the
    # OTHER seasons only.
    common = [e for e in exs if e["mlb"] is not None and e["past"] is not None]
    mlb_years = sorted({e["target"] for e in common})
    for t in mlb_years:
        other = [(e["y"], e["mlb"], e["pa"]) for e in common if e["target"] != t]
        shift = bias(other) if other else 0.0
        for e in common:
            if e["target"] == t:
                e["mlbFixed"] = e["mlb"] + shift
                e["blend"] = 0.5 * e["mlbFixed"] + 0.5 * e["past"]
    keys = ("past", "mlb", "mlbFixed", "zips", "simple", "blend")
    comparison = {str(t): {k: score(k, [e for e in common if e["target"] == t]) for k in keys} for t in mlb_years}
    comparison["all"] = {k: score(k, common) for k in keys}
    # How sure is the gap? Resample hitters.
    rng = random.Random(0)
    def mse_gap(sample, a, b):
        sw = sum(e["pa"] for e in sample)
        return sum(e["pa"] * ((e["y"] - e[a]) ** 2 - (e["y"] - e[b]) ** 2) for e in sample) / sw
    gaps = {}
    for other in ("mlb", "mlbFixed"):
        draws = sorted(mse_gap([rng.choice(common) for _ in common], "past", other) for _ in range(1000))
        gaps[other] = {"mse": round(mse_gap(common, "past", other), 1),
                       "ci95": [round(draws[25], 1), round(draws[974], 1)]}

    report = {
        "built": date.today().isoformat(), "through": through, "minPA": MIN_TARGET_PA,
        "model": {k: round(v, 4) for k, v in model["coef"].items()},
        "band": {"level": forecast.BAND, "pa": forecast.BAND_PA, "coverage": round(coverage, 3),
                 "coverageByCareerPA": by_career},
        "backtest": backtest, "comparison": comparison, "mseGapOursMinus": gaps,
        "systems": {"past": "Barrels (bat only)", "mlb": "MLB.com projection",
                    "mlbFixed": "MLB.com, offset removed", "zips": "ZiPS",
                    "simple": "Three-season wRC+ (Marcel-style)", "blend": "Average of Barrels and MLB.com"},
    }
    forecast.MODEL_PATH.write_text(json.dumps(model, indent=2) + "\n", encoding="utf-8")
    REPORT.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    print("\nweights:", {k: round(v, 3) for k, v in model["coef"].items()})
    print("band:", {k: round(v, 1) for k, v in model["band"].items()}, f"coverage {coverage:.1%} (aim {forecast.BAND:.0%})", by_career)
    print(f"\n{'season':8}{'past-only':>10}{'leave-out':>10}{'simple':>8}")
    for t in targets:
        b = backtest[str(t)]
        print(f"{t:<8}{b['past']['rmse'] if b['past'] else float('nan'):10.2f}{b['loo']['rmse']:10.2f}{b['simple']['rmse']:8.2f}")
    print(f"\n{'season':8}" + "".join(f"{k:>10}" for k in keys))
    for t in [*map(str, mlb_years), "all"]:
        row = comparison[t]
        print(f"{t:<8}" + "".join(f"{row[k]['rmse']:10.2f}" if row[k] else f"{'-':>10}" for k in keys))
    print("\nMSE gap, ours minus (negative = ours better):", gaps)
    print(f"\nwrote {forecast.MODEL_PATH.relative_to(ROOT)} and {REPORT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
