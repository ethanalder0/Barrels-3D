"""Next season's FIP-, innings and WAR for a pitcher.

Three projections, each a small fitted model, made one after another:

  1. FIP-, from his ABILITY ONLY -- the inputs his card already rates:
     strikeout and walk rates, ground-ball rate, barrels allowed, zone contact
     allowed and Stuff. Each is measured against its own season's league, and
     the last three seasons are pooled: weighted LAG_WEIGHTS by recency and by
     pitches thrown, with PITCH_SHRINK pitches of league average blended in.
     Age (three straight pieces, as for hitters) and how much he has started
     rather than relieved come in beside them.
  2. INNINGS FOR A HEALTHY SEASON: his last three seasons of innings (2020's
     stretched to a full season), whether he starts, and age, fitted only on
     seasons a pitcher spent off the injured list. A card is about one
     pitcher, and for one pitcher a full season is the likely outcome; an
     average with every injury in it (a 180-inning starter projected near
     140) describes nobody. The injury risk lives in the WAR band instead.
  3. WAR, from the two: innings times a rate per nine set by his FIP- and his
     role, fitted on MLB's own WAR (FanGraphs' FIP-based version), so the
     scale is theirs.

WHY ABILITY ONLY. The hitter projection uses the bat and not past wRC+; this
is its pitcher version, and here it is not even a sacrifice. In the backtest
(scripts/build_forecast_pitching.py) a projection from past FIP- misses by more
than one from these inputs, and adding past FIP- to the inputs gains nothing:
FIP leans on home runs, which come and go far more than the skills behind
them.

xwOBAcon and xERA were tried and left out. xERA added nothing once its parts
were in. xwOBAcon helped very slightly but took a weight of the wrong sign
beside barrel rate, which it overlaps, and a weight that says more hard contact
is good cannot be explained on a card.

NO PARK FACTORS: FIP- is already park-adjusted, and none of the inputs depend
on the park (barrels are judged off the bat, not by where the ball landed).

WHAT IS NOT IN IT. Leverage: a closer's WAR here is a middle reliever's at the
same FIP- and innings. Rookies: nobody without an MLB pitch in the last three
seasons is projected. Roles: a starter who loses his rotation spot over the
winter is still projected as a starter.

THE BANDS. FIP- carries the middle 80% of where it would land over his
projected innings (fewer innings, more luck, a wider band). WAR carries the
middle 80% of how past projections with as many innings turned out, over
every season, injured ones included, read off the backtest rather than
assumed symmetric. The projection is a healthy season, so the band reaches
much further below it than above: that is where the injuries are.
"""

from __future__ import annotations

import json
import sys
import threading
import time
from datetime import datetime
from pathlib import Path
from statistics import NormalDist

import mlb_api
import statcast
import stuff_model
from forecast import age_on

FIRST_SEASON = 2015
LAGS = (1, 2, 3)
LAG_WEIGHTS = (1.0, 0.5, 0.25)
PITCH_SHRINK = 1000.0          # pitches of league average blended into the pooled inputs
MU_MIN_PITCHES = 300           # league averages: pitch-weighted over pitchers with this many
PEAK_AGE = 27
DECLINE_AGE = 32
INNINGS_AGE = 30               # innings start to fall after this
FULL_SEASON = {2020: 162 / 60} # innings scaled to a full season
BAND = 0.80
MIN_BAND_BF = 100              # the FIP- model is fitted on 100+ batters faced

# input key -> field on statcast's pitching row ("stuff" is computed)
INPUTS = {"k": "kPct", "bb": "bbPct", "gb": "groundBallPct", "barrel": "barrelPct",
          "zoneContact": "zoneContactPct", "stuff": None}
RATE_FEATURES = (*INPUTS, "young", "older", "decline", "starter")
INNINGS_FEATURES = ("ip1", "ip2", "ip3", "starter", "aging", "ip1Starter")
MODEL_PATH = Path(__file__).resolve().parent / "models" / "forecast_pitching.json"

PAST_TTL = 7 * 24 * 3600.0
CURRENT_TTL = 6 * 3600.0

# scripts/build_forecast_pitching.py sets this: load only the two Savant boards
# the projection reads, instead of every board the card needs.
LIGHT = False


# --- a season of arms -------------------------------------------------------------

def _num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def innings(text) -> float | None:
    """'123.1' -> 123.333: the digit after the point counts outs."""
    if text is None:
        return None
    whole, _, outs = str(text).partition(".")
    try:
        return int(whole) + int(outs or 0) / 3
    except ValueError:
        return None


