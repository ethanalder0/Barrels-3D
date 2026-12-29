"""Save the pitch odds for the site: the Pitch Caller, under Tools.

    python ml/pitch_export.py

The page works everything out itself (src/data/pitchCalling.js), in the browser,
so moving a target answers at once. It needs three things:

    public/data/pitch_league.json     the league: the odds tables, where each
                                      pitch is thrown in each count, and batted
                                      balls to fall back on. One download.
    server/models/pitch_calling.zip   a file for each man, sent when he is
                                      picked (server/pitch_calling.py): his
                                      effects, a pitcher's own pitches, and a
                                      hitter's own batted balls
    src/data/pitchCalling.fixture.json   four at-bats worked out here, for the
                                      page's arithmetic to be checked against
                                      (npm run selftest:pitching)
    src/data/pitchCallingReport.json  how the odds did, for the page on how they
                                      work, from reports/pitch_metrics.json

Tables are whole numbers, each written as the step from the one before, which is
what makes them small. A log-odds table is kept to a hundredth.

THE BATTED BALLS are what a ball in play looks like in 3D. The odds say it was a
single; which single is one he really hit.
"""

from __future__ import annotations

import json
import pickle
import sys
import zipfile
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pandas as pd

import pitch_model as pm
import pitch_plan as pp
import pitch_prepare as prepare

ROOT = pm.ML.parent
LEAGUE = ROOT / "public" / "data" / "pitch_league.json"
MEN = ROOT / "server" / "models" / "pitch_calling.zip"
REPORT = ROOT / "src" / "data" / "pitchCallingReport.json"
FIXTURE = ROOT / "src" / "data" / "pitchCalling.fixture.json"
PICKLE = pm.ML / "data" / "pitch_final.pkl"

MIN_THROWN = 300        # pitches over three seasons, to be on the list
MIN_SEEN = 400
KEEP = {"HR": 25, "XB": 25, "1B": 30, "out": 40}
END = {"home_run": "HR", "double": "XB", "triple": "XB", "single": "1B", "field_out": "out", "force_out": "out",
       "grounded_into_double_play": "out", "sac_fly": "out", "fielders_choice_out": "out"}
KIND = {"ground_ball": "g", "line_drive": "l", "fly_ball": "f", "popup": "p"}
LOOK = ["game_type", "game_date", "batter", "pitcher", "stand", "p_throws", "pitch_type", "events", "bb_type", "hc_x",
        "hc_y", "launch_speed", "launch_angle", "hit_distance_sc", "release_speed", "release_pos_x", "release_pos_z",
        "release_extension", "pfx_x", "pfx_z", "sz_top", "sz_bot", "home_team", "away_team", "inning_topbot"]
CHECKED = [(669373, 592450), (694973, 665742), (657277, 660271),
           (663362, 664023)]   # Skubal-Judge, Skenes-Soto, Webb-Ohtani, Waldron-Happ


def steps(a, scale) -> list[int]:
    whole = np.round(np.asarray(a, float).ravel() * scale).astype(int)
    return np.diff(whole, prepend=0).tolist()


def r(v, places=3):
    return np.round(np.asarray(v, float), places).tolist()


def looks(newest) -> pd.DataFrame:
    """The columns pitches.parquet leaves out, for the last three seasons."""
    files = [f for s in range(newest - 2, newest + 1) for f in sorted((pm.ML / "data" / "raw" / str(s)).glob("pitches_*.parquet"))]
    with ThreadPoolExecutor(4) as pool:
        d = pd.concat(pool.map(lambda f: pd.read_parquet(f, columns=LOOK), files), ignore_index=True)
    d = d[d["game_type"] == "R"]
    d["season"] = pd.to_datetime(d["game_date"]).dt.year
    d["type"] = d["pitch_type"].replace(prepare.ALSO)
    return d


def batted(d) -> pd.DataFrame:
    b = d[d["events"].isin(END) & d["bb_type"].isin(KIND)].dropna(
        subset=["hc_x", "hc_y", "launch_speed", "launch_angle", "hit_distance_sc"]).copy()
    b["end"] = b["events"].map(END)
    # One that never left the park is no use as a home run.
    b = b[(b["end"] != "HR") | (b["hit_distance_sc"] >= 320)]
    b["event"] = b["events"].map({"double": "2B", "triple": "3B"}).fillna("")
    return b.sort_values("game_date", ascending=False, kind="stable")


