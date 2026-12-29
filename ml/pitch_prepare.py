"""Build the table the pitch-by-pitch odds are fitted on.

    python ml/pitch_prepare.py

Reads the pitches fetch.py saved and writes ml/data/pitches.parquet: one row per
regular-season pitch, with who threw it to whom, the count, what it was, where
it crossed, the pitch before it, and what happened to it.

WHAT HAPPENED is one of seven things: ball, called strike, hit batter, whiff,
foul, in play. A foul tip is a whiff, as it is scored and as the replay shows
it. Bunts, pitchouts and intentional balls are left out: they are not what the
odds are about.

WHERE IT CROSSED is the front edge of the plate in every season, worked out from
the tracked flight. Savant's plate_x / plate_z moved to the middle of the plate
in 2026 (see _crossing in server/pitcher_strikeouts.py), which would read as
every pitcher throwing an inch lower that year.

`x` is feet from the middle of the plate, plus toward the batter's far side, so
"away" is one number for lefties and righties. `z` is height within the batter's
zone, 0 at the bottom and 1 at the top. THE ZONE is the one measured for him in
2026, when it became a fixed share of his height, applied to every season; a
batter who did not play that year gets his old average, moved by what the change
moved everyone else.

A BALL IN PLAY also gets the odds of each result from the contact itself
(outcome_lgbm, ml/train.py): speed, launch angle and spray. Those settle far
sooner than the results do.
"""

from __future__ import annotations

import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd

ML = Path(__file__).resolve().parent
RAW = ML / "data" / "raw"
OUT = ML / "data" / "pitches.parquet"
OUTCOME_MODEL = ML / "models" / "outcome_lgbm.txt"

TYPES = ["FF", "SI", "FC", "SL", "ST", "SV", "CU", "CH", "FS", "KN"]
# Rare names for a pitch we have: knuckle curve and slow curve, forkball, screwball.
ALSO = {"KC": "CU", "CS": "CU", "FO": "FS", "SC": "CH"}
FLIGHT = ["release_pos_x", "release_pos_y", "release_pos_z", "vx0", "vy0", "vz0", "ax", "ay", "az"]
COLUMNS = ["game_type", "game_date", "game_pk", "at_bat_number", "pitch_number", "batter", "pitcher", "stand",
           "p_throws", "pitch_type", "description", "events", "des", "balls", "strikes", "plate_x", "plate_z",
           "sz_top", "sz_bot", "release_speed", "pfx_x", "pfx_z", "delta_run_exp", *FLIGHT]
WHAT = {
    "ball": "ball", "blocked_ball": "ball", "called_strike": "called", "hit_by_pitch": "hbp",
    "swinging_strike": "whiff", "swinging_strike_blocked": "whiff", "foul_tip": "whiff",
    "foul": "foul", "hit_into_play": "inplay",
}
PLATE_FRONT = 17 / 12
RESULTS = ["out", "1B", "2B", "3B", "HR"]


def crossing(d: pd.DataFrame) -> tuple[np.ndarray, np.ndarray]:
    """Feet across and up at the front edge of the plate."""
    x, y, z, vx, vy, vz, ax, ay, az = (d[c].to_numpy(float) for c in FLIGHT)

    def when(feet):
        return (-vy - np.sqrt(np.maximum(0, vy * vy - 2 * ay * (50 - feet)))) / ay

    a, b = when(y), when(PLATE_FRONT)
    px = x + vx * (b - a) + ax * (b * b - a * a) / 2
    pz = z + vz * (b - a) + az * (b * b - a * a) / 2
    return (np.where(np.isfinite(px), px, d["plate_x"].to_numpy(float)),
            np.where(np.isfinite(pz), pz, d["plate_z"].to_numpy(float)))


