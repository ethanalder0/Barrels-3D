"""Offline check of home_runs: which days are used, and what a row carries.

    python server/homerunstest.py
"""

from datetime import date

import home_runs
import mlb_api
import player_hits


def game(pk, state="Final", kind="R"):
    return {"gamePk": pk, "gameType": kind, "status": {"abstractGameState": state}}


def feed(n, distance=400, tracked=True):
    hit = {"launchSpeed": 105.0, "launchAngle": 28.0, "totalDistance": distance,
           "trajectory": "fly_ball", "coordinates": {"coordX": 120.0, "coordY": 40.0}}
    plays = [{"atBatIndex": i, "result": {"eventType": "home_run"}, "about": {"halfInning": "top"},
              "matchup": {"batter": {"id": 10 + i, "fullName": f"Batter {i}"}},
              "playEvents": [{}, {"hitData": {**hit, "totalDistance": distance + i}}] if tracked else [{}]}
             for i in range(n)]
    plays.append({"atBatIndex": 99, "result": {"eventType": "single"}, "playEvents": [{"hitData": hit}]})
    return {"gameData": {"venue": {"name": "Target Field"},
                         "teams": {"away": {"abbreviation": "DET"}, "home": {"abbreviation": "MIN"}}},
            "liveData": {"plays": {"allPlays": plays}}}


def run(days, feeds):
    """recent() over a made-up schedule; returns its answer and the feeds it asked for."""
    asked = []
    home_runs._days.clear()
    mlb_api.get_schedule_days = lambda start, end: {
        "dates": [{"date": d, "games": g} for d, g in days.items()]}

    def get(pk):
        asked.append(pk)
        return feeds[pk]

    mlb_api.get_home_run_feed = get
    return home_runs.recent(date(2026, 9, 3)), asked


# A full day stands on its own, longest first, and older days are not fetched.
rest = {pk: feed(0) for pk in range(4, 8)}
got, asked = run({"2026-08-31": [game(1)], "2026-09-01": [game(2), game(3), *map(game, rest)]},
                 {1: feed(20), 2: feed(8, 380), 3: feed(6, 420), **rest})
assert (got["from"], got["to"], len(got["homeRuns"])) == ("2026-09-01", "2026-09-01", 14), got
assert sorted(asked) == [2, 3, 4, 5, 6, 7]
top = got["homeRuns"][0]
assert (top["gamePk"], top["atBat"], top["team"], top["home"], top["venue"]) == (3, 5, "DET", "MIN", "Target Field")
assert top["hit"]["coordinates"] == {"x": 120.0, "y": 40.0} and top["hit"]["totalDistance"] == 425

# A day still being played waits until its last game is over.
got, _ = run({"2026-09-01": [game(1)], "2026-09-02": [game(2), game(3, "Live")]},
             {1: feed(15), 2: feed(15), 3: feed(15)})
assert got["to"] == "2026-09-01"

# Too few: earlier days are added, and a homerless day does not stretch the span.
got, _ = run({"2026-10-24": [game(1, kind="L")], "2026-10-26": [game(2, kind="W")], "2026-10-28": [game(3, kind="W")]},
             {1: feed(12), 2: feed(2), 3: feed(0)})
assert (got["from"], got["to"], len(got["homeRuns"])) == ("2026-10-24", "2026-10-26", 14), got

# Spring training and the All-Star Game do not count.
got, asked = run({"2026-07-14": [game(1, kind="A")], "2026-03-01": [game(2, kind="S")]}, {})
assert got == {"from": None, "to": None, "homeRuns": []} and not asked

# An untracked home run is still counted, with nothing to draw, and sorts last.
got, _ = run({"2026-09-01": [game(1), game(2)]}, {1: feed(1, tracked=False), 2: feed(12)})
assert len(got["homeRuns"]) == 13 and got["homeRuns"][-1]["hit"] is None

# --- The leaders ---

def split(pid, count, pa):
    return {"player": {"id": pid, "fullName": f"Player {pid}"}, "team": {"id": 143}, "stat": {"homeRuns": count, "plateAppearances": pa}}


def savant(pid, game_pk, ab, dist, x="120.0"):
    return {"batter": str(pid), "game_pk": str(game_pk), "at_bat_number": str(ab), "game_date": "2026-05-01",
            "launch_speed": "105.0", "launch_angle": "28", "hit_distance_sc": str(dist), "hc_x": x, "hc_y": "40.0"}


def lead(day, seasons, rows, feeds=None):
    asked = {}
    mlb_api.get_home_run_leaders = lambda season, limit: seasons.get(season, [])

    def fetch(ids, season, events):
        asked.update(ids=ids, season=season, events=events)
        return rows

    def feed_of(pk):
        return feeds[pk]  # a game with no feed raises, as a failed request would

    player_hits.fetch, mlb_api.get_home_run_feed = fetch, feed_of
    mlb_api.get_teams = lambda season: {143: {"abbreviation": "PHI"}}
    return home_runs.leaders(day), asked


# Five are kept, a tie goes to the one who needed fewer plate appearances, and
# each one's home runs are longest first, joined to the replay's at-bat index.
table = [split(1, 45, 726), split(2, 45, 701), split(3, 43, 700), split(4, 42, 702), split(5, 42, 692), split(6, 42, 600)]
got, asked = lead(date(2026, 9, 3), {2026: table}, [savant(1, 7, 3, 400), savant(1, 8, 12, 444), savant(2, 9, 1, 410)])
assert got["season"] == 2026 and [r["playerId"] for r in got["leaders"]] == ["2", "1", "3", "6", "5"], got
assert asked["ids"] == [2, 1, 3, 6, 5] and asked["events"] == "home\\.\\.run|"
one = got["leaders"][1]
assert (one["name"], one["team"], one["count"]) == ("Player 1", "PHI", 45)
assert [(r["gamePk"], r["atBat"], r["hit"]["totalDistance"]) for r in one["homeRuns"]] == [(8, 11, 444.0), (7, 2, 400.0)]
assert got["leaders"][2]["homeRuns"] == []

# No landing spot on Savant: the game's feed is asked, and one that fails costs only itself.
got, _ = lead(date(2026, 9, 3), {2026: table[:1]}, [savant(1, 7, 3, 400, x=""), savant(1, 8, 1, 390, x="")], {7: feed(4)})
rows = got["leaders"][0]["homeRuns"]
assert rows[0]["hit"]["coordinates"]["x"] == 120.0 and rows[0]["hit"]["totalDistance"] == 402
assert rows[1]["hit"]["coordinates"]["x"] is None and rows[1]["hit"]["totalDistance"] == 390

# Before Opening Day it is last season's; with neither season, nothing.
got, asked = lead(date(2027, 2, 1), {2026: table}, [])
assert got["season"] == 2026 and asked["season"] == 2026
assert lead(date(2027, 2, 1), {}, [])[0] == {"season": None, "leaders": []}

print("homerunstest: ok")
