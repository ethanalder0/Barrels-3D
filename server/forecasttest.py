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

# === pitchers: forecast_pitching.py ===================================================

import forecast_pitching as fp

assert near(fp.innings("123.1"), 123 + 1 / 3) and near(fp.innings("7.2"), 7 + 2 / 3)
assert fp.innings("60") == 60 and fp.innings(None) is None and fp.innings("x") is None
print("\ninnings read '123.1' as 123 and one out OK")

LEAGUE = {"k": 22.0, "bb": 8.0, "gb": 43.0, "barrel": 8.0, "zoneContact": 82.0, "stuff": 0.0}


def arms(year, rows):
    """A SeasonArms whose league is exactly LEAGUE, from 20 filler pitchers."""
    filler = {f"f{i}": {"pitches": 1500, **LEAGUE} for i in range(20)}
    return fp.SeasonArms(year, {**filler, **rows})


s = arms(2025, {"tiny": {"pitches": 100, "k": 60.0}})
assert near(s.mu["k"], 22.0), "under MU_MIN_PITCHES, he does not move the league average"
assert near(s.dev("tiny", "k"), 38.0) and s.dev("tiny", "bb") is None and s.dev("nobody", "k") is None
print("a season's inputs are measured against its own league OK")

ace = {"pitches": 2000, **LEAGUE, "k": 30.0, "ip": 180.0, "g": 30, "gs": 30}
seasons = {2023: arms(2023, {"p": ace}), 2024: arms(2024, {}), 2025: arms(2025, {"p": ace})}
values, pitches = fp.rate_features(seasons, "p", 2026, 30)
# 2,000 pitches count toward his own league: 22.5, so he is 7.5 above it.
gap = seasons[2025].dev("p", "k")
assert near(gap, 7.5), gap
want = (1.0 * 2000 * gap + 0.25 * 2000 * gap) / (1.0 * 2000 + 0.25 * 2000 + fp.PITCH_SHRINK)
assert near(values[0], want, 1e-9), "K% pooled 1 / .5 / .25 by pitches, with league pitches blended in"
assert near(values[1], 0) and near(pitches, 2500)
assert values[6:9] == [0, 3, 0] and values[9] == 1.0, "age pieces as for hitters; a full-time starter"
assert fp.rate_features(seasons, "nobody", 2026, 30) is None, "no pitch in three seasons: no projection"
reliever = {**ace, "g": 60, "gs": 0, "ip": 60.0}
mixed = {2024: arms(2024, {"p": ace}), 2025: arms(2025, {"p": reliever})}
assert fp.starter_share(mixed, "p", 2026) == 0.0, "role is his latest season's"
print("FIP- inputs: three seasons pooled by recency and pitches, age and role OK")

short = {2020: arms(2020, {"p": {**ace, "ip": 60.0}}), 2021: arms(2021, {"p": {**ace, "ip": 150.0}}),
         2022: arms(2022, {})}
ix = fp.innings_features(short, "p", 2023, 31)
assert near(ix[2], 162.0), "2020's innings are stretched to a full season"
assert ix[0] == 0 and near(ix[1], 150) and ix[3] == 1.0 and ix[4] == 1 and ix[5] == 0 and ix[6] == 0, \
    "ip1Starter is last season's innings times starter share; a starter has no relief leverage"
assert fp.innings_features({2021: arms(2021, {"p": ace}), 2022: arms(2022, {}), 2023: arms(2023, {})},
                           "p", 2024, 30) is None, "pitched in neither of the last two seasons"
print("innings inputs: last three seasons, 2020 scaled up, role, age past 30 OK")

model = json.loads(fp.MODEL_PATH.read_text(encoding="utf-8"))
assert set(model["rate"]) == {"const", *fp.RATE_FEATURES}
assert set(model["innings"]) == {"const", *fp.INNINGS_FEATURES}
r = model["rate"]
assert r["k"] < 0 and r["bb"] > 0 and r["gb"] < 0 and r["barrel"] > 0 and r["stuff"] > 0, \
    "strikeouts and grounders lower FIP-; walks, barrels and hittable stuff raise it"
