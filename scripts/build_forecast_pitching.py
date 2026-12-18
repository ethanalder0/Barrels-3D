"""Fit the pitcher projection -- FIP-, innings, WAR -- backtest it, and score it
against published projections.

Builds every pitcher-season since 2015 with server/forecast_pitching.py's own
loaders and features, then:

  1. WAR SCALE. On actual seasons: WAR = innings / 9 x (base + starter share +
     FIP-), with the relief share of the innings counted (1 + gmLI) / 2, so
     projected FIP-, innings and leverage turn into WAR on MLB's (FanGraphs')
     scale. The same fit without leverage is kept, to show what it adds.
  2. BACKTEST. Each season from 2018 on (2020 skipped: 60 games) is projected
     with weights fitted on every other season (leave-one-out) and on seasons
     before it only (past-only, the strict version). Innings are fitted from
     2018 on only, the first season with three seasons of innings behind it.
       FIP-:    pitchers with MIN_TARGET_BF or more, weighted by batters faced.
       Innings: a HEALTHY season -- fitted only on seasons the pitcher spent
                off the injured list (MLB's transactions, March to October).
                Everyone who pitched in either of the two seasons before is in
                the pool, and one who did not pitch counts as 0, so releases
                and demotions stay in. Scored on healthy seasons and on all. 2021 is
                skipped here too: its innings came after a 60-game season.
       Leverage: next season's gmLI in relief, on seasons with 10+ relief
                games, weighted by them, from his projected FIP- (held out
                like the rest).
       WAR:     the innings pool, from projected FIP-, innings and leverage;
                its band comes from every season, injured ones included.
                Scored for relievers and starters apart as well, beside WAR
                without leverage.
     A simple projection is scored beside each: past FIP- weighted by batters
     faced, and past WAR, both calibrated like the rest.
  3. FIT the final weights on every season, the FIP- band (squared misses
     against 1 / batters faced) and the WAR band (the middle 80% of misses,
     by projected innings).
  4. COMPARE with the preseason projections MLB's stats API publishes
     (`projected`, 2022 on; `projected_Zips`, 2026 only), on the same pitchers.
     Their FIP becomes FIP- with the pitcher's own actual FIP- / FIP ratio,
     which carries his league and park that season.

Output:
    server/models/forecast_pitching.json     the weights and the bands
    src/data/forecastPitchingReport.json     the backtest and the comparison

    python scripts/build_forecast_pitching.py [--through 2026]
"""

from __future__ import annotations

import argparse
import json
import random
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from pathlib import Path
from statistics import NormalDist

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "server"))
sys.dont_write_bytecode = True

import forecast_pitching as fp  # noqa: E402
import mlb_api  # noqa: E402
from build_forecast import apply, bias, corr, rmse, wls  # noqa: E402

REPORT = ROOT / "src" / "data" / "forecastPitchingReport.json"
MIN_TARGET_BF = 100
MIN_RELIEF_GAMES = 10                  # a season counts toward the leverage fit with this many
RELIEVER = 0.2                         # starter share below this is a reliever, for scoring
FIRST_FIT = fp.FIRST_SEASON + 1        # a target needs one season behind it to fit on
FIRST_SCORED = fp.FIRST_SEASON + 3     # ... and three to be scored
SKIP_RATE = {2020}
SKIP_INNINGS = {2020, 2021}
WAR_BINS = (40, 80, 130, 99999)        # projected innings, for the WAR band


def lsq(xs, ys, ws):
    """Least squares with no intercept (wls adds one; a column of ones undoes it)."""
    beta = wls([x[1:] for x in xs], ys, ws) if all(x[0] == 1 for x in xs) else None
    if beta is not None:
        return beta
    # Gauss on the normal equations, as in wls but without the added column.
    k = len(xs[0])
    a = [[sum(w * x[i] * x[j] for x, w in zip(xs, ws)) for j in range(k)] for i in range(k)]
    b = [sum(w * x[i] * y for x, y, w in zip(xs, ys, ws)) for i in range(k)]
    for c in range(k):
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


def quantile(xs, q):
    xs = sorted(xs)
    i = q * (len(xs) - 1)
    lo = int(i)
    return xs[lo] + (xs[min(lo + 1, len(xs) - 1)] - xs[lo]) * (i - lo)


def coef(names, beta):
    return {"const": beta[0], **dict(zip(names, beta[1:]))}


# --- examples ----------------------------------------------------------------------

