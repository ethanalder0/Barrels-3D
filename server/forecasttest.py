"""Offline logic check for forecast.py, the next-season wRC+ projection.

No network: seasons are built by hand, so every number below can be worked
out on paper. Each assertion is a rule documented at the top of forecast.py.

    python forecasttest.py
"""

import json

import forecast
import ratings


def near(a, b, tol=1e-9):
    return a is not None and b is not None and abs(a - b) <= tol


def season(year, rows, wrc=None):
    """A SeasonBat whose wOBA -> wRC+ line is exactly wRC+ = 1000 * wOBA - 220
    (so .320 is 100), from 60 filler hitters on that line."""
    filler = {f"f{i}": {"pa": 500, "xwoba": .300 + i / 1000, "woba": .300 + i / 1000,
                        "pullAir": 18.0, "pullGB": 21.0, "gbRate": 42.0} for i in range(60)}
    wrc = {**{p: 1000 * r["woba"] - 220 for p, r in filler.items()}, **(wrc or {})}
    return forecast.SeasonBat(year, {**filler, **rows}, wrc)


# --- one season on the wRC+ scale ---------------------------------------------------

s = season(2025, {"avg": {"pa": 600, "xwoba": .320, "woba": .320, "pullAir": 18.0, "pullGB": 21.0, "gbRate": 42.0}})
a, b = s.map
assert near(a, -220, 1e-6) and near(b, 1000, 1e-6), s.map
assert near(s.bat("avg")[0], 100, 1e-6), "a league-average xwOBA with league-average direction is 100"
assert s.bat("nobody") is None
# 200 PA: under MU_MIN_PA, so he does not move the league average he is measured against.
s = season(2025, {"puller": {"pa": 200, "xwoba": .320, "woba": .320, "pullAir": 28.0, "pullGB": 21.0, "gbRate": 42.0}})
want = 100 + 1000 * 10 * ratings.DIRECTION_WOBA["pullAir"]
assert near(s.bat("puller")[0], want, 1e-6), "the bat carries the same direction adjustment as the card"
s = season(2025, {"thin": {"pa": 600, "xwoba": .340, "woba": .330}})
assert near(s.bat("thin")[0], 120, 1e-6), "no batted-ball data: xwOBA alone"
print("a season's bat on the wRC+ scale, with the card's direction adjustment OK")

# --- features ------------------------------------------------------------------------

hitter = {"pa": 600, "xwoba": .350, "woba": .350, "pullAir": 18.0, "pullGB": 21.0, "gbRate": 42.0}   # 130
seasons = {2023: season(2023, {"h": hitter}), 2024: season(2024, {}), 2025: season(2025, {"h": hitter})}
values, career_pa = forecast.features(seasons, "h", 2026, 30)
lag = 30 * 600 / (600 + forecast.LAG_SHRINK)
assert near(values[0], lag, 1e-6), "last season: 30 above average, pulled in by 600 / 800"
assert near(values[1], 0), "a season he missed counts as average, not as missing data that breaks the fit"
assert near(values[2], lag, 1e-6)
assert near(values[3], 30 * 1200 / (1200 + forecast.CAREER_SHRINK), 1e-6), "career pools every season"
assert near(career_pa, 1200, 1e-6)
assert values[4:] == [0, 3, 0], "age 30: three years past the peak, not yet in decline"
assert forecast.features(seasons, "h", 2026, 34)[0][4:] == [0, 7, 2]
assert forecast.features(seasons, "h", 2026, 23)[0][4:] == [-4, 0, 0]
old = {2020: season(2020, {"h": hitter}), 2025: season(2025, {})}
assert forecast.features(old, "h", 2026, 30) is None, "nothing in the last three seasons: no projection"
short = {2025: season(2025, {"h": {**hitter, "pa": 50}})}
assert forecast.features(short, "h", 2026, 30)[0][0] < forecast.features(seasons, "h", 2026, 30)[0][0], \
    "fifty PA say less than six hundred"
print("features: three seasons pulled in by playing time, career, and age in three pieces OK")

# --- age on 30 June ------------------------------------------------------------------

assert forecast.age_on("1996-06-30", 2026) == 30
assert forecast.age_on("1996-07-01", 2026) == 29, "born after 30 June: not yet his birthday"
assert forecast.age_on(None, 2026) is None and forecast.age_on("bad", 2026) is None
print("age is taken on 30 June OK")

# --- the fitted model ------------------------------------------------------------------

model = json.loads(forecast.MODEL_PATH.read_text(encoding="utf-8"))
assert set(model["coef"]) == {"const", *forecast.FEATURES}, model["coef"].keys()
c = model["coef"]
assert c["lag1"] > c["lag2"] > 0 and c["lag1"] > c["lag3"] > 0, "last season counts most"
assert c["career"] > 0
assert c["older"] < 0 and c["decline"] < 0, "past the peak, the bat fades, faster after 32"
assert 95 < c["const"] < 105, "an average 27-year-old projects near 100"
avg = forecast.predict(model, [0, 0, 0, 0, 0, 0, 0])
assert near(avg, c["const"])
assert forecast.predict(model, values) > avg, "a good bat projects above average"
sd600, sd200 = forecast.band_sd(model), forecast.band_sd(model, 200)
assert 10 < sd600 < 25 and sd200 > sd600, "fewer plate appearances, more luck, a wider band"
print("the fitted model: weights point the right way, the band narrows with playing time OK")

print("\nAll assertions passed.")
