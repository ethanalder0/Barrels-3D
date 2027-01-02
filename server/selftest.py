"""Offline logic check for game_state.extract_new_events.

No network: runs a hand-built GUMBO-shaped feed through the extractor and
asserts the pitch/result emits and the change-detection sets behave. Doubles
as documentation of the feed shape we depend on.

    python selftest.py
"""

import copy
import json

import game_state

FEED = {
    "gameData": {"status": {"abstractGameState": "Live", "detailedState": "In Progress"}},
    "liveData": {
        "linescore": {
            "currentInning": 3, "inningState": "Top",
            "teams": {"away": {"runs": 2}, "home": {"runs": 1}},
            "offense": {"first": {"fullName": "Jose Ramirez"}, "second": None, "third": None},
        },
        "plays": {
            "allPlays": [{
                "atBatIndex": 0,
                "about": {"halfInning": "top", "inning": 3, "isComplete": True},
                "count": {"balls": 1, "strikes": 3, "outs": 1},
                "matchup": {"batter": {"fullName": "Steven Kwan"},
                            "pitcher": {"fullName": "Tarik Skubal"}},
                "result": {"event": "Strikeout",
                           "description": "Steven Kwan strikes out swinging.", "rbi": 0},
                "playEvents": [
                    {"index": 0, "isPitch": True, "count": {"balls": 0, "strikes": 1, "outs": 1},
                     "details": {"description": "Called Strike",
                                 "call": {"description": "Called Strike"},
                                 "type": {"code": "FF", "description": "Four-Seam Fastball"}},
                     "pitchData": {"startSpeed": 97.1}},
                    {"index": 1, "isPitch": True, "count": {"balls": 0, "strikes": 2, "outs": 1},
                     "details": {"description": "Swinging Strike",
                                 "call": {"description": "Swinging Strike"},
                                 "type": {"code": "SL", "description": "Slider"}},
                     "pitchData": {"startSpeed": 88.4}},
                    # non-pitch action -> marked seen, never emitted
                    {"index": 2, "isPitch": False, "type": "action",
                     "details": {"description": "Mound Visit"}},
                    {"index": 3, "isPitch": True, "count": {"balls": 1, "strikes": 3, "outs": 1},
                     "details": {"description": "Swinging Strike",
                                 "call": {"description": "Swinging Strike"},
                                 "type": {"code": "SL", "description": "Slider"}},
                     "pitchData": {"startSpeed": 89.0}},
                ],
            }],
            "currentPlay": {
                "atBatIndex": 1,
                "about": {"halfInning": "top", "inning": 3, "isComplete": False},
                "count": {"balls": 0, "strikes": 0, "outs": 1},
                "matchup": {"batter": {"fullName": "Jose Ramirez"},
                            "pitcher": {"fullName": "Tarik Skubal"}},
                "result": {},
                "playEvents": [
                    {"index": 0, "isPitch": True, "count": {"balls": 0, "strikes": 0, "outs": 1},
                     "details": {"description": "In play, run(s)",
                                 "call": {"description": "In play, run(s)"},
                                 "type": {"code": "FF", "description": "Four-Seam Fastball"}},
                     "pitchData": {"startSpeed": 96.5},
                     "hitData": {"launchSpeed": 104.2, "launchAngle": 24.0,
                                 "totalDistance": 402, "trajectory": "fly_ball",
                                 "coordinates": {"coordX": 126.5, "coordY": 92.3}}},
                ],
            },
        },
    },
}


def kinds(events):
    return [e["type"] for e in events]


seen_e, seen_r = set(), set()

# --- poll 1: fresh feed -----------------------------------------------------
evs = game_state.extract_new_events(FEED, 745804, seen_e, seen_r)
print("poll 1 emitted:")
for e in evs:
    print("  ", json.dumps(e, ensure_ascii=False))