def simple_fip(seasons, pid, target):
    """Past FIP-: the last three seasons' distance from 100, weighted 1 / .5 / .25
    by batters faced, with 300 batters of average blended in."""
    num = den = 0.0
    for k, w in zip(fp.LAGS, fp.LAG_WEIGHTS):
        row = (seasons.get(target - k) or fp.SeasonArms(0, {})).rows.get(pid) or {}
        if row.get("fipMinus") is not None and row.get("bf"):
            num += w * row["bf"] * (row["fipMinus"] - 100)
            den += w * row["bf"]
    return num / (den + 300)


def past_war(seasons, pid, target):
    return [((seasons.get(target - k) or fp.SeasonArms(0, {})).rows.get(pid) or {}).get("war") or 0.0
            for k in fp.LAGS]


def build_examples(seasons, births, through):
    rate, inn = [], []
    for target in range(FIRST_FIT, through + 1):
        if target not in seasons:
            continue
        s, lags = seasons[target], {y: seasons[y] for y in range(target - 3, target) if y in seasons}
        pids = set(s.rows) | {p for y in (target - 1, target - 2) if y in seasons for p in seasons[y].rows}
        for pid in pids:
            if pid not in births:
                continue
            age = fp.age_on(births[pid], target)
            if age is None:
                continue
            row = s.rows.get(pid) or {}
            got = fp.rate_features(lags, pid, target, age)
            if (target not in SKIP_RATE and got and (row.get("bf") or 0) >= MIN_TARGET_BF
                    and row.get("fipMinus") is not None):
                rate.append({"pid": pid, "target": target, "x": got[0], "y": row["fipMinus"],
                             "bf": row["bf"], "fip": row.get("fip"), "simple": simple_fip(lags, pid, target)})
            ix = fp.innings_features(lags, pid, target, age)
            if target >= FIRST_SCORED and target not in SKIP_INNINGS and ix and got:
                inn.append({"pid": pid, "target": target, "x": ix, "rx": got[0],
                            "y": row.get("ip") or 0.0, "war": row.get("war") or 0.0,
                            "pastWar": past_war(lags, pid, target), "lags": lags,
                            "relief": (row.get("g") or 0) - (row.get("gs") or 0), "gmli": row.get("gmli")})
    return rate, inn


