"""Fit and test the reliever-to-starter odds (server/starter_odds.py).

Everything comes from MLB's stats API, 1994 on: season lines, their starting
and relieving parts, WAR and FIP-, minor league lines (for starts there), and
who was starting in the first ROTATION_DAYS days of each season.

  A ROTATION MEMBER started twice or more in those days, mostly started, and
  faced 12+ batters a game (so not an opener). It is settled in April, before
  anyone knows how the season went. They teach innings and the simulation.
  A TRY is a reliever (30+ innings, almost no starts) who made TRY_STARTS real
  starts the next season, majors or minors. They teach the correction.

Two tests, both on seasons the fit has not seen:

  LEFT OUT: each season is scored with everything fitted on all the others.
  PAST ONLY: each season from FIRST_PAST on, with everything fitted on earlier
  seasons, the inputs to the correction included. The strict one.

Scores are log loss (lower is better), against the plain average of the tries
and against past FIP- alone. Then the check that decides whether the tool is
usable: the same odds for EVERY reliever since 1997, tried or not. Most should
come out poor.

Output: server/models/starter_odds.json (the fit, the past tries, the tests).

    python scripts/build_starter_odds.py [--through 2026]
    python scripts/build_starter_odds.py --example 670970

The second changes only the pitcher worked by hand on the page, with the model as it stands.
"""

from __future__ import annotations

import argparse
import json
import math
import random
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from pathlib import Path
from statistics import NormalDist, median

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "server"))
sys.dont_write_bytecode = True

import mlb_api  # noqa: E402
import starter_odds as so  # noqa: E402
from build_forecast import apply, corr, wls  # noqa: E402

REPORT_PATH = ROOT / "src" / "data" / "starterOddsReport.json"
FIRST_SEASON = 1994
FIRST_TARGET = 1997
FIRST_PAST = 2006              # the strict test starts here, with ten seasons behind it
PAST_WARMUP = 2001             # and its inputs here
SKIP = {2020}                  # 60 games, and no minor league season
ROTATION_DAYS = 24
REAL_START_BF = 12             # batters faced a game; an opener faces fewer
MIN_START_BF = 100
MINORS = (11, 12, 13, 14)      # AAA, AA, A+, A
AVERAGE_FROM = 2021            # "about 90 starters a year" is the average since then
FIP_LEAGUE = 4.2               # turns a gap in FIP into points of FIP-
SURPRISE_INPUTS = ("starts3", "starts5", "ip1", "age", "bfPerGame", "gmli", "k")
EXAMPLE = "670970"             # Adrian Morejon, worked by hand on the page
NORMAL = NormalDist()
TIERS = [name for name, _ in so.LINES]


# --- fetching ---------------------------------------------------------------------------

def opening_rotation(year: int) -> set[str]:
    resp = mlb_api.session().get(f"{mlb_api.BASE}/v1/seasons/{year}", params={"sportId": 1}, timeout=30)
    resp.raise_for_status()
    start = date.fromisoformat(resp.json()["seasons"][0]["regularSeasonStartDate"])
    rows = so.lines(mlb_api.get_season_stats_all("byDateRange", year, "pitching", {
        "startDate": start.isoformat(), "endDate": (start + timedelta(ROTATION_DAYS)).isoformat(), "gameType": "R"}))
    return {p for p, r in rows.items() if r["gs"] >= 2 and r["gs"] / r["g"] >= 0.5 and r["bf"] / r["g"] >= REAL_START_BF}


def fetch(through: int):
    years = range(FIRST_SEASON, through + 1)
    with ThreadPoolExecutor(max_workers=8) as pool:
        seasons = pool.map(so.load, years)
        opened = pool.map(opening_rotation, years)
        jobs = [(y, s) for y in range(FIRST_TARGET - 6, through + 1) if y not in SKIP for s in MINORS]
        minors = pool.map(lambda j: so.lines(mlb_api.get_season_stats_all("season", j[0], "pitching", {"sportId": j[1]})), jobs)
        return dict(zip(years, seasons)), dict(zip(years, opened)), dict(zip(jobs, minors))


# --- fitting ------------------------------------------------------------------------------

