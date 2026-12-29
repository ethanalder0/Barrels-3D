"""Would this reliever make a good starter? The chance of a decent, good and
great season if his club tried him in the rotation next year.

THE LINES are WAR in that first season: decent 1.5 (about 90 starters a year
get there), good 2.5 (50) and great 4 (15).

THE QUESTION IS "IF HIS CLUB TRIED HIM", and a try is TRY_STARTS real starts,
in the majors or the minors. That matters more than anything else here. The
obvious version learns from relievers who opened a season in a rotation, and
43% of those were decent. But they had already won the job. Learned from them,
the average reliever comes out 46% decent and closers who never started a game
come out 75% good. Counting the relievers who were stretched out and never got
that far, 17% were decent, 8% good and 3% great. Those are the odds to beat.

FOUR STEPS, all fitted by scripts/build_starter_odds.py on 1996-2026:

  1. FIP- AS A STARTER, from strikeouts, walks, home runs and ground balls
     over the last three seasons (LAG_WEIGHTS by recency, by batters faced,
     with SHRINK batters of league average blended in). Relief innings are
     first turned into starting ones: the same men, in the same season, struck
     out 2.2 points fewer batters starting than relieving (ROLE_GAP). Age, how
     much of his record is relief, and how short it is come in beside them.
     Fitted on every pitcher with 100+ batters faced as a starter.
  2. INNINGS in a rotation, from that FIP-, his last three seasons' innings
     and age. Fitted on everyone who opened a season in a rotation.
  3. A SIMULATED SEASON: every past member of a rotation who was projected for
     about as many innings replays his own misses, in FIP- and in innings
     together, on this pitcher. The injuries, lost jobs and breakouts are
     theirs. The share of those seasons over each line is his first answer.
  4. THE CORRECTION, learned from the relievers who were really tried: one
     constant and one slope on the log-odds of step 3, shared by the lines.
     Beside them goes how surprising the pick was (`surprise`, the inverse
     Mills ratio of his chance of being tried). A club that tries an unlikely
     starter has seen something the numbers have not, and that should not be
     credited to a man nobody has picked. So it is in the fit and set to zero
     in the answer, which lowers everyone.

NOBODY IS RATED PAST WHAT HAS BEEN TRIED. His FIP- as a starter is held at
`bestTried`, the best projection any reliever really tried has had.

TRIED AND LEFT OUT, because they told nothing more about how the tries went:
platoon splits, number of pitches, Stuff, recent and career starts (minors
included), batters faced per game. LEVERAGE did help, and is out on purpose:
the closers who were tried were hand-picked, and with it twice as many of the
closers nobody has tried came out as good starters.

WHAT IT CANNOT KNOW: whether a reliever nobody would try could do it. The
surprise term is the only handle on that and it is a loose one.
"""

from __future__ import annotations

import math
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from functools import lru_cache
from pathlib import Path
from statistics import median

import mlb_api
import model_files
from forecast import age_on

LINES = (("decent", 1.5), ("good", 2.5), ("great", 4.0))
TRY_STARTS = 5

LAGS = (1, 2, 3)
LAG_WEIGHTS = (1.0, 0.5, 0.25)
# Batters of league average blended into each rate: the noisier it is, the more.
SHRINK = {"k": 120.0, "bb": 200.0, "hr": 1200.0, "gb": 150.0}
# Starting less relieving, per batter (gb: per ball in play), for the same men
# in the same season: 1,481 of them with 60+ batters each way since 1995. Home
# runs were 0.7 points there, but men lose their rotation spot after giving
# them up; from one season to the next the switch costs 0.5.
ROLE_GAP = {"k": -0.022, "bb": 0.0, "hr": 0.005, "gb": -0.010}
THIN = 120.0
RATE_FEATURES = (*SHRINK, "young", "older", "decline", "relief", "thin")
INNINGS_FEATURES = ("fipMinus", "ip1", "ip2", "ip3", "aging")
PEAK_AGE, DECLINE_AGE, INNINGS_AGE = 27, 33, 30
FULL_SEASON = {1994: 162 / 115, 1995: 162 / 144, 2020: 162 / 60}

