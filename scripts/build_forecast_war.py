"""Fit the position-player WAR projection (server/forecast_war.py) and backtest it.

Every hitter who batted in either of the two seasons before a target season
(2018 on, 2020 skipped; pitchers who batted are left out) is one example, and
what he did that season is the answer -- 0 PA and 0 WAR if he did not play.

  1. EACH PART, each target season held out in turn (weights fitted on the
     others): healthy-season PA (fitted only on seasons off the injured list),
     fielding and baserunning runs per 600 PA (hitters with 100+ PA, weighted
     by PA). The wRC+ beside them is held out the same way, with
     scripts/build_forecast.py's own examples and fit.
  2. WAR, added up from the held-out parts with last season's runs per win,
     scored on every season (injured ones too) and on healthy seasons, against
     a projection from past WAR (5 / 4 / 3, calibrated on the other seasons)
     and MLB.com's preseason WAR (`projected`, 2022 on).
  3. THE BAND: the middle 80% of the held-out misses, by projected PA.

Output:
    server/models/forecast_war.json    the weights and the band
    src/data/forecastWarReport.json    the backtest

    python scripts/build_forecast_war.py [--through 2026]
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "server"))
sys.dont_write_bytecode = True

import forecast  # noqa: E402
import forecast_war as fw  # noqa: E402
import mlb_api  # noqa: E402
from build_forecast import apply, examples as wrc_examples, fit_on as wrc_fit, wls  # noqa: E402

REPORT = ROOT / "src" / "data" / "forecastWarReport.json"
FIRST_TARGET = 2018
SKIP = {2020}
MIN_RATE_PA = 100
PA_BINS = (150, 350, 500, 9999)


def quantile(xs, q):
    xs = sorted(xs)
    i = q * (len(xs) - 1)
    lo = int(i)
    return xs[lo] + (xs[min(lo + 1, len(xs) - 1)] - xs[lo]) * (i - lo)


def coef(names, beta):
    return {"const": beta[0], **dict(zip(names, beta[1:]))}


def score(pairs):
    """pairs: (actual, projected)."""
    if not pairs:
        return None
    n = len(pairs)
    ys, ps = [y for y, _ in pairs], [p for _, p in pairs]
    my, mp = sum(ys) / n, sum(ps) / n
    r = sum((y - my) * (p - mp) for y, p in pairs) / math.sqrt(
        sum((y - my) ** 2 for y in ys) * sum((p - mp) ** 2 for p in ps))
    return {"n": n, "rmse": round(math.sqrt(sum((y - p) ** 2 for y, p in pairs) / n), 3),
            "mae": round(sum(abs(y - p) for y, p in pairs) / n, 3), "bias": round(my - mp, 3), "r": round(r, 3)}


def load(through):
    years = list(range(forecast.FIRST_SEASON, through + 1))
    print(f"loading {years[0]}-{through} ...", flush=True)
    bats = forecast.history(through)
    fw.LIGHT = True
    with ThreadPoolExecutor(max_workers=4) as pool:
        fields = {y: s for y, s in zip(years, pool.map(fw.season, years)) if s is not None}
        injured = dict(zip(years, pool.map(mlb_api.get_injured_list, years)))
        pitchers = dict(zip(years, pool.map(
            lambda y: {str(s["player"]["id"]) for s in mlb_api.get_season_stats_all("sabermetrics", y, "pitching")},
            years)))

        def published(y):
            try:
                return {str(s["player"]["id"]): s["stat"] for s in mlb_api.get_season_stats_all("projected", y)}
            except Exception:
                return {}
        mlb = dict(zip(years, pool.map(published, years)))
    missing = [y for y in years if y not in bats or y not in fields]
    if missing:
        sys.exit(f"seasons failed to load: {missing}")
    ids = sorted({p for s in bats.values() for p in s.rows})
    births = mlb_api.get_birth_dates(ids)
    return bats, fields, injured, pitchers, mlb, births


def is_pitcher(bats, pitchers, pid, target):
    pa = sum(fw._pa(bats, pid, target - k) for k in (1, 2))
    return any(pid in pitchers.get(target - k, ()) for k in (1, 2)) and pa < 100


def build_examples(bats, fields, injured, pitchers, mlb, births, through):
    # The wRC+ beside each example, from weights that never saw its season.
    wexs = wrc_examples(bats, births, through)
    targets = [t for t in range(FIRST_TARGET, through + 1) if t not in SKIP and t in bats]
    wbeta = {t: wrc_fit([e for e in wexs if e["target"] != t]) for t in targets}
    out = []
    for t in targets:
        pool = {p for y in (t - 1, t - 2) for p, r in bats[y].rows.items() if r.get("pa")}
        for pid in pool:
            if pid not in births or is_pitcher(bats, pitchers, pid, t):
                continue
            age = forecast.age_on(births[pid], t)
            got = forecast.features(bats, pid, t, age) if age is not None else None
            if got is None:
                continue
            wrc = apply(wbeta[t], got[0])
            row = bats[t].rows.get(pid) or {}
            part = bats[t].parts.get(pid) or {}
            past = [(bats[t - k].parts.get(pid) or {}).get("war") or 0.0 if t - k in bats else 0.0
                    for k in fw.LAGS]
            pub = (mlb.get(t) or {}).get(pid) or {}
            out.append({"pid": pid, "target": t, "age": age, "wrc": wrc,
                        "healthy": pid not in injured.get(t, set()),
                        "pa": row.get("pa") or 0.0, "war": part.get("war") or 0.0,
                        "fielding": part.get("fielding") or 0.0, "running": part.get("baseRunning") or 0.0,
                        "xPA": fw.pa_features(bats, pid, t, age, wrc, pid in injured.get(t - 1, set())),
                        "xFld": fw.fielding_features(bats, fields, pid, t, age),
                        "xRun": fw.running_features(bats, fields, pid, t),
                        "pos": fw.position_runs(bats, fields, pid, t),
                        "pastWar": (5 * past[0] + 4 * past[1] + 3 * past[2]) / 12,
                        "mlbWar": pub.get("war"), "mlbPA": pub.get("plateAppearances")})
    return out


def held_out(exs, use, x, y, w):
    """Fit on every other season and predict each one; then the final fit on all."""
    for t in sorted({e["target"] for e in exs}):
        train = [e for e in exs if e["target"] != t and use(e)]
        beta = wls([x(e) for e in train], [y(e) for e in train], [w(e) for e in train])
        for e in exs:
            if e["target"] == t:
                yield e, apply(beta, x(e))
    return


def fit_all(exs, use, x, y, w):
    train = [e for e in exs if use(e)]
    return wls([x(e) for e in train], [y(e) for e in train], [w(e) for e in train])


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--through", type=int, default=datetime.now().year)
    through = parser.parse_args().through
    bats, fields, injured, pitchers, mlb, births = load(through)
    exs = build_examples(bats, fields, injured, pitchers, mlb, births, through)
    targets = sorted({e["target"] for e in exs})
    print(f"{len(exs)} hitter-seasons, targets {targets}", flush=True)

    rated = lambda e: e["pa"] >= MIN_RATE_PA                     # noqa: E731
    specs = {
        "pa": (lambda e: e["healthy"], lambda e: e["xPA"], lambda e: e["pa"], lambda e: 1.0, fw.PA_FEATURES),
        "fielding": (rated, lambda e: e["xFld"], lambda e: e["fielding"] / e["pa"] * fw.RATE_PA,
                     lambda e: e["pa"], fw.FIELDING_FEATURES),
        "running": (rated, lambda e: e["xRun"], lambda e: e["running"] / e["pa"] * fw.RATE_PA,
                    lambda e: e["pa"], fw.RUNNING_FEATURES),
    }
    model = {}
    for key, (use, x, y, w, names) in specs.items():
        for e, p in held_out(exs, use, x, y, w):
            e[f"{key}Loo"] = p
        model[key] = coef(names, fit_all(exs, use, x, y, w))
    for e in exs:
        e["paLoo"] = min(max(e["paLoo"], 0.0), fw.MAX_PA)
        scale = bats[e["target"] - 1].war_scale()
        got = fw.parts(scale, e["wrc"], e["paLoo"], e["fieldingLoo"], e["runningLoo"], e["pos"])
        e["warLoo"] = got["war"]
    # Past WAR, calibrated on the other seasons, as the simple projection.
    for e, p in held_out(exs, lambda e: True, lambda e: [e["pastWar"]], lambda e: e["war"], lambda e: 1.0):
        e["simple"] = p

    lo_q, hi_q = 0.5 - fw.BAND / 2, 0.5 + fw.BAND / 2
    war_band, lower = [], 0
    for upper in PA_BINS:
        misses = [e["war"] - e["warLoo"] for e in exs if lower <= e["paLoo"] < upper]
        war_band.append({"maxPA": upper, "lo": round(quantile(misses, lo_q), 3),
                         "hi": round(quantile(misses, hi_q), 3), "n": len(misses)})
        lower = upper
    model.update({"warBand": war_band, "scale": bats[through].war_scale(), "fitted": date.today().isoformat(),
                  "targets": targets, "examples": len(exs)})

    def covered(subset):
        return round(sum(lo <= e["war"] <= hi for e in subset
                         for lo, hi in [fw.war_band(model, e["paLoo"], e["warLoo"])]) / len(subset), 3)

    def block(subset):
        return {"ours": score([(e["war"], e["warLoo"]) for e in subset]),
                "pastWar": score([(e["war"], e["simple"]) for e in subset])}

    healthy = [e for e in exs if e["healthy"]]
    regulars = [e for e in exs if e["xPA"][0] >= 400]
    common = [e for e in exs if e["mlbWar"] is not None]
    report = {
        "built": date.today().isoformat(), "through": through, "targets": targets,
        "weights": {k: {n: round(v, 4) for n, v in model[k].items()} for k in ("pa", "fielding", "running")},
        "parts": {
            "pa": {"healthy": score([(e["pa"], e["paLoo"]) for e in healthy]),
                   "every": score([(e["pa"], e["paLoo"]) for e in exs])},
            "fieldingPer600": score([(e["fielding"] / e["pa"] * fw.RATE_PA, e["fieldingLoo"]) for e in exs if rated(e)]),
            "runningPer600": score([(e["running"] / e["pa"] * fw.RATE_PA, e["runningLoo"]) for e in exs if rated(e)]),
        },
        "war": {"every": block(exs), "healthy": block(healthy), "regulars": block(regulars),
                "bySeason": {str(t): block([e for e in exs if e["target"] == t]) for t in targets}},
        "vsMlb": {
            "all": {"ours": score([(e["war"], e["warLoo"]) for e in common]),
                    "mlb": score([(e["war"], e["mlbWar"]) for e in common]),
                    "average": score([(e["war"], (e["warLoo"] + e["mlbWar"]) / 2) for e in common])},
            "bySeason": {str(t): {"ours": score([(e["war"], e["warLoo"]) for e in common if e["target"] == t]),
                                  "mlb": score([(e["war"], e["mlbWar"]) for e in common if e["target"] == t])}
                         for t in sorted({e["target"] for e in common})},
            "pa": {"ours": score([(e["pa"], e["paLoo"]) for e in common if e["mlbPA"] is not None]),
                   "mlb": score([(e["pa"], e["mlbPA"]) for e in common if e["mlbPA"] is not None])},
        },
        "band": {"level": fw.BAND, "bins": war_band, "coverage": covered(exs),
                 "coverageByPA": {f"{lo}-{hi}": covered([e for e in exs if lo <= e["paLoo"] < hi])
                                  for lo, hi in zip((0, *PA_BINS[:-1]), PA_BINS)},
                 "coverageHealthy": covered(healthy)},
    }
    fw.MODEL_PATH.write_text(json.dumps(model, indent=2) + "\n", encoding="utf-8")
    REPORT.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    print("\nweights:", json.dumps(report["weights"], indent=1))
    print("\nparts:", json.dumps(report["parts"], indent=1))
    for key in ("every", "healthy", "regulars"):
        print(f"\nWAR, {key}:", json.dumps(report["war"][key]))
    print("\nby season:")
    for t, b in report["war"]["bySeason"].items():
        print(f"  {t}  ours {b['ours']['rmse']:.3f}  past WAR {b['pastWar']['rmse']:.3f}")
    print("\nvs MLB.com:", json.dumps(report["vsMlb"]["all"]))
    for t, b in report["vsMlb"]["bySeason"].items():
        print(f"  {t}  ours {b['ours']['rmse']:.3f}  MLB.com {b['mlb']['rmse']:.3f}  (n {b['ours']['n']})")
    print("PA vs MLB.com:", json.dumps(report["vsMlb"]["pa"]))
    print("\nband:", json.dumps(report["band"]))
    print(f"\nwrote {fw.MODEL_PATH.relative_to(ROOT)} and {REPORT.relative_to(ROOT)}")


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except AttributeError:
            pass
    main()