class SeasonArms:
    """One season's pitchers.

    rows: pid -> {pitches, k, bb, gb, barrel, zoneContact, stuff,  (Savant)
                  ip, bf, g, gs, fipMinus, war}                     (MLB)
    mu:   input -> league average, pitch-weighted
    """

    def __init__(self, season: int, rows: dict):
        self.season, self.rows = season, rows
        self.mu = {}
        for key in INPUTS:
            num = den = 0.0
            for r in rows.values():
                n = r.get("pitches") or 0
                if r.get(key) is not None and n >= MU_MIN_PITCHES:
                    num += r[key] * n
                    den += n
            self.mu[key] = num / den if den else None

    def dev(self, pid, key):
        """His input against the league that season, or None."""
        v, mu = (self.rows.get(pid) or {}).get(key), self.mu.get(key)
        return None if v is None or mu is None else v - mu

    def full_innings(self, pid) -> float:
        """His innings, stretched to a full season in 2020. 0 if he did not pitch."""
        return ((self.rows.get(pid) or {}).get("ip") or 0.0) * FULL_SEASON.get(self.season, 1.0)


def from_statcast(season: int, sc, saber: list, lines: list) -> SeasonArms:
    """Build a SeasonArms from statcast's boards and MLB's two pitching splits."""
    rows: dict[str, dict] = {}
    for pid, r in sc.pitching.items():
        row = {key: r.get(field) for key, field in INPUTS.items() if field}
        row["pitches"] = r.get("pitches") or 0
        moves = sc.movement.get(pid)
        got = stuff_model.arsenal_stuff(moves, r.get("armAngle")) if moves else None
        row["stuff"] = got[0] if got else None
        rows[pid] = row
    for split in lines:
        pid = str(((split.get("player") or {}).get("id")) or "")
        st = split.get("stat") or {}
        bf = _num(st.get("battersFaced")) or 0
        row = rows.setdefault(pid, {"pitches": 0})
        if pid and bf >= (row.get("bf") or 0):    # one line per pitcher; keep the fullest
            row.update({"ip": innings(st.get("inningsPitched")), "bf": bf,
                        "g": _num(st.get("gamesPitched")), "gs": _num(st.get("gamesStarted"))})
    for split in saber:
        pid = str(((split.get("player") or {}).get("id")) or "")
        st = split.get("stat") or {}
        if pid:
            rows.setdefault(pid, {"pitches": 0}).update(
                {"fipMinus": _num(st.get("fipMinus")), "war": _num(st.get("war"))})
    return SeasonArms(season, rows)


def _savant(year: int):
    if LIGHT:
        sc = statcast.SeasonStatcast(year)
        statcast._load_pitching(sc)
        try:
            statcast._load_movement(sc)
        except Exception as exc:   # Stuff is one input of six: lose it, keep the rest
            sys.stderr.write(f"[forecast_pitching] {year} movement failed: {type(exc).__name__}: {exc}\n")
        return sc
    # The card's own seasons: the ratings have usually fetched these already.
    if year >= datetime.now().year:
        return statcast.season(year)[0]
    sc = statcast.history(year)
    if sc is None:
        raise RuntimeError(f"no Statcast for {year}")
    return sc


def _load(year: int) -> SeasonArms:
    sc = _savant(year)
    saber = mlb_api.get_season_stats_all("sabermetrics", year, "pitching")
    lines = mlb_api.get_season_stats_all("season", year, "pitching")
    return from_statcast(year, sc, saber, lines)


_seasons: dict[int, tuple[float, SeasonArms]] = {}
_locks: dict[int, threading.Lock] = {}
_locks_guard = threading.Lock()


def season(year: int) -> SeasonArms | None:
    """A season's pitchers, cached. None if it could not be fetched and none is held."""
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
            sys.stderr.write(f"[forecast_pitching] season {year} failed: {type(exc).__name__}: {exc}\n")
            return hit[1] if hit else None
        _seasons[year] = (time.monotonic(), built)
        return built


def lags_for(target: int) -> dict[int, SeasonArms]:
    """The three seasons before `target`."""
    got = {target - k: season(target - k) for k in LAGS if target - k >= FIRST_SEASON}
    return {y: s for y, s in got.items() if s is not None}


# --- features ------------------------------------------------------------------------

def starter_share(seasons: dict, pid: str, target: int) -> float | None:
    """Starts / games in the latest of the three seasons he pitched in."""
    for k in LAGS:
        row = (seasons.get(target - k) or SeasonArms(0, {})).rows.get(pid) or {}
        if row.get("g"):
            return (row.get("gs") or 0) / row["g"]
    return None


def age_terms(age: int) -> list[float]:
    return [min(age, PEAK_AGE) - PEAK_AGE, max(age, PEAK_AGE) - PEAK_AGE,
            max(age, DECLINE_AGE) - DECLINE_AGE]


def rate_features(seasons: dict, pid: str, target: int, age: int):
    """FIP- inputs in RATE_FEATURES order and the pitches behind them, or None
    when he threw no tracked pitch in the three seasons before `target`."""
    pid = str(pid)
    lags = [seasons.get(target - k) for k in LAGS]
    pitches = sum(w * ((s.rows.get(pid) or {}).get("pitches") or 0)
                  for w, s in zip(LAG_WEIGHTS, lags) if s)
    if not pitches:
        return None
    values = []
    for key in INPUTS:
        num = den = 0.0
        for w, s in zip(LAG_WEIGHTS, lags):
            if not s:
                continue
            d, n = s.dev(pid, key), (s.rows.get(pid) or {}).get("pitches") or 0
            if d is not None and n:
                num += w * n * d
                den += w * n
        values.append(num / (den + PITCH_SHRINK))
    starter = starter_share(seasons, pid, target)
    return [*values, *age_terms(age), 0.5 if starter is None else starter], pitches