# A reliever: this many innings last season, and at most this share of starts.
MIN_IP = 30.0
MAX_START_SHARE = 0.1

SIM_WIDTH = 12.0               # innings: how close a past projection must be to count
MAX_INNINGS = 235.0
MODEL_PATH = Path(__file__).resolve().parent / "models" / "starter_odds.json"

PAST_TTL = 7 * 24 * 3600.0
CURRENT_TTL = 6 * 3600.0


# --- a season of pitching lines --------------------------------------------------------

def _num(v) -> float:
    try:
        return float(v)
    except (TypeError, ValueError):
        return 0.0


FIELDS = {"g": "gamesPitched", "gs": "gamesStarted", "bf": "battersFaced", "k": "strikeOuts",
          "bb": "baseOnBalls", "ibb": "intentionalWalks", "hr": "homeRuns", "hbp": "hitBatsmen",
          "go": "groundOuts", "ao": "airOuts"}


def lines(splits: list) -> dict[str, dict]:
    """pid -> his line, from a block of MLB splits. The fullest, if he has two."""
    out: dict[str, dict] = {}
    for split in splits:
        player, st = split.get("player") or {}, split.get("stat") or {}
        row = {key: _num(st.get(field)) for key, field in FIELDS.items()}
        row["ip"], row["name"] = mlb_api.innings(st.get("inningsPitched")) or 0.0, player.get("fullName")
        pid = str(player.get("id") or "")
        if pid and row["bf"] >= (out.get(pid) or {"bf": 0.0})["bf"]:
            out[pid] = row
    return out


def rates(row: dict) -> dict:
    return {"k": row["k"] / row["bf"], "bb": (row["bb"] - row["ibb"]) / row["bf"], "hr": row["hr"] / row["bf"],
            "gb": row["go"] / max(row["go"] + row["ao"], 1.0)}


class SeasonLines:
    """One season's pitchers: whole lines (with fipMinus, war and gmli), their
    starting and relieving parts, and the league's rates."""

    def __init__(self, season: int, rows: dict, sp: dict, rp: dict):
        self.season, self.rows, self.sp, self.rp = season, rows, sp, rp
        total = {key: sum(r.get(key) or 0.0 for r in rows.values()) for key in FIELDS}
        self.league = rates(total) if total["bf"] else dict.fromkeys(SHRINK, 0.0)

    def innings(self, pid: str) -> float:
        """His innings, stretched to a full season in a short one."""
        return (self.rows.get(pid) or {"ip": 0.0})["ip"] * FULL_SEASON.get(self.season, 1.0)

    def is_reliever(self, pid: str) -> bool:
        row = self.rows.get(pid)
        return bool(row and row["g"] and self.innings(pid) >= MIN_IP and row["gs"] / row["g"] <= MAX_START_SHARE)


def load(year: int) -> SeasonLines:
    def get(stats, code=None):
        return mlb_api.get_season_stats_all(stats, year, "pitching", {"sitCodes": code} if code else None)
    rows = lines(get("season"))
    for split in get("sabermetrics"):
        row, st = rows.get(str((split.get("player") or {}).get("id"))), split.get("stat") or {}
        if row is not None:
            row.update({"war": _num(st.get("war")), "gmli": _num(st.get("gmli")) or 1.0,
                        "fipMinus": None if st.get("fipMinus") is None else _num(st["fipMinus"])})
    return SeasonLines(year, rows, lines(get("statSplits", "sp")), lines(get("statSplits", "rp")))


# --- the inputs ------------------------------------------------------------------------

