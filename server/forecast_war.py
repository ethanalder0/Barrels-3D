"""Next season's plate appearances and WAR for a position player, built the way WAR is.

WAR for a hitter is a sum of runs, divided by the runs a win costs. MLB's
stats API publishes every hitter's WAR in those parts (FanGraphs' version):
batting, fielding, baserunning, positional, league and replacement. So the
projection makes each part and adds them up, rather than fitting WAR whole:

  PLATE APPEARANCES  for a healthy season: his last three seasons of PA (2020
                     stretched to 162 games), age on each side of the prime,
                     and his projected wRC+, alone and against last season's
                     PA (a better hitter keeps his job). Fitted only on
                     seasons spent off the injured list, as the pitchers'
                     innings are: for one player a full season is the likely
                     outcome, and the injuries go into the WAR band.
                     A season cut short by the injured list is not his
                     workload: when last season had a stint, the larger of it
                     and the season before stands in for it, beside a term
                     for the stint. Without it Judge, 285 PA in 2026 after
                     679 and 704, projected to 416; regulars who hit well
                     coming back from such a season got 613 on average, and
                     this gives them 593. It costs under 2 PA of typical
                     miss over everyone, and is unbiased over the 1,042
                     hitters coming off an injured-list season.
  BATTING            his projected wRC+ (forecast.py) over those PA:
                     (wRC+ - 100) / 100 x the runs a PA is worth.
  FIELDING           Statcast's fielding run value per PA in each of the last
                     three seasons, each pulled toward 0 by PA / (PA + SHRINK),
                     and a decline past PEAK_AGE. Fitted on next season's
                     fielding runs in MLB's WAR, so its scale is theirs.
  BASERUNNING        Statcast's baserunning run value per PA in each of the
                     last three seasons, shrunk the same way, and his latest
                     sprint speed against the league. Age adds nothing once
                     sprint speed is in.
  POSITIONAL         the standard adjustment (ratings.POSITION_RUNS) for where
                     he played last, prorated by his defensive outs, the rest
                     as DH -- as on the card, over his projected PA. A man
                     whose club is moving him (planned_positions.py) gets the
                     new position's, and his fielding is what he should save there.
  LEAGUE, REPLACEMENT a fixed number of runs per PA, read off last season.

Runs per win, the runs a PA is worth and the replacement runs per PA are read
from last season's WAR (forecast.SeasonBat.war_scale), so a change in the run
environment carries through.

WHY STATCAST AND NOT PAST WAR. Like the bat, fielding and running are
projected from the skills on the card. MLB's own past fielding and
baserunning runs gain almost nothing as extra inputs (0.14 and 0.03 runs a
season in the backtest). The weights are fitted by scripts/build_forecast_war.py
into models/forecast_war.json, with the backtest that justifies them.

THE BAND is the middle 80% of how past projections with as many PA turned
out, every season in, injured ones too, read off the backtest rather than
assumed symmetric. The projection is a healthy season, so it reaches further
below than above.
"""

from __future__ import annotations

import sys
import threading
import time
from datetime import datetime
from functools import lru_cache
from pathlib import Path

import forecast
import mlb_api
import model_files
import planned_positions
import ratings
import statcast

FIELD_FIRST_SEASON = 2016     # Savant's fielding run value has no runs before this
LAGS = (1, 2, 3)
STRETCH = {2020: 162 / 60}    # a 60-game season, stretched to a full one
SHRINK = 300.0                # PA of an average fielder / runner blended into each season
RATE_PA = 600.0               # fielding and running rates are runs per this many PA
PEAK_AGE = 27
YOUNG_AGE, OLD_AGE = 26, 30   # playing time rises to one and falls past the other
# The most a healthy everyday hitter gets. The fit is a straight line, and a
# great bat with a full season behind him runs past it: hitters projected at
# wRC+ 140+ after 650-plus PA got 674 to 711 the next healthy season.
MAX_PA = 700.0
BAND = 0.80

PA_FEATURES = ("pa1", "pa2", "pa3", "young", "aging", "wrc", "wrcPa1", "il1")
FIELDING_FEATURES = ("fld1", "fld2", "fld3", "older")
RUNNING_FEATURES = ("br1", "br2", "br3", "speed")
MODEL_PATH = Path(__file__).resolve().parent / "models" / "forecast_war.json"

PAST_TTL = 7 * 24 * 3600.0
CURRENT_TTL = 6 * 3600.0

# scripts/build_forecast_war.py sets this: load only the three Savant boards
# the projection reads, instead of every board the card needs.
LIGHT = False


# --- a season of gloves and legs ---------------------------------------------------

