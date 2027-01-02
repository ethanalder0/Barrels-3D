"""Thin HTTP client for the MLB Stats API.

Vendored from the live_score prototype and extended for the web backend:
  - get_schedule() takes a hydrate list (we need team abbreviations + linescore)
  - get_live_feed() takes an optional timecode (historical snapshot / replay mode)
  - get_timestamps() lists a game's snapshot timecodes

No auth required. This module knows nothing about baseball semantics -- it just
fetches JSON.
"""

from __future__ import annotations

import sys
import threading
import time

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

BASE = "https://statsapi.mlb.com/api"
TIMEOUT = 10  # seconds per request
PEOPLE_BATCH = 200  # ids per /people request, which keeps the URL a sensible length

# statsapi drops connections now and then (WinError 10054). With the default
# adapter that is max_retries=0, so a single blip surfaced as a 502 and the
# scoreboard vanished from the UI until the next poll. Retry transient failures
# with backoff instead: 0.4s, 0.8s, 1.6s.
RETRY = Retry(
    total=3,
    connect=3,
    read=3,
    status=3,
    backoff_factor=0.4,
    status_forcelist=(429, 500, 502, 503, 504),
    allowed_methods=frozenset(["GET"]),   # every call here is a GET
    raise_on_status=False,
)

# One Session per thread. requests.Session is not thread-safe, and this server
# runs a poll thread per game feed plus a thread per HTTP request, all of which
# were previously sharing one Session and one 10-connection pool.
_local = threading.local()


def session() -> requests.Session:
    """The calling thread's Session, created on first use."""
    existing = getattr(_local, "session", None)
    if existing is not None:
        return existing

    s = requests.Session()
    s.headers.update({"User-Agent": "barrels-3d/0.1"})
    adapter = HTTPAdapter(max_retries=RETRY, pool_connections=4, pool_maxsize=4)
    s.mount("https://", adapter)
    s.mount("http://", adapter)
    _local.session = s
    return s

# Without hydration the schedule payload omits team abbreviations, which the
# scoreboard needs, and the linescore, which lets us show inning/count without
# fetching a full feed per game.
SCHEDULE_HYDRATE = "team,linescore"


def get_schedule(date_str: str, hydrate: str | None = SCHEDULE_HYDRATE) -> dict:
    """Return the raw schedule payload for a YYYY-MM-DD date (MLB, sportId=1)."""
    url = f"{BASE}/v1/schedule"
    params = {"sportId": 1, "date": date_str}
    if hydrate:
        params["hydrate"] = hydrate
    resp = session().get(url, params=params, timeout=TIMEOUT)
    resp.raise_for_status()
    return resp.json()


def get_live_feed(game_pk: int, timecode: str | None = None) -> dict:
    """Return the GUMBO live feed for a game.

    With `timecode` (YYYYMMDD_HHMMSS) the API returns the feed *as of* that
    moment instead of the latest state -- which is how replay mode re-runs a
    finished game as though it were happening now.
    """
    url = f"{BASE}/v1.1/game/{game_pk}/feed/live"
    params = {"timecode": timecode} if timecode else None
    resp = session().get(url, params=params, timeout=TIMEOUT)
    resp.raise_for_status()
    return resp.json()


def get_schedule_days(start, end) -> dict:
    """The schedule between two dates, cut down to which games were played and
    whether each is over: 200 days is about 100 KB, not many megabytes."""
    resp = session().get(f"{BASE}/v1/schedule", timeout=TIMEOUT, params={
        "sportId": 1, "startDate": str(start), "endDate": str(end),
        "fields": "dates,date,games,gamePk,gameType,status,abstractGameState"})
    resp.raise_for_status()
    return resp.json()


HOME_RUN_FIELDS = (
    "gameData,venue,name,teams,away,home,abbreviation,liveData,plays,allPlays,atBatIndex,"
    "result,eventType,about,halfInning,matchup,batter,id,fullName,playEvents,hitData,"
    "launchSpeed,launchAngle,totalDistance,trajectory,coordinates,coordX,coordY"
)


def get_home_run_feed(game_pk: int) -> dict:
    """A game's feed with only what home_runs.py reads."""
    resp = session().get(f"{BASE}/v1.1/game/{game_pk}/feed/live",
                         params={"fields": HOME_RUN_FIELDS}, timeout=TIMEOUT)
    resp.raise_for_status()
    return resp.json()


def get_home_run_leaders(season: int, limit: int) -> list[dict]:
    """The season's home run leaders, everyone eligible. Empty before Opening Day.
    A traded player has one row, with both clubs' home runs in it."""
    resp = session().get(f"{BASE}/v1/stats", timeout=TIMEOUT, params={
        "stats": "season", "group": "hitting", "season": season, "sportId": 1, "gameType": "R",
        "playerPool": "All", "sortStat": "homeRuns", "order": "desc", "limit": limit})
    resp.raise_for_status()
    stats = resp.json().get("stats") or []
    return (stats[0].get("splits") if stats else []) or []


