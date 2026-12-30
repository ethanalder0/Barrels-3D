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

# --- would this reliever make a good starter? (starter_odds.py) ----------------------

import starter_odds as so


def line(**kw):
    return {**dict.fromkeys(so.FIELDS, 0.0), "ip": 0.0, "name": "X", **kw}


pen = line(g=60, gs=0, ip=60.0, bf=250, k=75, bb=20, hr=6, go=70, ao=70)
spot = line(g=30, gs=30, ip=180.0, bf=750, k=165, bb=60, hr=22, go=230, ao=230)
league = {f"f{i}": line(g=30, gs=30, ip=180.0, bf=750, k=165, bb=60, hr=22, go=230, ao=230) for i in range(20)}


def lines_of(year, rows, sp, rp):
    return so.SeasonLines(year, {**league, **rows}, {**league, **sp}, rp)


L = {2023: lines_of(2023, {}, {}, {}), 2024: lines_of(2024, {}, {}, {}),
     2025: lines_of(2025, {"r": pen, "s": spot}, {"s": spot}, {"r": pen})}
assert L[2025].is_reliever("r") and not L[2025].is_reliever("s") and not L[2025].is_reliever("nobody")
assert not lines_of(2025, {"r": {**pen, "ip": 29.0}}, {}, {}).is_reliever("r"), "too few innings to say"
assert lines_of(2020, {"r": {**pen, "ip": 12.0}}, {}, {}).is_reliever("r"), "2020 is stretched to a full season"
names = dict(zip(so.RATE_FEATURES, so.rate_features(L, "r", 2026, 29)))
lg = L[2025].league["k"]
assert near(names["k"], 100 * 250 * (0.3 - lg + so.ROLE_GAP["k"]) / (250 + so.SHRINK["k"])), \
    "relief strikeouts are marked down to what he would get starting"
assert names["relief"] == 1.0 and names["older"] == 2 and near(names["thin"], so.THIN / (250 + so.THIN))
assert dict(zip(so.RATE_FEATURES, so.rate_features(L, "s", 2026, 29)))["relief"] == 0.0
assert so.rate_features(L, "nobody", 2026, 29) is None
assert so.innings_features(L, "r", 2026, 32, 100.0) == [100.0, 60.0, 0.0, 0.0, 2]

war = {"base": 0.11, "fipMinus": -0.004}
sure = [[150.0, 0.0, 0.0]]
# 150 innings at 100 FIP- is 1.83 WAR: decent, not good.
assert so.simulate(sure, war, 150.0, 100.0) == [1.0, 0.0, 0.0]
assert so.simulate([*sure, [150.0, -150.0, 0.0]], war, 150.0, 100.0) == [0.5, 0.0, 0.0], "a lost season counts"
assert so.simulate([*sure, [300.0, -150.0, 0.0]], war, 150.0, 100.0) == [1.0, 0.0, 0.0], "only seasons projected near his"
assert so.simulate([], war, 150.0, 100.0) == [0.0, 0.0, 0.0]
flat = {"const": 0.0, "slope": 1.0, "surprise": 0.5}
assert near(so.correct(flat, [0.3])[0], 0.3) and so.correct(flat, [0.3], 2.0)[0] > 0.3

model = so.load_model()
c, t = model["correction"], model["backtest"]
assert c["const"] < -1 and c["surprise"] >= 0, "the tries that failed pull everyone down"
assert model["rate"]["k"] < 0 < model["rate"]["bb"] and model["rate"]["hr"] > 0 > model["rate"]["gb"]
assert min(r["fipMinus"] for r in model["tries"]) == model["bestTried"]
L[2025].rows["god"] = L[2025].rp["god"] = {**pen, "k": 200, "bb": 2, "hr": 0}
L[2025].rows["better"] = L[2025].rp["better"] = {**pen, "k": 230, "bb": 0, "hr": 0}
god, better = (so.project(model, L, p, 2026, 27) for p in ("god", "better"))
assert god["fipMinus"] == model["bestTried"] and god == better, "nobody is rated past what has been tried"
mid = so.project(model, L, "r", 2026, 29)["chances"]
assert god["chances"][0] > mid[0] and mid[0] > mid[1] > mid[2] > 0, "great is rarer than good, good than decent"
near_him = so.similar(model, "nobody", 90.0, 140.0, 3)
assert len(near_him) == 3 and all(abs(r["fipMinus"] - 90) < 8 for r in near_him)
assert near_him[0]["id"] not in {r["id"] for r in so.similar(model, near_him[0]["id"], 90.0, 140.0, 3)}, "not himself"