def balls_of(b) -> dict:
    """{end: [[mph, angle, feet, x, y, kind, "2B" or "3B" or ""]]}, latest first."""
    return {end: [[round(v, 1), int(a), int(ft), round(x, 1), round(y, 1), KIND[k], e] for v, a, ft, x, y, k, e in
                  q[["launch_speed", "launch_angle", "hit_distance_sc", "hc_x", "hc_y", "bb_type", "event"]].head(n).itertuples(index=False)]
            for end, n in KEEP.items() for q in [b[b["end"] == end]]}


def effects(pieces, who) -> dict:
    """person id -> {stage: {split: [log odds]}}."""
    out: dict[int, dict] = {}
    for stage in pm.STAGES:
        for e in pieces[stage]["men"]:
            if e.who == who:
                for pid, row in zip(e.ids.tolist(), r(e.table)):
                    out.setdefault(pid, {}).setdefault(stage, {})[e.split] = row
    return out


def report(pitchers: int, batters: int) -> None:
    m = json.loads((ROOT / "ml" / "reports" / "pitch_metrics.json").read_text(encoding="utf-8"))
    ends = {k: {x: round(v[x], 4) for x in ("said", "was", "se")} for k, v in m["atbats"]["ends"].items()}
    plans = {k: {e: round(v, 4) for e, v in m["plans"][k].items()} for k in ("usual", "plan")}
    REPORT.write_text(json.dumps({
        "season": m["test_season"], "pitchers": pitchers, "batters": batters, "minThrown": MIN_THROWN, "minSeen": MIN_SEEN,
        "atbats": {"n": m["atbats"]["n"], "ends": ends}, "choices": m["choices"],
        "plans": {"n": m["plans"]["n"], **plans, "better": m["plans"]["gain"]["better"], "gain": m["plans"]["gain"]["mean"]},
    }, indent=1) + "\n", encoding="utf-8")


