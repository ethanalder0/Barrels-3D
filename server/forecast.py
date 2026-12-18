"""Next season's wRC+ for a hitter, from his bat alone.

The projection uses three things, all of them already on his card:

  * his BAT in each of the last three seasons -- xwOBA plus the batted-ball
    direction adjustment (ratings.DIRECTION_WOBA), put on the wRC+ scale;
  * his CAREER bat, every Statcast season he has (2015 on);
  * his AGE on 30 June of the season projected.

Each season is pulled toward average by its playing time before it counts:
its distance from 100 is multiplied by PA / (PA + LAG_SHRINK), so 150 PA say
less than 650. The career is pooled the same way with CAREER_SHRINK. Age is
three straight pieces: a slope up to PEAK_AGE, another after it, and an extra
one after DECLINE_AGE. The weights are fitted, not chosen -- see
scripts/build_forecast.py, which writes them to models/forecast_hitting.json
together with the band and the backtest that justifies both.

WHY THE BAT ONLY. Feeding last season's actual wRC+ back in helps a little
(the typical miss falls from about 21.8 to 21.7 wRC+ points in the backtest):
it carries skills the bat does not measure, such as infield hits from speed
and getting hit by pitches. It also brings back last season's luck, for a gain
that small. Projecting from the bat alone says what his quality of contact and
approach are worth. Speed and hit-by-pitch inputs of their own would be the
cleaner way to add what the bat misses.

NO PARK FACTORS. The target, wRC+, is already park-adjusted, and xwOBA is
judged off the bat, so the park never enters the inputs. Applying a park
factor would correct for it twice. What is left is the side of the park: one
factor per stadium cannot know that a left-handed pull hitter in New York gets
a short porch a right-hander does not.

WHAT IT CANNOT DO YET. A rookie with no MLB plate appearances in the last three
seasons gets no projection. The rate is turned into a season -- plate
appearances and WAR -- by forecast_war.py.

THE BAND is the middle 80% of where his wRC+ would land over a full season
(BAND_PA plate appearances), fitted from the backtest's misses: a fixed part
plus luck in the season itself, which shrinks with plate appearances. A term
for how little is known about him was tried and dropped: thin histories do
miss by more, but they come with fewer plate appearances, and the luck term
already covers them -- the band holds 80-81% for every career length up to
3,000 PA, and 76% beyond (veterans' declines are the least predictable).
"""

from __future__ import annotations

import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from functools import lru_cache
from pathlib import Path
from statistics import NormalDist

import mlb_api
import model_files
import ratings
import statcast

FIRST_SEASON = 2015          # the first season with xwOBA
LAG_SHRINK = 200.0           # PA of league average blended into each season
CAREER_SHRINK = 400.0        # ... and into the career
PEAK_AGE = 27
DECLINE_AGE = 32
LAGS = (1, 2, 3)
# The wOBA -> wRC+ line for a season is fitted on hitters with this many PA.
MAP_MIN_PA = 100
# League averages of the direction rates: hitters with this many PA (150 in the
# 60-game 2020 season), the pool the direction weights were fitted on.
MU_MIN_PA = 300
MU_MIN_PA_SHORT = {2020: 150}
BAND = 0.80
BAND_PA = 600
FEATURES = ("lag1", "lag2", "lag3", "career", "young", "older", "decline")
MODEL_PATH = Path(__file__).resolve().parent / "models" / "forecast_hitting.json"

PAST_TTL = 7 * 24 * 3600.0
CURRENT_TTL = 6 * 3600.0
FETCH_WORKERS = 4

_DIRECTION_FIELDS = {"pullAir": "pullAirPct", "pullGB": "pullGbPct", "gbRate": "gbPct"}


# --- a season of bats ---------------------------------------------------------

