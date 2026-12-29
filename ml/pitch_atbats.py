"""Play out real at-bats on the pitch odds, and see whether they end as real ones did.

    python ml/pitch_atbats.py [--sample 6000]     # do at-bats end as they really do?
    python ml/pitch_atbats.py --choices [--sample 16000]   # is the advice any good?
    python ml/pitch_atbats.py --plans [--sample 400]       # what does a plan promise?

Needs `pitch_train.py --june`. Everything is as known on June 30, 2026: the odds,
both men, and what the pitcher throws where. Then at-bats from July on are
played count by count with his usual pitches, and the chances of each end are
held against what happened. Beside it, the usual way to match two men: their
own strikeout, walk and homer rates, combined, with no pitches in it at all.

--choices asks what a plan depends on. The odds rank his pitches in each count, and
rank the spots. Pitchers did not know the ranking, so: when the pitch thrown was
one it liked, did it cost fewer runs, and by as much as it says? A slope of 1 is
exactly as much, 0 is not at all.

--plans holds what following the suggestions promises against the same at-bats as
they usually go. Nothing can test that whole: nobody has pitched this way.

Adds "atbats", "choices" and "plans" to ml/reports/pitch_metrics.json.
"""

from __future__ import annotations

import argparse
import json
import pickle
import sys
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import pandas as pd

import pitch_model as pm
import pitch_plan as pp

REPORT = pm.ML / "reports" / "pitch_metrics.json"
CUT = "2026-06-30"
END = {"strikeout": "K", "strikeout_double_play": "K", "walk": "BB", "hit_by_pitch": "HBP", "single": "1B",
       "double": "XB", "triple": "XB", "home_run": "HR",
       **dict.fromkeys(("field_out", "force_out", "grounded_into_double_play", "double_play", "triple_play",
                        "fielders_choice", "fielders_choice_out", "field_error", "sac_fly", "sac_fly_double_play"), "out")}
_shared = {}


def at_bats(d: pd.DataFrame) -> pd.DataFrame:
    g = d.groupby(["game", "ab"], sort=False)
    last = d.loc[~d.duplicated(["game", "ab"], keep="last")].copy()
    last["runs"] = g["rv"].transform("sum")[last.index]
    last["end"] = last["event"].map(END)
    return last[last["end"].notna()]


def setup():
    d = pm.load()
    d = d[d["date"] <= CUT]
    _shared["pitchers"] = pp.Pitchers(d, 2026)
    _shared["pieces"] = pickle.loads((pm.ML / "data" / "pitch_june.pkl").read_bytes())


def play(rows):
    out = []
    for pitcher, batter, bats, throws in rows:
        out.append(pp.Matchup(_shared["pieces"], _shared["pitchers"], pitcher, batter, bats, throws).usual())
    return out


def costs(rows):
    """For each pitch of some at-bats: the runs his usual mix would cost in that
    count, that type thrown where he usually throws it, and that type at that spot."""
    level, rows = rows
    strike = np.column_stack([level[:, 1:], np.full(4, pp.WORTH["K"])])
    ball = np.vstack([level[1:], np.full((1, 3), pp.WORTH["BB"])])
    foul = np.column_stack([level[:, 1:], level[:, 2]])
    ends = {"hbp": "HBP", "HR": "HR", "XB": "XB", "1B": "1B", "out": "out"}
    out = []
    for (pitcher, batter, bats, throws), pitches in rows:
        m = pp.Matchup(_shared["pieces"], _shared["pitchers"], pitcher, batter, bats, throws)

        def worth(o, tail):
            v = sum(o[a] * pp.WORTH[b] for a, b in ends.items())
            wide = lambda a: a.reshape(4, 3, *[1] * tail)
            return v + (o["called"] + o["whiff"]) * wide(strike) + o["ball"] * wide(ball) + o["foul"] * wide(foul)

        typed, spot = worth(m.thrown, 0), worth(m.odds, 2)
        for before, t, b, s, x, z in pitches:
            j = np.flatnonzero(m.types == t)
            if not len(j):
                out.append([np.nan] * 5)
                continue
            j = int(j[0])
            k = pm.before_kind(np.full(len(m.types), before), m.types)
            each = typed[k, np.arange(len(k)), b, s]
            share = m.share.reshape(4, 3, -1)[b, s]
            ix = int(np.clip(round((x - pm.GX[0]) / 0.25), 0, pp.NX - 1))
            iz = int(np.clip(round((z - pm.GZ[0]) / 0.15), 0, pp.NZ - 1))
            real = share >= 0.1
            best = np.flatnonzero(real)[each[real].argmin()] if real.any() else -1
            out.append([(share * each).sum(), each[j], spot[k[j], j, b, s, ix, iz], float(j == best), each[best]])
    return out