# The page's board: every reliever and nobody else, best chances first.
real = so.seasons_before
so.seasons_before = lambda target: L
del L[2025].rows["better"], L[2025].rp["better"]
try:
    page = so.board(2025, lambda ids: {p: "1999-01-01" for p in ids})
finally:
    so.seasons_before = real
assert [p["id"] for p in page["pitchers"]] == ["god", "r"] and page["season"] == 2026, "the starters are not on it"
assert page["pitchers"][0]["age"] == 27 and len(page["pitchers"][0]["similar"]) == 5
assert len(page["tries"]) == len(model["tries"]) and set(page["tries"][0]) == {"id", "name", "season", "fipMinus", "war"}, "the chart's balls"
assert page["typical"]["decent"] == round(sum(p["chances"]["decent"] for p in page["pitchers"]) / 2, 5), "the middle of the two"

# Whose reliever he is: the roster records still open, not the winter-ball club or the club he left.
import mlb_api as api


class Roster:
    def __init__(self, people): self.people = people
    def raise_for_status(self): pass
    def json(self): return {"people": self.people}
    def get(self, *a, **k): return self


entry = lambda team, start, end=None, how="Active", forty=False: {
    "team": {"id": team}, "isActiveFortyMan": forty, "startDate": start, "status": {"description": how}, **({"endDate": end} if end else {})}
saved, api.session = api.session, lambda: Roster([
    {"id": 1, "rosterEntries": [entry(900, "2026-12-01"), entry(158, "2025-04-01")]},          # winter ball
    {"id": 2, "rosterEntries": [entry(144, "2024-01-01", "2026-10-29")]},                      # free agent
    {"id": 3, "rosterEntries": [entry(500, "2026-11-01"), entry(144, "2024-01-01", "2026-10-01")]},   # minors
    {"id": 4},
    {"id": 5, "rosterEntries": [entry(500, "2026-12-01"), entry(158, "2026-12-01")]},          # a spring invitation
    {"id": 6, "rosterEntries": [entry(158, "2026-12-01", how="Non-Roster Invitee")]},          # the same, not yet assigned
    {"id": 7, "rosterEntries": [entry(500, "2026-07-01", how="Rehab Assignment"), entry(158, "2025-04-01")]},
    {"id": 8, "rosterEntries": [entry(500, "2025-04-09"), entry(158, "2026-11-02", forty=True)]},  # an old farm record
    {"id": 9, "rosterEntries": [entry(158, "2025-04-09", how="Reassigned to Minors", forty=True)]}])   # optioned
try:
    now = api.get_contracts([1, 2, 3, 4, 5, 6, 7, 8, 9], {158: {}, 144: {}}, {500: 158, 501: 999})
finally:
    api.session = saved
assert now == {"1": (158, False), "3": (158, True), "5": (158, True), "6": (158, True), "7": (158, False),
               "8": (158, False), "9": (158, True)}, now

# The Projections page goes by that, and calls nobody a free agent when it cannot be had.
import app