def solve(a, b):
    n = len(b)
    a = [[*row, v] for row, v in zip(a, b)]
    for c in range(n):
        p = max(range(c, n), key=lambda r: abs(a[r][c]))
        a[c], a[p] = a[p], a[c]
        for r in range(n):
            if r != c:
                f = a[r][c] / a[c][c]
                a[r] = [x - f * y for x, y in zip(a[r], a[c])]
    return [a[i][n] / a[i][i] for i in range(n)]


def logistic(xs, ys, prior, strength):
    """Logistic regression by Newton's method, each weight pulled toward its
    `prior` with its `strength` (0 leaves it free)."""
    k = len(prior)
    beta = list(prior)
    for _ in range(40):
        grad = [-s * (b - p) for b, p, s in zip(beta, prior, strength)]
        hess = [[strength[i] if i == j else 0.0 for j in range(k)] for i in range(k)]
        for x, y in zip(xs, ys):
            p = 1 / (1 + math.exp(-max(min(sum(b * v for b, v in zip(beta, x)), 30), -30)))
            w = max(p * (1 - p), 1e-9)
            for i in range(k):
                grad[i] += (y - p) * x[i]
                for j in range(k):
                    hess[i][j] += w * x[i] * x[j]
        step = solve(hess, grad)
        beta = [b + s for b, s in zip(beta, step)]
        if max(abs(s) for s in step) < 1e-8:
            break
    return beta


def fit_war(rows):
    """WAR = innings / 9 x (base + fipMinus x (FIP- - 100)), for rotation members."""
    a, b = [[0.0, 0.0], [0.0, 0.0]], [0.0, 0.0]
    for r in rows:
        x = (r["ip"] / 9, r["ip"] / 9 * (r["fipMinus"] - 100))
        for i in range(2):
            b[i] += x[i] * r["war"]
            for j in range(2):
                a[i][j] += x[i] * x[j]
    base, per_point = solve(a, b)
    return {"base": base, "fipMinus": per_point}


def fit_surprise(relievers):
    """Who gets tried, and from it how surprising each reliever's try would be."""
    cols = list(zip(*(r["pick"] for r in relievers)))
    mid = [sum(c) / len(c) for c in cols]
    sd = [(sum((v - m) ** 2 for v in c) / len(c)) ** 0.5 for c, m in zip(cols, mid)]
    scale = lambda r: [1.0, *((v - m) / s for v, m, s in zip(r["pick"], mid, sd))]
    beta = logistic([scale(r) for r in relievers], [r["tried"] for r in relievers],
                    [-2.7] + [0.0] * len(mid), [0.0] + [1.0] * len(mid))

    def surprise(r):
        p = 1 / (1 + math.exp(-sum(b * v for b, v in zip(beta, scale(r)))))
        p = min(max(p, 1e-4), 0.9999)
        return NORMAL.pdf(NORMAL.inv_cdf(p)) / p
    return surprise, dict(zip(("const", *SURPRISE_INPUTS), beta))


def fit_correction(tries, odds, surprise):
    xs, ys = [], []
    for r in tries:
        for i, (_, line) in enumerate(so.LINES):
            xs.append([1.0, so.logit(odds[r["key"]][i]), surprise[r["key"]]])
            ys.append(float(r["war"] >= line))
    beta = logistic(xs, ys, [0.0, 1.0, 0.0], [0.0, 8.0, 4.0])
    return dict(zip(("const", "slope", "surprise"), beta))


# --- examples --------------------------------------------------------------------------------