class SeasonField:
    """One season's fielding and running.

    rows: pid -> {fieldRuns, outsByPos, runRuns, sprintSpeed}
    speedMu: the league's average sprint speed
    """

    def __init__(self, season: int, rows: dict):
        self.season, self.rows = season, rows
        speeds = [r["sprintSpeed"] for r in rows.values() if r.get("sprintSpeed")]
        self.speedMu = sum(speeds) / len(speeds) if speeds else None


def from_statcast(season: int, sc) -> SeasonField:
    rows: dict[str, dict] = {}
    for pid, r in sc.frv.items():
        rows.setdefault(pid, {}).update({"fieldRuns": r.get("totalRuns") if season >= FIELD_FIRST_SEASON else None,
                                         "outsByPos": r.get("outsByPos") or {}})
    for pid, r in sc.baserunning.items():
        rows.setdefault(pid, {})["runRuns"] = r.get("runs")
    for pid, r in sc.running.items():
        rows.setdefault(pid, {})["sprintSpeed"] = r.get("sprintSpeed")
    return SeasonField(season, rows)


def _savant(year: int):
    if LIGHT:
        sc = statcast.SeasonStatcast(year)
        for load in (statcast._load_frv, statcast._load_baserunning, statcast._load_running):
            try:
                load(sc)
            except Exception as exc:  # one board costs its own part, not the season
                sys.stderr.write(f"[forecast_war] {year} {load.__name__} failed: {type(exc).__name__}: {exc}\n")
        return sc
    # The card's own seasons: the ratings have usually fetched these already.
    if year >= datetime.now().year:
        return statcast.season(year)[0]
    sc = statcast.history(year)
    if sc is None:
        raise RuntimeError(f"no Statcast for {year}")
    return sc


_seasons: dict[int, tuple[float, SeasonField]] = {}
_locks: dict[int, threading.Lock] = {}
_locks_guard = threading.Lock()


def season(year: int) -> SeasonField | None:
    """A season's fielding and running, cached. None if it could not be fetched and none is held."""
    with _locks_guard:
        lock = _locks.setdefault(year, threading.Lock())
    with lock:
        hit = _seasons.get(year)
        ttl = PAST_TTL if year < datetime.now().year else CURRENT_TTL
        if hit and time.monotonic() - hit[0] < ttl:
            return hit[1]
        try:
            built = from_statcast(year, _savant(year))
        except Exception as exc:
            sys.stderr.write(f"[forecast_war] season {year} failed: {type(exc).__name__}: {exc}\n")
            return hit[1] if hit else None
        _seasons[year] = (time.monotonic(), built)
        return built


def lags_for(target: int) -> dict[int, SeasonField]:
    """The three seasons before `target`."""
    got = {target - k: season(target - k) for k in LAGS if target - k >= forecast.FIRST_SEASON}
    return {y: s for y, s in got.items() if s is not None}


# --- features ----------------------------------------------------------------------

def _pa(bats: dict, pid: str, year: int) -> float:
    """His PA in `year`, stretched to a full season in 2020."""
    s = bats.get(year)
    return ((s.rows.get(pid) or {}).get("pa") or 0.0) * STRETCH.get(year, 1.0) if s else 0.0


def pa_features(bats: dict, pid: str, target: int, age: int, wrc: float, injured: bool) -> list[float]:
    """Healthy-season PA inputs in PA_FEATURES order. injured: he had an
    injured-list stint last season, so last season's PA is not his workload."""
    pa = [_pa(bats, pid, target - k) for k in LAGS]
    if injured:
        pa[0] = max(pa[0], pa[1])
    lift = wrc - 100.0
    return [*pa, max(YOUNG_AGE - age, 0), max(age - OLD_AGE, 0), lift, lift * pa[0] / RATE_PA,
            1.0 if injured else 0.0]


def _rate(bats: dict, fields: dict, pid: str, year: int, key: str) -> float:
    """His runs of `key` per RATE_PA in `year`, pulled toward 0 by PA / (PA + SHRINK)."""
    f = fields.get(year)
    runs = ((f.rows.get(pid) or {}).get(key) if f else None) or 0.0
    return runs * STRETCH.get(year, 1.0) / (_pa(bats, pid, year) + SHRINK) * RATE_PA


def fielding_features(bats: dict, fields: dict, pid: str, target: int, age: int) -> list[float]:
    return [*(_rate(bats, fields, pid, target - k, "fieldRuns") for k in LAGS), max(age - PEAK_AGE, 0)]


def running_features(bats: dict, fields: dict, pid: str, target: int) -> list[float]:
    speed = 0.0
    for k in (1, 2):                       # his latest sprint speed, against that season's league
        f = fields.get(target - k)
        v = (f.rows.get(pid) or {}).get("sprintSpeed") if f else None
        if v and f.speedMu:
            speed = v - f.speedMu
            break
    return [*(_rate(bats, fields, pid, target - k, "runRuns") for k in LAGS), speed]


