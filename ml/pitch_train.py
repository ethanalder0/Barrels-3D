"""Fit the pitch-by-pitch odds (pitch_model.py), and test them on a season held out.

    python ml/pitch_train.py            # settings chosen on 2025, tested on 2026
    python ml/pitch_train.py --june     # refit on what was known by June 30, 2026, for pitch_atbats.py
    python ml/pitch_train.py --final    # refit through 2026 and save

Each question is fitted on its own, several at once. For the test:

    1  league tables and effects on 2023-24; how far to pull each effect in, and
       how much older seasons count, are whatever predicts 2025 best
    2  refit on 2023-25 with those settings
    3  2026, once: the odds given to every pitch against what happened

THE LEAGUE MOVES. In 2026 the zone became a measured one that players could
appeal to, fewer strikes were called and hitters swung less. So a refit takes
called strikes from the newest season alone, and shifts every other table to
that season's level, in the zone and out of it (`to_now`).

THE PITCH BEFORE is fitted last, on what everything else left over: the same
pitch again, or a change to or from each kind.

Writes ml/reports/pitch_metrics.json, and a refit's pieces to
ml/data/pitch_june.pkl or pitch_final.pkl.
"""

from __future__ import annotations

import argparse
import json
import pickle
import sys
import time
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor

import numpy as np

import pitch_model as pm

REPORT = pm.ML / "reports" / "pitch_metrics.json"
KS = [5, 12, 25, 50, 100, 200, 400, 800, 1600, 1e9]
FADES = [0.5, 0.7, 1.0]         # what a season counts for, per year of age


def fit_men(d, stage, league, settings, newest):
    """The effects in order, each on what the ones before it left over."""
    m, y, w = pm.asked(d, stage)
    q = d.loc[m]
    w = w * settings["fade"] ** (newest - q["season"].to_numpy(float))
    base = pm.look_up(league, stage, q)
    men = []
    for who, split, k in settings["men"]:
        e = pm.fit_effect(q, who, split, y, w, base, k)
        base = base + e.of(q)
        men.append(e)
    return men


def choose(d, stage, league, newest, target):
    """The pull on each effect, one after another, by the season after."""
    m, y, w = pm.asked(d, stage)
    q = d.loc[m]
    mt, yt, wt = pm.asked(target, stage)
    t = target.loc[mt]

    def one(fade):
        base, ahead = pm.look_up(league, stage, q), pm.look_up(league, stage, t)
        # The next season can run hot or cold for everybody; that is not a man's.
        ahead = ahead + shift(yt, ahead, wt)
        wf = w * fade ** (newest - q["season"].to_numpy(float))
        men = []
        order = [("batter", s) for s in pm.HITTER.get(stage, [])] + [("pitcher", s) for s in pm.PITCHER.get(stage, [])]
        for who, split in order:
            tries = []
            for k in KS:
                e = pm.fit_effect(q, who, split, y, wf, base, k)
                tries.append((pm.loss(yt, ahead + e.of(t), wt), k, e))
            got = min(tries, key=lambda r: r[0])
            men.append((who, split, got[1]))
            base, ahead = base + got[2].of(q), ahead + got[2].of(t)
        return pm.loss(yt, ahead, wt), {"fade": fade, "men": men}

    with ThreadPoolExecutor(len(FADES)) as pool:
        return min(pool.map(one, FADES), key=lambda r: r[0])[1]


def shift(y, base, w):
    a = 0.0
    for _ in range(8):
        p = pm.sigmoid(base + a)
        a += (w * (y - p)).sum() / (w * p * (1 - p)).sum()
    return a


def test(d, stage, league, men):
    m, y, w = pm.asked(d, stage)
    q = d.loc[m]
    counts = q["balls"].to_numpy(int) * 3 + q["strikes"].to_numpy(int)
    rate = np.bincount(counts, w * y, 12) / np.bincount(counts, w, 12)
    base = pm.look_up(league, stage, q)
    steps = {"count only": pm.logit(rate)[counts], "league": base}
    total = base.copy()
    for who in ("batter", "pitcher"):
        for e in men:
            if e.who == who:
                total = total + e.of(q)
        steps[f"+{who}"] = total.copy()
    floor = pm.loss(y, np.full(len(y), pm.logit((w * y).sum() / w.sum())), w)
    out = {name: round(1 - pm.loss(y, lo, w) / floor, 5) for name, lo in steps.items()}
    p = pm.sigmoid(total)
    cut = np.quantile(p, np.linspace(0, 1, 11)[1:-1])
    tenth = np.searchsorted(cut, p)
    n = np.maximum(np.bincount(tenth, w, 10), 1e-9)
    return {
        "asked": int(m.sum()), "rate": round(float((w * y).sum() / w.sum()), 5),
        "said": round(float((w * p).sum() / w.sum()), 5), "explained": out,
        "tenths": [[round(float(a), 4), round(float(b), 4)]
                   for a, b in zip(np.bincount(tenth, w * p, 10) / n, np.bincount(tenth, w * y, 10) / n)],
    }