def build_examples(seasons, opened, minors, births, through):
    def minor(pid, year, key):
        return sum((minors.get((year, s)) or {}).get(pid, {}).get(key) or 0.0 for s in MINORS)

    def starts(pid, year):
        return minor(pid, year, "gs") + ((seasons[year].rows.get(pid) or {}).get("gs") or 0.0 if year in seasons else 0.0)

    def real_starts(pid, year):
        n, row = 0.0, seasons[year].sp.get(pid)
        if row and row["gs"] and row["bf"] / row["gs"] >= REAL_START_BF:
            n += row["gs"]
        for s in MINORS:
            row = (minors.get((year, s)) or {}).get(pid)
            if row and row["g"] and row["gs"] / row["g"] >= 0.5 and row["bf"] / row["g"] >= REAL_START_BF:
                n += row["gs"]
        return n

    out = []
    for target in range(FIRST_TARGET, through + 2):
        if target in SKIP:
            continue
        now, last = seasons.get(target), seasons[target - 1]
        for pid in sorted(set(last.rows) | set(now.rows if now else ())):   # the same order every run
            age = so.age_on(births.get(pid) or "", target)
            if age is None:
                continue
            row, part = (now.rows.get(pid) if now else None) or {}, (now.sp.get(pid) if now else None) or {}
            reliever, rotation = last.is_reliever(pid), bool(now) and pid in opened[target]
            starter = (part.get("bf") or 0) >= MIN_START_BF and part["ip"] and row.get("fipMinus") is not None
            if not (reliever or rotation or starter):
                continue
            x = so.rate_features(seasons, pid, target, age)
            if x is None:
                continue
            e = {"key": (pid, target), "pid": pid, "target": target, "age": age, "x": x, "reliever": reliever,
                 "rotation": rotation and row.get("fipMinus") is not None, "future": now is None,
                 "name": row.get("name") or (last.rows.get(pid) or {}).get("name"),
                 "war": row.get("war") or 0.0, "ip": row.get("ip") or 0.0, "fipMinus": row.get("fipMinus"),
                 "tried": 0.0, "startY": None}
            if starter:                      # his FIP- in his starts alone: the season's, moved by the gap in FIP
                raw = lambda r: (13 * r["hr"] + 3 * (r["bb"] + r["hbp"]) - 2 * r["k"]) / r["ip"]
                e["startY"], e["startBF"] = row["fipMinus"] + 100 * (raw(part) - raw(row)) / FIP_LEAGUE, part["bf"]
            if reliever:
                was, relief = last.rows[pid], last.rp.get(pid)
                recent = [starts(pid, y) for y in range(target - 1, target - 6, -1)]
                e["starts3"] = sum(recent[:3])
                e["pick"] = [sum(recent[:3]), sum(recent), last.innings(pid), age,
                             relief["bf"] / relief["g"] if relief and relief["g"] else 4.5, was.get("gmli") or 1.0, x[0]]
                e["pastFip"] = (was.get("fipMinus") or 100.0) - 100
                e["starts"] = 0.0 if now is None else real_starts(pid, target)
                e["tried"] = float(e["starts"] >= so.TRY_STARTS)
            out.append(e)
    return out


# --- the pipeline, fitted on the seasons `use` allows for each target --------------------------

def first_answers(examples, use, targets):
    """Steps 1-3 out of sample: key -> (FIP- as a starter, innings, odds before
    the correction). Also the pieces of the last fit made."""
    starters = [e for e in examples if e["startY"] is not None]
    rotation = [e for e in examples if e["rotation"]]
    by_target = {}
    for e in examples:
        by_target.setdefault(e["target"], []).append(e)
    fip, ip, answers = {}, {}, {}
    for t in targets:
        fit = [e for e in starters if use(e["target"], t)]
        beta = wls([e["x"] for e in fit], [e["startY"] for e in fit], [e["startBF"] for e in fit])
        for e in by_target.get(t, ()):
            fip[e["key"]] = apply(beta, e["x"])
    seasons = SEASONS
    inputs = lambda e: so.innings_features(seasons, e["pid"], e["target"], e["age"], fip[e["key"]])
    pool = [e for e in rotation if e["key"] in fip]
    xs = {e["key"]: inputs(e) for e in pool}
    for t in targets:
        fit = [e for e in pool if use(e["target"], t)]
        if len(fit) < 250:
            continue
        beta = wls([xs[e["key"]] for e in fit], [e["ip"] for e in fit], [1.0] * len(fit))
        for e in by_target.get(t, ()):
            ip[e["key"]] = apply(beta, inputs(e))
    for t in targets:
        past = [e for e in pool if use(e["target"], t) and e["key"] in ip]
        if len(past) < 250:
            continue
        war, draws = fit_war(past), draws_from(past, fip, ip)
        for e in by_target.get(t, ()):
            if e["reliever"] and e["key"] in ip:
                answers[e["key"]] = so.simulate(draws, war, ip[e["key"]], fip[e["key"]])
    return fip, ip, answers


def draws_from(members, fip, ip):
    return [[round(ip[e["key"]], 1), round(e["ip"] - ip[e["key"]], 1), round(e["fipMinus"] - fip[e["key"]], 1)]
            for e in members]


# --- scoring -------------------------------------------------------------------------------------