def innings_features(seasons: dict, pid: str, target: int, age: int):
    """Innings inputs in INNINGS_FEATURES order, or None when he pitched in
    neither of the last two seasons."""
    pid = str(pid)
    ips = [(seasons[target - k].full_innings(pid) if target - k in seasons else 0.0) for k in LAGS]
    if not (ips[0] or ips[1]):
        return None
    starter = starter_share(seasons, pid, target)
    starter = 0.0 if starter is None else starter
    # ip1Starter: a starter's last season carries further than a reliever's.
    return [*ips, starter, max(age, INNINGS_AGE) - INNINGS_AGE, ips[0] * starter]


def predict(coef: dict, names, values) -> float:
    return coef["const"] + sum(coef[n] * v for n, v in zip(names, values))


def war_of(model: dict, ip: float, fip_minus: float, starter: float) -> float:
    """WAR from innings, FIP- and role: innings / 9 times a rate per nine."""
    w = model["war"]
    return ip / 9 * (w["base"] + w["starter"] * starter + w["fipMinus"] * (fip_minus - 100))


def fip_sd(model: dict, bf: float) -> float:
    """SD of his FIP- over `bf` batters: a fixed part plus luck, which shrinks with batters."""
    b = model["band"]
    return max(b["c0"] + b["c1"] / max(bf, MIN_BAND_BF), 1.0) ** 0.5


def war_band(model: dict, ip: float, war: float) -> list[float]:
    """The middle 80% of how projections with this many innings turned out."""
    for step in model["warBand"]:
        if ip < step["maxIP"]:
            return [war + step["lo"], war + step["hi"]]
    step = model["warBand"][-1]
    return [war + step["lo"], war + step["hi"]]


def project(model: dict, seasons: dict, pid: str, target: int, age: int) -> dict | None:
    """The three projections as numbers, unrounded. None with no pitch to go on."""
    rate = rate_features(seasons, pid, target, age)
    if rate is None:
        return None
    fip_minus = predict(model["rate"], RATE_FEATURES, rate[0])
    inn = innings_features(seasons, pid, target, age)
    ip = max(predict(model["innings"], INNINGS_FEATURES, inn), 0.0) if inn else 0.0
    starter = rate[0][-1]
    war = war_of(model, ip, fip_minus, starter)
    return {"fipMinus": fip_minus, "ip": ip, "war": war, "starter": starter}


# --- the card ------------------------------------------------------------------------------

_model_cache: dict = {}


def load_model() -> dict | None:
    if "model" not in _model_cache:
        try:
            _model_cache["model"] = json.loads(MODEL_PATH.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            sys.stderr.write(f"[forecast_pitching] no model at {MODEL_PATH}: {exc}\n")
            _model_cache["model"] = None
    return _model_cache["model"]


def forecast(person_id, birth: str | None, season_year: int) -> dict | None:
    """His projection for the season after `season_year`, for the card.

    Never raises: like the hitter projection, its absence costs one section of
    the card, never the card.
    """
    target, pid = season_year + 1, str(person_id)
    try:
        model = load_model()
        age = age_on(birth, target) if birth else None
        if model is None or age is None:
            return None
        got = project(model, lags_for(target), pid, target, age)
        if got is None:
            return {"kind": "pitcher", "season": target, "fipMinus": None,
                    "note": "No MLB pitches in the last three seasons to project from."}
        z = NormalDist().inv_cdf(0.5 + BAND / 2)
        sd = fip_sd(model, got["ip"] * model["bfPerIP"])
        lo, hi = war_band(model, got["ip"], got["war"])
        out = {"kind": "pitcher", "season": target, "age": age,
               "fipMinus": round(got["fipMinus"]),
               "band": [round(got["fipMinus"] - z * sd), round(got["fipMinus"] + z * sd)],
               "ip": round(got["ip"]), "war": round(got["war"], 1),
               "warBand": [round(lo, 1), round(hi, 1)], "bandLevel": round(BAND * 100),
               "role": "starter" if got["starter"] >= 0.5 else "reliever"}
        # A season already played (or under way) can be checked against him.
        if target <= datetime.now().year:
            row = (season(target) or SeasonArms(0, {})).rows.get(pid) or {}
            if row.get("ip"):
                out["actual"] = {"fipMinus": None if row.get("fipMinus") is None else round(row["fipMinus"]),
                                 "ip": round(row["ip"]),
                                 "war": None if row.get("war") is None else round(row["war"], 1)}
        return out
    except Exception as exc:
        sys.stderr.write(f"[forecast_pitching] {person_id} {season_year}: {type(exc).__name__}: {exc}\n")
        return None


def warm(season_year: int) -> None:
    """Fetch the seasons a card's projection reads, ahead of the first card."""
    lags_for(season_year + 1)