people = [{"id": i, "fullName": f"P{i}", "currentTeam": {"id": 144}} for i in (1, 2, 3)]
kept = app._roster_people, app._contracts, app._board_rows
app._roster_people = lambda season: people
try:
    app._contracts = lambda ids, season: {"1": ("MIL", False), "3": ("MIL", True)}
    rows, known = app._contract_rows(2026)
    assert known and [(r["team"], r["minors"]) for r in rows] == [("MIL", False), (None, False), ("MIL", True)], rows
    app._contracts, app._board_rows = lambda ids, season: None, lambda season: ["as before"]
    assert app._contract_rows(2026) == (["as before"], False)


    # The Players page: a minor leaguer counts for no team, but is still labeled as his club's.
    app._contracts, app._board_rows = lambda ids, season: {"1": ("MIL", False), "3": ("MIL", True)}, kept[2]
    seen, real_board, real_games = [], app.ratings_mod.player_board, app.mlb_api.get_team_games
    app.ratings_mod.player_board = lambda rows, season: seen.extend(rows) or {"season": season, "players": [{"r": [1]}]}
    app.mlb_api.get_team_games = lambda season: 162
    try:
        page = app._build_player_board(2026)
    finally:
        app.ratings_mod.player_board, app.mlb_api.get_team_games = real_board, real_games
    assert page["clubsKnown"] and [(r["team"], r["org"]) for r in seen] == [("MIL", None), (None, None), (None, "MIL")], seen
finally:
    app._roster_people, app._contracts, app._board_rows = kept

# What the tool must never do again: tell most relievers they can start.
for name in ("leftOut", "pastOnly"):
    assert t[name]["vsAverage"]["ci95"][1] < 0, f"{name}: beats quoting the average"
for name, pool in t["everyReliever"].items():
    if name == "uncorrected":
        continue
    assert pool["median"][0] < 0.25 and pool["median"][1] < 0.10, f"{name}: the usual reliever is a poor bet"
    assert pool["atLeast"]["good"]["30%"] < 0.08, f"{name}: few have a real chance at good"
print("reliever to starter: role gap, simulated season, correction, the cap, and most relievers a poor bet OK")

# --- how few runs would they allow? (run_prevention.py) -----------------------------

import run_prevention as rp

near = lambda a, b: abs(a - b) < 1e-9
# An average glove at a position is 0 there, whatever Savant's runs say it is.
season = {"1": {"CF": (12.0, 4000)}, "2": {"CF": (0.0, 4000)}, "3": {"LF": (-4.0, 4000)}, "4": {"LF": (-4.0, 4000)}}
means = rp.position_means(season)
assert near(means["CF"], 6 / 4000) and near(means["LF"], -4 / 4000) and means["C"] == 0
fit = {"lags": [1, .5, .25], "near": 0.5, "shrink": 0, "ease": {p: 0.0 for p in rp.POSITIONS}}
assert near(rp.glove("1", "CF", [season], [means], fit), 6 / 4000) and near(rp.glove("3", "LF", [season], [means], fit), 0)
# Playing it more is believed more, and moving to a harder spot costs what the fit says.
shy = {**fit, "shrink": 4000}
assert near(rp.glove("1", "CF", [season], [means], shy), 3 / 4000)
moved = {**fit, "ease": {**fit["ease"], "CF": -0.002, "LF": 0.001}}
assert near(rp.glove("3", "CF", [season], [means], moved), -0.003)
flat = {g: shy for g in ("C", "IF", "OF")} | {"ease": fit["ease"]}
offered = rp.gloves([{"9": {"SS": (1.0, rp.MIN_OUTS), "2B": (1.0, rp.MIN_OUTS - 1)}}], flat)
assert set(offered["9"]) == {"SS"}, "only where he has really played"

# Nobody plays twice, and a full field comes before a better one with a hole.
picks = rp.nine({"a": {"SS": 20, "2B": 18}, "b": {"SS": 10}, "c": {"2B": -30}})
assert picks == {"2B": "a", "SS": "b"}
assert rp.nine({"a": {"SS": 20, "2B": 18}, "b": {"SS": -50}}) == {"2B": "a", "SS": "b"}
import random
rng = random.Random(3)
crowd = {str(i): {p: rng.uniform(-15, 15) for p in rng.sample(rp.POSITIONS, 3)} for i in range(60)}
worth = lambda options, nine: round(sum(options[pid][p] for p, pid in nine.items()), 6)
assert worth(crowd, rp.nine(crowd)) == worth(crowd, rp.nine(rp.shortlist(crowd))), "a shortlist loses nothing"