pitches = [e for e in evs if e["type"] == "pitch"]
results = [e for e in evs if e["type"] == "play_result"]
assert len(pitches) == 4, f"expected 4 pitches (3 K + 1 in-play), got {len(pitches)}"
assert len(results) == 1, f"expected 1 result, got {len(results)}"
assert results[0]["event"] == "Strikeout"
# the in-play pitch must carry hit data; the others must not
inplay = [p for p in pitches if p["hit"]]
assert len(inplay) == 1 and inplay[0]["hit"]["launch_speed"] == 104.2
assert inplay[0]["hit"]["coordinates"] == {"x": 126.5, "y": 92.3}
# action event (index 2) was marked seen but not emitted
assert (0, 2) in seen_e

# --- poll 2: identical feed -> nothing new ----------------------------------
evs2 = game_state.extract_new_events(FEED, 745804, seen_e, seen_r)
assert evs2 == [], f"expected no new events on identical poll, got {kinds(evs2)}"
print("\npoll 2 emitted: (nothing) OK")

# --- poll 3: a new pitch lands on the current at-bat ------------------------
feed3 = copy.deepcopy(FEED)
feed3["liveData"]["plays"]["currentPlay"]["playEvents"].append(
    {"index": 1, "isPitch": True, "count": {"balls": 0, "strikes": 1, "outs": 1},
     "details": {"description": "Called Strike", "call": {"description": "Called Strike"},
                 "type": {"code": "CU", "description": "Curveball"}},
     "pitchData": {"startSpeed": 82.3}}
)
evs3 = game_state.extract_new_events(feed3, 745804, seen_e, seen_r)
assert kinds(evs3) == ["pitch"], f"expected one new pitch, got {kinds(evs3)}"
assert evs3[0]["pitch"]["type"] == "Curveball"
print("poll 3 emitted:", kinds(evs3), "OK")

# --- poll 4: the current at-bat completes -----------------------------------
feed4 = copy.deepcopy(feed3)
cur = feed4["liveData"]["plays"]["currentPlay"]
cur["about"]["isComplete"] = True
cur["result"] = {"event": "Home Run",
                 "description": "Jose Ramirez homers (12) to right field.", "rbi": 1}
evs4 = game_state.extract_new_events(feed4, 745804, seen_e, seen_r)
assert kinds(evs4) == ["play_result"], f"expected one result, got {kinds(evs4)}"
assert evs4[0]["event"] == "Home Run" and evs4[0]["rbi"] == 1
print("poll 4 emitted:", kinds(evs4), "OK")

# --- expected outcomes ------------------------------------------------------
# The exported trees must still give LightGBM's own answers (export_model.py
# stored a sample of them in the file), and the projection must attach them to
# the ball put in play -- never to a foul that happened to carry hit data.
import outcome_model  # noqa: E402
import projection  # noqa: E402

trees = outcome_model._model()
assert trees, "server/models/outcome_trees.json is missing"
worst = 0.0
for case in trees["checks"]:
    x = [float("nan") if v is None else v for v in case["x"]]
    got = outcome_model.probabilities(x)
    worst = max(worst, max(abs(a - b) for a, b in zip(got, case["p"])))
assert worst < 1e-9, f"exported trees drifted from LightGBM by {worst}"
print(f"outcome model reproduces {len(trees['checks'])} stored LightGBM answers (worst {worst:.1e}) OK")

# The Stuff model's exported trees, the same contract (ml/stuff_export.py).
import stuff_model  # noqa: E402

stuff = stuff_model._model()
assert stuff, "server/models/stuff_trees.json is missing"
worst = max(abs(stuff_model.predict([float("nan") if v is None else v for v in c["x"]]) - c["y"])
            for c in stuff["checks"])
assert worst < 1e-9, f"exported Stuff trees drifted from LightGBM by {worst}"
print(f"stuff model reproduces {len(stuff['checks'])} stored LightGBM answers (worst {worst:.1e}) OK")

