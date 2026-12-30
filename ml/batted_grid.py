"""What a batted ball usually is, for batting practice in the browser.

    python ml/batted_grid.py

Reads ml/models/outcome_lgbm.txt (the model behind the card's expected stats) and
writes public/data/batted.json: for every exit velocity, launch angle and
direction on a grid, for each side of the plate, the one thing that ball is most
often -- 0 an out, or 1, 2 or 3 bases. The game has no luck in it, so the same
ball is always the same thing.

Home runs are left out of the question here. Whether a ball leaves is up to the
park's wall, which the game flies it at, so each answer is for a ball that did not.
"""

from __future__ import annotations

import json
from pathlib import Path

import lightgbm as lgb
import numpy as np
from scipy.ndimage import gaussian_filter

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "ml" / "models" / "outcome_lgbm.txt"
TARGET = ROOT / "public" / "data" / "batted.json"

VELO = {"from": 40, "step": 2, "n": 41}
ANGLE = {"from": -40, "step": 2, "n": 56}
PULL = {"from": -45, "step": 5, "n": 19}
BLUR = (1.0, 1.0, 0.6)  # squares: the trees' edges are ragged, and a ragged edge would feel like luck


def line(axis: dict) -> np.ndarray:
    return axis["from"] + axis["step"] * np.arange(axis["n"], dtype=float)


def main() -> None:
    model = lgb.Booster(model_str=SOURCE.read_text(encoding="utf-8"))  # text mode: git may check it out with CRLF
    velo, angle, pull = np.meshgrid(line(VELO), line(ANGLE), line(PULL), indexing="ij")
    bases = {}
    for side, left in (("R", 0.0), ("L", 1.0)):
        rows = np.column_stack([velo.ravel(), angle.ravel(), pull.ravel(), np.full(velo.size, left)])
        odds = model.predict(rows).reshape(*velo.shape, 5)
        odds = np.stack([gaussian_filter(odds[..., k], BLUR, mode="nearest") for k in range(4)], axis=-1)
        hit = odds[..., 1:].sum(axis=-1) > odds[..., 0]
        what = np.where(hit, 1 + odds[..., 1:].argmax(axis=-1), 0)
        bases[side] = "".join(map(str, what.ravel()))
        print(side, {k: round(float((what == k).mean()), 3) for k in range(4)})
        if side == "R":
            for v in (70, 80, 90, 96, 102, 108, 114):
                print(f"\n{v} mph, launch angle down, oppo to pull across")
                for a in range(-12, 45, 4):
                    row = what[(v - VELO["from"]) // VELO["step"], (a - ANGLE["from"]) // ANGLE["step"]]
                    print(f"{a:4d}  {''.join('.123'[k] for k in row)}")
    TARGET.write_text(json.dumps({"velo": VELO, "angle": ANGLE, "pull": PULL, "bases": bases}, separators=(",", ":")), encoding="utf-8")
    print(f"\n{TARGET.relative_to(ROOT)}: {TARGET.stat().st_size / 1000:.0f} kB")


if __name__ == "__main__":
    main()