def fit_war(seasons, leverage=True):
    """WAR = ip / 9 x (base + starter x share + fipMinus x (FIP- - 100)) x
    (share + (1 - share) x (1 + gmLI) / 2), on actual seasons."""
    xs, ys = [], []
    for year, s in seasons.items():
        if year in SKIP_RATE:
            continue
        for row in s.rows.values():
            ip, war, fm, g = row.get("ip"), row.get("war"), row.get("fipMinus"), row.get("g")
            if not ip or ip < 10 or war is None or fm is None or not g:
                continue
            share = (row.get("gs") or 0) / g
            lev = share + (1 - share) * (1 + (row.get("gmli") or 1.0)) / 2 if leverage else 1.0
            xs.append([ip / 9 * lev, ip / 9 * share * lev, ip / 9 * (fm - 100) * lev])
            ys.append(war)
    beta = lsq(xs, ys, [1.0] * len(xs))
    pairs = [(y, sum(b * v for b, v in zip(beta, x)), 1.0) for x, y in zip(xs, ys)]
    return {"base": beta[0], "starter": beta[1], "fipMinus": beta[2]}, corr(pairs), rmse(pairs)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--through", type=int, default=datetime.now().year)
    through = parser.parse_args().through

    fp.LIGHT = True
    years = list(range(fp.FIRST_SEASON, through + 1))
    print(f"loading {years[0]}-{through} ...", flush=True)
    with ThreadPoolExecutor(max_workers=4) as pool:
        seasons = {y: s for y, s in zip(years, pool.map(fp.season, years)) if s is not None}
    missing = [y for y in years if y not in seasons]
    if missing:
        sys.exit(f"seasons failed to load: {missing}")
    # MLB's FIP itself, for turning published FIP into FIP-.
    for y, s in seasons.items():
        for split in mlb_api.get_season_stats_all("sabermetrics", y, "pitching"):
            row = s.rows.get(str(split["player"]["id"]))
            if row is not None:
                row["fip"] = fp._num((split.get("stat") or {}).get("fip"))
    ids = sorted({p for s in seasons.values() for p, r in s.rows.items() if r.get("ip")})
    births = mlb_api.get_birth_dates(ids)
    rate, inn = build_examples(seasons, births, through)
    with ThreadPoolExecutor(max_workers=4) as pool:
        injured = dict(zip(years, pool.map(mlb_api.get_injured_list, years)))
    for e in inn:
        e["healthy"] = e["pid"] not in injured[e["target"]]
    print("injured list:", {y: len(v) for y, v in injured.items()},
          f"healthy share {sum(e['healthy'] for e in inn) / len(inn):.2f}", flush=True)
    print(f"{len(rate)} FIP- examples, {len(inn)} innings examples", flush=True)

    war_model, war_r, war_rmse = fit_war(seasons)
    model_stub = {"war": war_model}
    flat_stub = {"war": fit_war(seasons, leverage=False)[0]}

    # 1. Backtest.
    def fit_rate(exs):
        return wls([e["x"] for e in exs], [e["y"] for e in exs], [e["bf"] for e in exs])

    def fit_inn(exs):
        exs = [e for e in exs if e["healthy"]]
        return wls([e["x"] for e in exs], [e["y"] for e in exs], [1.0] * len(exs))

    targets = sorted({e["target"] for e in rate} | {e["target"] for e in inn})
    for t in targets:
        for exs, fit, extra in ((rate, fit_rate, "simple"), (inn, fit_inn, None)):
            held = [e for e in exs if e["target"] == t]
            if not held:
                continue
            other = [e for e in exs if e["target"] != t]
            past = [e for e in exs if e["target"] < t]
            beta, beta_past = fit(other), (fit(past) if len(past) >= 300 else None)
            for e in held:
                e["loo"] = apply(beta, e["x"])
                e["past"] = apply(beta_past, e["x"]) if beta_past else None
            if extra:
                sb = wls([[e[extra]] for e in other], [e["y"] for e in other], [e["bf"] for e in other])
                for e in held:
                    e["simpleProj"] = apply(sb, [e[extra]])
    # WAR, from projected FIP- and innings, past-only and leave-one-out.
    rate_betas = {}
    for t in targets:
        rate_betas[t] = (fit_rate([e for e in rate if e["target"] != t]),
                         fit_rate([e for e in rate if e["target"] < t]) if sum(e["target"] < t for e in rate) >= 300 else None)
    # Leverage: inputs from the held-out FIP-, fitted on relief seasons.
    for e in inn:
        e["fipLoo"] = apply(rate_betas[e["target"]][0], e["rx"])
        e["levX"] = fp.leverage_features(e["lags"], e["pid"], e["target"], e["fipLoo"])
    lev_fit = [e for e in inn if e["relief"] >= MIN_RELIEF_GAMES and e["gmli"] is not None]

    def fit_lev(exs):
        return wls([e["levX"] for e in exs], [e["gmli"] - 1 for e in exs], [e["relief"] for e in exs])

    def lev_from(beta, e):
        return min(max(1 + apply(beta, e["levX"]), fp.LEVERAGE_RANGE[0]), fp.LEVERAGE_RANGE[1]) if beta else 1.0
    for t in sorted({e["target"] for e in inn}):
        held = [e for e in inn if e["target"] == t]
        other = [e for e in inn if e["target"] != t]
        lev_betas = {"loo": fit_lev([e for e in lev_fit if e["target"] != t]),
                     "past": fit_lev(past) if len(past := [e for e in lev_fit if e["target"] < t]) >= 200 else None}
        wb = wls([e["pastWar"] for e in other], [e["war"] for e in other], [1.0] * len(other))
        for e in held:
            starter = e["rx"][-1]
            e["levLoo"] = lev_from(lev_betas["loo"], e)
            for key, beta in (("loo", rate_betas[t][0]), ("past", rate_betas[t][1])):
                ip = e[key]
                if beta is None or ip is None:
                    e[f"war_{key}"] = None
                    continue
                fip_minus = apply(beta, e["rx"])
                e[f"war_{key}"] = fp.war_of(model_stub, max(ip, 0.0), fip_minus, starter, lev_from(lev_betas[key], e))
                e[f"ipc_{key}"] = max(ip, 0.0)
                if key == "loo":
                    e["war_flat"] = fp.war_of(flat_stub, max(ip, 0.0), fip_minus, starter)
            e["war_simple"] = apply(wb, e["pastWar"])
    lev_beta = fit_lev(lev_fit)
    lev_pairs = [(e["gmli"], e["levLoo"], e["relief"]) for e in lev_fit]

    scored_rate = [e for e in rate if e["target"] >= FIRST_SCORED]
    scored_inn = [e for e in inn if e["target"] >= FIRST_SCORED]
    healthy_inn = [e for e in scored_inn if e["healthy"]]

    def score(subset, key, y="y", w=None):
        pairs = [(e[y], e[key], e[w] if w else 1.0) for e in subset if e.get(key) is not None]
        return {"n": len(pairs), "rmse": round(rmse(pairs), 2), "bias": round(bias(pairs), 2),
                "r": round(corr(pairs), 3)} if pairs else None

    # 2. Final weights and bands.
    rate_beta, inn_beta = fit_rate(rate), fit_inn(inn)
    # Weighted by batters faced: unweighted, the many short relief seasons set
    # the band and a full-time starter's comes out too narrow (71% at 700+).
    band = wls([[1 / e["bf"]] for e in rate], [(e["y"] - e["loo"]) ** 2 for e in rate], [e["bf"] for e in rate])
    bf_per_ip = (sum(r.get("bf") or 0 for s in seasons.values() for r in s.rows.values())
                 / sum(r.get("ip") or 0 for s in seasons.values() for r in s.rows.values()))
    lo_q, hi_q = 0.5 - fp.BAND / 2, 0.5 + fp.BAND / 2
    war_band, lower = [], 0
    for upper in WAR_BINS:
        misses = [e["war"] - e["war_loo"] for e in inn
                  if e.get("war_loo") is not None and lower <= e["ipc_loo"] < upper]
        war_band.append({"maxIP": upper, "lo": round(quantile(misses, lo_q), 3),
                         "hi": round(quantile(misses, hi_q), 3), "n": len(misses)})
        lower = upper
    model = {"rate": coef(fp.RATE_FEATURES, rate_beta), "innings": coef(fp.INNINGS_FEATURES, inn_beta),
             "leverage": coef(fp.LEVERAGE_FEATURES, lev_beta),
             "war": war_model, "band": {"c0": band[0], "c1": band[1]}, "bfPerIP": round(bf_per_ip, 3),
             "warBand": war_band, "fitted": date.today().isoformat(),
             "targets": sorted({e["target"] for e in rate}), "examples": {"rate": len(rate), "innings": len(inn)}}
    z = NormalDist().inv_cdf(hi_q)
    def fip_covered(subset):
        return sum(abs(e["y"] - e["loo"]) <= z * fp.fip_sd(model, e["bf"]) for e in subset) / len(subset)
    fip_cover = fip_covered(rate)
    fip_cover_by_bf = {f"{lo}-{hi}": round(fip_covered([e for e in rate if lo <= e["bf"] < hi]), 3)
                       for lo, hi in ((100, 200), (200, 350), (350, 550), (550, 700), (700, 9999))}
    war_in = [e for e in inn if e.get("war_loo") is not None]
    war_cover = sum(lo <= e["war"] <= hi for e in war_in
                    for lo, hi in [fp.war_band(model, e["ipc_loo"], e["war_loo"])]) / len(war_in)

    # 3. Published projections.
    published = {}
    for t in targets:
        for kind in ("projected", "projected_Zips"):
            try:
                splits = mlb_api.get_season_stats_all(kind, t, "pitching")
            except Exception:
                splits = []
            vals = {str(s["player"]["id"]): s["stat"] for s in splits}
            if any(v.get("fip") is not None for v in vals.values()):
                published[(kind, t)] = vals
    for e in rate:
        for kind, key in (("projected", "mlb"), ("projected_Zips", "zips")):
            st = (published.get((kind, e["target"])) or {}).get(e["pid"]) or {}
            pub = fp._num(st.get("fip"))
            e[key] = pub * e["y"] / e["fip"] if pub is not None and e.get("fip") and e["fip"] > 0.3 else None
    for e in inn:
        for kind, key in (("projected", "mlb"), ("projected_Zips", "zips")):
            st = (published.get((kind, e["target"])) or {}).get(e["pid"])
            e[f"{key}_ip"] = fp.innings(st.get("inningsPitched")) if st else None
            e[f"{key}_war"] = fp._num(st.get("war")) if st else None

    common = [e for e in rate if e["mlb"] is not None and e["past"] is not None]
    for t in sorted({e["target"] for e in common}):
        other = [(e["y"], e["mlb"], e["bf"]) for e in common if e["target"] != t]
        shift = bias(other) if other else 0.0
        for e in common:
            if e["target"] == t:
                e["mlbFixed"] = e["mlb"] + shift
    common_inn = [e for e in inn if e["mlb_war"] is not None and e["mlb_ip"] is not None
                  and e.get("war_past") is not None]
    zips_rate = [e for e in rate if e["zips"] is not None and e["past"] is not None]
    zips_inn = [e for e in inn if e["zips_war"] is not None and e["zips_ip"] is not None
                and e.get("war_past") is not None]

    rng = random.Random(0)

    def gap(sample, y, a, b, w=None):
        sw = sum(e[w] if w else 1.0 for e in sample)
        return sum((e[w] if w else 1.0) * ((e[y] - e[a]) ** 2 - (e[y] - e[b]) ** 2) for e in sample) / sw

    def gap_ci(sample, y, a, b, w=None):
        draws = sorted(gap([rng.choice(sample) for _ in sample], y, a, b, w) for _ in range(1000))
        return {"mse": round(gap(sample, y, a, b, w), 2), "ci95": [round(draws[25], 2), round(draws[974], 2)]}

    by_year = lambda subset: sorted({e["target"] for e in subset})

    # Relievers and starters apart: what leverage changes, and for whom.
    def roles(key, pool):
        out = {}
        for name, keep in (("relievers", lambda e: e["rx"][-1] < RELIEVER), ("starters", lambda e: e["rx"][-1] >= 0.8)):
            sub = [e for e in pool if keep(e) and e.get(key) is not None]
            seasons_ = by_year(sub)
            top = []
            for t in seasons_:
                ranked = sorted((e for e in sub if e["target"] == t), key=lambda e: -e[key])[:30]
                top += ranked
            line = 1.5 if name == "relievers" else 3.0
            out[name] = {**score(sub, key, y="war"),
                         "top30Bias": round(sum(e["war"] - e[key] for e in top) / len(top), 3),
                         "slope": round(corr([(e["war"], e[key], 1.0) for e in sub])
                                        * (sum((e["war"] - sum(x["war"] for x in sub) / len(sub)) ** 2 for e in sub)
                                           / sum((e[key] - sum(x[key] for x in sub) / len(sub)) ** 2 for e in sub)) ** 0.5, 3),
                         "line": line,
                         "projectedOverLine": round(sum(e[key] >= line for e in sub) / len(seasons_), 1),
                         "actualOverLine": round(sum(e["war"] >= line for e in sub) / len(seasons_), 1)}
        return out
    by_role = {"every": {"withLeverage": roles("war_loo", scored_inn), "withoutLeverage": roles("war_flat", scored_inn)},
               "healthy": {"withLeverage": roles("war_loo", healthy_inn),
                           "withoutLeverage": roles("war_flat", healthy_inn)}}
    report = {
        "built": date.today().isoformat(), "through": through, "minBF": MIN_TARGET_BF,
        "model": {"rate": {k: round(v, 4) for k, v in model["rate"].items()},
                  "innings": {k: round(v, 4) for k, v in model["innings"].items()},
                  "war": {k: round(v, 4) for k, v in war_model.items()},
                  "warFit": {"r": round(war_r, 3), "rmse": round(war_rmse, 2)}},
        "leverage": {"weights": {k: round(v, 4) for k, v in model["leverage"].items()},
                     "heldOut": {"n": len(lev_pairs), "r": round(corr(lev_pairs), 3),
                                 "rmse": round(rmse(lev_pairs), 3)},
                     "warFitWithout": {k: round(v, 4) for k, v in flat_stub["war"].items()}},
        "warByRole": by_role,
        "bands": {"level": fp.BAND, "fipCoverage": round(fip_cover, 3), "fipCoverageByBF": fip_cover_by_bf, "warCoverage": round(war_cover, 3),
                  "war": war_band},
        "backtest": {
            "fipMinus": {**{str(t): {k: score([e for e in scored_rate if e["target"] == t], k, w="bf")
                                     for k in ("past", "loo", "simpleProj")} for t in by_year(scored_rate)},
                         "all": {k: score(scored_rate, k, w="bf") for k in ("past", "loo", "simpleProj")}},
            "innings": {**{str(t): {k: score([e for e in scored_inn if e["target"] == t], k)
                                    for k in ("past", "loo")} for t in by_year(scored_inn)},
                        "all": {k: score(scored_inn, k) for k in ("past", "loo")},
                        "healthy": {k: score(healthy_inn, k) for k in ("past", "loo")}},
            "war": {**{str(t): {k: score([e for e in scored_inn if e["target"] == t], k, y="war")
                                for k in ("war_past", "war_loo", "war_simple")} for t in by_year(scored_inn)},
                    "all": {k: score(scored_inn, k, y="war") for k in ("war_past", "war_loo", "war_simple")},
                    "healthy": {k: score(healthy_inn, k, y="war") for k in ("war_past", "war_loo", "war_simple")}},
        },
        "comparison": {
            "fipMinus": {**{str(t): {k: score([e for e in common if e["target"] == t], k, w="bf")
                                     for k in ("past", "mlb", "mlbFixed", "simpleProj")} for t in by_year(common)},
                         "all": {k: score(common, k, w="bf") for k in ("past", "mlb", "mlbFixed", "simpleProj")},
                         "zips": {k: score(zips_rate, k, w="bf") for k in ("past", "zips")}},
            "innings": {"all": {k: score(common_inn, k) for k in ("past", "mlb_ip")},
                        "healthy": {k: score([e for e in common_inn if e["healthy"]], k) for k in ("past", "mlb_ip")},
                        "zips": {k: score(zips_inn, k) for k in ("past", "zips_ip")}},
            "war": {**{str(t): {k: score([e for e in common_inn if e["target"] == t], k, y="war")
                                for k in ("war_past", "mlb_war", "war_simple")} for t in by_year(common_inn)},
                    "all": {k: score(common_inn, k, y="war") for k in ("war_past", "mlb_war", "war_simple")},
                    "healthy": {k: score([e for e in common_inn if e["healthy"]], k, y="war")
                                for k in ("war_past", "mlb_war", "war_simple")},
                    "zips": {k: score(zips_inn, k, y="war") for k in ("war_past", "zips_war")}},
        },
        "mseGapOursMinus": {
            "fipMinus": {"mlb": gap_ci(common, "y", "past", "mlb", "bf"),
                         "mlbFixed": gap_ci(common, "y", "past", "mlbFixed", "bf"),
                         "zips": gap_ci(zips_rate, "y", "past", "zips", "bf")},
            "innings": {"mlb": gap_ci(common_inn, "y", "past", "mlb_ip"),
                        "zips": gap_ci(zips_inn, "y", "past", "zips_ip")},
            "war": {"mlb": gap_ci(common_inn, "war", "war_past", "mlb_war"),
                    "zips": gap_ci(zips_inn, "war", "war_past", "zips_war")},
        },
        "systems": {"past": "Barrels (ability only)", "war_past": "Barrels", "mlb": "MLB.com projection",
                    "mlb_ip": "MLB.com projection", "mlb_war": "MLB.com projection",
                    "mlbFixed": "MLB.com, offset removed", "zips": "ZiPS", "zips_ip": "ZiPS", "zips_war": "ZiPS",
                    "simpleProj": "Past FIP- (Marcel-style)", "war_simple": "Past WAR"},
    }
    fp.MODEL_PATH.write_text(json.dumps(model, indent=2) + "\n", encoding="utf-8")
    REPORT.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    print("\nFIP- weights:", {k: round(v, 3) for k, v in model["rate"].items()})
    print("innings weights:", {k: round(v, 3) for k, v in model["innings"].items()})
    print("WAR scale:", {k: round(v, 4) for k, v in war_model.items()}, f"r {war_r:.3f} rmse {war_rmse:.2f}")
    print("leverage:", json.dumps(report["leverage"]))
    for k, v in by_role.items():
        for kk, vv in v.items():
            print(f"WAR by role, {k} seasons, {kk}:", json.dumps(vv))
    print("FIP- band:", {k: round(v, 1) for k, v in model["band"].items()}, f"coverage {fip_cover:.1%}", fip_cover_by_bf,
          f"| WAR band coverage {war_cover:.1%}", war_band, f"| BF/IP {bf_per_ip:.3f}")
    for name, block in report["backtest"].items():
        print(f"\nbacktest {name}:", json.dumps(block["all"]))
        if "healthy" in block:
            print("  healthy seasons:", json.dumps(block["healthy"]))
    for name, block in report["comparison"].items():
        print(f"\ncomparison {name}:")
        for key in ("all", "healthy", "zips"):
            if key in block:
                print(f"  {key}:", json.dumps(block[key]))
    print("\nMSE gap, ours minus (negative = ours better):", json.dumps(report["mseGapOursMinus"]))
    print(f"\nwrote {fp.MODEL_PATH.relative_to(ROOT)} and {REPORT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