def get_timestamps(game_pk: int) -> list[str]:
    """Every snapshot timecode recorded for a game, oldest first."""
    url = f"{BASE}/v1.1/game/{game_pk}/feed/live/timestamps"
    resp = session().get(url, timeout=TIMEOUT)
    resp.raise_for_status()
    return resp.json()


def get_sabermetrics(group: str, sort_stat: str, season: int, limit: int = 10) -> list[dict]:
    """Season sabermetric leaders for one stat.

    `stats=sabermetrics` is a different beast from the leagueLeaders endpoint:
    it is the only place statsapi exposes WAR, wOBA and wRC+ for hitters and
    WAR, FIP, xFIP and ERA- for pitchers. The plain leader categories top out at
    OPS and WHIP.

    Two behaviours worth knowing, both checked against the live API rather than
    assumed:

      * `sortStat` does NOT sort consistently. `war` and `eraMinus` come back
        descending while `fip` and `xfip` come back ascending, so for a
        lower-is-better stat like ERA- the "leaders" are the worst qualified
        pitchers. leaders.py re-sorts by each stat's own polarity; do not rely
        on the order this returns.
      * The pool is already qualified. A 200-row request returns 54 pitchers,
        every one of them 135+ innings, so there is no risk of a two-inning
        reliever topping a rate leaderboard.
    """
    url = f"{BASE}/v1/stats"
    params = {
        "stats": "sabermetrics",
        "group": group,
        "season": season,
        "sportId": 1,
        "limit": limit,
        "sortStat": sort_stat,
    }
    resp = session().get(url, params=params, timeout=TIMEOUT)
    resp.raise_for_status()
    stats = resp.json().get("stats") or []
    return (stats[0].get("splits") if stats else []) or []


def get_person_sabermetrics(person_id: int, season: int, group: str) -> dict:
    """One player's sabermetric line for a season, qualified or not; {} if he has none."""
    resp = session().get(f"{BASE}/v1/people/{person_id}/stats", timeout=TIMEOUT,
                         params={"stats": "sabermetrics", "group": group, "season": season})
    resp.raise_for_status()
    splits = [s for block in resp.json().get("stats") or [] for s in block.get("splits") or []]
    return (splits[0].get("stat") if splits else None) or {}


def get_season_stats_all(stats: str, season: int, group: str = "hitting",
                         extra: dict | None = None) -> list[dict]:
    """Every player's line of one stat type for a season, not just the qualified.

    `playerPool=All` is what lifts the qualified-only cut that get_sabermetrics
    lives with: with it, `stats=sabermetrics` returns wRC+, batting runs and WAR
    for everyone who batted (about 750 hitters a season since 2022, 1,250 before
    the universal DH), and `stats=projected` returns the preseason projections
    MLB.com publishes (2022 on with wRC+). Checked against the live API.

    `extra` adds or replaces request parameters: a split (`sitCodes`), a minor
    league (`sportId`), a range of dates.
    """
    url = f"{BASE}/v1/stats"
    params = {"stats": stats, "group": group, "season": season, "sportId": 1,
              "limit": 6000, "playerPool": "All", **(extra or {})}
    resp = session().get(url, params=params, timeout=90)
    resp.raise_for_status()
    blocks = resp.json().get("stats") or []
    return (blocks[0].get("splits") if blocks else []) or []


def get_injured_list(season: int) -> set[str]:
    """Everyone placed on (or moved between) MLB injured lists from March to
    October: one request a month. Before 2019 it was the disabled list; the
    minor leagues' 7-day list is left out."""
    end = {3: 31, 4: 30, 5: 31, 6: 30, 7: 31, 8: 31, 9: 30, 10: 31}
    out: set[str] = set()
    for month, last in end.items():
        resp = session().get(f"{BASE}/v1/transactions", timeout=60, params={
            "sportId": 1, "startDate": f"{season}-{month:02d}-01", "endDate": f"{season}-{month:02d}-{last}"})
        resp.raise_for_status()
        for t in resp.json().get("transactions") or []:
            text = (t.get("description") or "").lower()
            if (("injured list" in text or "disabled list" in text) and ("placed" in text or "transferred" in text)
                    and "7-day" not in text and (t.get("person") or {}).get("id")):
                out.add(str(t["person"]["id"]))
    return out


INJURED_TTL = 24 * 3600.0
_injured: dict[int, tuple[float, set]] = {}
_injured_lock = threading.Lock()


