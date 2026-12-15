"""Fit the expected playing-time models (server/playing_time.py) and backtest them.

Every player who played in either of the two seasons before a target season
(2018 on, 2020 skipped) is one example; what he got that season, 0 if nothing,
is the answer. Each target season is projected with weights fitted on the
others (leave-one-out) and scored against the simple versions the team
backtest used before: a 5/3/2 average of past PA, and the card's
healthy-season innings.

Output:
    server/models/playing_time.json   the weights, and the leave-one-out
                                      weights for each season (for
                                      scripts/backtest_team_projection.py)

    python scripts/build_playing_time.py [--through 2026]
"""

from __future__ import annotations

import argparse
import json
import math
import statistics as st
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "server"))
sys.dont_write_bytecode = True

import forecast  # noqa: E402
import forecast_pitching as fp  # noqa: E402
import mlb_api  # noqa: E402
import playing_time as pt  # noqa: E402
from build_forecast import wls  # noqa: E402

FIRST_TARGET = 2018
SKIP = {2020}


def is_pitcher(arms, bats, pid, target) -> bool:
    """A pitcher who batted (before the universal DH) is not a hitter here."""
    ip = sum(arms[target - k].full_innings(pid) for k in (1, 2) if target - k in arms)
    pa = sum((bats[target - k].rows.get(pid) or {}).get("pa") or 0 for k in (1, 2) if target - k in bats)
    return ip >= 20 and pa < 100


def examples(bats, arms, births, injured, through):
    hit, pit = [], []
    for target in range(FIRST_TARGET, through + 1):
        if target in SKIP or target not in bats or target not in arms:
            continue
        hurt = injured.get(target - 1, set())
        lb = {y: bats[y] for y in range(target - 3, target) if y in bats}
        la = {y: arms[y] for y in range(target - 3, target) if y in arms}
        pool = {p for y in (target - 1, target - 2) if y in bats for p in bats[y].rows}
        for pid in pool:
            if pid not in births or is_pitcher(arms, bats, pid, target):
                continue
            age = forecast.age_on(births[pid], target)
            x = pt.hitter_features(lb, pid, target, age, pid in hurt) if age else None
            if x:
                old = [(lb[target - k].rows.get(pid) or {}).get("pa") or 0 if target - k in lb else 0 for k in (1, 2, 3)]
                old = [p * pt.STRETCH.get(target - k, 1) for k, p in zip((1, 2, 3), old)]
                hit.append({"pid": pid, "target": target, "x": x,
                            "y": (bats[target].rows.get(pid) or {}).get("pa") or 0,
                            "simple": (5 * old[0] + 3 * old[1] + 2 * old[2]) / 10})
        pool = {p for y in (target - 1, target - 2) if y in arms for p, r in arms[y].rows.items() if r.get("ip")}
        healthy_model = fp.load_model()
        for pid in pool:
            if pid not in births:
                continue
            age = forecast.age_on(births[pid], target)
            if not age:
                continue
            share = fp.starter_share(la, pid, target)
            x = pt.pitcher_features(la, pid, target, age, pid in hurt, share)
            if x:
                ix = fp.innings_features(la, pid, target, age)
                healthy = max(fp.predict(healthy_model["innings"], fp.INNINGS_FEATURES, ix), 0) if ix else 0
                pit.append({"pid": pid, "target": target, "x": x,
                            "y": (arms[target].rows.get(pid) or {}).get("ip") or 0, "simple": healthy})
    return hit, pit


def coef(names, beta):
    return {"const": beta[0], **dict(zip(names, beta[1:]))}


def score(name, pairs):
    ys, ps = [y for y, _ in pairs], [p for _, p in pairs]
    mae = st.fmean(abs(y - p) for y, p in pairs)
    mx, my = st.fmean(ps), st.fmean(ys)
    r = sum((p - mx) * (y - my) for p, y in zip(ps, ys)) / math.sqrt(
        sum((p - mx) ** 2 for p in ps) * sum((y - my) ** 2 for y in ys))
    print(f"  {name:<34} r {r:.3f}  MAE {mae:6.1f}  mean {mx:6.1f} vs actual {my:6.1f}")


def fit(exs, names, clamp):
    targets = sorted({e["target"] for e in exs})
    loo, pairs, simple = {}, [], []
    for t in targets:
        train = [e for e in exs if e["target"] != t]
        beta = wls([e["x"] for e in train], [e["y"] for e in train], [1.0] * len(train))
        loo[t] = coef(names, beta)
        for e in exs:
            if e["target"] == t:
                pairs.append((e["y"], min(max(beta[0] + sum(b * v for b, v in zip(beta[1:], e["x"])), 0), clamp)))
                simple.append((e["y"], e["simple"]))
    full = coef(names, wls([e["x"] for e in exs], [e["y"] for e in exs], [1.0] * len(exs)))
    return full, loo, pairs, simple


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--through", type=int, default=datetime.now().year)
    through = parser.parse_args().through
    fp.LIGHT = True
    years = list(range(fp.FIRST_SEASON, through + 1))
    print(f"loading {years[0]}-{through} ...", flush=True)
    bats = forecast.history(through)
    with ThreadPoolExecutor(max_workers=4) as pool:
        arms = {y: s for y, s in zip(years, pool.map(fp.season, years)) if s is not None}
        injured = dict(zip(years, pool.map(mlb_api.get_injured_list, years)))
    ids = sorted({p for s in bats.values() for p in s.rows} | {p for s in arms.values() for p in s.rows})
    births = mlb_api.get_birth_dates(ids)
    hit, pit = examples(bats, arms, births, injured, through)
    print(f"{len(hit)} hitter examples, {len(pit)} pitcher examples")

    h_full, h_loo, h_pairs, h_simple = fit(hit, pt.HITTER_FEATURES, pt.MAX_PA)
    p_full, p_loo, p_pairs, p_simple = fit(pit, pt.PITCHER_FEATURES, pt.MAX_IP)
    print("hitters' PA, each season held out:")
    score("5/3/2 of past PA (before)", h_simple)
    score("expected PA (this model)", h_pairs)
    print("pitchers' innings, each season held out:")
    score("healthy-season innings (before)", p_simple)
    score("expected innings (this model)", p_pairs)
    print("hitter weights:", {k: round(v, 3) for k, v in h_full.items()})
    print("pitcher weights:", {k: round(v, 3) for k, v in p_full.items()})

    out = {"built": date.today().isoformat(), "through": through,
           "hitters": h_full, "pitchers": p_full,
           "loo": {str(t): {"hitters": h_loo.get(t), "pitchers": p_loo.get(t)} for t in sorted(set(h_loo) | set(p_loo))}}
    pt.MODEL_PATH.write_text(json.dumps(out, indent=1) + "\n", encoding="utf-8")
    print(f"wrote {pt.MODEL_PATH.relative_to(ROOT)}")


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except AttributeError:
            pass
    main()