feed5 = copy.deepcopy(feed4)
play5 = feed5["liveData"]["plays"]["currentPlay"]
play5["matchup"]["batSide"] = {"code": "L"}
play5["playEvents"][0]["details"]["isInPlay"] = True
ab5 = next(a for a in projection._at_bats(feed5) if a["atBatIndex"] == 1)
odds = ab5["outcome"]
assert odds and set(odds) == {"out", "1B", "2B", "3B", "HR", "xBA", "xSLG"}, odds
assert abs(sum(odds[c] for c in ("out", "1B", "2B", "3B", "HR")) - 1) < 1e-3
# Direction has to matter the right way: the same contact pulled toward the
# right-field corner by this left-hander leaves more often than it does to
# straightaway center, the deepest part of the park.
pulled = outcome_model.expected(104.2, 24.0, 200.0, 120.0, "L")
assert pulled["HR"] > odds["HR"], f"pulled {pulled['HR']} should beat center {odds['HR']}"

play5["playEvents"][0]["details"]["isInPlay"] = False  # the same contact, as a foul
foul = next(a for a in projection._at_bats(feed5) if a["atBatIndex"] == 1)
assert foul["outcome"] is None and foul["exitVelo"] == 104.2, "a foul must not get odds"
print(f"ball in play gets odds (xHR {odds['HR']:.2f}, xBA {odds['xBA']}), foul gets none OK")

# Team xBA / xSLG: expected hits and bases over official at-bats. Two at-bats
# for the away side, one a ball in play with odds and one a strikeout (no odds,
# still an at-bat); a sacrifice fly would count toward neither.
play5["playEvents"][0]["details"]["isInPlay"] = True
feed5["liveData"]["boxscore"] = {"teams": {
    "away": {"teamStats": {"batting": {"atBats": 2, "hits": 1}}},
    "home": {"teamStats": {"batting": {"atBats": 0}}},
}}
line = projection._team_stats(feed5, projection._at_bats(feed5))
assert abs(line["away"]["xBA"] - round(odds["xBA"] / 2, 3)) < 1e-9, line["away"]
assert abs(line["away"]["xSLG"] - round(odds["xSLG"] / 2, 3)) < 1e-9, line["away"]
assert line["home"]["xBA"] is None, "no at-bats, no xBA"
sac = [dict(a, eventType="sac_fly") for a in projection._at_bats(feed5)]
assert projection._team_stats(feed5, sac)["away"]["xBA"] == 0, "a sacrifice is not an at-bat"
print(f"team xBA {line['away']['xBA']} / xSLG {line['away']['xSLG']} over 2 at-bats OK")

# --- player search ------------------------------------------------------------
# The index the search box matches against, and who is up in a live game.
rows = projection.player_index(
    [
        {"id": 660271, "fullName": "Shohei Ohtani", "currentTeam": {"id": 119},
         "primaryPosition": {"abbreviation": "TWP"}},
        {"id": 1, "fullName": "No Team", "primaryPosition": {"abbreviation": "P"}},
        {"id": None, "fullName": "No Id"},
    ],
    {119: {"abbreviation": "LAD"}},
    {"660271": 691},
)
assert len(rows) == 2, "a row with no id cannot open a card"
assert rows[0] == {"id": "660271", "name": "Shohei Ohtani", "team": "LAD", "pos": "TWP", "w": 691}, rows[0]
assert rows[1]["team"] is None and rows[1]["w"] == 0, rows[1]

board = projection.scoreboard({"dates": [{"games": [{
    "gamePk": 7,
    "status": {"abstractGameState": "Live", "detailedState": "In Progress"},
    "teams": {"away": {"team": {"id": 1}}, "home": {"team": {"id": 2}}},
    "linescore": {"currentInning": 3, "inningState": "Top",
                  "offense": {"batter": {"id": 11, "fullName": "A Batter"}},
                  "defense": {"pitcher": {"id": 22}}},
}]}]})
assert board[0]["state"]["batterId"] == "11" and board[0]["state"]["batterName"] == "A Batter", board[0]["state"]
assert board[0]["state"]["pitcherId"] == "22", board[0]["state"]
print("player index rows and live batter / pitcher ids OK")

# --- a season's hits, for the card's spray chart ---------------------------------
# Savant's search rows, as a real one reads (strings throughout).
import player_hits