assert r["older"] > 0, "past the peak, FIP- creeps up"
assert 90 < r["const"] < 110
i = model["innings"]
assert i["ip1"] > 0.4 and i["ip1"] > max(i["ip2"], i["ip3"]) + 0.3, "last season's innings say the most"
assert abs(i["ip2"]) < 0.15 and abs(i["ip3"]) < 0.15, "older seasons add little once last season is known"
assert i["starter"] > 0 and i["aging"] < 0 and i["ip1Starter"] > 0, "a starter's workload carries further"
workhorse = fp.predict(i, fp.INNINGS_FEATURES, [190, 190, 190, 1.0, 0, 190, 0])
assert 165 < workhorse < 200, f"a healthy 190-inning starter projects a full season, not {workhorse:.0f}"
w = model["war"]
assert w["base"] > 0 and w["fipMinus"] < 0, "an average arm is above replacement; a lower FIP- is worth more"
assert near(fp.war_of(model, 0, 80, 1), 0), "no innings, no WAR"
assert fp.war_of(model, 180, 80, 1) > fp.war_of(model, 180, 100, 1) > fp.war_of(model, 60, 100, 0)
assert fp.fip_sd(model, 150) > fp.fip_sd(model, 700), "fewer batters, more luck, a wider band"
assert fp.fip_sd(model, 10) == fp.fip_sd(model, fp.MIN_BAND_BF), "no narrower than the fitted range allows"
lo, hi = fp.war_band(model, 180, 4.0)
assert lo < 4.0 < hi and hi - lo > 2, "a starter's WAR band is wide: innings are the hard part"
assert fp.war_band(model, 20, 0.3)[1] - fp.war_band(model, 20, 0.3)[0] < hi - lo, "fewer innings, less at stake"
got = fp.project(model, seasons, "p", 2026, 30)
assert got["fipMinus"] < r["const"] and got["ip"] > 100 and got["war"] > 0, got
print("the fitted pitcher model: weights point the right way, WAR from innings and FIP- OK")

# Leverage: a closer's relief innings count (1 + gmLI) / 2, as FanGraphs counts them.
closer = {**ace, "g": 60, "gs": 0, "ip": 60.0, "gmli": 1.8, "sv": 30.0, "hld": 5.0, "gf": 50.0}
lev = fp.leverage_features({2025: arms(2025, {"c": closer})}, "c", 2026, 70.0)
assert near(lev[0], 0.8 * 60 / (60 + fp.LEVERAGE_GAMES)) and lev[1] == 0, "gmLI above 1, pulled in by relief games"
assert near(lev[2], 0.5) and near(lev[3], 5 / 60) and near(lev[4], 50 / 60) and near(lev[5], -0.3)
assert fp.leverage_features({}, "c", 2026, 100.0) == [0, 0, 0, 0, 0, 0], "no seasons: average leverage"
assert near(fp.war_of(model, 60, 70, 0.0, 1.8), fp.war_of(model, 60, 70, 0.0, 1.0) * 1.4), "1.8 counts (1 + 1.8) / 2"
assert near(fp.war_of(model, 180, 80, 1.0, 1.8), fp.war_of(model, 180, 80, 1.0)), "a starter's innings take no leverage"
lv = model["leverage"]
assert lv["gmli1"] > 0 and lv["saves"] > 0 and lv["fipMinus"] < 0, "late-inning roles stick; good arms get them"
assert i["reliefLeverage"] > 0, "clubs keep using the relievers they trust late"
assert near(fp.leverage_of({}, {}, "c", 2026, 70.0), 1.0), "no leverage model: average"
c_seasons = {2024: arms(2024, {"c": closer}), 2025: arms(2025, {"c": closer})}
c = fp.project(model, c_seasons, "c", 2026, 29)
mop = fp.project(model, {y: arms(y, {"c": {**closer, "gmli": 0.7, "sv": 0, "hld": 0, "gf": 5}}) for y in (2024, 2025)},
                 "c", 2026, 29)
assert fp.LEVERAGE_RANGE[0] <= mop["leverage"] < c["leverage"] <= fp.LEVERAGE_RANGE[1] and c["leverage"] > 1.4, \
    (mop["leverage"], c["leverage"])
assert c["ip"] > mop["ip"] and c["war"] > mop["war"] * 1.3, "same arm: the closer pitches more and counts for more"
print("leverage: a closer projects more innings and more WAR than the same arm in mop-up OK")