def losses(rows, said):
    """Log loss per row and line."""
    out = []
    for r in rows:
        out.append([-math.log(min(max(p if r["war"] >= line else 1 - p, 0.005), 0.995))
                    for p, (_, line) in zip(said[r["key"]], so.LINES)])
    return out


def mean_of(rows, said):
    return [round(sum(said[r["key"]][i] for r in rows) / len(rows), 3) for i in range(len(TIERS))]


def happened(rows):
    return [round(sum(r["war"] >= line for r in rows) / len(rows), 3) for _, line in so.LINES]


def auc(rows, said, i):
    line = so.LINES[i][1]
    yes = [said[r["key"]][i] for r in rows if r["war"] >= line]
    no = [said[r["key"]][i] for r in rows if r["war"] < line]
    return round(sum((a > b) + 0.5 * (a == b) for a in yes for b in no) / (len(yes) * len(no)), 3)


def score(tries, answers, surprise_for, use, first):
    """Every try from `first` on, scored by a correction that has not seen its season."""
    pool = [r for r in tries if r["key"] in answers]
    said = {"model": {}, "uncorrected": {}, "average": {}, "pastFip": {}}
    for t in sorted({r["target"] for r in pool if r["target"] >= first}):
        fit = [r for r in pool if use(r["target"], t)]
        surprise = surprise_for(t)
        fix = fit_correction(fit, answers, {r["key"]: surprise(r) for r in fit})
        rival = [logistic([[1.0, r["pastFip"] / 20] for r in fit], [float(r["war"] >= line) for r in fit],
                          [-2.0, 0.0], [0.0, 1.0]) for _, line in so.LINES]
        for r in (r for r in pool if r["target"] == t):
            said["model"][r["key"]] = so.correct(fix, answers[r["key"]], surprise(r))
            said["uncorrected"][r["key"]] = answers[r["key"]]
            said["average"][r["key"]] = [max(sum(q["war"] >= line for q in fit), 0.5) / len(fit) for _, line in so.LINES]
            said["pastFip"][r["key"]] = [1 / (1 + math.exp(-b[0] - b[1] * r["pastFip"] / 20)) for b in rival]
    rows = [r for r in pool if r["key"] in said["model"]]
    each = {k: losses(rows, v) for k, v in said.items()}
    rng = random.Random(0)

    def gap(other):
        diff = [sum(a) - sum(b) for a, b in zip(each["model"], each[other])]
        draws = sorted(sum(rng.choices(diff, k=len(diff))) / len(diff) for _ in range(2000))
        return {"gap": round(sum(diff) / len(diff), 3), "ci95": [round(draws[50], 3), round(draws[1949], 3)]}
    quarters = {}
    for i, name in enumerate(TIERS):
        ranked = sorted(rows, key=lambda r: said["model"][r["key"]][i])
        cuts = [ranked[len(ranked) * q // 4:len(ranked) * (q + 1) // 4] for q in range(4)]
        quarters[name] = [{"said": mean_of(c, said["model"])[i], "happened": happened(c)[i], "n": len(c)} for c in cuts]
    groups = {}
    for name, lo, hi in (("no starts in 3 years", 0, 0), ("1-20", 0.5, 20), ("over 20", 20.5, 999)):
        sub = [r for r in rows if lo <= r["starts3"] <= hi]
        groups[name] = {"n": len(sub), "said": mean_of(sub, said["model"]), "happened": happened(sub)}
    return {"n": len(rows), "happened": happened(rows),
            "logLoss": {k: [round(sum(v[i] for v in e) / len(e), 4) for i in range(len(TIERS))] for k, e in each.items()},
            "said": {k: mean_of(rows, v) for k, v in said.items()},
            "vsAverage": gap("average"), "vsPastFip": gap("pastFip"),
            "auc": {name: auc(rows, said["model"], i) for i, name in enumerate(TIERS)},
            "quarters": quarters, "byRecentStarts": groups}


def shares(rows, said):
    """How many of `rows` get each chance or better."""
    return {"n": len(rows), "mean": mean_of(rows, said),
            "median": [round(median(said[r["key"]][i] for r in rows), 3) for i in range(len(TIERS))],
            "atLeast": {name: {f"{c:.0%}": round(sum(said[r["key"]][i] >= c for r in rows) / len(rows), 3)
                               for c in (0.1, 0.2, 0.3, 0.5)} for i, name in enumerate(TIERS)}}


def starters_over(seasons, line, through):
    """Starters a year at `line` WAR or better, lately: rookies too."""
    years = range(AVERAGE_FROM, through + 1)
    return round(sum((seasons[y].rows[pid].get("war") or 0.0) >= line for y in years
                     for pid, part in seasons[y].sp.items() if part["bf"] >= MIN_START_BF and pid in seasons[y].rows) / len(years))


# --- one pitcher by hand, for the page --------------------------------------------------------------

def worked_example(model, seasons, pid, birth, through):
    """Every number behind his chances, unrounded, in the order the page adds
    them up. None if he was not a reliever, or is rated at the cap, where the
    sum would not be his."""
    target, last = through + 1, seasons[through]
    if not last.is_reliever(pid):
        return None
    age = so.age_on(birth, target)
    x = so.rate_features(seasons, pid, target, age)
    got = so.project(model, seasons, pid, target, age)
    if got["fipMinus"] <= model["bestTried"]:
        return None

    # His last three seasons, starting and relieving together, and the league's.
    years, batters = [], 0.0
    him, league, cost = (dict.fromkeys(so.SHRINK, 0.0) for _ in range(3))
    for k, weight in zip(so.LAGS, so.LAG_WEIGHTS):
        s = seasons[target - k]
        parts = [(row, gap) for row, gap in ((s.sp.get(pid), 0.0), (s.rp.get(pid), 1.0)) if row and row["bf"] and row["ip"]]
        bf = sum(row["bf"] for row, _ in parts)
        for row, gap in parts:
            for key, rate in so.rates(row).items():
                him[key] += weight * row["bf"] * rate
                league[key] += weight * row["bf"] * s.league[key]
                cost[key] += weight * row["bf"] * gap * so.ROLE_GAP[key]
        batters += weight * bf
        years.append({"season": s.season, "weight": weight, "bf": bf, "ip": s.innings(pid),
                      "rates": {key: 100 * sum(row["bf"] * so.rates(row)[key] for row, _ in parts) / bf for key in so.SHRINK} if bf else None})
    rate = model["rate"]
    stats = []
    for key, value in zip(so.SHRINK, x):
        stats.append({"id": key, "him": 100 * him[key] / batters, "league": 100 * league[key] / batters,
                      "cost": 100 * cost[key] / batters, "kept": batters / (batters + so.SHRINK[key]),
                      "worth": rate[key], "adds": rate[key] * value})
    young, older, decline, relief, thin = (rate[n] * v for n, v in zip(so.RATE_FEATURES[4:], x[4:]))
    inn = model["innings"]
    adds = [inn[n] * v for n, v in zip(so.INNINGS_FEATURES, so.innings_features(seasons, pid, target, age, got["fipMinus"]))]
    fip, ip, war, fix = got["fipMinus"], got["ip"], model["war"], model["correction"]

    # Three of the real seasons replayed on him, from among those projected most
    # like his: one of the worst, a middling one and one of the best.
    replays = []
    for projected, ip_miss, fip_miss in model["draws"]:
        if abs(projected - ip) <= so.SIM_WIDTH / 2:
            innings = min(max(ip + ip_miss, 0.0), so.MAX_INNINGS)
            replays.append({"ipMiss": innings - ip, "fipMiss": fip_miss, "ip": innings, "fipMinus": fip + fip_miss,
                            "war": innings / 9 * (war["base"] + war["fipMinus"] * (fip + fip_miss - 100))})
    replays.sort(key=lambda r: r["war"])
    first = so.simulate(model["draws"], war, ip, fip)
    out = {"id": pid, "name": last.rows[pid]["name"], "season": target, "age": age, "years": years, "batters": batters,
           "stats": stats, "start": rate["const"], "ageAdds": young + older + decline, "reliefAdds": relief, "reliefShare": x[-2],
           "thinAdds": thin, "thinWorth": rate["thin"], "thinBatters": so.THIN,
           "fipMinus": fip,
           "innings": {"start": inn["const"], "worth": inn["fipMinus"], "fipAdds": adds[0],
                       "past": [{"season": y["season"], "ip": y["ip"], "worth": inn[n], "adds": a}
                                for y, n, a in zip(years, ("ip1", "ip2", "ip3"), adds[1:4])],
                       "ageAdds": adds[4], "total": ip},
           "war": {"base": war["base"], "fipMinus": war["fipMinus"],
                   "expected": ip / 9 * (war["base"] + war["fipMinus"] * (fip - 100))},
           "replays": [replays[int(len(replays) * q)] for q in (0.1, 0.5, 0.9)],
           "correction": {"const": fix["const"], "slope": fix["slope"]},
           "chances": {name: {"first": p, "final": q} for name, p, q in zip(TIERS, first, got["chances"])}}
    assert abs(out["start"] + sum(s["adds"] for s in stats) + out["ageAdds"] + relief + thin - fip) < 1e-6
    assert all(abs((s["him"] - s["league"] + s["cost"]) * s["kept"] * s["worth"] - s["adds"]) < 1e-6 for s in stats)
    return out


def example_for(model, seasons, births, through, pid=EXAMPLE):
    """`pid`'s, or if he cannot be one, the best-rated reliever who can."""
    got = worked_example(model, seasons, pid, births[pid], through) if births.get(pid) else None
    if got:
        return got
    print(f"{pid} cannot be the worked example (not a reliever in {through}, or rated at the cap)", flush=True)
    last = seasons[through]
    others = [worked_example(model, seasons, p, births[p], through) for p in last.rows if last.is_reliever(p) and births.get(p)]
    return max((e for e in others if e), key=lambda e: e["chances"]["decent"]["final"])


def write_report(report) -> None:
    REPORT_PATH.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")


def change_example(pid: str) -> None:
    model, report = json.loads(so.MODEL_PATH.read_text(encoding="utf-8")), json.loads(REPORT_PATH.read_text(encoding="utf-8"))
    seasons = so.seasons_before(model["through"] + 1)
    got = worked_example(model, seasons, pid, mlb_api.get_birth_dates([pid])[pid], model["through"])
    if got is None:
        sys.exit(f"{pid} was not a reliever in {model['through']}, or is rated at the cap: pick someone else")
    report["example"] = got
    write_report(report)
    print(f"the worked example is now {got['name']}:", {name: round(c["final"], 3) for name, c in got["chances"].items()})


SEASONS: dict = {}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--through", type=int, default=datetime.now().year)
    parser.add_argument("--example", metavar="PLAYER_ID", help="only change the pitcher worked by hand on the page")
    args = parser.parse_args()
    if args.example:
        change_example(args.example)
        return
    through = args.through

    print(f"loading {FIRST_SEASON}-{through} ...", flush=True)
    seasons, opened, minors = fetch(through)
    SEASONS.update(seasons)
    births = mlb_api.get_birth_dates(sorted({p for s in seasons.values() for p in s.rows}))
    examples = build_examples(seasons, opened, minors, births, through)
    targets = sorted({e["target"] for e in examples})
    done = [e for e in examples if not e["future"]]
    relievers = [e for e in done if e["reliever"]]
    tries = [e for e in relievers if e["tried"]]
    rotation = [e for e in done if e["rotation"]]
    print(f"{sum(e['startY'] is not None for e in done)} starters, {len(rotation)} rotation members, "
          f"{len(relievers)} reliever seasons, {len(tries)} tries", flush=True)

    # Left out: everything else teaches each season.
    other = lambda year, t: year != t
    fip, ip, answers = first_answers(examples, other, targets)
    surprise, pick_weights = fit_surprise(relievers)
    left_out = score(tries, answers, lambda t: surprise, other, FIRST_TARGET)
    print("left out:", json.dumps(left_out), flush=True)

    # Past only, end to end.
    before = lambda year, t: year < t
    _, _, past_answers = first_answers(examples, before, [t for t in targets if t >= PAST_WARMUP and t <= through])
    past_only = score(tries, past_answers,
                      lambda t: fit_surprise([r for r in relievers if r["target"] < t])[0], before, FIRST_PAST)
    print("past only:", json.dumps(past_only), flush=True)

    # The fit that ships, on every season.
    starters = [e for e in done if e["startY"] is not None]
    rate = wls([e["x"] for e in starters], [e["startY"] for e in starters], [e["startBF"] for e in starters])
    inn = wls([so.innings_features(seasons, e["pid"], e["target"], e["age"], fip[e["key"]]) for e in rotation],
              [e["ip"] for e in rotation], [1.0] * len(rotation))
    fix = fit_correction(tries, answers, {r["key"]: surprise(r) for r in tries})
    best = min(fip[r["key"]] for r in tries)
    model = {"rate": dict(zip(("const", *so.RATE_FEATURES), rate)),
             "innings": dict(zip(("const", *so.INNINGS_FEATURES), inn)),
             "war": fit_war(rotation), "correction": fix, "bestTried": round(best, 1),
             "surprise": pick_weights, "fitted": date.today().isoformat(), "through": through,
             "examples": {"starters": len(starters), "rotation": len(rotation), "relievers": len(relievers), "tries": len(tries)},
             "draws": draws_from(rotation, fip, ip),
             "tries": [{"id": r["pid"], "name": r["name"], "season": r["target"], "fipMinus": round(fip[r["key"]], 1),
                        "ip": round(ip[r["key"]], 1), "starts": round(r["starts"]), "war": round(r["war"], 3)} for r in tries]}  # to a tenth, some would cross a line

    # Every reliever, tried or not, the way the tool answers.
    final = {}
    for e in (e for e in examples if e["reliever"]):
        got = so.project(model, seasons, e["pid"], e["target"], e["age"])
        final[e["key"]] = got["chances"]
    coming = [e for e in examples if e["future"] and e["reliever"]]
    everyone = {"since1997": shares(relievers, final), "uncorrected": shares(relievers, answers)}
    if coming:
        everyone[str(through + 1)] = shares(coming, final)
    model["backtest"] = {"leftOut": left_out, "pastOnly": past_only, "everyReliever": everyone}

    text = json.dumps({k: v for k, v in model.items() if k not in ("draws", "tries")}, indent=2, ensure_ascii=False)
    text = (text[:-2] + ',\n  "tries": ' + json.dumps(model["tries"], ensure_ascii=False)
            + ',\n  "draws": ' + json.dumps(model["draws"], separators=(",", ":")) + "\n}\n")
    json.loads(text)
    so.MODEL_PATH.write_text(text, encoding="utf-8", newline="\n")

    # The figures in the Starter Converter's text.
    count = lambda rows: {"n": len(rows), **{name: sum(r["war"] >= line for r in rows) for name, line in so.LINES}}
    best_try = min(tries, key=lambda r: fip[r["key"]])
    report = {"since": FIRST_TARGET, "through": through, "tries": count(tries),
              "openedInRotation": count([r for r in relievers if r["rotation"]]),
              "noRecentStarts": sum(r["starts3"] == 0 for r in tries),
              "startersAYear": {name: starters_over(seasons, line, through) for name, line in so.LINES},
              "relieverSeasons": len(relievers), "rotation": len(rotation),
              "everyReliever": {"median": everyone["since1997"]["median"], "good30": everyone["since1997"]["atLeast"]["good"]["30%"]},
              "kLost": round(-100 * so.ROLE_GAP["k"], 1), "tryStarts": so.TRY_STARTS, "minInnings": round(so.MIN_IP),
              "best": {"name": best_try["name"], "season": best_try["target"], "fipMinus": round(best)},
              "quarters": left_out["quarters"],
              "vsAverage": left_out["vsAverage"], "vsPastFip": left_out["vsPastFip"],
              "pastOnly": {"since": FIRST_PAST, "n": past_only["n"], "top": past_only["quarters"]["decent"][-1],
                           "vsAverage": past_only["vsAverage"], "vsPastFip": past_only["vsPastFip"]},
              "example": example_for(model, seasons, births, through)}
    write_report(report)
    print("report:", json.dumps({k: report[k] for k in ("tries", "openedInRotation", "noRecentStarts", "startersAYear", "best")}))

    print("every reliever:", json.dumps(everyone))
    print("weights:", json.dumps({k: model[k] for k in ("rate", "innings", "war", "correction", "bestTried", "surprise")}))
    print(f"FIP- as a starter, held out, relievers: r {corr([(e['startY'], fip[e['key']], 1.0) for e in starters if e['reliever']]):.2f}")
    for e in sorted(coming, key=lambda e: -final[e["key"]][1])[:12]:
        print(f"  {e['name']:22s}", [round(p, 2) for p in final[e["key"]]])
    print(f"wrote {so.MODEL_PATH.relative_to(ROOT)} ({so.MODEL_PATH.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
