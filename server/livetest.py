"""Offline checks for the season under way: when the Projections page turns
live, the schedule and records it reads, the club strengths and the simulated
odds. No network: MLB's dates are stubbed.

    python server/livetest.py
"""

from __future__ import annotations

import json
import random
import threading
import urllib.request
from datetime import date

import app
import live_standings as ls
import preseason
import season_phase as sp

# --- when the page turns ----------------------------------------------------------

DATES = {
    2027: {"openingDay": date(2027, 3, 25), "regularSeasonEnd": date(2027, 9, 26),
           "postseasonEnd": date(2027, 10, 30)},
    2028: {"openingDay": date(2028, 3, 30), "regularSeasonEnd": date(2028, 10, 1),
           "postseasonEnd": None},
}
real_dates = sp.season_dates
sp.season_dates = DATES.get
try:
    def mode(day):
        out = sp.phase(date.fromisoformat(day))
        return out["mode"], out["season"]

    assert mode("2026-12-16") == ("upcoming", 2027), "no 2026 dates stubbed: December projects next year"
    assert mode("2027-01-10") == ("upcoming", 2027)
    assert mode("2027-03-24") == ("upcoming", 2027), "the day before Opening Day still projects"
    assert mode("2027-03-25") == ("live", 2027), "Opening Day itself is live"
    assert mode("2027-10-30") == ("live", 2027), "the World Series' last day is still live"
    assert mode("2027-10-31") == ("upcoming", 2028), "after it, the next season"
    assert sp.phase(date(2027, 11, 1))["openingDay"] == "2028-03-30"
    assert mode("2028-11-15") == ("live", 2028), "no postseason end listed yet: live until it is"
    sp.season_dates = lambda season: None
    assert mode("2029-02-01") == ("upcoming", 2029) and mode("2029-06-01") == ("upcoming", 2030), \
        "no dates at all: the page keeps projecting"
    sp.season_dates = DATES.get
    # Cards: the projection shown is for the season the page is on.
    assert sp.projection_base(2026, date(2027, 1, 10)) == 2026, "winter: 2027 from 2026"
    assert sp.projection_base(2027, date(2027, 7, 1)) == 2026, "in season: 2027 from 2026, frozen"
    assert sp.projection_base(2027, date(2027, 1, 10)) == 2026, "a card can't project from a season not begun"
    assert sp.projection_base(2027, date(2027, 11, 5)) == 2027, "after the World Series: 2028 from 2027"
    assert sp.projection_base(2023, date(2027, 7, 1)) == 2023, "an old card projects the season after it"
    # And its numbers are from the last season with games in it, not the calendar year.
    def latest(day):
        return sp.latest_played(date.fromisoformat(day))

    assert latest("2026-12-31") == latest("2027-01-01") == latest("2027-03-24") == 2026, "New Year changes nothing"
    assert latest("2027-03-25") == latest("2027-10-30") == latest("2027-11-05") == 2027, "from Opening Day on"
    sp.season_dates = lambda season: None
    assert latest("2027-02-01") == 2026 and latest("2027-06-01") == 2027, "MLB's dates unreadable"
    sp.season_dates = DATES.get
    real_today, app._baseball_today = app._baseball_today, lambda: date(2027, 1, 2)
    try:
        assert app._played_season({}) == 2026 and app._played_season({"season": ["2024"]}) == 2024
        # The pages that ask for no season get that one: cards, search and the leaders.
        asked = []
        real = app._leaders, app._player, app._player_summaries
        app._leaders = lambda season: (asked.append(season) or {"season": season, "groups": []}, 0.0)
        app._player = lambda pid, season: asked.append(season) or {"id": pid}
        app._player_summaries = lambda ids, season: asked.append(season) or {}
        server = app.Server(("127.0.0.1", 0), app.Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            for path in ("leaders", "leaders?per=50", "player/1", "players/summary?ids=1", "leaders?season=2024"):
                with urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/api/{path}", timeout=10) as r:
                    json.load(r)
        finally:
            server.shutdown()
            server.server_close()
            app._leaders, app._player, app._player_summaries = real
        assert asked == [2026, 2026, 2026, 2026, 2024], asked
    finally:
        app._baseball_today = real_today
finally:
    sp.season_dates = real_dates
print("the page turns live on Opening Day and back after the World Series OK")

# --- the schedule -------------------------------------------------------------------


def game(pk, day, home, away, hs=None, as_=None, state="Final", abstract="Final"):
    return {"gamePk": pk, "officialDate": day, "status": {"abstractGameState": abstract, "detailedState": state},
            "teams": {"home": {"team": {"id": home}, "score": hs}, "away": {"team": {"id": away}, "score": as_}}}


payload = {"dates": [
    {"date": "2027-04-01", "games": [game(1, "2027-04-01", 10, 20, 5, 3),
                                     game(2, "2027-04-01", 30, 40, state="Postponed", abstract="Final"),
                                     game(3, "2027-04-01", 10, 30, state="Cancelled", abstract="Final")]},
    {"date": "2027-04-02", "games": [game(4, "2027-04-02", 20, 10, 2, 7),
                                     game(5, "2027-04-02", 40, 20, 1, 0)]},
    {"date": "2027-07-14", "games": [game(2, "2027-07-14", 30, 40, 4, 6)]},
    {"date": "2027-09-20", "games": [game(6, "2027-09-20", 10, 40, state="Scheduled", abstract="Preview")]},
]}
games = ls.parse_schedule(payload)
assert [g["pk"] for g in games] == [1, 4, 5, 2, 6], "one entry a game, by date; the cancelled one gone"
made_up = next(g for g in games if g["pk"] == 2)
assert made_up["date"] == "2027-07-14" and made_up["final"], "a postponed game is kept on its make-up date"
assert ls.parse_schedule({"dates": list(reversed(payload["dates"]))})[3]["date"] == "2027-07-14", \
    "whichever order MLB lists them in"

played, remaining = ls.split(games, date(2027, 4, 2))
assert [g["pk"] for g in played] == [1, 4, 5] and [g["pk"] for g in remaining] == [2, 6]
played_all, _ = ls.split(games, date(2027, 12, 1))
assert len(played_all) == 4, "an unplayed game is never played"
assert ls.fingerprint(played) != ls.fingerprint(played_all), "a game ending changes the fingerprint"

rec, h2h = ls.records(played_all, [10, 20, 30, 40])
assert rec[10] == {"w": 2, "l": 0, "rs": 12, "ra": 5}
assert rec[20] == {"w": 0, "l": 3, "rs": 5, "ra": 13}
assert rec[40] == {"w": 2, "l": 0, "rs": 7, "ra": 4}
assert rec[30] == {"w": 0, "l": 1, "rs": 4, "ra": 6}
assert sum(r["w"] for r in rec.values()) == sum(r["l"] for r in rec.values()) == 4
assert h2h == {(10, 20): 2, (40, 20): 1, (40, 30): 1}
print("the schedule: postponements, cancellations, records and head-to-head OK")

# --- strength -------------------------------------------------------------------

model = {**ls.DEFAULT_MODEL, "k": 80, "tau": 0.08, "runWeight": 0.6, "runsPerWin": 10.0}
none = {"w": 0, "l": 0, "rs": 0, "ra": 0}
mean, sd = ls.strength(0.55, none, model)
assert mean == 0.55 and abs(sd - 0.08) < 1e-12, "before a game: the projection, with all its doubt"
hot = {"w": 60, "l": 20, "rs": 450, "ra": 300}
obs = ls.observed(hot, model)
assert abs(obs - (0.6 * (0.5 + 150 / 80 / 10) + 0.4 * 0.75)) < 1e-12
mean, sd = ls.strength(0.5, hot, model)
assert abs(mean - (0.5 + 0.5 * (obs - 0.5))) < 1e-12, "after k games, half the projection, half the games"
assert abs(sd - 0.08 * 0.5 ** 0.5) < 1e-12, "and less doubt"
late, _ = ls.strength(0.5, {"w": 140, "l": 20, "rs": 900, "ra": 500}, model)
assert late > mean, "the more games, the more they count"
assert abs(ls.game_odds(0.5, 0.5, 1.0) - 0.5) < 1e-12
assert abs(ls.game_odds(0.5, 0.5, 0.54 / 0.46) - 0.54) < 1e-12, "evenly matched: the home edge alone"
assert abs(ls.game_odds(0.6, 0.4, 1.0) - 0.6 * 0.6 / (0.6 * 0.6 + 0.4 * 0.4)) < 1e-12, "log5"
assert ls.game_odds(0.6, 0.4, 1.0) + ls.game_odds(0.4, 0.6, 1.0) == 1.0
print("strength: projection first, then the games, by run differential mostly OK")

# --- the field and the odds ---------------------------------------------------------

rng = random.Random(1)
wins = {"A": 90, "B": 90, "C": 85}
beat = {("B", "A"): 8, ("A", "B"): 5}
order = ls.rank(["A", "B", "C"], wins, lambda x, y: beat.get((x, y), 0), rng)
assert order == ["B", "A", "C"], "a tie goes to head-to-head"
assert ls.playoff_format(2027) == {"wildcards": 3, "byes": 2, "bracket": True}
assert ls.playoff_format(2019)["wildcards"] == 2 and not ls.playoff_format(2019)["bracket"]

# A full 30-club league, every club even except one far better and one far worse,
# 81 games left each: the odds must add up.
clubs, ids = {}, []
for league in (103, 104):
    for div in range(3):
        for i in range(5):
            t = league * 100 + div * 10 + i
            ids.append(t)
            clubs[t] = {"league": league, "division": league * 10 + div, "w": 40, "l": 41,
                        "mean": 0.5, "sd": 0.03}
clubs[ids[0]]["mean"] = 0.62
clubs[ids[1]]["mean"] = 0.38
sched = [{"home": ids[i], "away": ids[(i + k) % 30]} for k in range(1, 28) for i in range(30)][:30 * 81 // 2]
out = ls.simulate(clubs, sched, {}, 2027, model, sims=400, seed=7)
assert abs(sum(o["division"] for o in out.values()) - 6) < 1e-9, "six division winners"
assert abs(sum(o["playoffs"] for o in out.values()) - 12) < 1e-9, "twelve clubs in"
assert abs(sum(o["bye"] for o in out.values()) - 4) < 1e-9, "four byes"
assert abs(sum(o["pennant"] for o in out.values()) - 2) < 1e-9 and abs(sum(o["ws"] for o in out.values()) - 1) < 1e-9
assert all(o["division"] <= o["playoffs"] and o["bye"] <= o["division"] and o["ws"] <= o["pennant"] <= o["playoffs"]
           for o in out.values()), "each odds within the one before"
assert out[ids[0]]["playoffs"] > 0.9 and out[ids[1]]["playoffs"] < 0.1, "the better club gets in"
assert out[ids[0]]["wins"] == sorted(out[ids[0]]["wins"]) and len(out[ids[0]]["wins"]) == 400
again = ls.simulate(clubs, sched, {}, 2027, model, sims=400, seed=7)
assert again == out, "the same games, the same odds"
done = ls.simulate(clubs, [], {}, 2027, model, sims=1, seed=7, bracket=False)
assert "ws" not in done[ids[0]] and all(o["wins"] == [40] for o in done.values()), \
    "the season over: no bracket to guess at"
print("the simulated season: six winners, twelve in, four byes, one champion OK")

# --- the Opening Day copy, beside what happened -------------------------------------

snap = {"season": 2027, "hitters": [{"id": 1, "wrcPlus": 120}], "pitchers": [],
        "standings": {"clubs": {"SEA": {"winsExact": 88.0}, "ATH": {"winsExact": 75.0}}}}
real_h, real_p = preseason._hitting_actuals, preseason._pitching_actuals
preseason._hitting_actuals = lambda season: {"1": {"wrcPlus": 140, "pa": 300}}
preseason._pitching_actuals = lambda season: {}
try:
    page = preseason.with_actuals(snap, {"SEA": {"w": 50, "l": 31, "rs": 400, "ra": 320},
                                         "ATH": {"w": 0, "l": 0, "rs": 0, "ra": 0}})
finally:
    preseason._hitting_actuals, preseason._pitching_actuals = real_h, real_p
sea = page["standings"]["clubs"]["SEA"]["actual"]
assert sea["played"] == 81 and sea["pace"] == 100.0 and sea["paceVsProjection"] == 12.0
assert page["standings"]["clubs"]["ATH"]["actual"] == {"w": 0, "l": 0, "rs": 0, "ra": 0}, "no games yet: no pace"
assert page["hitters"][0]["actual"] == {"wrcPlus": 140, "pa": 300}
assert "actual" not in snap["standings"]["clubs"]["SEA"], "the stored copy is left as it was"
saved = ls.load_model()
assert saved["k"] > 0 and 0 < saved["runWeight"] <= 1 and 0.5 < saved["homeWinPct"] < 0.56
print("the Opening Day copy: each club's pace against its projection OK")

print("\nAll assertions passed.")