# === the Projections page: forecast_board.py ============================================

import forecast_board

real = forecast.forecast, fp.forecast
forecast.forecast = lambda pid, birth, year: (
    {"season": year + 1, "wrcPlus": None, "note": "no PA"} if pid == "new"
    else {"season": year + 1, "wrcPlus": {"h1": 120, "h2": 140, "two": 110}[pid], "band": [90, 150],
          "age": 28, "careerPA": 1500})
fp.forecast = lambda pid, birth, year: {
    "kind": "pitcher", "season": year + 1, "fipMinus": 80, "band": [60, 100], "ip": 150,
    "war": {"p1": 2.0, "p2": 4.5, "two": 1.0}[pid], "warBand": [1, 5], "role": "starter", "age": 29}
try:
    rows = [{"id": "h1", "name": "A", "team": "NYY", "pos": "RF"}, {"id": "h2", "name": "B", "team": "BOS", "pos": "C"},
            {"id": "new", "name": "C", "team": "BOS", "pos": "SS"}, {"id": "p1", "name": "D", "team": "NYM", "pos": "P"},
            {"id": "p2", "name": "E", "team": "NYM", "pos": "P"}, {"id": "two", "name": "F", "team": "LAD", "pos": "TWP"},
            {"id": "nobirth", "name": "G", "team": "LAD", "pos": "P"}]
    births = {r["id"]: "1998-01-01" for r in rows if r["id"] != "nobirth"}
    out = forecast_board.build(rows, births, 2026)
finally:
    forecast.forecast, fp.forecast = real
assert out["season"] == 2026 and out["target"] == 2027
assert [h["id"] for h in out["hitters"]] == ["h2", "h1", "two"], "hitters by wRC+; no projection, no row"
assert [p["id"] for p in out["pitchers"]] == ["p2", "p1", "two"], "pitchers by WAR; a two-way player on both"
assert all(p["id"] != "nobirth" for p in out["pitchers"]), "no birth date, no age, no projection"
print("\nthe Projections page: everyone the cards would project, on the right lists OK")

# === playing time and the projected standings ============================================

import playing_time  # noqa: E402
import team_projection as tp  # noqa: E402

pt_model = playing_time.load_model()
assert pt_model and set(pt_model["hitters"]) == {"const", *playing_time.HITTER_FEATURES}
assert set(pt_model["pitchers"]) == {"const", *playing_time.PITCHER_FEATURES}
regular = playing_time.hitter_features({2026: forecast.SeasonBat(2026, {"r": {"pa": 650}}, {}),
                                        2025: forecast.SeasonBat(2025, {"r": {"pa": 640}}, {})}, "r", 2027, 28, False)
bench = playing_time.hitter_features({2026: forecast.SeasonBat(2026, {"b": {"pa": 150}}, {})}, "b", 2027, 28, False)
old = playing_time.hitter_features({2026: forecast.SeasonBat(2026, {"o": {"pa": 650}}, {}),
                                    2025: forecast.SeasonBat(2025, {"o": {"pa": 640}}, {})}, "o", 2027, 37, False)
assert playing_time.hitter_features({}, "none", 2027, 28, False) is None, "no PA in two seasons, no projection"
pa_regular, pa_bench, pa_old = (playing_time.expected_pa(pt_model, x) for x in (regular, bench, old))
assert 450 < pa_regular < 650, pa_regular            # below what he got: injuries and benchings are in
assert pa_bench < pa_regular and pa_old < pa_regular, (pa_bench, pa_old)
print("\nexpected playing time: a regular below his last season, a bench player and a 37-year-old below him OK")

league = {"runsPerPA": 0.12, "ra9": 4.5, "paPerClub": 6000.0, "ipPerClub": 1440.0, "runsPerClub": 720.0}
over = tp.club_parts([{"id": "a", "wrcPlus": 150, "pa": 4000, "fielding": 10.0},
                      {"id": "b", "wrcPlus": 100, "pa": 4000, "fielding": None}],
                     [{"id": "s", "fipMinus": 80, "ip": 1000, "starter": True},
                      {"id": "r", "fipMinus": 120, "ip": 440, "starter": False}], league)