def field_time(bats: dict, fields: dict, pid: str, target: int) -> tuple[dict, float]:
    """(his defensive outs at each position, the share of his time they cover)
    in the latest season he played at all."""
    for k in LAGS:
        year = target - k
        pa = _pa(bats, pid, year) / STRETCH.get(year, 1.0)
        f = fields.get(year)
        outs = {p: o for p, o in (((f.rows.get(pid) or {}).get("outsByPos") if f else None) or {}).items() if o}
        fielded = sum(outs.values())
        if pa <= 0 and fielded <= 0:
            continue
        return outs, min(1.0, fielded / (ratings.OUTS_PER_PA * pa)) if pa > 0 else 1.0
    return {}, 0.0


def position_runs(bats: dict, fields: dict, pid: str, target: int) -> float:
    """His positional adjustment per full season (ratings.SEASON_PA PA): where
    he played last, or is to play now, and the rest of his time as DH."""
    outs, share = field_time(bats, fields, pid, target)
    planned, fielded = planned_positions.at(pid, target), sum(outs.values())
    if planned:
        played = ratings.POSITION_RUNS[planned]
    else:
        played = sum(ratings.POSITION_RUNS[p] * o for p, o in outs.items()) / fielded if fielded else 0.0
    return played * share + ratings.POSITION_RUNS["DH"] * (1.0 - share)


# --- the projection -------------------------------------------------------------------

def parts(scale: dict, wrc: float, pa: float, field_rate: float, run_rate: float, pos: float) -> dict:
    """His runs in each part of WAR over `pa`, and the WAR they add up to."""
    runs = {"batting": scale["battingRuns"] * (wrc - 100.0) / 100.0 * pa,
            "fielding": field_rate * pa / RATE_PA,
            "baserunning": run_rate * pa / RATE_PA,
            "positional": pos * pa / ratings.SEASON_PA,
            "replacement": scale["replacementPerPA"] * pa}
    total = sum(runs.values())
    return {"runs": runs, "total": total, "war": total / scale["runsPerWin"], "runsPerWin": scale["runsPerWin"]}


def war_band(model: dict, pa: float, war: float) -> list[float]:
    """The middle 80% of how past projections with this many PA turned out."""
    for step in model["warBand"]:
        if pa < step["maxPA"]:
            return [war + step["lo"], war + step["hi"]]
    step = model["warBand"][-1]
    return [war + step["lo"], war + step["hi"]]


def project(model: dict, bats: dict, fields: dict, pid: str, target: int, age: int, wrc: float,
            injured: bool) -> dict:
    """The season as numbers, unrounded: PA, each part's runs, WAR."""
    pa = model_files.linear(model["pa"], PA_FEATURES, pa_features(bats, pid, target, age, wrc, injured))
    pa = min(max(pa, 0.0), MAX_PA)
    field_rate = model_files.linear(model["fielding"], FIELDING_FEATURES,
                                    fielding_features(bats, fields, pid, target, age))
    if planned_positions.at(pid, target):
        field_rate = (planned_positions.glove(pid, target) * field_time(bats, fields, pid, target)[1]
                      * RATE_PA / ratings.SEASON_PA)
    run_rate = model_files.linear(model["running"], RUNNING_FEATURES, running_features(bats, fields, pid, target))
    s = bats.get(target - 1)
    scale = (s.war_scale() if s else None) or model["scale"]
    got = parts(scale, wrc, pa, field_rate, run_rate, position_runs(bats, fields, pid, target))
    return {"pa": pa, **got}


@lru_cache(maxsize=1)
def load_model() -> dict | None:
    return model_files.load_json(MODEL_PATH, "forecast_war")


def extend(out: dict, pid: str, wrc: float, bats: dict, target: int, age: int) -> None:
    """Add PA, WAR, its band and its parts to a card's hitter projection.
    Never raises: without them the card keeps its wRC+."""
    try:
        model = load_model()
        if model is None:
            return
        injured = pid in mlb_api.injured_list(target - 1)
        got = project(model, bats, lags_for(target), pid, target, age, wrc, injured)
        lo, hi = war_band(model, got["pa"], got["war"])
        out.update({"pa": round(got["pa"]), "war": round(got["war"], 1),
                    "warBand": [round(lo, 1), round(hi, 1)],
                    "warParts": {k: round(v, 1) for k, v in got["runs"].items()},
                    "runsPerWin": round(got["runsPerWin"], 1)})
        if planned_positions.at(pid, target):
            out["movingTo"] = planned_positions.at(pid, target)
    except Exception as exc:
        sys.stderr.write(f"[forecast_war] {pid} {target}: {type(exc).__name__}: {exc}\n")


def warm(season_year: int) -> None:
    """Fetch the seasons a card's projection reads, ahead of the first card."""
    lags_for(season_year + 1)
