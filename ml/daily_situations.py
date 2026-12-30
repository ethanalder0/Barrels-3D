"""What a plate appearance does to a game: the numbers behind the daily at-bat.

    python ml/daily_situations.py

The pitch odds (pitch_model.py) end an at-bat in a strikeout, a walk, an out in
play and so on, with nobody on and no score. The daily game has both, so this
measures, from every regular-season plate appearance since 2023:

    moves     what each end does to the runners and outs, as often as it did it:
              {"10": {"GO": [[share, bases, outs, runs], ...]}}, where "10" is
              bases 1 (a man on first) and 0 out. Bases are bits: 1, 2 and 4.
    rest      the runs still to score in an inning, from each start: shares of
              0, 1, 2 ... runs
    ground    the log odds that an out in play is on the ground: by pitch type,
              side and height, and what each man adds

An out in play is GO on the ground and AO in the air, because only one of them
is a double play. The chance of winning is worked out from `rest` where it is
used (src/data/daily.js); this prints it against Statcast's own as a check.

Writes public/data/daily_tables.json.
"""

from __future__ import annotations

import json
import sys

import numpy as np
import pandas as pd

import pitch_model as pm
import pitch_prepare as prepare

OUT = pm.ML.parent / "public" / "data" / "daily_tables.json"
COLUMNS = ["game_type", "game_pk", "at_bat_number", "pitch_number", "inning", "inning_topbot", "outs_when_up",
           "on_1b", "on_2b", "on_3b", "bat_score", "fld_score", "post_bat_score", "events", "bb_type", "bat_win_exp",
           "batter", "pitcher", "stand", "p_throws", "game_year"]
IN_PLAY_OUT = {"field_out", "force_out", "grounded_into_double_play", "sac_fly", "fielders_choice_out",
               "double_play", "sac_fly_double_play", "triple_play"}
RARE = 0.02         # a move rarer than this is left out of its list
MOST = 6            # runs in a half-inning, at most, in `rest`


def appearances() -> pd.DataFrame:
    files = sorted((pm.ML / "data" / "raw").glob("*/pitches_*.parquet"))
    d = pd.concat([pd.read_parquet(f, columns=COLUMNS) for f in files], ignore_index=True)
    d = d[d["game_type"] == "R"].sort_values(["game_pk", "at_bat_number", "pitch_number"], kind="stable")
    d = d.drop_duplicates(["game_pk", "at_bat_number"], keep="last").reset_index(drop=True)
    d["bases"] = d["on_1b"].notna() * 1 + d["on_2b"].notna() * 2 + d["on_3b"].notna() * 4
    d["outs"] = d["outs_when_up"].astype(int)
    d["runs"] = (d["post_bat_score"] - d["bat_score"]).clip(0, 4).astype(int)
    half = ["game_pk", "inning", "inning_topbot"]
    after = d.groupby(half, sort=False)
    d["bases2"] = after["bases"].shift(-1)
    d["outs2"] = after["outs"].shift(-1)
    d["final"] = after["post_bat_score"].transform("max")
    # The last man up: the inning is over, or the game is, on a walk-off.
    last = d["bases2"].isna()
    d["walkoff"] = last & (d["inning"] >= 9) & (d["inning_topbot"] == "Bot") & (d["post_bat_score"] > d["fld_score"])
    d.loc[last, ["bases2", "outs2"]] = [0, 3]
    return d


def moves(d) -> dict:
    e = d["events"]
    ground = d["bb_type"] == "ground_ball"
    end = np.select([e.isin(IN_PLAY_OUT) & ground, e.isin(IN_PLAY_OUT), e == "single", e.isin(["double", "triple"])],
                    ["GO", "AO", "1B", "XB"], "")
    q = d[(end != "") & ~d["walkoff"]].assign(end=end[(end != "") & ~d["walkoff"]])
    # An out is an out: a row that says otherwise had something else happen in it.
    q = q[np.where(q["end"].isin(["GO", "AO"]), q["outs2"] > q["outs"], q["outs2"] >= q["outs"])]
    out: dict = {}
    for (bases, outs, kind), g in q.groupby(["bases", "outs", "end"]):
        share = g.groupby(["bases2", "outs2", "runs"]).size() / len(g)
        share = share[share >= RARE]
        share = (share / share.sum()).sort_values(ascending=False)
        out.setdefault(f"{bases}{outs}", {})[kind] = [
            [round(float(p), 4), int(b), int(o), int(r)] for (b, o, r), p in share.items()]
    return out