club = rp.club_picks([{"id": "x", "at": {"C": 5}}, {"id": "y", "at": {"C": -2}}],
                     [{"id": "s", "name": "S", "fipMinus": 80, "starter": True}, {"id": "t", "name": "T", "fipMinus": 70, "starter": True}]
                     + [{"id": f"r{i}", "name": "R", "fipMinus": 100 - i, "starter": False} for i in range(10)], {"y": {"C": (0, 900)}}, {})
assert club["best"] == {"C": "x"} and club["regulars"] == {"C": "y"} and club["ace"] == "t"
assert club["pen"] == [f"r{i}" for i in range(9, 1, -1)] and len(club["pen"]) == rp.PEN

# A club's park counts only its seasons there.
gaps = {2026: {"ATH": (2, 0.2), "SEA": (5, -0.2)}, 2025: {"ATH": (1, -0.4), "SEA": (5, -0.1)}, 2024: {"SEA": (5, -0.3)}}
saved, rp.park_gaps = rp.park_gaps, lambda season: gaps[season]
get_teams, rp.mlb_api.get_teams = rp.mlb_api.get_teams, lambda season: {
    1: {"abbreviation": "ATH", "venue": {"name": "Sutter Health Park"}}, 2: {"abbreviation": "SEA", "venue": {"name": "T-Mobile Park"}}}
try:
    assert rp.parks(2026, {"seasons": 1}) == {"ATH": {"park": 1.1, "venue": "Sutter Health Park"},
                                              "SEA": {"park": 0.85, "venue": "T-Mobile Park"}}
finally:
    rp.park_gaps, rp.mlb_api.get_teams = saved, get_teams

fitted = rp.load_model()
tired = fitted["tiring"]
assert 0 < tired["perInning"] < 0.4 and 0.3 < tired["relief"] < 1.3 and 2.5 < tired["middle"] < 4
assert all(-16 < v < 16 for v in fitted["glove"]["ease"].values()) and fitted["glove"]["ease"]["SS"] < fitted["glove"]["ease"]["1B"]
for group, got in fitted["tests"]["glove"].items():
    assert got["r2"] > 0.1 and got["r2"] >= got["r2OwnPositionOnly"], f"{group}: it says something about next season"
print("run prevention: gloves against their own position, nobody twice, parks, the fit OK")

# --- how many runs would they score? -------------------------------------------------------
import run_scoring as rs

flat = {"lags": [1, 0.5], "shrink": dict.fromkeys(rs.EVENTS, 100)}
league = [0.45, 0.22, 0.10, 0.14, 0.045, 0.005, 0.04]
line = [270, 60, 80, 90, 40, 5, 55]                       # 600 plate appearances
same_league = [({"1": line}, league), ({}, league)]
his = rs.mix("1", same_league, flat)
assert abs(sum(his) - 1) < 1e-9 and abs(his[6] - (55 + 100 * 0.04) / 700) < 1e-9, "pulled in by a hundred"
assert rs.mix("2", same_league, flat) == league, "nobody knows him, so he is average"
worth_of = [-0.25, -0.27, 0.33, 0.45, 0.73, 0.98, 1.4]
for goal in (-0.05, 0.0, 0.08):
    made = rs.scaled(his, league, worth_of, goal)
    assert abs(rs.worth(made, league, worth_of) - goal) < 1e-9 and abs(sum(made) - 1) < 1e-9
    assert abs(made[6] / made[2] - his[6] / his[2]) < 1e-9, "better or worse, but the same kind of hitter"

man = lambda pid, wrc, pa, *at: {"id": pid, "wrcPlus": wrc, "pa": pa, "at": [*at, "DH"]}
nine = rs.club_picks([man("a", 140, 600, "1B"), man("b", 130, 500, "1B"), man("c", 90, 400, "SS"), man("d", 80, 650, "SS")],
                     {"b": {"1B": (0, 3000)}, "a": {"1B": (0, 100)}, "c": {"SS": (0, 2000)}}, {})