savant = [
    {"game_pk": "823656", "game_date": "2026-09-14", "at_bat_number": "59", "events": "home_run",
     "hc_x": "21.43", "hc_y": "76", "launch_speed": "104.2", "launch_angle": "36", "hit_distance_sc": "415",
     "bb_type": "fly_ball", "inning": "8", "inning_topbot": "Top", "home_team": "MIN", "away_team": "NYY",
     "des": "Aaron Judge homers (18) on a fly ball to left field. "},
    {"game_pk": "823556", "game_date": "2026-04-19", "at_bat_number": "6", "events": "single",
     "hc_x": "140.1", "hc_y": "150.2", "launch_speed": "", "launch_angle": "", "hit_distance_sc": "",
     "bb_type": "ground_ball", "inning": "1", "inning_topbot": "Bot", "home_team": "NYY", "away_team": "KC"},
    # No coordinates: nowhere to draw it, nothing to rebuild.
    {"game_pk": "1", "game_date": "2026-05-01", "at_bat_number": "3", "events": "double", "hc_x": "", "hc_y": ""},
    # Not a hit.
    {"game_pk": "2", "game_date": "2026-05-02", "at_bat_number": "4", "events": "field_out", "hc_x": "100", "hc_y": "100"},
]
hits = player_hits.parse(savant)
assert [h["result"] for h in hits] == ["1B", "HR"], "hits only, with coordinates, oldest first"
hr = hits[1]
assert hr["game"] == 823656 and hr["ab"] == 58, "Savant's at_bat_number is GUMBO's atBatIndex + 1"
assert hr["opp"] == "MIN" and hr["away"] is True, "a visitor bats in the top of an inning"
assert hr["dist"] == 415 and hr["ev"] == 104.2 and hr["des"].endswith("left field."), hr
assert hits[0]["opp"] == "KC" and hits[0]["away"] is False and hits[0]["ev"] is None, hits[0]
print("season hits: at-bat index, opponent, and rows dropped OK")

# --- a season's strikeouts, for a pitcher's strike zone chart ----------------------
import pitcher_strikeouts

def strikeout(**over):
    return {"game_pk": "823167", "game_date": "2026-09-25", "at_bat_number": "41", "events": "strikeout",
            "description": "swinging_strike", "pitch_type": "FF", "pitch_name": "4-Seam Fastball",
            "release_speed": "98.4", "release_spin_rate": "2283", "pfx_x": "0.01", "pfx_z": "1.43",
            "plate_x": "-0.54", "plate_z": "2.99", "sz_top": "3.254", "sz_bot": "1.642", "p_throws": "L",
            "inning_topbot": "Bot", "home_team": "SF", "away_team": "LAD",
            "des": "Christian Koss strikes out swinging.", **over}

ks = pitcher_strikeouts.parse([
    strikeout(),
    strikeout(at_bat_number="3", game_date="2026-04-01", events="strikeout_double_play", description="called_strike",
              pitch_type="KC", inning_topbot="Top", des="Bob Melvin challenged (pitch result), call on the field was "
              "upheld: Luis Garcia Jr. called out on strikes. Someone caught stealing 2nd base."),
    # A strike three on the pitch clock: no pitch, nowhere to draw it.
    strikeout(description="automatic_strike", pitch_type="", plate_x="", plate_z=""),
    strikeout(events="walk"),
], (96.8, 3.2, 17.1, 896.0), 47.8)
assert [k["ab"] for k in ks] == [2, 40], "strikeouts only, with a location, oldest first"
assert ks[1]["batter"] == "Christian Koss" and ks[0]["batter"] == "Luis Garcia Jr.", ks
assert ks[1]["opp"] == "SF" and ks[1]["away"] is True, "a visitor pitches in the bottom of an inning"
assert ks[0]["opp"] == "LAD" and ks[0]["called"] is True and ks[1]["called"] is False
assert ks[0]["code"] == "CU", "a knuckle curve counts as a curveball, as in the Stuff model"
assert isinstance(ks[1]["stuff"], int), "Stuff+ on a tracked pitch"
assert (ks[1]["px"], ks[1]["pz"]) == (-0.54, 2.99), "no tracked flight: Savant's own location"
# The same pitch with its flight. Savant's 2.998 is mid-plate; the replay's ball
# crosses the front edge, a little earlier and higher.
flown = pitcher_strikeouts.parse([strikeout(
    plate_x="-0.5413857", plate_z="2.9977382", release_pos_x="1.41", release_pos_y="54.12", release_pos_z="6.41",
    vx0="-5.250989", vy0="-143.082956", vz0="-6.949848", ax="1.279991", ay="32.620479", az="-11.096403")])[0]
