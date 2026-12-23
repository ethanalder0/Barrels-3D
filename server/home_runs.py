"""The home runs on the home page's field: the latest day's, and the leaders'.

The page shows where every home run from the latest day of games landed.
"Latest" means the newest day whose games have all finished, so the picture does
not change under someone during the evening. A light day, or a World Series game
nobody homered in, would leave the field nearly empty, so earlier days are added
until there are at least MIN_HOME_RUNS. The page says which days it covers.

The numbers come from each game's own feed rather than Savant, so a ball drawn
here has the same inputs as its replay. The feeds are asked for by field: about
3 KB a game instead of about 1 MB.

The leaders' are every regular-season home run by the top LEADERS hitters. Those
come from one Savant search, because asking for each game's feed would be about
two hundred. Savant leaves the landing spot out for a few that the game's own
feed has (3 of 90, on the first two hitters checked), so those games are asked for.
"""

from __future__ import annotations

import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta

import mlb_api
import player_hits

MIN_HOME_RUNS = 12
MAX_DAYS = 21       # days with games to look back through, at most
WORKERS = 6         # feeds fetched at once
LEADERS = 5         # hitters on the leaders' list
BATCH_GAMES = 6     # games to fetch before looking at how many home runs there are

# Regular season and every postseason round. Not spring training, exhibitions or
# the All-Star Game.
GAME_TYPES = {"R", "F", "D", "L", "W"}

# A finished day never changes, so its home runs are kept for as long as the
# server runs. MAX_DAYS bounds how many a normal day can add; the cap is for a
# development server walking through past seasons with ?asOf=.
_days: dict[str, list[dict]] = {}
_DAYS_KEPT = 120
_lock = threading.Lock()


def finished_days(schedule: dict) -> list[tuple[str, list[int]]]:
    """(date, gamePks) for each day whose games are all over, newest first."""
    out = []
    for day in schedule.get("dates") or []:
        games = [g for g in day.get("games") or [] if g.get("gameType") in GAME_TYPES]
        if games and all((g.get("status") or {}).get("abstractGameState") == "Final" for g in games):
            out.append((day["date"], [g["gamePk"] for g in games]))
    return sorted(out, reverse=True)


def from_feed(feed: dict, day: str, game_pk: int) -> list[dict]:
    """The home runs in one game's feed. `hit` is None for one that was not tracked."""
    data = feed.get("gameData") or {}
    teams = data.get("teams") or {}
    abbr = {side: (teams.get(side) or {}).get("abbreviation") for side in ("away", "home")}
    out = []
    for play in ((feed.get("liveData") or {}).get("plays") or {}).get("allPlays") or []:
        if (play.get("result") or {}).get("eventType") != "home_run":
            continue
        about = play.get("about") or {}
        batter = (play.get("matchup") or {}).get("batter") or {}
        hit = next((e["hitData"] for e in reversed(play.get("playEvents") or []) if e.get("hitData")), None)
        out.append({
            "gamePk": game_pk,
            "date": day,
            "atBat": play.get("atBatIndex", about.get("atBatIndex")),
            "batter": batter.get("fullName"),
            "batterId": str(batter["id"]) if batter.get("id") else None,
            "team": abbr["away"] if about.get("halfInning") == "top" else abbr["home"],
            "home": abbr["home"],
            "venue": (data.get("venue") or {}).get("name"),
            "hit": hit and {
                "launchSpeed": hit.get("launchSpeed"),
                "launchAngle": hit.get("launchAngle"),
                "totalDistance": hit.get("totalDistance"),
                "trajectory": hit.get("trajectory"),
                "coordinates": {"x": (hit.get("coordinates") or {}).get("coordX"),
                                "y": (hit.get("coordinates") or {}).get("coordY")},
            },
        })
    return out


def _load(days: list[tuple[str, list[int]]]) -> None:
    """Fetch every day in the list not already kept, all their games at once."""
    want = [(day, pk) for day, games in days if day not in _days for pk in games]
    if not want:
        return
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        feeds = list(pool.map(lambda w: mlb_api.get_home_run_feed(w[1]), want))
    fresh: dict[str, list[dict]] = {day: [] for day, _ in want}
    for (day, game_pk), feed in zip(want, feeds):
        fresh[day] += from_feed(feed, day, game_pk)
    _days.update(fresh)
    while len(_days) > _DAYS_KEPT:
        del _days[next(iter(_days))]