assert over["pa"]["used"] == 6000 and over["hitters"][0]["pa"] == 3000, "over the budget: everyone scaled down"
assert abs(over["raw"]["offense"] - 0.5 * 0.12 * 3000) < 1e-9
assert abs(over["raw"]["fielding"] - 10 * 3000 / 688) < 1e-9, "no fielding rating counts as average"
assert abs(over["raw"]["starters"] - 0.2 * 4.5 * 1000 / 9) < 1e-9 and over["raw"]["relievers"] < 0
assert over["raw"]["replPA"] == 0 and over["raw"]["replIP"] == 0
thin = tp.club_parts([{"id": "a", "wrcPlus": 100, "pa": 3000, "fielding": 0.0}], [], league)
assert abs(thin["raw"]["replPA"] - 3000 / 688) < 1e-9 and abs(thin["raw"]["replIP"] - 160) < 1e-9

model = {"weights": {"offense": 1.0, "fielding": 2.0, "starters": 2.0, "relievers": 3.0, "replPA": -30.0,
                     "replIP": -1.0}, "runsPerWin": 10.0}
clubs = {f"T{i}": tp.club_parts([{"id": "h", "wrcPlus": 80 + 5 * i, "pa": 5000 + 100 * i, "fielding": i - 2.0}],
                                [{"id": "p", "fipMinus": 110 - 3 * i, "ip": 1000 + 50 * i, "starter": True}], league)
         for i in range(7)}
table = tp.standings(clubs, model, league, games=162)
assert sum(c["w"] for c in table.values()) == sum(c["l"] for c in table.values()) == 81 * 7, "wins equal losses"
assert abs(sum(c["runDiff"] for c in table.values())) < 1e-9, "run differential sums to zero"
assert abs(sum(c["rs"] for c in table.values()) - sum(c["ra"] for c in table.values())) < 1e-9
assert [c["w"] for c in table.values()] == sorted(c["w"] for c in table.values()), "the better club wins more"
assert all(abs(c["w"] - c["winsExact"]) < 1 for c in table.values())
assert tp.round_wins({"a": 80.5, "b": 80.5, "c": 82.0}, 243) == {"a": 81, "b": 80, "c": 82}
saved = tp.load_model()
assert saved and set(saved["weights"]) == set(tp.PARTS) and saved["runsPerWin"] > 8
assert saved["weights"]["offense"] > 0 and saved["weights"]["replPA"] < 0 and saved["weights"]["replIP"] < 0
print("the projected standings: runs from playing time, every part centred, wins equal losses OK")

# === a hitter's PA and WAR: forecast_war.py ===============================================

import forecast_war as fw  # noqa: E402

# A season's WAR scale, read off MLB's parts: 60 hitters of 500 PA at wRC+ 120,
# each worth 12 batting runs (0.12 a PA per 100 points), 17 league and
# replacement runs, and 30 runs above replacement for 3 WAR.
bat = forecast.SeasonBat(2026, {f"h{i}": {"pa": 500} for i in range(60)}, {},
                         {f"h{i}": {"wRcPlus": 120, "batting": 12.0, "wLeague": 2.0, "replacement": 15.0,
                                    "rar": 30.0, "war": 3.0} for i in range(60)})
scale = bat.war_scale()
assert near(scale["battingRuns"], 0.12) and near(scale["replacementPerPA"], 17 / 500) and near(scale["runsPerWin"], 10)
assert forecast.SeasonBat(2026, {}, {}).war_scale() is None, "no parts, no scale"

bats = {2026: forecast.SeasonBat(2026, {"j": {"pa": 285}, "ss": {"pa": 600}, "dh": {"pa": 600}, "half": {"pa": 600}}, {}),
        2025: forecast.SeasonBat(2025, {"j": {"pa": 679}}, {}),
        2024: forecast.SeasonBat(2024, {"j": {"pa": 704}}, {})}
healthy, hurt = (fw.pa_features(bats, "j", 2027, 35, 148.0, inj) for inj in (False, True))
assert healthy[:3] == [285, 679, 704] and healthy[-1] == 0.0
assert hurt[0] == 679 and hurt[-1] == 1.0, "a season cut short by the injured list: the one before stands in"
assert near(hurt[fw.PA_FEATURES.index("wrcPa1")], 48 * 679 / 600) and hurt[fw.PA_FEATURES.index("aging")] == 5

