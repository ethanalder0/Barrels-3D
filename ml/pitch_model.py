"""The pitch-by-pitch odds: how they are put together, shared by fitting and testing.

A pitch is a chain of small questions, each with its own odds:

    swing     does he swing?
    called    if not, is it a strike?           (called strike against ball)
    hbp       ... or does it hit him?
    whiff     if he swings, does he miss?
    fair      if he hits it, is it in play?     (in play against foul)
    hr        in play, is it a home run?
    hit       if not, is it a hit?
    extra     if so, is it for extra bases?

Each answer is the LEAGUE's log odds for that pitch type, side, count and spot
(a table over a grid, read by interpolation), plus what THIS HITTER and THIS
PITCHER add to it. Adding on the log-odds scale is how two men's rates meet:
average against average gives the league, and neither can push it past 0 or 1.

The last three are fitted on what the contact deserved (speed, angle, spray),
not on where the fielders were.

An effect is measured on what the league table did not explain, and pulled
toward nothing by `k`: the amount of evidence at which it is half believed.
Each `k` is the one that best predicts the following season (pitch_train.py).
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd

ML = Path(__file__).resolve().parent
DATA = ML / "data" / "pitches.parquet"

TYPES = ["FF", "SI", "FC", "SL", "ST", "SV", "CU", "CH", "FS", "KN"]
GROUP = {"FF": 0, "SI": 0, "FC": 0, "SL": 1, "ST": 1, "SV": 1, "CU": 1, "CH": 2, "FS": 2, "KN": 2}
GROUP_OF = np.array([GROUP[t] for t in TYPES])
STAGES = ["swing", "called", "hbp", "whiff", "fair", "hr", "hit", "extra"]

# The grid the league tables are kept on: feet away, and height in the zone.
GX = np.round(np.arange(-2.5, 2.51, 0.25), 3)
GZ = np.round(np.arange(-1.05, 2.06, 0.15), 3)

# What each league table depends on besides the spot.
AXES = {
    "swing": ["type", "same", "balls", "strikes"],
    "called": ["balls", "strikes"],
    "hbp": ["group", "same"],
    "whiff": ["type", "same", "strikes"],
    "fair": ["type", "same", "strikes"],
    "hr": ["type", "same", "strikes"],
    "hit": ["type", "same", "strikes"],
    "extra": ["type", "same"],
}
SIZE = {"type": len(TYPES), "group": 3, "same": 2, "balls": 4, "strikes": 3}

# Whose effects each question has, and what each is split by.
#   zone   in the strike zone or out of it      spot   which quarter: up or down, in or away
#   throws against lefties or righties          bats   to left- or right-handed hitters
#   switch the same as throws, for switch hitters only: theirs are two different
#          swings, so what one side shows is believed sooner
HITTER = {
    "swing": ["zone", "group.zone", "spot", "switch", "throws", "type.throws"],
    "whiff": ["zone", "group", "spot", "switch", "throws", "type.throws"],
    "fair": ["all", "switch", "throws", "type"], "hr": ["all", "group", "switch", "throws"],
    "hit": ["all", "switch", "throws", "type"], "extra": ["all", "switch", "throws", "type"],
}
PITCHER = {
    "swing": ["zone", "type.zone", "bats"], "whiff": ["all", "type", "bats"], "fair": ["all", "bats"],
    "hr": ["all", "bats"], "hit": ["all", "bats"], "extra": ["bats"],
}
SWITCH = 0.03      # the least a man bats from his other side, to be a switch hitter
SPLITS = {"all": 1, "zone": 2, "group": 3, "group.zone": 6, "type": len(TYPES), "type.zone": 2 * len(TYPES), "spot": 4,
          "throws": 2, "switch": 2, "bats": 2, "type.throws": 2 * len(TYPES)}


def sigmoid(x):
    return 1 / (1 + np.exp(-x))


def logit(p):
    p = np.clip(p, 1e-6, 1 - 1e-6)
    return np.log(p / (1 - p))


def load(seasons=None) -> pd.DataFrame:
    d = pd.read_parquet(DATA, filters=[("season", "in", list(seasons))] if seasons else None)
    out = pd.DataFrame({
        "season": d["season"], "date": d["date"], "game": d["game"], "ab": d["ab"], "n": d["n"],
        "batter": d["batter"], "pitcher": d["pitcher"], "what": d["what"].astype(str), "event": d["event"],
        "bats": d["bats"].astype(str), "throws": d["throws"].astype(str),
        "type": pd.Categorical(d["type"], categories=TYPES).codes.astype(np.int8),
        "before": pd.Categorical(d["before"], categories=TYPES).codes.astype(np.int8),  # -1: first pitch
        "balls": d["balls"], "strikes": d["strikes"], "x": d["x"], "z": d["z"], "rv": d["rv"],
        "velo": d["velo"], "result": d["result"],
        **{c: d[c] for c in ("xout", "x1B", "x2B", "x3B", "xHR")},
    })
    out["same"] = (d["bats"].astype(str) == d["throws"].astype(str)).astype(np.int8)
    out["group"] = GROUP_OF[out["type"]].astype(np.int8)
    # Where a pitch counts as in the zone for a player's effects: half a ball of
    # leeway on the 17-inch plate.
    out["zone"] = ((out["x"].abs() < 0.83) & out["z"].between(0, 1)).astype(np.int8)
    out["spot"] = ((out["z"] > 0.5) * 2 + (out["x"] > 0)).astype(np.int8)
    return out


def split_index(d, split: str) -> np.ndarray:
    if split == "all":
        return np.zeros(len(d), np.int64)
    if split in ("group.zone", "type.zone"):
        return d[split.split(".")[0]].to_numpy(np.int64) * 2 + d["zone"].to_numpy(np.int64)
    if split in ("throws", "switch", "bats"):       # the other man's side: 1 for right
        return (d["bats" if split == "bats" else "throws"] == "R").to_numpy(np.int64)
    if split == "type.throws":
        return d["type"].to_numpy(np.int64) * 2 + (d["throws"] == "R").to_numpy(np.int64)
    return d[split].to_numpy(np.int64)


def asked(d: pd.DataFrame, stage: str) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """(which pitches the question was asked of, the answers, their weights)."""
    w = d["what"].to_numpy()
    swung = np.isin(w, ["whiff", "foul", "inplay"])
    if stage == "swing":
        m, y = np.ones(len(d), bool), swung
    elif stage == "called":
        m = np.isin(w, ["ball", "called"]); y = w == "called"
    elif stage == "hbp":
        m = ~swung; y = w == "hbp"
    elif stage == "whiff":
        m = swung; y = w == "whiff"
    elif stage == "fair":
        m = np.isin(w, ["foul", "inplay"]); y = w == "inplay"
    else:
        m = (w == "inplay") & d["xHR"].notna().to_numpy()
        hr = d["xHR"].to_numpy(float)
        extra = (d["x2B"] + d["x3B"]).to_numpy(float)
        hit = d["x1B"].to_numpy(float) + extra
        if stage == "hr":
            return m, hr[m], np.ones(m.sum())
        if stage == "hit":
            return m, (hit / np.maximum(1 - hr, 1e-6))[m], (1 - hr)[m]
        return m, (extra / np.maximum(hit, 1e-6))[m], hit[m]
    return m, y[m].astype(float), np.ones(m.sum())


# --- the league ----------------------------------------------------------------------


def league_table(d: pd.DataFrame, stage: str, threads: int = 2) -> np.ndarray:
    """The league's log odds: a table over AXES[stage], then the grid."""
    m, y, w = asked(d, stage)
    axes = AXES[stage]
    q = d.loc[m]
    X = np.column_stack([q[a].to_numpy(np.float32) for a in axes] + [q["x"], q["z"]])
    cats = [i for i, a in enumerate(axes) if a in ("type", "group")]
    rare = stage == "hbp"
    params = dict(objective="cross_entropy", learning_rate=0.1, num_leaves=15 if rare else 63,
                  min_data_in_leaf=2000 if rare else 1000, lambda_l2=5.0, max_bin=127, max_cat_to_onehot=len(TYPES),
                  num_threads=threads, seed=7, verbosity=-1)
    model = lgb.train(params, lgb.Dataset(X, y, weight=w, categorical_feature=cats), 80 if rare else 200)
    # Each point of the table is the average over its own little square, which
    # takes the steps out of the trees.
    combos = np.indices([SIZE[a] for a in axes]).reshape(len(axes), -1).T
    total = 0
    for ox in (-1 / 3, 0, 1 / 3):
        for oz in (-1 / 3, 0, 1 / 3):
            gx, gz = np.meshgrid(GX + ox * 0.25, GZ + oz * 0.15, indexing="ij")
            spots = np.column_stack([gx.ravel(), gz.ravel()])
            rows = np.hstack([np.repeat(combos, len(spots), axis=0), np.tile(spots, (len(combos), 1))])
            total = total + logit(model.predict(rows.astype(np.float32), num_threads=threads))
    return (total / 9).reshape([SIZE[a] for a in axes] + [len(GX), len(GZ)]).astype(np.float32)