def _batches(days: list[tuple[str, list[int]]]):
    """Days in groups of at least BATCH_GAMES games. A full day is a group of its
    own; in October, when a day is one game, it takes several."""
    group: list[tuple[str, list[int]]] = []
    for day in days:
        group.append(day)
        if sum(len(games) for _, games in group) >= BATCH_GAMES:
            yield group
            group = []
    if group:
        yield group


def recent(as_of: date) -> dict:
    """{from, to, homeRuns} as of a day; longest first. from/to are None when
    there is nothing to show."""
    with _lock:  # one visitor does the fetching; the rest wait for the answer
        # The gap from the World Series to Opening Day is about five months.
        schedule = mlb_api.get_schedule_days(as_of - timedelta(days=200), as_of)
        rows: list[dict] = []
        for group in _batches(finished_days(schedule)[:MAX_DAYS]):
            _load(group)
            for day, _ in group:
                if len(rows) < MIN_HOME_RUNS:
                    rows += _days[day]
            if len(rows) >= MIN_HOME_RUNS:
                break
    rows.sort(key=lambda r: -((r["hit"] or {}).get("totalDistance") or 0))
    # The span named is the one with home runs in it, not a quiet day at its edge.
    days = [r["date"] for r in rows]
    return {"from": min(days, default=None), "to": max(days, default=None), "homeRuns": rows}


def _from_savant(row: dict) -> dict:
    """A Savant row in the shape from_feed gives, less what the leaders' list does not use."""
    num, whole = player_hits._num, player_hits._int
    return {
        "gamePk": whole(row["game_pk"]),
        "date": row.get("game_date"),
        "atBat": whole(row["at_bat_number"]) - 1,  # see player_hits.py
        "hit": {
            "launchSpeed": num(row.get("launch_speed")),
            "launchAngle": num(row.get("launch_angle")),
            "totalDistance": num(row.get("hit_distance_sc")),
            "coordinates": {"x": num(row.get("hc_x")), "y": num(row.get("hc_y"))},
        },
    }


def _complete(hit: dict | None) -> bool:
    return bool(hit) and None not in (hit["launchSpeed"], hit["launchAngle"], hit["totalDistance"],
                                      *hit["coordinates"].values())


def _fill_from_feeds(rows: list[dict]) -> None:
    """Swap in the game feed's numbers for home runs Savant has only part of."""
    short = [r for r in rows if not _complete(r["hit"])]
    if not short:
        return

    def look(row):
        try:
            return from_feed(mlb_api.get_home_run_feed(row["gamePk"]), row["date"], row["gamePk"])
        except Exception:  # one home run left off the picture is no reason to lose the rest
            return []

    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        for row, found in zip(short, pool.map(look, short)):
            hit = next((f["hit"] for f in found if f["atBat"] == row["atBat"]), None)
            if _complete(hit):
                row["hit"] = {k: hit[k] for k in row["hit"]}


def leaders(as_of: date) -> dict:
    """{season, leaders: [{playerId, name, team, count, homeRuns}]}, most first, each
    one's home runs longest first. Last season's until this one has a home run in it."""
    for season in (as_of.year, as_of.year - 1):
        # More than are shown, so that a tie for the last place is broken here:
        # by fewer plate appearances, not by whatever order MLB sent.
        splits = [s for s in mlb_api.get_home_run_leaders(season, LEADERS * 3) if s["stat"].get("homeRuns")]
        if splits:
            break
    else:
        return {"season": None, "leaders": []}
    splits.sort(key=lambda s: (-s["stat"]["homeRuns"], s["stat"].get("plateAppearances") or 0))
    splits = splits[:LEADERS]

    by_batter: dict[str, list[dict]] = {}
    for row in player_hits.fetch([s["player"]["id"] for s in splits], season, "home\\.\\.run|"):
        by_batter.setdefault(row["batter"], []).append(_from_savant(row))
    _fill_from_feeds([r for rows in by_batter.values() for r in rows])
    for rows in by_batter.values():
        rows.sort(key=lambda r: -(r["hit"]["totalDistance"] or 0))
    clubs = mlb_api.get_teams(season)  # the stats name a club without its abbreviation
    return {"season": season, "leaders": [{
        "playerId": str(s["player"]["id"]),
        "name": s["player"]["fullName"],
        "team": (clubs.get((s.get("team") or {}).get("id")) or {}).get("abbreviation"),
        "count": s["stat"]["homeRuns"],
        "homeRuns": by_batter.get(str(s["player"]["id"]), []),
    } for s in splits]}