outs = ratings.OUTS_PER_PA * 600
fields = {2026: fw.SeasonField(2026, {
    "ss": {"outsByPos": {"SS": outs}, "fieldRuns": 12.0, "runRuns": 3.0, "sprintSpeed": 29.0},
    "half": {"outsByPos": {"CF": outs / 2}},
    "slow": {"sprintSpeed": 25.0}})}
assert near(fw.position_runs(bats, fields, "ss", 2027), ratings.POSITION_RUNS["SS"])
assert near(fw.position_runs(bats, fields, "dh", 2027), ratings.POSITION_RUNS["DH"]), "no outs in the field: a DH"
assert near(fw.position_runs(bats, fields, "half", 2027),
            (ratings.POSITION_RUNS["CF"] + ratings.POSITION_RUNS["DH"]) / 2), "half his time in the field"
f = fw.fielding_features(bats, fields, "ss", 2027, 30)
assert near(f[0], 12 * 600 / (600 + fw.SHRINK)) and f[1:] == [0.0, 0.0, 3], "runs per 600 PA, pulled toward 0"
r = fw.running_features(bats, fields, "ss", 2027)
assert near(r[0], 3 * 600 / (600 + fw.SHRINK)) and near(r[-1], 29.0 - 27.0), "sprint speed against the league"

got = fw.parts({"battingRuns": 0.12, "replacementPerPA": 0.034, "runsPerWin": 10.0}, 120.0, 600.0, 6.0, 1.2,
               ratings.POSITION_RUNS["SS"])
assert near(got["runs"]["batting"], 14.4) and near(got["runs"]["fielding"], 6.0) and near(got["runs"]["baserunning"], 1.2)
assert near(got["runs"]["positional"], 7.5 * 600 / ratings.SEASON_PA) and near(got["runs"]["replacement"], 20.4)
assert near(got["war"], sum(got["runs"].values()) / 10), "WAR is its parts in runs over the runs a win costs"

war_model = fw.load_model()
assert war_model and set(war_model["pa"]) == {"const", *fw.PA_FEATURES}
assert set(war_model["fielding"]) == {"const", *fw.FIELDING_FEATURES}
assert set(war_model["running"]) == {"const", *fw.RUNNING_FEATURES}
w = war_model
assert w["pa"]["pa1"] > 0 and w["pa"]["aging"] < 0 and w["pa"]["wrcPa1"] > 0 and w["pa"]["il1"] < 0
assert w["fielding"]["fld1"] > w["fielding"]["fld2"] > w["fielding"]["fld3"] > 0 and w["fielding"]["older"] < 0
assert w["running"]["br1"] > 0 and w["running"]["speed"] > 0
assert 8 < w["scale"]["runsPerWin"] < 12 and 0.08 < w["scale"]["battingRuns"] < 0.16
bands = w["warBand"]
assert all(b["lo"] < 0 < b["hi"] for b in bands), "the band reaches both ways"
assert [b["hi"] - b["lo"] for b in bands] == sorted(b["hi"] - b["lo"] for b in bands), "wider with more PA"
assert fw.war_band(w, 100, 1.0) == [1.0 + bands[0]["lo"], 1.0 + bands[0]["hi"]]
assert fw.war_band(w, 10_000, 5.0) == [5.0 + bands[-1]["lo"], 5.0 + bands[-1]["hi"]]
lean = fw.project(w, bats, fields, "ss", 2027, 30, 100.0, False)
assert 0 <= lean["pa"] <= fw.MAX_PA and lean["runs"]["fielding"] > 0, "a good glove projects to plus fielding"
out = {}
real_list = fw.mlb_api.injured_list
fw.mlb_api.injured_list = lambda season: (_ for _ in ()).throw(RuntimeError("offline"))
try:
    fw.extend(out, "ss", 100.0, bats, 2027, 30)
finally:
    fw.mlb_api.injured_list = real_list
assert out == {}, "a failure costs the PA and WAR, never the card"
print("\na hitter's PA and WAR: a healthy season, each part in runs, the band from the backtest OK")