assert set(nine["best"].values()) == {"a", "b", "c"} and nine["best"]["SS"] == "c", "both first basemen's bats, one at DH"
assert nine["regulars"] == {"1B": "b", "SS": "c", "DH": "d"}, "who played, and then who bats most"

# --- a man changing position ---
import planned_positions as pp

squad = [man("a", 140, 600, "RF", "SS"), man("b", 90, 600, "SS"), man("c", 100, 500, "RF")]
was = {"a": {"RF": (0, 4000)}, "b": {"SS": (0, 4200)}, "c": {"RF": (0, 300)}}
assert rs.club_picks(squad, was, {})["regulars"] == {"RF": "a", "SS": "b", "DH": "c"}
move = rs.club_picks(squad, was, {"a": "SS"})
assert move["regulars"] == {"SS": "a", "RF": "c", "DH": "b"} and move["best"]["SS"] == "a", "the job is his"
even = {"IF": {"lags": [1], "near": 0.75, "shrink": 2500}, "OF": {"lags": [1], "near": 0.75, "shrink": 1500},
        "C": {"lags": [1], "near": 0, "shrink": 1500}, "ease": dict.fromkeys(rp.POSITIONS, 0.0)}
assert "SS" not in rp.gloves([{"a": {"RF": (9.0, 4000)}}], even)["a"]
assert rp.gloves([{"a": {"RF": (9.0, 4000)}}], even, {"a": "SS"})["a"]["SS"] == 0, "his work in right says nothing about short"

real, pp.PLANNED, glove_was, pp.glove = pp.PLANNED, {2027: {"half": "SS"}}, pp.glove, lambda pid, season: 10.0
bats = {2026: forecast.SeasonBat(2026, {"half": {"pa": 600}}, {})}
fields = {2026: fw.SeasonField(2026, {"half": {"outsByPos": {"CF": ratings.OUTS_PER_PA * 300}}})}
assert near(fw.position_runs(bats, fields, "half", 2027), (ratings.POSITION_RUNS["SS"] + ratings.POSITION_RUNS["DH"]) / 2)
moved_to = fw.project(war_model, bats, fields, "half", 2027, 27, 120.0, False)
assert near(moved_to["runs"]["fielding"], 10.0 / 2 * moved_to["pa"] / ratings.SEASON_PA), "his glove there, for the half he fields"
assert pp.at("half", 2028) is None, "a plan is for one season"
pp.PLANNED, pp.glove = real, glove_was
assert all(p in rp.POSITIONS for plans in pp.PLANNED.values() for p in plans.values())

fitted = rs.load_model()
assert -0.35 < fitted["value"]["strikeout"] < fitted["value"]["out"] < 0 < fitted["value"]["walk"] < fitted["value"]["single"]
assert 1.3 < fitted["value"]["homeRun"] < 1.5
assert set(fitted["moves"]) == set(rs.EVENTS) and all(len(rows) == 24 for rows in fitted["moves"].values())
for event, rows in fitted["moves"].items():
    for start, (runs, *odds) in enumerate(rows):
        assert 0 <= runs <= 4 and abs(sum(odds[1::2]) - 1) < 0.02, f"{event} from {start}"
assert fitted["moves"]["homeRun"][0][:2] == [1.0, 0] and fitted["moves"]["homeRun"][7][0] == 4, "alone, and with them loaded"
assert fitted["tests"]["arithmetic"]["r"] > 0.9 and fitted["tests"]["projected"]["r"] > 0.45
print("run scoring: a hitter's mix, his wRC+, a club's nine, the bases, the fit OK")

# --- calling the pitches ---------------------------------------------------------------------
import gzip
import json

import pitch_calling as pc