class SeasonBat:
    """One season's bats on the wRC+ scale.

    rows:  pid -> {pa, xwoba, woba, pullAir, pullGB, gbRate}
    wrc:   pid -> actual wRC+ (MLB's, park-adjusted)
    parts: pid -> his WAR and its parts in runs (MLB's sabermetrics: batting,
           fielding, baseRunning, positional, wLeague, replacement, rar, war)
    """

    def __init__(self, season: int, rows: dict, wrc: dict, parts: dict | None = None):
        self.season, self.rows, self.wrc, self.parts = season, rows, wrc, parts or {}
        floor = MU_MIN_PA_SHORT.get(season, MU_MIN_PA)
        self.mu = {}
        for key in _DIRECTION_FIELDS:
            vals = [r[key] for r in rows.values() if (r["pa"] or 0) >= floor and r.get(key) is not None]
            self.mu[key] = sum(vals) / len(vals) if vals else None
        self.map = self._fit_map()

    def _fit_map(self):
        """wRC+ = a + b * wOBA for this season, PA-weighted. It carries the
        season's league average and run environment, so a bat from 2016 and
        one from 2026 land on the same scale."""
        pts = [(r["woba"], self.wrc[p], r["pa"]) for p, r in self.rows.items()
               if r.get("woba") is not None and self.wrc.get(p) is not None and (r["pa"] or 0) >= MAP_MIN_PA]
        if len(pts) < 50:
            return None
        sw = sum(w for _, _, w in pts)
        mx = sum(x * w for x, _, w in pts) / sw
        my = sum(y * w for _, y, w in pts) / sw
        sxx = sum(w * (x - mx) ** 2 for x, _, w in pts)
        sxy = sum(w * (x - mx) * (y - my) for x, y, w in pts)
        b = sxy / sxx
        return my - b * mx, b

    def direction(self, pid) -> float:
        """The direction adjustment in wOBA, as in ratings, against this season's league."""
        row = self.rows.get(pid) or {}
        total = 0.0
        for key, weight in ratings.DIRECTION_WOBA.items():
            v, mu = row.get(key), self.mu.get(key)
            if v is not None and mu is not None:
                total += weight * (v - mu)
        return total

    def bat(self, pid):
        """(bat on the wRC+ scale, PA), or None."""
        row = self.rows.get(pid)
        if not row or self.map is None or row.get("xwoba") is None or not row.get("pa"):
            return None
        a, b = self.map
        return a + b * (row["xwoba"] + self.direction(pid)), row["pa"]

    def war_scale(self, min_pa: int = 50) -> dict | None:
        """How this season's WAR turned runs into wins, from MLB's own parts:
        batting runs per wRC+ point per PA (the league's runs per PA, in
        effect), league and replacement runs per PA, and runs per win. None
        without the parts."""
        pts = [(r["pa"], self.parts[p]) for p, r in self.rows.items()
               if (r.get("pa") or 0) >= min_pa and p in self.parts
               and self.parts[p].get("wRcPlus") is not None and self.parts[p].get("batting") is not None]
        if len(pts) < 50:
            return None
        lift = sum((s["wRcPlus"] - 100) / 100 * pa for pa, s in pts)
        war = sum(s.get("war") or 0.0 for _, s in pts)
        if not lift or not war:
            return None
        return {"battingRuns": sum(s["batting"] for _, s in pts) / lift,
                "replacementPerPA": sum((s.get("wLeague") or 0.0) + (s.get("replacement") or 0.0) for _, s in pts)
                                    / sum(pa for pa, _ in pts),
                "runsPerWin": sum(s.get("rar") or 0.0 for _, s in pts) / war}


WAR_PARTS = ("war", "batting", "fielding", "baseRunning", "positional", "wLeague", "replacement", "rar", "wRcPlus")


def _load(season: int) -> SeasonBat:
    sc = statcast.SeasonStatcast(season)
    statcast._load_batting(sc)
    try:
        statcast._load_batted_ball(sc)
    except Exception as exc:  # direction is a refinement: lose it, keep the bat
        sys.stderr.write(f"[forecast] {season} batted-ball board failed: {type(exc).__name__}: {exc}\n")
    rows = {}
    for pid, b in sc.batting.items():
        bb = sc.battedBall.get(pid) or {}
        rows[pid] = {"pa": b.get("pa"), "xwoba": b.get("xwoba"), "woba": b.get("woba"),
                     **{k: bb.get(f) for k, f in _DIRECTION_FIELDS.items()}}
    wrc, parts = {}, {}
    for split in mlb_api.get_season_stats_all("sabermetrics", season):
        pid = str(((split.get("player") or {}).get("id")) or "")
        stat = split.get("stat") or {}
        if not pid:
            continue
        if stat.get("wRcPlus") is not None:
            wrc[pid] = stat["wRcPlus"]
        parts[pid] = {k: stat.get(k) for k in WAR_PARTS}
    return SeasonBat(season, rows, wrc, parts)


_seasons: dict[int, tuple[float, SeasonBat]] = {}
_locks: dict[int, threading.Lock] = {}
_locks_guard = threading.Lock()


def season(year: int) -> SeasonBat | None:
    """A season's bats, cached. None if it could not be fetched and none is held."""
    with _locks_guard:
        lock = _locks.setdefault(year, threading.Lock())
    with lock:
        hit = _seasons.get(year)
        ttl = PAST_TTL if year < datetime.now().year else CURRENT_TTL
        if hit and time.monotonic() - hit[0] < ttl:
            return hit[1]
        try:
            built = _load(year)
        except Exception as exc:
            sys.stderr.write(f"[forecast] season {year} failed: {type(exc).__name__}: {exc}\n")
            return hit[1] if hit else None
        _seasons[year] = (time.monotonic(), built)
        return built