real = forecast.forecast
forecast.forecast = lambda pid, birth, year: {"season": year + 1, "wrcPlus": {"a": 140, "b": 110}[pid],
                                              "band": [90, 150], "age": 28, "careerPA": 1500,
                                              "war": {"a": 3.0, "b": 4.0}[pid], "warBand": [1, 6], "pa": 600}
try:
    out = forecast_board.build([{"id": "a", "name": "A", "pos": "1B"}, {"id": "b", "name": "B", "pos": "SS"}],
                               {"a": "1998-01-01", "b": "1998-01-01"}, 2026)
finally:
    forecast.forecast = real
assert [h["id"] for h in out["hitters"]] == ["b", "a"] and out["hitters"][0]["pa"] == 600, "hitters rank by WAR"
print("the Projections page ranks hitters by WAR OK")

# === Bouncebacks: bouncebacks.py ===========================================================
import bouncebacks as bb

bat = forecast.SeasonBat(2026, {"slump": {"pa": 500, "xwoba": .340, "woba": .300},
                                "short": {"pa": 120}, "fine": {"pa": 600}},
                         {"slump": 80.0, "short": 60.0, "fine": 110.0})
before = forecast.SeasonBat(2025, {"slump": {"pa": 600}}, {"slump": 130.0})
bats = {2026: bat, 2025: before}
row = {"id": "slump", "name": "S", "wrcPlus": 112, "war": 3.0}
got = bb.hitter(row, bats, 2026, {"slump"})
assert got and got["change"] == 32 and got["last"]["value"] == 80 and got["before"] == [{"season": 2025, "value": 130, "pa": 600}]
assert got["why"] == ["hurt", "track", "unlucky"], got["why"]
assert bb.hitter({**row, "wrcPlus": 94}, bats, 2026, set()) is None, "projected below average: not a bounceback"
assert bb.hitter({"id": "short", "name": "Q", "wrcPlus": 105}, bats, 2026, set()) is None, "too few PA to call a slump"
assert bb.hitter({"id": "fine", "name": "F", "wrcPlus": 120}, bats, 2026, set()) is None, "10 better: too small a gap"

arms26 = arms(2026, {"sp": {**ace, "ip": 150.0, "fipMinus": 118.0, "stuff": -0.5},
                     "rp": {**ace, "ip": 25.0, "gs": 0, "fipMinus": 140.0}})
arms25 = arms(2025, {"sp": {**ace, "ip": 170.0, "fipMinus": 88.0}})
A = {2026: arms26, 2025: arms25}
sp = bb.pitcher({"id": "sp", "name": "SP", "role": "starter", "fipMinus": 95, "war": 3.1}, A, 2026, set())
assert sp and sp["change"] == 23 and sp["why"] == ["track", "stuff"], sp
assert bb.pitcher({"id": "sp", "name": "SP", "role": "starter", "fipMinus": 104}, A, 2026, set()) is None, \
    "projected worse than average: not a bounceback"
assert bb.pitcher({"id": "rp", "name": "RP", "role": "reliever", "fipMinus": 90}, A, 2026, set()) is None, \
    "under 30 innings last season"
board = {"hitters": [row], "pitchers": [{"id": "sp", "name": "SP", "role": "starter", "fipMinus": 95}]}
real_bat, real_arm, real_il = forecast.season, fp.season, bb.mlb_api.injured_list
try:
    forecast.season = lambda y: bats.get(y)
    fp.season = lambda y: A.get(y)
    bb.mlb_api.injured_list = lambda y: (_ for _ in ()).throw(RuntimeError("down"))
    out = bb.build(board, 2026)
    assert [h["id"] for h in out["hitters"]] == ["slump"] and [x["id"] for x in out["starters"]] == ["sp"]
    assert out["relievers"] == [] and "hurt" not in out["hitters"][0]["why"], "no injured list: no injury reason"
    forecast.season = lambda y: 1 / 0
    assert bb.build(board, 2026) is not None, "a season that will not load is left out"
    assert bb.build(None, 2026) is None, "never raises"
finally:
    forecast.season, fp.season, bb.mlb_api.injured_list = real_bat, real_arm, real_il
print("bouncebacks: projected well above last season, enough playing time, and the reasons OK")

print("\nAll assertions passed.")