def rest(d) -> dict:
    """Innings from the ninth on are left out: they stop when the game does."""
    q = d[d["inning"] <= 8]
    more = (q["final"] - q["bat_score"]).clip(0, MOST).astype(int)
    out = {}
    for (bases, outs), g in more.groupby([q["bases"], q["outs"]]):
        out[f"{bases}{outs}"] = np.round(np.bincount(g, minlength=MOST + 1) / len(g), 4).tolist()
    return out


# --- ground balls -----------------------------------------------------------------

def outs_in_play() -> pd.DataFrame:
    raw = pd.concat([pd.read_parquet(f, columns=["game_type", "game_pk", "at_bat_number", "pitch_number", "bb_type", "events"])
                     for f in sorted((pm.ML / "data" / "raw").glob("*/pitches_*.parquet"))], ignore_index=True)
    raw = raw[(raw["game_type"] == "R") & raw["events"].isin(IN_PLAY_OUT) & raw["bb_type"].notna()]
    raw = raw.rename(columns={"game_pk": "game", "at_bat_number": "ab", "pitch_number": "n"})
    d = pd.read_parquet(prepare.OUT, columns=["season", "game", "ab", "n", "batter", "pitcher", "bats", "throws", "type", "z", "what"])
    d = d.merge(raw[["game", "ab", "n", "bb_type"]], on=["game", "ab", "n"])
    d["g"] = (d["bb_type"] == "ground_ball").astype(float)
    d["t"] = d["type"].map({t: i for i, t in enumerate(pm.TYPES)}).astype(int)
    d["same"] = (d["bats"].astype(str) == d["throws"].astype(str)).astype(int)
    d["iz"] = np.clip(np.round((d["z"] - pm.GZ[0]) / 0.15), 0, len(pm.GZ) - 1).astype(int)
    return d.dropna(subset=["z"])


logit = lambda p: np.log(p / (1 - p))
sigmoid = lambda v: 1 / (1 + np.exp(-v))


def league_ground(d) -> np.ndarray:
    """[type, same, height]: a straight line in height for each type and side, pulled
    toward the pitch's own on both sides and then the league's."""
    from numpy.linalg import solve
    def line(q, prior, k):
        """Ridge logistic fit of [level, slope], toward `prior`."""
        x = np.column_stack([np.ones(len(q)), q["z"].clip(-0.6, 1.4) - 0.5])
        b = prior.copy()
        for _ in range(12):
            p = sigmoid(x @ b)
            w = p * (1 - p)
            b = b + solve(x.T @ (x * w[:, None]) + np.eye(2) * k, x.T @ (q["g"].to_numpy() - p) - k * (b - prior))
        return b
    whole = line(d, np.zeros(2), 1e-6)
    out = np.zeros((len(pm.TYPES), 2, len(pm.GZ)))
    height = np.clip(pm.GZ, -0.6, 1.4) - 0.5
    for t in range(len(pm.TYPES)):
        q = d[d["t"] == t]
        both = line(q, whole, 20) if len(q) else whole
        for s in (0, 1):
            r = q[q["same"] == s]
            b = line(r, both, 20) if len(r) else both
            out[t, s] = b[0] + b[1] * height
    return out


def lean(d, base, who, k) -> pd.Series:
    """What each man adds to the log odds, half believed at `k` outs' worth of evidence."""
    p = sigmoid(base)
    g = pd.DataFrame({"who": d[who].to_numpy(), "miss": d["g"].to_numpy() - p, "w": p * (1 - p)}).groupby("who").sum()
    return g["miss"] / (g["w"] + k * 0.24)


def fit(d, kp, kb):
    table = league_ground(d)
    base = table[d["t"], d["same"], d["iz"]]
    arms = lean(d, base, "pitcher", kp)
    bats = lean(d, base + d["pitcher"].map(arms).to_numpy(), "batter", kb)
    arms = lean(d, base + d["batter"].map(bats).to_numpy(), "pitcher", kp)
    return table, arms, bats


def said(d, table, arms, bats):
    return sigmoid(table[d["t"], d["same"], d["iz"]] + d["pitcher"].map(arms).fillna(0).to_numpy() + d["batter"].map(bats).fillna(0).to_numpy())