def planned(rows):
    out = []
    for pitcher, batter, bats, throws in rows:
        m = pp.Matchup(_shared["pieces"], _shared["pitchers"], pitcher, batter, bats, throws)
        usual, plan = m.usual(), m.follow(m.plan())
        out.append({**{f"usual_{k}": float(v) for k, v in usual.items()}, **{f"plan_{k}": float(v) for k, v in plan.items()}})
    return out


def plans(after, n) -> dict:
    pairs = list(after[["pitcher", "batter", "bats", "throws"]].sample(n, random_state=5).itertuples(index=False, name=None))
    with ProcessPoolExecutor(max_workers=2, initializer=setup) as pool:
        r = pd.DataFrame([x for part in pool.map(planned, [pairs[i:i + 25] for i in range(0, n, 25)]) for x in part])
    gain = r["usual_runs"] - r["plan_runs"]
    return {"n": n, **{who: {k: round(r[f"{who}_{k}"].mean(), 4) for k in [*pp.ENDS, "runs", "pitches"]} for who in ("usual", "plan")},
            "gain": {"mean": round(gain.mean(), 4), "middle_80": [round(gain.quantile(q), 4) for q in (0.1, 0.9)],
                     "better": round((gain > 0).mean(), 3)}}


def choices(d, after, n) -> dict:
    ends = at_bats(d[d["date"] <= CUT]).set_index(["game", "ab"])["end"].map(pp.WORTH)
    past = d[d["date"] <= CUT].join(ends.rename("worth"), on=["game", "ab"])
    level = past.groupby(["balls", "strikes"])["worth"].mean().unstack().to_numpy()
    pick = after[["game", "ab"]].sample(n, random_state=11)
    q = d[d["date"] > CUT].merge(pick, on=["game", "ab"]).sort_values(["game", "ab", "n"]).reset_index(drop=True)
    jobs = [((r.pitcher, r.batter, r.bats, r.throws), list(g[["before", "type", "balls", "strikes", "x", "z"]]
             .itertuples(index=False, name=None))) for g in (g for _, g in q.groupby(["game", "ab"])) for r in [g.iloc[0]]]
    with ProcessPoolExecutor(max_workers=5, initializer=setup) as pool:
        got = [r for part in pool.map(costs, [(level, jobs[i:i + 100]) for i in range(0, len(jobs), 100)]) for r in part]
    q[["mix", "typed", "spot", "is_best", "best"]] = got
    # What the pitch really did, valued the same way: where it left the count, or the end.
    over = q["event"].map(END)
    b, s, w = q["balls"].to_numpy(), q["strikes"].to_numpy(), q["what"].to_numpy()
    b2, s2 = b + (w == "ball"), np.minimum(s + np.isin(w, ["called", "whiff", "foul"]), 2)
    q["did"] = np.where(over.notna(), over.map(pp.WORTH), np.where((b2 < 4), level[np.minimum(b2, 3), s2], pp.WORTH["BB"]))
    q = q[q["typed"].notna()]
    now = level[q["balls"], q["strikes"]]
    did = q["did"].to_numpy(float) - now
    A = np.column_stack([np.ones(len(q)), q["mix"] - now, q["typed"] - q["mix"], q["spot"] - q["typed"]])
    coef, *_ = np.linalg.lstsq(A, did, rcond=None)
    left = did - A @ coef
    se = np.sqrt(np.diag(np.linalg.inv(A.T @ A)) * left.var())
    names = ["matchup", "type", "spot"]
    out = {"pitches": len(q), **{k: {"slope": round(float(c), 3), "se": round(float(e), 3),
                                     "spread": round(float(A[:, i + 1].std()), 4)}
                                 for i, (k, c, e) in enumerate(zip(names, coef[1:], se[1:]))}}
    # The pitch it liked best, against the rest, on top of the count and the matchup.
    off, best = did - (q["mix"] - now).to_numpy(), q["is_best"].to_numpy(bool)
    said = (q["typed"] - q["mix"]).to_numpy()
    out["liked"] = {"share": round(best.mean(), 3),
                    "said": round(float(said[best].mean() - said[~best].mean()), 4),
                    "was": round(float(off[best].mean() - off[~best].mean()), 4),
                    "se": round(float(off.std() * (1 / best.sum() + 1 / (~best).sum()) ** 0.5), 4)}
    return out