def injured_list(season: int) -> set[str]:
    """get_injured_list, cached for a day; on failure the last answer, or
    nobody. Read by the card's healthy-season projection and the standings."""
    with _injured_lock:
        hit = _injured.get(season)
        if hit and time.monotonic() - hit[0] < INJURED_TTL:
            return hit[1]
        try:
            got = get_injured_list(season)
        except Exception as exc:
            sys.stderr.write(f"[mlb_api] injured list {season} failed: {type(exc).__name__}\n")
            return hit[1] if hit else set()
        _injured[season] = (time.monotonic(), got)
        return got


def get_roster(team_id: int, roster_type: str = "40Man", on: str | None = None) -> list[str]:
    """Person ids on a club's roster: today's, or on a date (YYYY-MM-DD).

    The 40-man roster is the one that exists all winter: everyone a club has
    signed to a big-league contract, injured players included."""
    params = {"rosterType": roster_type}
    if on:
        params["date"] = on
    resp = session().get(f"{BASE}/v1/teams/{team_id}/roster", params=params, timeout=TIMEOUT)
    resp.raise_for_status()
    return [str(r["person"]["id"]) for r in resp.json().get("roster") or [] if (r.get("person") or {}).get("id")]


def get_people(person_ids: list) -> dict[str, dict]:
    """personId -> {name, birth, pos}, 150 people a request."""
    ids = [str(p) for p in person_ids]
    out: dict[str, dict] = {}
    for i in range(0, len(ids), 150):
        resp = session().get(f"{BASE}/v1/people", params={"personIds": ",".join(ids[i:i + 150])},
                             timeout=TIMEOUT)
        resp.raise_for_status()
        for person in resp.json().get("people") or []:
            out[str(person["id"])] = {"name": person.get("fullName"), "birth": person.get("birthDate"),
                                      "pos": (person.get("primaryPosition") or {}).get("abbreviation")}
    return out


def innings(text) -> float | None:
    """'123.1' -> 123.333: the digit after the point counts outs. None for a
    missing or unreadable value."""
    if text is None:
        return None
    whole, _, outs = str(text).partition(".")
    try:
        return int(whole) + int(outs or 0) / 3
    except ValueError:
        return None


def get_league_totals(season: int) -> dict:
    """A season's league runs, plate appearances and innings, and the number of clubs."""
    def totals(group):
        resp = session().get(f"{BASE}/v1/teams/stats", timeout=TIMEOUT * 3, params={
            "stats": "season", "group": group, "season": season, "sportId": 1})
        resp.raise_for_status()
        return resp.json()["stats"][0]["splits"]
    hitting, pitching = totals("hitting"), totals("pitching")
    return {"clubs": len(hitting),
            "runs": sum(s["stat"].get("runs") or 0 for s in hitting),
            "pa": sum(s["stat"].get("plateAppearances") or 0 for s in hitting),
            "ip": sum(innings(s["stat"].get("inningsPitched")) or 0 for s in pitching)}


def get_home_road(season: int, group: str) -> list[dict]:
    """Each club's hitting or pitching at home ("h") and on the road ("a"): 60
    rows, and without a limit the feed stops at 50 and says nothing."""
    resp = session().get(f"{BASE}/v1/teams/stats", timeout=TIMEOUT * 3, params={
        "stats": "statSplits", "group": group, "season": season, "sitCodes": "h,a", "sportId": 1, "limit": 200})
    resp.raise_for_status()
    return resp.json()["stats"][0]["splits"]


def get_birth_dates(person_ids: list) -> dict[str, str]:
    """personId -> birth date (YYYY-MM-DD), 150 people a request."""
    ids = [str(p) for p in person_ids]
    out: dict[str, str] = {}
    for i in range(0, len(ids), 150):
        resp = session().get(f"{BASE}/v1/people", params={"personIds": ",".join(ids[i:i + 150])},
                             timeout=TIMEOUT)
        resp.raise_for_status()
        for person in resp.json().get("people") or []:
            if person.get("birthDate"):
                out[str(person["id"])] = person["birthDate"]
    return out


def get_teams(season: int | None = None) -> dict:
    """Team id -> team record. The stats splits name a team but omit its
    abbreviation, which is what the UI keys logos and colours off."""
    url = f"{BASE}/v1/teams"
    params = {"sportId": 1}
    if season:
        params["season"] = season
    resp = session().get(url, params=params, timeout=TIMEOUT)
    resp.raise_for_status()
    return {t["id"]: t for t in resp.json().get("teams", [])}


def get_players(season: int) -> list[dict]:
    """Everyone on an MLB roster this season, for player search and the league
    pages (birthDate is for the Projections page's ages). About 1,560 people.

    `fields` trims the response from 1.5 MB to about 200 KB.
    """
    url = f"{BASE}/v1/sports/1/players"
    params = {
        "season": season,
        "fields": "people,id,fullName,primaryNumber,currentTeam,primaryPosition,abbreviation,"
                  "batSide,pitchHand,code,birthDate",
    }
    resp = session().get(url, params=params, timeout=TIMEOUT)
    resp.raise_for_status()
    return resp.json().get("people") or []