assert abs(flown["px"] + 0.515) < 0.02 and 3.02 < flown["pz"] < 3.09, flown
same = dict(velo=95.0, ivb=16.0, arm_angle=45.0, fastball=(95.0, 8.0, 16.0, 900))
slow, fast = (stuff_model.pitch_stuff_plus("FF", **{**same, "hb": 8.0, "velo": v}) for v in (91.0, 100.0))
assert slow < 100 < fast, f"higher is better, and harder is higher: {slow}, {fast}"
assert stuff_model.pitch_stuff_plus("KN", 75.0, 0.0, 0.0, 45.0, None) is None, "no league to compare a knuckleball to"
print("season strikeouts: batter, side, called and Stuff+ OK")

# --- the club on a card: his own, or the one his big-league season was with
clubs = {110: {"abbreviation": "BAL", "teamName": "Orioles"}, 135: {"abbreviation": "SD", "teamName": "Padres"},
         158: {"abbreviation": "MIL", "teamName": "Brewers"}}
def card_club(current, splits, group="hitting", pos="OF"):
    card = projection.player_card({
        "id": 1, "currentTeam": current, "primaryPosition": {"abbreviation": pos},
        "stats": [{"group": {"displayName": group}, "splits": [{"stat": {}, **({"team": {"id": t}} if t else {})} for t in splits]}],
    }, clubs)
    return card["team"], card["teamAbbr"]
minors = {"id": 552, "name": "Syracuse Mets"}
assert card_club({"id": 135}, [110]) == ("Padres", "SD"), "a big-league club of his own wins"
assert card_club(minors, [110]) == ("Orioles", "BAL")
assert card_club(minors, [None, 135, 158]) == ("Padres", "SD"), "traded: the total, then the latest club"
assert card_club(minors, [None, 135, 158], "pitching", "P") == ("Padres", "SD")
assert card_club(minors, []) == ("Syracuse Mets", None), "no big-league season: where he is"
# --- a two-way player: his pitching is kept whatever he is listed as that day
pitched = {"inningsPitched": "6.0", "hits": 1, "runs": 0, "earnedRuns": 0, "baseOnBalls": 3, "strikeOuts": 6,
           "numberOfPitches": 87, "strikes": 54}
def in_game(primary, listed, line):
    feed = {"gameData": {"players": {"ID1": {"primaryPosition": {"abbreviation": primary}}}},
            "liveData": {"boxscore": {"teams": {"home": {"players": {"ID1": {
                "person": {"id": 1}, "position": {"abbreviation": listed}, "stats": {"pitching": line},
                "seasonStats": {"pitching": {"era": "1.79", "wins": 8, "losses": 2}}}}}}}}}
    return projection._players(feed, [])["1"]
dh = in_game("TWP", "DH", pitched)
assert dh["twoWay"] and not dh["isPitcher"], "pitching and batting, he is the DH"
assert dh["gamePitching"]["k"] == 6 and dh["gamePitching"]["strikes"] == 54 and dh["seasonPitching"]["record"] == "8-2"
assert in_game("TWP", "P", pitched)["isPitcher"] and in_game("TWP", "DH", {})["gamePitching"] is None
mop_up = in_game("SS", "SS", pitched)
assert not mop_up["twoWay"] and mop_up["seasonPitching"] is None and mop_up["gamePitching"] is None
card = projection.player_card({"id": 1, "primaryPosition": {"abbreviation": "TWP"}, "stats": [
    {"group": {"displayName": "pitching"}, "splits": [{"stat": {"era": "1.79", "strikeOuts": 95}}]}]})
assert card["twoWay"] and not card["isPitcher"] and card["seasonPitching"]["k"] == 95
print("a two-way player keeps both his lines OK")

print("card club: minor-league assignments show the big-league club OK")

print("\nAll assertions passed.")