def look_up(table: np.ndarray, stage: str, d: pd.DataFrame) -> np.ndarray:
    """League log odds for each pitch in `d`, between the grid's points."""
    fx = np.clip((d["x"].to_numpy(float) - GX[0]) / 0.25, 0, len(GX) - 1.001)
    fz = np.clip((d["z"].to_numpy(float) - GZ[0]) / 0.15, 0, len(GZ) - 1.001)
    ix, iz = fx.astype(int), fz.astype(int)
    fx, fz = fx - ix, fz - iz
    at = tuple(d[a].to_numpy(np.int64) for a in AXES[stage])
    return ((table[at + (ix, iz)] * (1 - fx) + table[at + (ix + 1, iz)] * fx) * (1 - fz)
            + (table[at + (ix, iz + 1)] * (1 - fx) + table[at + (ix + 1, iz + 1)] * fx) * fz)


# --- the men -------------------------------------------------------------------------


@dataclass
class Effect:
    who: str            # "batter" or "pitcher"
    split: str
    ids: np.ndarray     # sorted
    table: np.ndarray   # [id, split] log odds

    def of(self, d: pd.DataFrame) -> np.ndarray:
        who = d[self.who].to_numpy(np.int64)
        i = np.searchsorted(self.ids, who)
        i[i == len(self.ids)] = 0
        known = self.ids[i] == who
        return np.where(known, self.table[i, split_index(d, self.split)], 0.0)