def main() -> int:
    d = pm.load()
    newest = int(d["season"].max())
    pieces = pickle.loads(PICKLE.read_bytes())
    pitchers = pp.Pitchers(d, newest)
    look = looks(newest)
    hits = batted(look)

    league = {
        "season": newest, "types": pm.TYPES, "x": r(pm.GX), "z": r(pm.GZ), "price": pp.PRICE, "worth": pp.WORTH,
        "nearMix": pitchers.near_mix, "nearSpot": pitchers.near_spot, "tilt": r(pitchers.tilt, 4),
        "tables": {s: {"axes": pm.AXES[s], "scale": 100, "steps": steps(pieces[s]["league"], 100)} for s in pm.STAGES},
        "before": {s: r(pieces[s]["before"], 4) for s in pm.STAGES if "before" in pieces[s]},
        "ever": {"scale": 50, "steps": steps(np.log(pitchers.ever), 50)},
        # Where it is thrown in a count, over where it is thrown at all.
        "where": {"scale": 50, "steps": steps(np.log(pitchers.where / pitchers.ever[:, :, None]), 50)},
        "balls": {side: balls_of(hits[hits["stand"] == side]) for side in "LR"},
    }
    LEAGUE.parent.mkdir(exist_ok=True)
    LEAGUE.write_text(json.dumps(league, separators=(",", ":")), encoding="utf-8")

    recent = d[d["season"] >= newest - 2]
    lately = d[d["season"] >= newest - 1]

    def listed(who, least):
        n = recent.groupby(who).size()
        return sorted(set(n.index[n >= least]) & set(lately[who].unique()))

    his, met = effects(pieces, "pitcher"), effects(pieces, "batter")
    top = look["inning_topbot"] == "Top"
    look["bat_club"] = np.where(top, look["away_team"], look["home_team"])
    look["arm_club"] = np.where(top, look["home_team"], look["away_team"])
    look = look.sort_values("game_date", kind="stable")
    index = {"season": newest, "pitchers": {}, "batters": {}}
    files = {}

    arms = look[look["type"].isin(pm.TYPES)].groupby("pitcher")
    for pid in listed("pitcher", MIN_THROWN):
        i = int(np.searchsorted(pitchers.ids, pid))
        cell = np.ravel_multi_index(pitchers.rows[i].T, (len(pm.TYPES), 2, 12, pp.NX, pp.NZ))
        at, n = np.unique(cell, return_inverse=True)
        weight = np.round(np.bincount(n, pitchers.w[i]) * 4).astype(int)     # in quarters: a pitch two years old is one
        q = arms.get_group(pid)
        kinds = {}
        for t, g in q.groupby("type"):
            g = g[g["season"] == g["season"].max()]
            if len(g) >= 5:
                kinds[t] = [*r(g["release_speed"].agg(["mean", "std"]), 1), *r(g[["pfx_x", "pfx_z"]].mean(), 2)]
        s = q[q["season"] == q["season"].max()]
        hand = str(s["p_throws"].iloc[-1])
        index["pitchers"][str(pid)] = {"throws": hand, "club": str(s["arm_club"].iloc[-1]), "thrown": int((recent["pitcher"] == pid).sum())}
        files[f"pitcher/{pid}.json"] = {
            "id": str(pid), "throws": hand, "gaps": np.diff(at, prepend=0).tolist(), "n": weight.tolist(), "pitches": kinds,
            "release": r(s[["release_pos_x", "release_pos_z", "release_extension"]].mean(), 2), "effects": his.get(pid, {})}

    up = look.groupby("batter")
    swings = dict(tuple(hits.groupby("batter")))
    for pid in listed("batter", MIN_SEEN):
        q = up.get_group(pid)
        stands = {hand: str(g["stand"].mode().iloc[0]) for hand, g in q.groupby("p_throws")}
        zone = q[q["season"] == q["season"].max()][["sz_bot", "sz_top"]].median()
        index["batters"][str(pid)] = {"bats": stands, "club": str(q["bat_club"].iloc[-1]), "seen": int((recent["batter"] == pid).sum())}
        files[f"batter/{pid}.json"] = {
            "id": str(pid), "bats": stands, "zone": r(zone, 2), "effects": met.get(pid, {}),
            "balls": balls_of(swings[pid]) if pid in swings else {}}

    dump = lambda v: json.dumps(v, separators=(",", ":"))
    with zipfile.ZipFile(MEN, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for name, body in [("index.json", index), *files.items()]:
            # A fixed date, so a refit that changes nothing changes nothing.
            info = zipfile.ZipInfo(name, (newest, 12, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(info, dump(body))

    checks = []
    for p, b in CHECKED:
        throws = index["pitchers"][str(p)]["throws"]
        bats = index["batters"][str(b)]["bats"][throws]
        m = pp.Matchup(pieces, pitchers, p, b, bats, throws)
        plan = m.plan()
        n = len(m.types)
        start = [(0, 0, 0, (0,) * n), (1, 0, 1, (1, *(0,) * (n - 1))), (n, 2, 2, (2, *(1,) * 2, *(0,) * (n - 4), 1))]
        states = []
        for at in start:
            j, (ax, az) = m.suggest(plan, *at)
            kind = m.kinds()[at[0], j]
            states.append({"at": [*at[:3], list(at[3])], "pick": j, "aim": [ax, az], "ends": m.follow(plan, at),
                           "odds": {k: float(v[kind, j, at[1], at[2], ax, az]) for k, v in plan["odds"].items()}})
        checks.append({"pitcher": files[f"pitcher/{p}.json"], "batter": files[f"batter/{b}.json"],
                       "types": [pm.TYPES[t] for t in m.types], "share": r(m.share, 5), "miss": r(pitchers.miss(m.spots, m.types), 4),
                       "usual": m.usual(), "value": r(plan["value"], 5), "states": states})
    FIXTURE.write_text(dump(checks), encoding="utf-8")

    report(len(index["pitchers"]), len(index["batters"]))
    print(len(index["pitchers"]), "pitchers,", len(index["batters"]), "hitters")
    for f in (LEAGUE, MEN, FIXTURE):
        print(f"{f.relative_to(ROOT)}: {f.stat().st_size / 1e6:.2f} MB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