def season_table(season: int) -> pd.DataFrame:
    d = pd.concat([pd.read_parquet(f, columns=COLUMNS) for f in sorted((RAW / str(season)).glob("pitches_*.parquet"))],
                  ignore_index=True)
    d = d[d["game_type"] == "R"].drop_duplicates(["game_pk", "at_bat_number", "pitch_number"])
    d = d.sort_values(["game_pk", "at_bat_number", "pitch_number"]).reset_index(drop=True)
    d["pitch_type"] = d["pitch_type"].replace(ALSO)
    px, pz = crossing(d)
    out = pd.DataFrame({
        "season": np.int16(season),
        "date": pd.to_datetime(d["game_date"]),
        "game": d["game_pk"].astype(np.int32), "ab": d["at_bat_number"].astype(np.int16),
        "n": d["pitch_number"].astype(np.int16),
        "batter": d["batter"].astype(np.int32), "pitcher": d["pitcher"].astype(np.int32),
        "bats": d["stand"].astype(str), "throws": d["p_throws"].astype(str),
        "type": d["pitch_type"].astype(str), "what": d["description"].map(WHAT),
        "event": d["events"].astype(str),
        "balls": d["balls"].astype(np.int8), "strikes": d["strikes"].astype(np.int8),
        "px": px.astype(np.float32), "pz": pz.astype(np.float32),
        "top": d["sz_top"].astype(np.float32), "bot": d["sz_bot"].astype(np.float32),
        "velo": d["release_speed"].astype(np.float32),
        "hb": d["pfx_x"].astype(np.float32), "vb": d["pfx_z"].astype(np.float32),
        "rv": d["delta_run_exp"].astype(np.float32),
        "bunt": d["des"].str.contains("bunt", case=False, na=False).astype(bool),
    })
    before = out.groupby(["game", "ab"])["type"].shift(1)
    out["before"] = before.where(before.isin(TYPES), "")
    return out


def fixed_zone(d: pd.DataFrame) -> pd.DataFrame:
    new = d[d["season"] == 2026].groupby("batter")[["top", "bot"]].median()
    old = d[d["season"] < 2026].groupby("batter")[["top", "bot"]].mean()
    both = new.add_suffix("_new").join(old.add_suffix("_old"), how="inner")
    for edge in ("top", "bot"):
        move = (both[f"{edge}_new"] - both[f"{edge}_old"]).mean()
        print(f"zone {edge}: 2026 is {move:+.3f} ft from before")
        d[edge] = d["batter"].map(new[edge].reindex(new.index.union(old.index)).fillna(old[edge] + move))
    return d


def contact_odds(d: pd.DataFrame) -> pd.DataFrame:
    bip = pd.read_parquet(ML / "data" / "bip.parquet")
    # Read as text: a Windows checkout can give the file CRLF, which LightGBM refuses.
    model = lgb.Booster(model_str=OUTCOME_MODEL.read_text(encoding="utf-8"))
    odds = model.predict(np.column_stack([bip["launch_speed"], bip["launch_angle"], bip["spray_pull"],
                                          (bip["stand"] == "L").astype(float)]).astype(float))
    e = pd.DataFrame(odds.astype(np.float32), columns=[f"x{r}" for r in RESULTS])
    e["game"], e["ab"], e["n"] = (bip[c].to_numpy(np.int64) for c in ("game_pk", "at_bat_number", "pitch_number"))
    e["result"] = bip["outcome"].astype(str).to_numpy()
    return d.merge(e, on=["game", "ab", "n"], how="left")


def main() -> int:
    seasons = sorted(int(p.name) for p in RAW.iterdir() if p.is_dir() and p.name.isdigit())
    with ProcessPoolExecutor(max_workers=min(4, len(seasons))) as pool:
        d = pd.concat(pool.map(season_table, seasons), ignore_index=True)
    print(f"{len(d):,} pitches")
    d = fixed_zone(d)
    d["x"] = (d["px"] * np.where(d["bats"] == "R", 1, -1)).astype(np.float32)
    d["z"] = ((d["pz"] - d["bot"]) / (d["top"] - d["bot"])).astype(np.float32)
    keep = d["what"].notna() & d["type"].isin(TYPES) & ~d["bunt"] & d["x"].notna() & d["z"].notna()
    keep &= d["balls"].between(0, 3) & d["strikes"].between(0, 2)
    d = d[keep].drop(columns=["bunt", "top", "bot"]).reset_index(drop=True)
    print(f"{len(d):,} kept")
    d = contact_odds(d)
    for c in ("bats", "throws", "type", "what", "before"):
        d[c] = d[c].astype("category")
    d.to_parquet(OUT, index=False)
    print(d.groupby("season", observed=True)["what"].value_counts(normalize=True).unstack().round(4).to_string())
    played = d[d["what"] == "inplay"]
    print("in play without contact odds:", f"{played['xHR'].isna().mean():.3%}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