plain, packed = pc.man("pitcher", 669373)
skubal = json.loads(plain)
assert gzip.decompress(packed) == plain and skubal["throws"] == "L" and 90 < skubal["pitches"]["FF"][0] < 102
assert len(skubal["gaps"]) == len(skubal["n"]) and sum(skubal["gaps"]) < 9 * 2 * 12 * 21 * 21, "every pitch is in a square"
judge = json.loads(pc.man("batter", 592450)[0])
assert judge["bats"] == {"L": "R", "R": "R"} and judge["zone"][0] < judge["zone"][1] and len(judge["balls"]["HR"]) > 4
knuckle = json.loads(pc.man("pitcher", 663362)[0])["pitches"]
assert 70 < knuckle["KN"][0] < 85, "Waldron has his knuckleball"
assert "FS" in json.loads(pc.man("pitcher", 673540)[0])["pitches"], "and Senga his forkball, as a splitter"
happ = json.loads(pc.man("batter", 664023)[0])
assert happ["bats"] == {"L": "R", "R": "L"} and "switch" in happ["effects"]["whiff"] and "switch" not in judge["effects"]["whiff"]
assert pc.man("batter", 1) is None and pc.man("index", 669373) is None and pc.man("../index", 1) is None
one = pc.board({"669373": {"fullName": "Tarik Skubal", "primaryNumber": "29"}, "1": {"fullName": "Nobody"}}, {"669373": ("NYM", False)})
assert one["batters"] == [] and [(p["name"], p["team"], p["throws"]) for p in one["pitchers"]] == [("Tarik Skubal", "NYM", "L")]
print("calling pitches: a man's own file, and who is on the list OK")

# --- the daily, and the pitch-calling one ------------------------------------------------------------------------
from datetime import datetime, timedelta, timezone

import daily

days = daily._file()["days"]
assert list(days) == sorted(days) and len(days) >= 28, "in order, and enough of them"
for day, at_bat in [*days.items(), *(("spare", s) for s in daily._file()["spares"])]:
    assert pc.man("pitcher", int(at_bat["pitcher"])) and pc.man("batter", int(at_bat["batter"])), f"{day}: both men have odds"
    assert 5 <= at_bat["inning"] <= 9 and 0 <= at_bat["bases"] <= 7 and 0 <= at_bat["outs"] <= 2 and -1 <= at_bat["lead"] <= 3, day
    assert not (at_bat["inning"] == 9 and at_bat["lead"] < 0), f"{day}: something to save"
# 11:30 at night here is already tomorrow in London.
late = daily.today(datetime(2027, 1, 6, 3, 30, tzinfo=timezone.utc))
assert late["date"] == "2027-01-05" and late["secondsLeft"] == 1800 and late["atBat"] == days["2027-01-05"]
assert daily.on("2031-01-01")["atBat"] in days.values() and len(daily.on("2031-01-01")["spares"]) == 3, "it never runs out"
print("the pitch-calling daily: every day has two men and a situation, and changes at midnight OK")

import moments

start, order = moments._days()
assert len(order) == len(moments.bank()) == len({m["id"] for m in order}) >= 300, "every moment has one day"
for m in order:
    assert pc.man("pitcher", m["pitcher"]["id"]) and pc.man("batter", m["batter"]["id"]), f"{m['id']}: both men have odds"
first = moments.on(start.isoformat())
assert first["number"] == 1 and first["moment"] is order[0]
after = datetime(start.year, start.month, start.day, 3, 59, tzinfo=timezone.utc) + timedelta(days=1)  # 11:59 that night in New York
assert moments.today(after) == {**first, "secondsLeft": 60}
assert moments.today(after + timedelta(minutes=1)) == {"date": str(start + timedelta(days=1)), "number": 2, "moment": order[1], "secondsLeft": 86400}
so_far = moments.past(str(start + timedelta(days=1)))
assert list(so_far) == [str(start), str(start + timedelta(days=1))] and so_far[str(start)]["batter"] == order[0]["batter"]["name"], "no day that has not come"
assert all("real" not in d for d in so_far.values()) and moments.past(str(start - timedelta(days=1))) == {}
assert moments.on(str(start + timedelta(days=len(order))))["moment"] is order[0], "it never runs out"
print("the daily: a real moment for each day, both men have odds, and it changes at midnight OK")

print("\nAll assertions passed.")