def loss(g, p):
    return float(-(g * np.log(p) + (1 - g) * np.log(1 - p)).mean())


# --- the check: the chance of winning, against Statcast's ----------------------------

def winning(rest_of):
    """The home side's chance as an inning starts, {(inning, half, lead)}, both sides
    average, and even at the end of nine. The same sum as src/data/daily.js."""
    fresh = rest_of["00"]
    win = {}
    def at(inning, half, lead):
        if inning > 9:
            return 1.0 if lead > 0 else 0.0 if lead < 0 else 0.5
        if inning == 9 and half and lead > 0:
            return 1.0
        key = (inning, half, lead)
        if key not in win:
            win[key] = sum(p * (at(inning + 1, 0, lead + r) if half else at(inning, 1, lead - r)) for r, p in enumerate(fresh))
        return win[key]
    return at


def main() -> int:
    d = appearances()
    table_of, rest_of = moves(d), rest(d)
    print(len(d), "plate appearances")

    at = winning(rest_of)
    q = d[(d["inning"].between(5, 9)) & (d["inning_topbot"] == "Top")].copy()
    q["lead"] = q["fld_score"] - q["bat_score"]
    q = q[q["lead"].between(-3, 3)]
    ours = {}
    for key, g in q.groupby(["inning", "lead", "bases", "outs"]):
        i, lead, bases, outs = map(int, key)
        ours[key] = sum(p * at(i, 1, lead - r) for r, p in enumerate(rest_of[f"{bases}{outs}"]))
    won = d.groupby("game_pk").agg(home=("inning", "size"))   # placeholder for the index
    ends = d.groupby("game_pk").tail(1)
    home = np.where(ends["inning_topbot"] == "Bot", ends["post_bat_score"] > ends["fld_score"], ends["fld_score"] > ends["post_bat_score"])
    won["home"] = pd.Series(home, index=ends["game_pk"].to_numpy())
    q["won"] = q["game_pk"].map(won["home"]).astype(float)
    q["ours"] = [ours[k] for k in zip(q["inning"], q["lead"], q["bases"], q["outs"])]
    print("chance of winning, top of the 5th to 9th within three runs:")
    print(q.groupby(pd.cut(q["ours"], np.linspace(0, 1, 11)), observed=True).agg(n=("won", "size"), said=("ours", "mean"), was=("won", "mean")).round(3))

    o = outs_in_play()
    old, new = o[o["season"] < o["season"].max()], o[o["season"] == o["season"].max()]
    print(f"outs in play {len(o)}, on the ground {o['g'].mean():.3f}")
    best = min(((loss(new["g"], said(new, *fit(old, kp, kb))), kp, kb) for kp in (80, 160, 320, 640) for kb in (80, 160, 320, 640)))
    flat = league_ground(old)
    print("newest season, log loss: everyone the same", round(loss(new["g"], np.full(len(new), old["g"].mean())), 4),
          "| pitch and height", round(loss(new["g"], sigmoid(flat[new["t"], new["same"], new["iz"]])), 4), "| and the two men", round(best[0], 4), "at", best[1:])
    p = said(new, *fit(old, *best[1:]))
    print(new.groupby(pd.cut(p, np.linspace(0, 1, 11)), observed=True).agg(n=("g", "size"), was=("g", "mean")).assign(said=pd.Series(p, new.index).groupby(pd.cut(p, np.linspace(0, 1, 11)), observed=True).mean()).round(3))

    table, arms, bats = fit(o[o["season"] >= o["season"].max() - 2], *best[1:])
    whole = lambda s: {str(i): round(float(v), 2) for i, v in s.items() if abs(v) >= 0.005}
    OUT.write_text(json.dumps({
        "season": int(o["season"].max()), "moves": table_of, "rest": rest_of,
        "ground": {"types": pm.TYPES, "at": np.round(table, 2).tolist(), "pitchers": whole(arms), "batters": whole(bats)},
    }, separators=(",", ":")) + "\n", encoding="utf-8")
    print(OUT.name, OUT.stat().st_size // 1024, "KB")
    for k in ("10", "11", "12", "50", "71", "41"):
        print(k, {e: v[:4] for e, v in table_of[k].items()})
    return 0


if __name__ == "__main__":
    sys.exit(main())