def rates_alone(before, after, end, k):
    """The two men's own rates for one end, combined on the log-odds scale."""
    y = (before["end"] == end).to_numpy(float)
    w = 0.7 ** (2026 - before["season"].to_numpy(float))
    level = pm.logit((y * w).sum() / w.sum())
    side = before.groupby("same")["end"].agg(lambda e: (e == end).mean())
    base = pm.logit(before["same"].map(side).to_numpy(float))
    total = pm.logit(after["same"].map(side).to_numpy(float)) + 0 * level
    for who in ("batter", "pitcher"):
        e = pm.fit_effect(before, who, "all", y, w, base, k)
        base, total = base + e.of(before), total + e.of(after)
    return pm.sigmoid(total)


def save(name, report):
    if name != "atbats":
        print(json.dumps(report, indent=1))
    old = json.loads(REPORT.read_text())
    REPORT.write_text(json.dumps({**old, name: report}, indent=1) + "\n", encoding="utf-8", newline="\n")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--sample", type=int)
    ap.add_argument("--choices", action="store_true")
    ap.add_argument("--plans", action="store_true")
    args = ap.parse_args()
    n = args.sample or (16000 if args.choices else 400 if args.plans else 6000)
    d = pm.load()
    before, after = at_bats(d[d["date"] <= CUT]), at_bats(d[d["date"] > CUT])
    worth = before.groupby("end")["runs"].mean()
    print("worth of each end:", worth.round(3).to_dict())
    seen = d[d["date"] <= CUT]
    thrown, faced = seen.groupby("pitcher").size(), seen.groupby("batter").size()
    known = (after["pitcher"].map(thrown).fillna(0) >= 300) & (after["batter"].map(faced).fillna(0) >= 300)
    print(f"{len(after):,} at-bats from July, {known.mean():.0%} between men with 300 pitches behind them")
    if args.choices or args.plans:
        name = "choices" if args.choices else "plans"
        save(name, choices(d, after[known], n) if args.choices else plans(after[known], n))
        return 0
    after = after[known].sample(n, random_state=7)
    pairs = list(after[["pitcher", "batter", "bats", "throws"]].itertuples(index=False, name=None))
    with ProcessPoolExecutor(max_workers=4, initializer=setup) as pool:
        said = pd.DataFrame([r for part in pool.map(play, [pairs[i:i + 100] for i in range(0, n, 100)]) for r in part])
    report = {"n": n, "worth": worth.round(3).to_dict(), "ends": {}}
    for end in pp.ENDS + ["on"]:
        y = after["end"].isin(["BB", "HBP", "1B", "XB", "HR"] if end == "on" else [end]).to_numpy(float)
        p = said[["BB", "HBP", "1B", "XB", "HR"]].sum(axis=1).to_numpy() if end == "on" else said[end].to_numpy()
        one = np.ones(n)
        floor = pm.loss(y, np.full(n, pm.logit(y.mean())), one)
        fifth = np.searchsorted(np.quantile(p, [0.2, 0.4, 0.6, 0.8]), p)
        got = {"said": round(p.mean(), 4), "was": round(y.mean(), 4), "se": round(y.std() / n**0.5, 4),
               "explained": round(1 - pm.loss(y, pm.logit(p), one) / floor, 4),
               "fifths": [[round(p[fifth == i].mean(), 3), round(y[fifth == i].mean(), 3)] for i in range(5)]}
        if end in ("K", "BB", "HR"):
            q = rates_alone(before, after, end, 8 if end == "HR" else 12)
            got["rates_alone"] = {"said": round(q.mean(), 4), "explained": round(1 - pm.loss(y, pm.logit(q), one) / floor, 4)}
        report["ends"][end] = got
        print(f"{end:4}", got)
    print(f"runs: said {said['runs'].mean():+.4f}, was {after['runs'].mean():+.4f}; pitches: said {said['pitches'].mean():.2f}")
    save("atbats", report)
    return 0


if __name__ == "__main__":
    sys.exit(main())