def rate_features(seasons: dict, pid: str, target: int, age: int) -> list[float] | None:
    """RATE_FEATURES, or None if he faced nobody in the three seasons before."""
    total, relief, sums = 0.0, 0.0, dict.fromkeys(SHRINK, 0.0)
    for k, weight in zip(LAGS, LAG_WEIGHTS):
        s = seasons.get(target - k)
        if s is None:
            continue
        for part, gap in ((s.sp, 0.0), (s.rp, 1.0)):
            row = part.get(pid)
            if not row or not row["bf"] or not row["ip"]:
                continue
            n, got = weight * row["bf"], rates(row)
            total += n
            relief += gap * n
            for key in SHRINK:
                sums[key] += n * (got[key] - s.league[key] + gap * ROLE_GAP[key])
    if not total:
        return None
    return [*(100 * sums[key] / (total + SHRINK[key]) for key in SHRINK),
            min(age, PEAK_AGE) - PEAK_AGE, max(age, PEAK_AGE) - PEAK_AGE, max(age, DECLINE_AGE) - DECLINE_AGE,
            relief / total, THIN / (total + THIN)]


def innings_features(seasons: dict, pid: str, target: int, age: int, fip_minus: float) -> list[float]:
    """INNINGS_FEATURES."""
    past = [seasons[target - k].innings(pid) if target - k in seasons else 0.0 for k in LAGS]
    return [fip_minus, *past, max(age, INNINGS_AGE) - INNINGS_AGE]


# --- the odds ----------------------------------------------------------------------------

def simulate(draws: list, war: dict, ip: float, fip_minus: float) -> list[float]:
    """The share of simulated seasons over each line. A draw is a past rotation
    member: [the innings he was projected for, his miss in innings, his miss in
    FIP-]; those projected near `ip` count the most."""
    over, total = [0.0] * len(LINES), 0.0
    base, per_point = war["base"], war["fipMinus"]
    for projected, ip_miss, fip_miss in draws:
        d = (projected - ip) / SIM_WIDTH
        if d > 4 or d < -4:
            continue
        weight = math.exp(-0.5 * d * d)
        total += weight
        season = min(max(ip + ip_miss, 0.0), MAX_INNINGS) / 9 * (base + per_point * (fip_minus + fip_miss - 100))
        for i, (_, line) in enumerate(LINES):
            if season < line:
                break
            over[i] += weight
    return [v / total for v in over] if total else [0.0] * len(LINES)


def logit(p: float) -> float:
    p = min(max(p, 0.002), 0.998)
    return math.log(p / (1 - p))


def correct(fix: dict, chances: list[float], surprise: float = 0.0) -> list[float]:
    """Step 4. `surprise` is his own when scoring a real try, 0 for the answer."""
    return [1 / (1 + math.exp(-(fix["const"] + fix["slope"] * logit(p) + fix["surprise"] * surprise)))
            for p in chances]


def project(model: dict, seasons: dict, pid: str, target: int, age: int) -> dict | None:
    """Unrounded: his FIP- and innings in a rotation, and the three chances."""
    x = rate_features(seasons, pid, target, age)
    if x is None:
        return None
    fip_minus = max(model_files.linear(model["rate"], RATE_FEATURES, x), model["bestTried"])
    ip = model_files.linear(model["innings"], INNINGS_FEATURES,
                            innings_features(seasons, pid, target, age, fip_minus))
    chances = correct(model["correction"], simulate(model["draws"], model["war"], ip, fip_minus))
    return {"fipMinus": fip_minus, "ip": ip, "chances": chances}


def similar(model: dict, pid: str, fip_minus: float, ip: float, n: int = 5) -> list[dict]:
    """Other men's tries projected most like his, and how they went."""
    return sorted((t for t in model["tries"] if t["id"] != pid),
                  key=lambda t: ((t["fipMinus"] - fip_minus) / 8) ** 2 + ((t["ip"] - ip) / 12) ** 2)[:n]


# --- for one pitcher -------------------------------------------------------------------------

@lru_cache(maxsize=1)
def load_model() -> dict | None:
    return model_files.load_json(MODEL_PATH, "starter_odds")


_seasons: dict[int, tuple[float, SeasonLines]] = {}
_lock = threading.Lock()


def season(year: int) -> SeasonLines:
    """A season's lines, cached."""
    with _lock:
        hit = _seasons.get(year)
    ttl = PAST_TTL if year < datetime.now().year else CURRENT_TTL
    if hit and time.monotonic() - hit[0] < ttl:
        return hit[1]
    got = load(year)
    with _lock:
        _seasons[year] = (time.monotonic(), got)
    return got