def get_team_games(season: int) -> int | None:
    """The most games any club has played this season: how far the season has got."""
    resp = session().get(f"{BASE}/v1/standings",
                         params={"leagueId": "103,104", "season": season,
                                 "standingsTypes": "regularSeason",
                                 "fields": "records,teamRecords,wins,losses"},
                         timeout=TIMEOUT)
    resp.raise_for_status()
    played = [(t.get("wins") or 0) + (t.get("losses") or 0)
              for record in resp.json().get("records") or [] for t in record.get("teamRecords") or []]
    return max(played) if played else None


def get_current_teams(person_ids: list) -> dict[str, int]:
    """{person id: team id} from each person's own record, for the ones who have a team.

    Not the same answer as get_players(), and this is the one the player card
    shows. The season list keeps a player on the club he finished with: in
    November it still had Mitch Garver on Seattle when his own record had him at
    the Yankees' Triple-A club. The team id here can be a minor-league affiliate.
    """
    out: dict[str, int] = {}
    ids = [str(i) for i in person_ids]
    for start in range(0, len(ids), PEOPLE_BATCH):
        params = {
            "personIds": ",".join(ids[start:start + PEOPLE_BATCH]),
            "hydrate": "currentTeam",
            "fields": "people,id,currentTeam,id",
        }
        resp = session().get(f"{BASE}/v1/people", params=params, timeout=TIMEOUT)
        resp.raise_for_status()
        for person in resp.json().get("people") or []:
            team_id = (person.get("currentTeam") or {}).get("id")
            if team_id:
                out[str(person.get("id"))] = team_id
    return out


def get_farm_teams(season: int) -> dict[int, int]:
    """Minor-league team id -> the MLB club it belongs to."""
    resp = session().get(f"{BASE}/v1/teams", timeout=TIMEOUT, params={
        "sportIds": "11,12,13,14,16", "season": season, "fields": "teams,id,parentOrgId"})
    resp.raise_for_status()
    return {t["id"]: t["parentOrgId"] for t in resp.json().get("teams") or [] if t.get("parentOrgId")}


def get_contracts(person_ids: list, clubs, farm: dict[int, int]) -> dict[str, tuple[int, bool]]:
    """{person id: (MLB club id, in its minors)} for everyone under contract to
    one now, from the roster records still open. Anyone else is a free agent.

    get_current_teams() is wrong about two kinds of player over a winter: one
    playing winter ball is on his Dominican or Venezuelan club, and a free agent
    is still on the club he left. `clubs`: MLB team ids; `farm`: get_farm_teams().

    With open records on both, a man on the 40-man is with the club unless it
    has sent him down (farm records can be left open for years), and one off it
    is in the minors, usually on a deal with a spring invitation. One on a rehab
    assignment is with the club.
    """
    out: dict[str, tuple[int, bool]] = {}
    ids = [str(i) for i in person_ids]
    for start in range(0, len(ids), PEOPLE_BATCH):
        resp = session().get(f"{BASE}/v1/people", timeout=TIMEOUT * 3, params={
            "personIds": ",".join(ids[start:start + PEOPLE_BATCH]), "hydrate": "rosterEntries",
            "fields": "people,id,rosterEntries,team,id,startDate,endDate,isActiveFortyMan,status,description"})
        resp.raise_for_status()
        for person in resp.json().get("people") or []:
            entries = [e for e in person.get("rosterEntries") or [] if not e.get("endDate")]
            entries.sort(key=lambda e: e.get("startDate") or "", reverse=True)   # the latest, if he has two
            on = [((e.get("team") or {}).get("id"), (e.get("status") or {}).get("description"),
                   bool(e.get("isActiveFortyMan"))) for e in entries]
            major, how, forty = next((e for e in on if e[0] in clubs), (None, None, False))
            minor = next((farm[t] for t, s, _ in on if farm.get(t) in clubs and s != "Rehab Assignment"), None)
            if major or minor:
                down = how in ("Reassigned to Minors", "Non-Roster Invitee") or (bool(minor) and not forty)
                out[str(person["id"])] = (major or minor, down)
    return out


def get_person(person_id: int, season: int) -> dict | None:
    """One player with their season line, for the player card.

    The box score already carries everyone in the current game; this covers
    everyone else -- a league leader tapped from the home page, for instance.
    """
    url = f"{BASE}/v1/people/{person_id}"
    params = {
        "hydrate": f"stats(group=[hitting,pitching],type=[season],season={season}),currentTeam",
    }
    resp = session().get(url, params=params, timeout=TIMEOUT)
    resp.raise_for_status()
    people = resp.json().get("people") or []
    return people[0] if people else None