def to_now(d, stage, league):
    """The league table moved to the newest season's level."""
    m, y, w = pm.asked(d, stage)
    q = d.loc[m]
    base = pm.look_up(league, stage, q)
    now = (q["season"] == 2026).to_numpy()
    in_zone = (np.abs(pm.GX)[:, None] < 0.83) & (pm.GZ >= 0) & (pm.GZ <= 1)
    league = league.copy()
    for zone in (0, 1):
        at = now & (q["zone"] == zone).to_numpy()
        by = shift(y[at], base[at], w[at])
        league[..., in_zone == bool(zone)] += by
        print(f"  {stage}: 2026 {'in' if zone else 'out of'} the zone {by:+.3f}", flush=True)
    return league


def refit(d, stage, settings):
    if stage in ("called", "hbp"):
        return {"league": pm.league_table(d[d["season"] == 2026] if stage == "called" else d, stage), "men": []}
    league = to_now(d, stage, pm.league_table(d, stage))
    men = fit_men(d, stage, league, settings, 2026)
    # The men who play the most are not average, so the level is set once more
    # with them in it.
    m, y, w = pm.asked(d, stage)
    q = d.loc[m]
    total = pm.look_up(league, stage, q) + sum(e.of(q) for e in men)
    now = (q["season"] == 2026).to_numpy()
    by = shift(y[now], total[now], w[now])
    print(f"  {stage}: with the men in it {by:+.3f}", flush=True)
    piece = {"league": league + by, "men": men}
    if stage in ("swing", "whiff"):
        piece["before"] = pm.fit_before(q, y, w, total + by * now)
    return piece


def one_stage(args):
    stage, refitting = args
    t0 = time.time()
    d = pm.load()
    if refitting:
        settings = json.loads(REPORT.read_text())["settings"][stage]
        if refitting == "june":
            d = d[d["date"] <= "2026-06-30"]
        return stage, refit(d, stage, settings), None, settings, time.time() - t0
    early, held, last = d[d["season"] <= 2024], d[d["season"] == 2025], d[d["season"] == 2026]
    settings = choose(early, stage, pm.league_table(early, stage), 2024, held)
    to_2025 = d[d["season"] <= 2025]
    league = pm.league_table(to_2025, stage)
    men = fit_men(to_2025, stage, league, settings, 2025)
    return stage, {"league": league, "men": men}, test(last, stage, league, men), settings, time.time() - t0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    how = ap.add_mutually_exclusive_group()
    how.add_argument("--june", action="store_const", dest="refit", const="june")
    how.add_argument("--final", action="store_const", dest="refit", const="final")
    refitting = ap.parse_args().refit
    pieces, report, settings = {}, {}, {}
    # The long ones first, so no worker is left with one at the end.
    order = ["swing", "whiff", "called", "fair", "hbp", "hr", "hit", "extra"]
    with ProcessPoolExecutor(max_workers=4) as pool:
        for stage, piece, tested, chosen, secs in pool.map(one_stage, [(s, refitting) for s in order]):
            pieces[stage], settings[stage] = piece, chosen
            print(f"\n{stage} ({secs:.0f}s)  {chosen}")
            if tested:
                report[stage] = tested
                print(f"  2026: said {tested['said']:.4f}, was {tested['rate']:.4f}; explained {tested['explained']}")
                print("  tenths (said/was):", "  ".join(f"{a:.3f}/{b:.3f}" for a, b in tested["tenths"]), flush=True)
    if refitting:
        (pm.ML / "data" / f"pitch_{refitting}.pkl").write_bytes(pickle.dumps(pieces))
    else:
        old = json.loads(REPORT.read_text()) if REPORT.exists() else {}
        REPORT.write_text(json.dumps({**old, "test_season": 2026, "settings": settings, "stages": report}, indent=1) + "\n",
                          encoding="utf-8", newline="\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
