"""Expected playing time next season: plate appearances and innings, for team projections.

A card projects a HEALTHY season (forecast_pitching's innings), because for one
player a full season is the likely outcome. A club needs the opposite: the
average over everyone on it, injuries, demotions and lost jobs included, or
its plate appearances and innings come out too high and too spread among its
stars. These models are fitted on what players actually got the next season,
every season in, a 0 for anyone who did not play.

  Hitters   PA in each of the last three seasons (2020 stretched to 162
            games), age on each side of the prime, and whether he went on the
            injured list last season, alone and against his PA.
  Pitchers  the same in innings, with how much he starts.

The pool is anyone who played in either of the last two seasons. Fitted by
scripts/build_playing_time.py into models/playing_time.json.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

MODEL_PATH = Path(__file__).resolve().parent / "models" / "playing_time.json"
STRETCH = {2020: 162 / 60}
LAGS = (1, 2, 3)
YOUNG_AGE, OLD_AGE = 26, 30
MAX_PA, MAX_IP = 720.0, 230.0

HITTER_FEATURES = ("pa1", "pa2", "pa3", "young", "aging", "il1", "pa1Il")
PITCHER_FEATURES = ("ip1", "ip2", "ip3", "starter", "aging", "il1", "ip1Starter", "ip1Il")


def _age_terms(age: int) -> list[float]:
    return [max(YOUNG_AGE - age, 0), max(age - OLD_AGE, 0)]


def hitter_features(bats: dict, pid: str, target: int, age: int, injured: bool) -> list[float] | None:
    """bats: year -> forecast.SeasonBat. None when he had no PA in the last two seasons."""
    pa = [((bats[target - k].rows.get(pid) or {}).get("pa") or 0) * STRETCH.get(target - k, 1)
          if target - k in bats else 0.0 for k in LAGS]
    if not (pa[0] or pa[1]):
        return None
    il = 1.0 if injured else 0.0
    return [*pa, *_age_terms(age), il, il * pa[0]]


def pitcher_features(arms: dict, pid: str, target: int, age: int, injured: bool,
                     starter: float | None) -> list[float] | None:
    """arms: year -> forecast_pitching.SeasonArms. None when he pitched in neither of the last two seasons."""
    ip = [arms[target - k].full_innings(pid) if target - k in arms else 0.0 for k in LAGS]
    if not (ip[0] or ip[1]):
        return None
    starter = starter or 0.0
    il = 1.0 if injured else 0.0
    return [*ip, starter, _age_terms(age)[1], il, ip[0] * starter, il * ip[0]]


def predict(coef: dict, names, values) -> float:
    return coef["const"] + sum(coef[n] * v for n, v in zip(names, values))


def expected_pa(model: dict, values: list[float]) -> float:
    return min(max(predict(model["hitters"], HITTER_FEATURES, values), 0.0), MAX_PA)


def expected_ip(model: dict, values: list[float]) -> float:
    return min(max(predict(model["pitchers"], PITCHER_FEATURES, values), 0.0), MAX_IP)


_cache: dict = {}


def load_model() -> dict | None:
    if "model" not in _cache:
        try:
            _cache["model"] = json.loads(MODEL_PATH.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            sys.stderr.write(f"[playing_time] no model at {MODEL_PATH}: {exc}\n")
            _cache["model"] = None
    return _cache["model"]