def fit_effect(d, who, split, y, w, base, k) -> Effect:
    """One man's log odds against `base`: his surplus over his evidence plus `k`."""
    if split == "switch":
        right = (d["bats"] == "R").groupby(d["batter"]).transform("mean").to_numpy()
        both = (right > SWITCH) & (right < 1 - SWITCH)
        d, y, w, base = d[both], y[both], w[both], base[both]
    ids, i = np.unique(d[who].to_numpy(np.int64), return_inverse=True)
    n = SPLITS[split]
    cell = i * n + split_index(d, split)
    p = sigmoid(base)
    over = np.bincount(cell, w * (y - p), len(ids) * n)
    info = np.bincount(cell, w * p * (1 - p), len(ids) * n)
    b = over / (info + k)
    # One more step from there, since the first is a straight-line guess.
    p = sigmoid(base + b[cell])
    over = np.bincount(cell, w * (y - p), len(ids) * n) - k * b
    info = np.bincount(cell, w * p * (1 - p), len(ids) * n)
    b = b + over / (info + k)
    return Effect(who, split, ids, b.reshape(-1, n).astype(np.float32))


# The pitch before: none, the same pitch, or another fastball, breaking ball or offspeed.
def before_kind(before, type_) -> np.ndarray:
    before, type_ = np.asarray(before, np.int64), np.asarray(type_, np.int64)
    return np.where(before < 0, 0, np.where(before == type_, 1, 2 + GROUP_OF[before]))


def fit_before(d, y, w, base, k=200) -> np.ndarray:
    """[pitch before, this pitch's group] log odds."""
    cell = before_kind(d["before"], d["type"]) * 3 + d["group"].to_numpy(np.int64)
    p = sigmoid(base)
    return (np.bincount(cell, w * (y - p), 15) / (np.bincount(cell, w * p * (1 - p), 15) + k)).reshape(5, 3)


def loss(y, logodds, w) -> float:
    p = np.clip(sigmoid(logodds), 1e-7, 1 - 1e-7)
    return float(-(w * (y * np.log(p) + (1 - y) * np.log(1 - p))).sum() / w.sum())