def seasons_before(target: int) -> dict[int, SeasonLines]:
    """The three seasons a projection for `target` reads."""
    years = [target - k for k in LAGS]
    with ThreadPoolExecutor(max_workers=len(LAGS)) as pool:
        return dict(zip(years, pool.map(season, years)))


def answer(model: dict, seasons: dict, pid: str, birth: str | None, target: int) -> dict | None:
    """What the page shows for him, or None if he was not a reliever last season."""
    age = age_on(birth, target) if birth else None
    if age is None or not seasons[target - 1].is_reliever(pid):
        return None
    got = project(model, seasons, pid, target, age)
    if got is None:
        return None
    return {"age": age, "fipMinus": round(got["fipMinus"]), "ip": round(got["ip"]),
            "chances": {name: round(p, 5) for (name, _), p in zip(LINES, got["chances"])},
            "similar": similar(model, pid, got["fipMinus"], got["ip"])}


def board(season_year: int, births_of) -> dict:
    """The Starter Converter: every reliever of `season_year`, best chances first, and
    the typical one among them, and every try since 1997 for the chart.
    `births_of(ids)` gives their birth dates."""
    model, target = load_model(), season_year + 1
    if model is None:
        raise RuntimeError("no starter odds model")
    seasons = seasons_before(target)
    last = seasons[season_year]
    ids = [pid for pid in last.rows if last.is_reliever(pid)]
    births, rows = births_of(ids), []
    for pid in ids:
        got = answer(model, seasons, pid, births.get(pid), target)
        if got:
            rows.append({"id": pid, "name": last.rows[pid]["name"], **got})
    if not rows:
        raise RuntimeError(f"no relievers in {season_year}")
    rows.sort(key=lambda r: [-r["chances"][name] for name, _ in LINES])
    return {"season": target, "pitchers": rows,
            "tries": [{k: t[k] for k in ("id", "name", "season", "fipMinus", "war")} for t in model["tries"]],
            "typical": {name: round(median(r["chances"][name] for r in rows), 5) for name, _ in LINES}}


def odds(person_id, birth: str | None, season_year: int) -> dict | None:
    """His chances for the season after `season_year`. None if he was not a
    reliever that season (MIN_IP, MAX_START_SHARE) or the data is out of reach."""
    pid, target = str(person_id), season_year + 1
    try:
        model = load_model()
        got = answer(model, seasons_before(target), pid, birth, target) if model else None
        return {"season": target, **got} if got else None
    except Exception as exc:
        sys.stderr.write(f"[starter_odds] {person_id} {season_year}: {type(exc).__name__}: {exc}\n")
        return None


if __name__ == "__main__":
    # python server/starter_odds.py "Cade Smith" [last season played]
    if len(sys.argv) < 2:
        sys.exit('usage: python server/starter_odds.py "Name" [season]')
    last = int(sys.argv[2]) if len(sys.argv) > 2 else datetime.now().year
    found = [pid for pid, r in season(last).rows.items() if (r["name"] or "").lower() == sys.argv[1].lower()]
    if not found:
        sys.exit(f"nobody named {sys.argv[1]} pitched in {last}")
    for who in found:
        answer = odds(who, mlb_api.get_birth_dates([who]).get(who), last)
        if answer is None:
            print(f"{sys.argv[1]} was not a reliever in {last} ({MIN_IP:.0f}+ innings, almost no starts).")
            continue
        print(f"{sys.argv[1]}, if his club tried him as a starter in {answer['season']} "
              f"(projects to a {answer['fipMinus']} FIP- as a starter):")
        for tier, line in LINES:
            print(f"  {tier:7s} {line:.1f}+ WAR  {answer['chances'][tier]:.0%}")
        print("  most alike among real tries: "
              + "; ".join(f"{t['name']} {t['season']} ({t['war']:.1f} WAR)" for t in answer["similar"]))