def history(through: int) -> dict[int, SeasonBat]:
    """Every Statcast season up to and including `through`, fetched in parallel."""
    years = list(range(FIRST_SEASON, through + 1))
    with ThreadPoolExecutor(max_workers=FETCH_WORKERS) as pool:
        got = dict(zip(years, pool.map(season, years)))
    return {y: s for y, s in got.items() if s is not None}


# --- the model ------------------------------------------------------------------

def age_on(birth: str, year: int) -> int | None:
    """Age on 30 June, the usual baseball convention."""
    try:
        born = date.fromisoformat(birth[:10])
    except (TypeError, ValueError):
        return None
    return year - born.year - ((6, 30) < (born.month, born.day))


def features(seasons: dict[int, SeasonBat], pid: str, target: int, age: int):
    """(feature values in FEATURES order, career PA), or None when he has no
    bat in the three seasons before `target`."""
    pid = str(pid)
    lags, found = [], False
    for k in LAGS:
        s = seasons.get(target - k)
        got = s.bat(pid) if s else None
        found = found or got is not None
        lags.append(0.0 if got is None else (got[0] - 100.0) * got[1] / (got[1] + LAG_SHRINK))
    if not found:
        return None
    num = den = 0.0
    for year, s in seasons.items():
        if year < target:
            got = s.bat(pid)
            if got is not None:
                num += got[1] * (got[0] - 100.0)
                den += got[1]
    career = num / (den + CAREER_SHRINK)
    young = min(age, PEAK_AGE) - PEAK_AGE
    older = max(age, PEAK_AGE) - PEAK_AGE
    decline = max(age, DECLINE_AGE) - DECLINE_AGE
    return [*lags, career, young, older, decline], den


def predict(model: dict, values: list) -> float:
    coef = model["coef"]
    return coef["const"] + sum(coef[name] * v for name, v in zip(FEATURES, values))


def band_sd(model: dict, pa: float = BAND_PA) -> float:
    """Standard deviation of his wRC+ over `pa` plate appearances: a fixed part
    plus the season's luck, which shrinks with plate appearances."""
    b = model["band"]
    return max(b["c0"] + b["c1"] / pa, 1.0) ** 0.5


@lru_cache(maxsize=1)
def load_model() -> dict | None:
    return model_files.load_json(MODEL_PATH, "forecast")


def forecast(person_id, birth: str | None, season_year: int) -> dict | None:
    """His wRC+ projection for the season after `season_year`, for the card.

    Never raises: a projection is a supporting number, and its absence costs
    one line on the card, never the card.
    """
    target = season_year + 1
    try:
        model = load_model()
        age = age_on(birth, target) if birth else None
        if model is None or age is None:
            return None
        seasons = history(season_year)
        got = features(seasons, str(person_id), target, age)
        if got is None:
            return {"season": target, "wrcPlus": None,
                    "note": "No MLB plate appearances in the last three seasons to project from."}
        values, career_pa = got
        mid = predict(model, values)
        z = NormalDist().inv_cdf(0.5 + BAND / 2)
        sd = band_sd(model)
        out = {"season": target, "wrcPlus": round(mid), "band": [round(mid - z * sd), round(mid + z * sd)],
               "bandLevel": round(BAND * 100), "bandPA": BAND_PA, "age": age,
               "careerPA": round(career_pa)}
        # A projection for a season already played (or under way) can be
        # checked: show what he did, with the PA it came in.
        if target <= datetime.now().year:
            actual = season(target)
            row = actual.rows.get(str(person_id)) if actual else None
            if row and row.get("pa") and actual.wrc.get(str(person_id)) is not None:
                out["actual"] = {"wrcPlus": round(actual.wrc[str(person_id)]), "pa": round(row["pa"])}
                war = (actual.parts.get(str(person_id)) or {}).get("war")
                out["actual"]["war"] = None if war is None else round(war, 1)
        # Plate appearances and WAR on top of the rate (forecast_war.py). Its
        # own failure costs those two numbers, never the wRC+.
        import forecast_war
        forecast_war.extend(out, str(person_id), mid, seasons, target, age)
        return out
    except Exception as exc:
        sys.stderr.write(f"[forecast] {person_id} {season_year}: {type(exc).__name__}: {exc}\n")
        return None


def warm(season_year: int) -> None:
    """Fetch every season the projection reads, ahead of the first card."""
    history(season_year)
