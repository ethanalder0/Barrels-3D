"""HTTP + SSE backend for the Barrels 3D frontend.

Stdlib only (plus `requests`, which the prototype already needed) so running the
backend stays `python server/app.py` with no extra install.

    GET /api/health
    GET /api/games?date=YYYY-MM-DD      today's scoreboard (date optional)
    GET /api/leaders?season=YYYY        advanced-stat league leaders
    GET /api/home-runs                  the latest day's home runs, or the last few
    GET /api/home-runs/leaders          every home run by the season's top five
                                        days' when that is too few to show
    GET /api/players                    everyone on a roster, for player search
    GET /api/players/summary?ids=1,2    overall and top rating, for search results
    GET /api/players/ratings            every player's ratings and every club's
    GET /api/players/stats?season=YYYY  every player's card-back stats, for the stat categories
                                        numbers, for the Players page. 202 while
                                        it is still being worked out.
    GET /api/projections                all winter: the coming season's projection
                                        for everyone on a roster, and standings;
                                        from Opening Day: live standings and odds
    GET /api/projections/preseason?season=YYYY
                                        a season's projections as they stood on
                                        its Opening Day, with what has happened since
        ...&asOf=YYYY-MM-DD             either, as of a day (development only)
    GET /api/what-if/starters           every reliever's chances of a decent, good and
                                        great season as a starter
    GET /api/what-if/runs               every fielder's runs saved by position, every
                                        pitcher's FIP-, each club's best nine innings
    GET /api/what-if/scoring            every hitter's mix of results, what each leads
                                        to with men on, each club's best nine
    GET /api/what-if/pitching           who can be picked to call an at-bat between
    GET /api/what-if/pitching/pitcher/<personId>
    GET /api/what-if/pitching/batter/<personId>
                                        what the page needs to work one man's odds out
    GET /api/daily                      today's at-bat, a real one from a big game,
                                        its number and the seconds until the next
                                        (?day=YYYY-MM-DD, on a development server)
    GET /api/daily/past                 who and which game every day so far was
    GET /api/daily/calling              the same for the game where you call the pitches
    GET /api/moments                    every real one (on a development server only)
    GET /api/player/<personId>          one player card: bio, season line,
                                        percentile ability ratings, season
                                        Statcast, and a pitcher's arsenal
    GET /api/player/<personId>/hits?season=YYYY
                                        every hit he had that season, with the
                                        game and at-bat that replays it
    GET /api/player/<personId>/strikeouts?season=YYYY
                                        every strikeout he pitched that season,
                                        the same way
    GET /api/game/<gamePk>              one snapshot, no streaming
    GET /api/stream/<gamePk>            Server-Sent Events: snapshot / play / status
        ?replay=1&speed=6               re-run a finished game as if it were live

Anything else is the built frontend from dist/, when there is one (see
static_files.py) -- which is how a deploy serves the whole site from this one
process. Locally there usually is not, and Vite serves the app instead.

SSE rather than WebSockets: the data only flows one way, EventSource reconnects
on its own, and it needs no dependency on either end.

    python server/app.py [--port 8787] [--host 127.0.0.1]

On a host that sets PORT (Heroku, and most like it) the port comes from there
and the server listens on every interface.
"""

from __future__ import annotations

import argparse
import gzip
import json
import os
import re
import sys
import threading
import time
from datetime import date, datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import bouncebacks as bouncebacks_mod
import daily
import forecast as forecast_mod
import forecast_board as forecast_board_mod
import forecast_pitching as forecast_pitching_mod
import forecast_war as forecast_war_mod
import game_statcast
import home_runs
import leaders as leaders_mod
import live_standings
import mlb_api
import moments
import pitch_calling
import pitcher_strikeouts
import planned_positions
import player_hits
import preseason
import projection
import run_prevention as run_prevention_mod
import run_scoring as run_scoring_mod
import season_phase
import starter_odds as starter_odds_mod
import stat_sheet
import statcast
import team_projection
import ratings as ratings_mod
import static_files
from feed_hub import FeedHub, FeedLimitReached
from ratelimit import RequestLimiter, StreamLimiter, client_address

DEFAULT_PORT = 8787
HEARTBEAT_SECONDS = 15.0   # keeps proxies from closing an idle SSE connection
SCHEDULE_TTL = 30.0        # seconds before a cached scoreboard is refetched
SCHEDULE_STALE_MAX = 900.0  # ...and how long we will keep serving it if upstream is down

# Leaders move at most once a day, so they are cached far longer than the
# scoreboard -- and, like it, kept servable when upstream is down.
LEADERS_TTL = 600.0
LEADERS_STALE_MAX = 21600.0   # 6h

# The home page's home runs change once a day, when the last game ends.
HOME_RUNS_TTL = 600.0

# The board is always BUILT at this depth and sliced per request, so the home
# page's top five and the full page's fifty come out of one cache entry and one
# set of upstream calls. Expanding a leaderboard costs nothing upstream.
LEADERS_DEPTH = 50
LEADERS_DEFAULT = 5

# The team list and the sabermetric board both move about as often as the
# leaders do, and both are now on the player-card path -- which a user can hit
# a dozen times while reading one box score.
TEAMS_TTL = 21600.0    # 6h; abbreviations change between seasons, not innings
SABER_TTL = 600.0

# Savant's per-game feed (bat speed, spin rate). Short-lived because a live game
# keeps adding swings; a blip upstream keeps serving the last good copy.
GAME_STATCAST_TTL = 20.0
GAME_STATCAST_STALE_MAX = 900.0

# A player card is a statsapi call per click, and the same leader gets clicked
# by everyone reading the home page. Ten minutes is far fresher than a season
# line moves.
PLAYER_TTL = 600.0
# A batter's hits for a season, or a pitcher's strikeouts, from Savant's search (a few seconds a call).
# The season under way gains hits daily; a finished one never changes.
HITS_TTL = 3600.0
HITS_PAST_TTL = 7 * 86400.0
# Rosters change by the day at most; a search box does not need them fresher.
PLAYERS_TTL = 3600.0
# A page of search results. Each id is a rating to work out, so it stays small.
SUMMARY_MAX_IDS = 12
# The Players page's data. Rebuilt in the background at most this often, and the
# last good copy is served meanwhile. After a failure, wait before trying again.
BOARD_TTL = 3600.0
BOARD_RETRY = 60.0

# One game's snapshot, for a first paint. Short, because a live game moves; the
# point is only that a burst of visitors arriving together costs one fetch.
SNAPSHOT_TTL = 5.0

# Every cache below is keyed by something a visitor chooses -- a date, a game, a
# player -- so each is capped, or a crawler could grow it until memory runs out.
CACHE_MAX_ENTRIES = 500

# Replay speed is timecodes per tick. Past this a game is over in seconds and
# each tick is just more upstream fetches.
REPLAY_SPEED_RANGE = (1.0, 30.0)

# Seasons the backend will ask upstream about. Statcast starts in 2015.
FIRST_SEASON = 2015

# Live standings: how often to look for newly finished games while someone is
# reading the page. Only a finished game rebuilds the odds.
LIVE_CHECK = 120.0
LIVE_RETRY = 60.0
LIVE_KEYS_MAX = 8

# ?asOf=YYYY-MM-DD runs the Projections page as of that day, so the live
# standings can be built and checked against a past season. Development only:
# main() turns it on for a server on loopback, or with ALLOW_AS_OF=1.
ALLOW_AS_OF = False

# The baseball day: US Eastern, daylight time, which covers the season. On a
# host whose clock is UTC, Opening Day would otherwise start at 8 pm the
# evening before.
BASEBALL_TZ = timezone(timedelta(hours=-4))

_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

# Only set when the API is called from a different origin. Same-origin in
# production and proxied by Vite in development, so normally unset.
CORS_ORIGIN = os.environ.get("CORS_ORIGIN", "")

LIMITER = RequestLimiter()
STREAMS = StreamLimiter()

HUB = FeedHub()
_schedule_cache: dict[str, tuple[float, list]] = {}
_leaders_cache: dict[int, tuple[float, dict]] = {}
_teams_cache: dict[int, tuple[float, dict]] = {}
_saber_cache: dict[int, tuple[float, dict]] = {}
_game_statcast_cache: dict[int, tuple[float, list]] = {}
_player_cache: dict[tuple[int, int], tuple[float, dict]] = {}
_players_cache: dict[int, tuple[float, list]] = {}
_snapshot_cache: dict[int, tuple[float, dict]] = {}
_hits_cache: dict[tuple[int, int], tuple[float, list]] = {}
_strikeouts_cache: dict[tuple[int, int], tuple[float, list]] = {}
_home_runs_caches: dict[str, tuple[dict[date, tuple[float, dict]], threading.Lock]] = {
    "recent": ({}, threading.Lock()), "leaders": ({}, threading.Lock())}


def _remember(cache: dict, key, value) -> None:
    """Store `value` as (now, value), dropping the oldest entries past the cap."""
    cache[key] = (time.monotonic(), value)
    if len(cache) > CACHE_MAX_ENTRIES:
        for old in sorted(cache, key=lambda k: cache[k][0])[: len(cache) - CACHE_MAX_ENTRIES]:
            del cache[old]


def _season(query) -> int:
    """The ?season= asked for, held to seasons that exist."""
    now = datetime.now().year
    season = int((query.get("season") or [now])[0])
    if not FIRST_SEASON <= season <= now + 1:
        raise ValueError("season out of range")
    return season


def _played_season(query) -> int:
    """The season a card or the league leaders show: the ?season= asked for, or the
    latest with games in it."""
    return _season(query) if query.get("season") else season_phase.latest_played(_baseball_today())


def _today() -> str:
    return datetime.now().astimezone().strftime("%Y-%m-%d")


def _baseball_today() -> date:
    return datetime.now(BASEBALL_TZ).date()


def _as_of(query) -> date:
    """The day the Projections page is judged by: today, or ?asOf= where allowed."""
    asked = (query.get("asOf") or [""])[0]
    if ALLOW_AS_OF and _DATE.match(asked):
        return date.fromisoformat(asked)
    return _baseball_today()


def _scoreboard(date_str: str):
    """Cached scoreboard, and the age of what we are returning.

    Two jobs. The obvious one is not fanning several tabs out into several
    upstream requests. The important one is the failure path: statsapi drops
    connections now and then, and previously any such blip raised straight
    through to a 502, at which point the UI dropped to placeholder data and the
    games "disappeared" until a later poll happened to succeed.

    Now a failed refresh falls back to the last good scoreboard for up to
    SCHEDULE_STALE_MAX. Slightly out-of-date games beat no games.
    """
    hit = _schedule_cache.get(date_str)
    now = time.monotonic()
    if hit and now - hit[0] < SCHEDULE_TTL:
        return hit[1], 0.0

    try:
        games = projection.scoreboard(mlb_api.get_schedule(date_str))
    except Exception as exc:
        if hit and now - hit[0] < SCHEDULE_STALE_MAX:
            age = now - hit[0]
            sys.stderr.write(
                "[scoreboard] %s refresh failed (%s); serving cache %.0fs old%s"
                % (date_str, type(exc).__name__, age, "\n"))
            return hit[1], age
        raise
    _remember(_schedule_cache, date_str, games)
    return games, 0.0


def _leaders(season: int):
    """Cached advanced-stat leaders, with the same stale-serving contract as the
    scoreboard: a blip upstream should not empty the home page."""
    hit = _leaders_cache.get(season)
    now = time.monotonic()
    if hit and now - hit[0] < LEADERS_TTL:
        return hit[1], 0.0

    try:
        data = leaders_mod.leaders(season, per_category=LEADERS_DEPTH)
    except Exception as exc:
        if hit and now - hit[0] < LEADERS_STALE_MAX:
            age = now - hit[0]
            sys.stderr.write("[leaders] %d refresh failed (%s); serving cache %.0fs old%s"
                             % (season, type(exc).__name__, age, "\n"))
            return hit[1], age
        raise
    _leaders_cache[season] = (now, data)
    return data, 0.0


def _home_runs(make, as_of: date):
    """home_runs.recent or home_runs.leaders for a day, cached, and the age of
    what we return; stale beats nothing."""
    cache, lock = _home_runs_caches[make.__name__]
    with lock:  # one visitor does the fetching; the rest wait for the answer
        hit = cache.get(as_of)
        now = time.monotonic()
        if hit and now - hit[0] < HOME_RUNS_TTL:
            return hit[1], 0.0
        try:
            data = make(as_of)
        except Exception as exc:
            # Yesterday's answer will do if today's has never been fetched.
            hit = hit or max(cache.values(), key=lambda v: v[0], default=None)
            if hit:
                age = now - hit[0]
                sys.stderr.write("[home-runs] %s refresh failed (%s); serving cache %.0fs old\n"
                                 % (make.__name__, type(exc).__name__, age))
                return hit[1], age
            raise
        _remember(cache, as_of, data)
        return data, 0.0


def _slice_leaders(data: dict, per: int) -> dict:
    """The cached board, trimmed to `per` names per category.

    Copies down to the list being sliced and no further: the cached object is
    shared with every other request, so mutating it in place would let one
    caller's page size follow the next caller home.
    """
    return {
        **data,
        "perCategory": per,
        "maxPerCategory": LEADERS_DEPTH,
        "groups": [
            {**group, "categories": [
                {**cat, "leaders": (cat.get("leaders") or [])[:per]}
                for cat in group.get("categories") or []
            ]}
            for group in data.get("groups") or []
        ],
    }


def _teams(season: int) -> dict:
    """Cached team index. Opening a player card should not refetch all 30 clubs."""
    hit = _teams_cache.get(season)
    now = time.monotonic()
    if hit and now - hit[0] < TEAMS_TTL:
        return hit[1]
    teams = mlb_api.get_teams(season)
    _teams_cache[season] = (now, teams)
    return teams


SABER_KEYS = {"hitting": ("war", "wRcPlus", "woba"), "pitching": ("war", "fip", "xfip", "eraMinus")}


def _sabermetrics(season: int) -> dict:
    """group -> personId -> {war, wRcPlus, woba} (hitting) or {war, fip, xfip, eraMinus} (pitching).

    These are the supporting numbers on the back of a card. Note the pool: the
    sabermetrics endpoint serves QUALIFIED players only and ignores a larger
    `limit`, so a reliever or a bench bat legitimately has no FIP here. The card
    shows a dash rather than filling the gap with something else.
    """
    hit = _saber_cache.get(season)
    now = time.monotonic()
    if hit and now - hit[0] < SABER_TTL:
        return hit[1]

    index: dict[str, dict] = {group: {} for group in SABER_KEYS}
    try:
        for group, keys in SABER_KEYS.items():
            for split in mlb_api.get_sabermetrics(group, keys[0], season, limit=250):
                pid = str(((split.get("player") or {}).get("id")) or "")
                stat = split.get("stat") or {}
                if not pid:
                    continue
                index[group][pid] = {k: stat.get(k) for k in keys if stat.get(k) is not None}
    except Exception as exc:
        # Supporting stats only: a failure here costs two lines on the back of
        # the card, so serve whatever we already had and carry on.
        sys.stderr.write(f"[sabermetrics] {season} failed ({type(exc).__name__}); "
                         f"{'serving cache' if hit else 'continuing without'}\n")
        return hit[1] if hit else {group: {} for group in SABER_KEYS}

    _saber_cache[season] = (now, index)
    return index


def _pitching_side(person: dict, season: int, base: int) -> dict | None:
    """The pitching half of a two-way player's card: what a pitcher's card has
    where his own has his hitting. None when he has no pitching to show.

    He rarely throws enough innings to qualify, which the sabermetrics board
    asks for, so his WAR and FIP are asked for by name.
    """
    pid = person["id"]
    side = ratings_mod.profile(pid, True, season)
    side["forecast"] = forecast_pitching_mod.forecast(pid, person.get("birthDate"), base)
    if not (side["ratings"] or side["statcast"] or (side["forecast"] or {}).get("fipMinus") is not None):
        return None
    side["sabermetrics"] = _sabermetrics(season)["pitching"].get(str(pid))
    if side["sabermetrics"] is None:
        try:
            stat = mlb_api.get_person_sabermetrics(pid, season, "pitching")
            side["sabermetrics"] = {k: stat[k] for k in SABER_KEYS["pitching"] if stat.get(k) is not None} or None
        except Exception as exc:
            sys.stderr.write(f"[sabermetrics] {pid} {season} pitching failed ({type(exc).__name__})\n")
    return side


def _game_statcast(game_pk: int):
    """Cached per-pitch bat speed / spin rate, and the age of what we return."""
    hit = _game_statcast_cache.get(game_pk)
    now = time.monotonic()
    if hit and now - hit[0] < GAME_STATCAST_TTL:
        return hit[1], 0.0

    try:
        rows = game_statcast.pitches(game_pk)
    except Exception as exc:
        if hit and now - hit[0] < GAME_STATCAST_STALE_MAX:
            age = now - hit[0]
            sys.stderr.write("[game-statcast] %d refresh failed (%s); serving cache %.0fs old\n"
                             % (game_pk, type(exc).__name__, age))
            return hit[1], age
        raise
    _remember(_game_statcast_cache, game_pk, rows)
    return rows, 0.0


def _season_plays(cache: dict, label: str, fetch, person_id: int, season: int):
    """Cached season plays, and the age of what we return; stale beats nothing.

    `fetch` returns the plays and whether they are complete enough to keep.
    """
    key = (person_id, season)
    hit = cache.get(key)
    now = time.monotonic()
    ttl = HITS_TTL if season >= _baseball_today().year else HITS_PAST_TTL
    if hit and now - hit[0] < ttl:
        return hit[1], 0.0
    try:
        plays, keep = fetch(person_id, season)
    except Exception as exc:
        if hit:
            age = now - hit[0]
            sys.stderr.write("[%s] %d/%d refresh failed (%s); serving cache %.0fs old\n"
                             % (label, person_id, season, type(exc).__name__, age))
            return hit[1], age
        raise
    if keep:
        _remember(cache, key, plays)
    return plays, 0.0


def _player_hits(person_id: int, season: int):
    return _season_plays(_hits_cache, "player-hits",
                         lambda pid, year: (player_hits.season_hits(pid, year), True), person_id, season)


def _player_strikeouts(person_id: int, season: int):
    def fetch(pid, year):
        # Without the season boards there is no Stuff+, but there is still a
        # chart. Not kept, so the next look tries for both.
        try:
            boards = statcast.season(year)[0]
        except Exception as exc:
            sys.stderr.write(f"[strikeouts] {year} boards unavailable ({type(exc).__name__}); no Stuff+\n")
            boards = None
        return pitcher_strikeouts.season_strikeouts(pid, year, boards), boards is not None

    return _season_plays(_strikeouts_cache, "strikeouts", fetch, person_id, season)


def _roster_people(season: int) -> list[dict]:
    """Everyone on a roster this season, cached, and stale rather than absent."""
    hit = _players_cache.get(season)
    now = time.monotonic()
    if hit and now - hit[0] < PLAYERS_TTL:
        return hit[1]
    try:
        people = mlb_api.get_players(season)
    except Exception as exc:
        if hit:
            sys.stderr.write(f"[players] {season} failed ({type(exc).__name__}); serving cache\n")
            return hit[1]
        raise
    # Over the winter the new season has no rosters yet; last year's are the
    # answer, not an empty search box.
    if not people and season > FIRST_SEASON:
        return _roster_people(season - 1)
    _players_cache[season] = (now, people)
    return people


def _players(season: int) -> list[dict]:
    """The rows player search matches against. Playing time is added fresh each time."""
    return projection.player_index(_roster_people(season), _teams(season),
                                   ratings_mod.playing_time(season))


def _player_summaries(ids: list[str], season: int) -> dict:
    """Ratings for a page of search results. Hitter or pitcher is decided as the card does."""
    positions = {str(p.get("id")): (p.get("primaryPosition") or {}).get("abbreviation")
                 for p in _roster_people(season)}
    return ratings_mod.summaries({i: positions.get(i) == "P" for i in ids}, season)


class PlayerBoard:
    """A whole-league page's data for one season, built off the request thread:
    the Players page's ratings, and the Projections page.

    Rating everyone takes about 20 s of CPU, far too long for a request to wait
    on and more than one copy should ever be doing, so at most one build runs at
    a time. Requests get the last good copy straight away, or are told to come
    back. The body is encoded once, gzip included, because it goes out unchanged
    to everyone.
    """

    def __init__(self, make, name: str):
        self._make, self._name = make, name
        self._lock = threading.Lock()
        self._built: dict[int, tuple[float, bytes, bytes]] = {}
        self._running: set[int] = set()
        self._failed: dict[int, float] = {}

    def get(self, season: int) -> tuple[bytes, bytes] | None:
        """(json, gzipped json), or None while the first build is still going."""
        now = time.monotonic()
        with self._lock:
            hit = self._built.get(season)
            due = (not hit or now - hit[0] >= BOARD_TTL) and season not in self._running
            if due and now - self._failed.get(season, -BOARD_RETRY) >= BOARD_RETRY:
                self._running.add(season)
                threading.Thread(target=self.build, args=(season,),
                                 name=f"{self._name}-board", daemon=True).start()
        return (hit[1], hit[2]) if hit else None

    def failed(self, season: int) -> bool:
        """The last build failed and there is nothing to serve in its place."""
        with self._lock:
            return (season in self._failed and season not in self._running
                    and season not in self._built)

    def build(self, season: int) -> None:
        try:
            payload = self._make(season)
            body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            packed = gzip.compress(body, compresslevel=6)
            with self._lock:
                self._built[season] = (time.monotonic(), body, packed)
                self._failed.pop(season, None)
        except Exception as exc:
            sys.stderr.write(f"[{self._name}] board for {season} failed: {type(exc).__name__}: {exc}\n")
            with self._lock:
                self._failed[season] = time.monotonic()
        finally:
            with self._lock:
                self._running.discard(season)


def _board_rows(season: int) -> list[dict]:
    """Everyone on a roster, on the club in his own record: the stand-in for
    _contract_rows."""
    people = _roster_people(season)
    try:
        clubs = mlb_api.get_current_teams([p.get("id") for p in people if p.get("id")])
    except Exception as exc:
        sys.stderr.write(f"[players] current teams failed ({type(exc).__name__}); "
                         "using the season list\n")
        clubs = None
    return projection.board_rows(people, _teams(season), clubs)


def _contracts(ids: list, season: int) -> dict | None:
    """{person id: (club abbreviation, in its minors)} for everyone under
    contract now; anyone missing is a free agent. None if it cannot be had."""
    try:
        teams = _teams(season)
        now = mlb_api.get_contracts(ids, teams, mlb_api.get_farm_teams(season))
        return {pid: (teams[club].get("abbreviation"), minors) for pid, (club, minors) in now.items()}
    except Exception as exc:
        sys.stderr.write(f"[clubs] contracts failed: {type(exc).__name__}: {exc}\n")
        return None


def _contract_rows(season: int) -> tuple[list[dict], bool]:
    """Everyone on a roster, on the club he is under contract to, and whether
    that is known. A man on a winter-ball club belongs to his MLB one, and a
    free agent to none. Without the contracts, each man's own record has to do."""
    people = _roster_people(season)
    contracts = _contracts([p["id"] for p in people if p.get("id")], season)
    if contracts is None:
        return _board_rows(season), False
    rows = projection.board_rows(people, {}, {})
    for row in rows:
        row["team"], row["minors"] = contracts.get(row["id"], (None, False))
    return rows, True


def _build_forecast_board(target: int) -> dict:
    """The coming season's projection for everyone on a roster today, made from
    the season before it. This is the page all winter, until Opening Day
    (season_phase.py)."""
    base = target - 1
    rosters = min(target, datetime.now().year)   # in December the new season has no rosters yet
    births = {str(p["id"]): p.get("birthDate") for p in _roster_people(rosters) if p.get("id")}
    rows, clubs_known = _contract_rows(rosters)
    board = forecast_board_mod.build(rows, births, base)
    board["clubsKnown"] = clubs_known   # so nobody is called a free agent on a guess
    # Who the projection expects to bounce back (bouncebacks.py); never raises.
    board["bouncebacks"] = bouncebacks_mod.build(board, base)
    # Next season's standings, from every club's 40-man roster today. A
    # supporting part of the page: if it fails, the players' projections stand.
    try:
        board["standings"] = team_projection.build(base, _teams(rosters), ratings_mod.fielding_runs(base))
    except Exception as exc:
        sys.stderr.write(f"[projections] standings failed: {type(exc).__name__}: {exc}\n")
        board["standings"] = None
    dates = season_phase.season_dates(target) or {}
    board["mode"] = "upcoming"
    board["openingDay"] = dates["openingDay"].isoformat() if dates.get("openingDay") else None
    board["preseasonSeasons"] = _preseason_seasons(_baseball_today())
    return board


def _preseason_seasons(as_of: date) -> list[int]:
    """Seasons whose Opening Day projections can be opened, newest first: every
    stored one, and the season under way."""
    seasons = set(preseason.stored_seasons())
    ph = season_phase.phase(as_of)
    if ph["mode"] == "live":
        seasons.add(ph["season"])
    return sorted((s for s in seasons if s <= as_of.year), reverse=True)


def _preseason_snapshot(season: int) -> dict | None:
    """The projections frozen on `season`'s Opening Day, or None if it has not come."""
    dates = season_phase.season_dates(season)
    if not dates or not dates.get("openingDay"):
        return None
    day = dates["openingDay"].isoformat()
    base = season - 1
    rated = {}

    def fielding_of(pid):  # rating last season's fielders is slow: only if a rebuild needs it
        if "of" not in rated:
            rated["of"] = ratings_mod.fielding_runs(base)
        return rated["of"](pid)
    return preseason.get(season, day, _teams(season), fielding_of)


def _build_preseason_page(key: tuple[int, str]) -> dict:
    """Opening Day's projections for a season, with what everyone has done since."""
    season, as_of_text = key
    as_of = date.fromisoformat(as_of_text)
    snap = _preseason_snapshot(season)
    if snap is None:
        raise ValueError(f"no Opening Day for {season}")
    try:
        records = live_standings.records_by_abbr(season, as_of, _teams(season))
    except Exception as exc:
        sys.stderr.write(f"[preseason] {season} records failed: {type(exc).__name__}: {exc}\n")
        records = None
    page = preseason.with_actuals(snap, records)
    ph = season_phase.phase(as_of)
    page["mode"] = "preseason"
    page["asOf"] = as_of_text
    page["seasons"] = _preseason_seasons(as_of)
    page["live"] = ph["mode"] == "live" and ph["season"] == season   # the season under way
    return page


def _build_live(key: tuple[int, str]) -> dict:
    """Live standings and odds for the season under way, as of a day."""
    season, as_of_text = key
    as_of = date.fromisoformat(as_of_text)
    dates = season_phase.season_dates(season) or {}
    priors = None
    try:
        snap = _preseason_snapshot(season)
        clubs = ((snap or {}).get("standings") or {}).get("clubs") or {}
        priors = {abbr: c["winsExact"] for abbr, c in clubs.items()} or None
    except Exception as exc:
        # The odds can still be worked out from the games alone; the page says so.
        sys.stderr.write(f"[live] preseason {season} failed: {type(exc).__name__}: {exc}\n")
    iso = {k: v.isoformat() if v else None for k, v in dates.items()}
    payload = live_standings.build(season, as_of, _teams(season), priors, iso)
    payload["preseasonSeasons"] = _preseason_seasons(as_of)
    return payload


class LiveBoard:
    """The live standings, rebuilt whenever a game ends.

    While anyone is reading the page it looks at MLB's schedule at most every
    LIVE_CHECK seconds; only when the set of finished games has changed does it
    run the season again (several seconds of CPU), off the request thread, one
    build at a time. Readers always get the last good copy.
    """

    def __init__(self, make, name: str):
        self._make, self._name = make, name
        self._lock = threading.Lock()
        self._built: dict[tuple, tuple[float, tuple, bytes, bytes]] = {}   # key -> (checked, fp, body, gz)
        self._running: set[tuple] = set()
        self._failed: dict[tuple, float] = {}

    def get(self, key: tuple) -> tuple[bytes, bytes] | None:
        now = time.monotonic()
        with self._lock:
            hit = self._built.get(key)
            due = (not hit or now - hit[0] >= LIVE_CHECK) and key not in self._running
            if due and now - self._failed.get(key, -LIVE_RETRY) >= LIVE_RETRY:
                self._running.add(key)
                threading.Thread(target=self.refresh, args=(key, hit),
                                 name=f"{self._name}-board", daemon=True).start()
        return (hit[2], hit[3]) if hit else None

    def failed(self, key: tuple) -> bool:
        with self._lock:
            return key in self._failed and key not in self._running and key not in self._built

    def refresh(self, key: tuple, hit) -> None:
        season, as_of_text = key
        try:
            played, _ = live_standings.split(live_standings.schedule(season), date.fromisoformat(as_of_text))
            fp = live_standings.fingerprint(played)
            if hit and hit[1] == fp:
                with self._lock:
                    self._built[key] = (time.monotonic(), *hit[1:])
                return
            payload = self._make(key)
            body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            packed = gzip.compress(body, compresslevel=6)
            with self._lock:
                self._built[key] = (time.monotonic(), tuple(payload.get("fingerprint") or fp), body, packed)
                self._failed.pop(key, None)
                # A key a day: keep the newest few.
                for old in sorted(self._built, key=lambda k: self._built[k][0])[:-LIVE_KEYS_MAX]:
                    del self._built[old]
        except Exception as exc:
            sys.stderr.write(f"[{self._name}] {key} failed: {type(exc).__name__}: {exc}\n")
            with self._lock:
                self._failed[key] = time.monotonic()
        finally:
            with self._lock:
                self._running.discard(key)


def _build_player_board(season: int) -> dict:
    rows, clubs_known = _contract_rows(season)
    for row in rows:
        # In the minors he is on no roster and in no team's numbers; the list
        # still says whose he is.
        row["org"] = None
        if row.pop("minors", False):
            row["org"], row["team"] = row["team"], None
    board = ratings_mod.player_board(rows, season)
    # Over the winter the new season has rosters but nothing to rate them on.
    if not any(row["r"] for row in board["players"]) and season > FIRST_SEASON:
        board = ratings_mod.player_board(rows, season - 1)
    # How far the season has got, so "a regular" can mean the same thing in May
    # as in September. Without it the page assumes a full season.
    try:
        board["games"] = mlb_api.get_team_games(board["season"])
    except Exception as exc:
        sys.stderr.write(f"[players] team games failed ({type(exc).__name__})\n")
        board["games"] = None
    board["clubsKnown"] = clubs_known
    return board


def _build_stat_sheet(season: int) -> dict:
    """Every player's card-back stats (stat_sheet.py), from the league-wide
    feeds. Each feed that fails costs its own columns, not the page."""
    try:
        sc, _age = statcast.season(season)
    except Exception as exc:
        sys.stderr.write(f"[stats] statcast {season} unavailable ({type(exc).__name__})\n")
        sc = None
    lines, sabers = {}, {}
    for group in ("hitting", "pitching"):
        for kind, into in (("season", lines), ("sabermetrics", sabers)):
            try:
                into[group] = mlb_api.get_season_stats_all(kind, season, group)
            except Exception as exc:
                sys.stderr.write(f"[stats] {kind} {group} {season} failed ({type(exc).__name__})\n")
    if sc is None and not lines:
        raise RuntimeError("no stats to show")
    return stat_sheet.build(season, sc, lines, sabers)


def _build_starter_odds(target: int) -> dict:
    """The Starter Converter: every reliever's chances as a starter in `target`, and
    the club each is under contract to. No club means a free agent, so when the
    clubs cannot be had the page is told not to call anyone one."""
    board = starter_odds_mod.board(target - 1, mlb_api.get_birth_dates)
    rosters = min(target, datetime.now().year)   # as for the projections
    contracts = _contracts([p["id"] for p in board["pitchers"]], rosters)
    for row in board["pitchers"]:
        row["team"], row["minors"] = (contracts or {}).get(row["id"], (None, False))
    board["clubsKnown"] = contracts is not None
    return board


def _build_run_prevention(target: int) -> dict:
    """The Defense Builder: how few runs would nine gloves and
    nine innings of pitchers allow? Everyone projected for `target`."""
    base, rosters = target - 1, min(target, datetime.now().year)
    people = [p for p in _roster_people(rosters) if p.get("id")]
    names = {str(p["id"]): p.get("fullName") for p in people}
    births = {str(p["id"]): p.get("birthDate") for p in people}
    rows = [r for r in projection.board_rows(people, {}, {}) if r.get("pos") in ("P", "TWP")]
    pitchers = forecast_board_mod.build(rows, births, base)["pitchers"]
    clubs, known = _clubs_now(list(names), rosters)
    plans = planned_positions.PLANNED.get(target, {})
    return {**run_prevention_mod.board(base, names, pitchers, clubs, plans), "clubsKnown": known}


def _build_run_scoring(target: int) -> dict:
    """And its third: how many runs would nine hitters score, in this order?"""
    base, rosters = target - 1, min(target, datetime.now().year)
    people = [p for p in _roster_people(rosters) if p.get("id")]
    births = {str(p["id"]): p.get("birthDate") for p in people}
    batters = [r for r in projection.board_rows(people, {}, {}) if r.get("pos") != "P"]
    clubs, known = _clubs_now([r["id"] for r in batters], rosters)
    plans = planned_positions.PLANNED.get(target, {})
    return {**run_scoring_mod.board(base, batters, births, clubs, plans), "clubsKnown": known}


def _build_pitch_calling(target: int) -> dict:
    """And its fourth: how would you pitch to him? Who there is to pick from;
    each man's own file is asked for when he is."""
    rosters = min(target, datetime.now().year)
    people = {str(p["id"]): p for p in _roster_people(rosters) if p.get("id")}
    clubs, known = _clubs_now(list(people), rosters)
    return {**pitch_calling.board(people, clubs), "clubsKnown": known}


def _clubs_now(ids: list[str], season: int) -> tuple[dict, bool]:
    """person id -> (club, in its minors), and whether that is from contracts,
    so that no club means a free agent, or only from the season's rosters."""
    clubs = _contracts(ids, season)
    if clubs is not None:
        return clubs, True
    return {r["id"]: (r.get("team"), False) for r in _board_rows(season)}, False


def _warm(season: int) -> None:
    """Have everything ready before the first visitor asks: card ratings, then
    the page, then the seasons behind the projections."""
    for make in (home_runs.recent, home_runs.leaders):
        try:
            _home_runs(make, _baseball_today())  # a few seconds, and the first thing anyone sees
        except Exception as exc:
            sys.stderr.write(f"[home-runs] {make.__name__} warm-up failed: {type(exc).__name__}\n")
    ratings_mod.warm(season_phase.latest_played(_baseball_today()))
    BOARD.get(season)
    forecast_mod.warm(season)
    forecast_war_mod.warm(season)
    forecast_pitching_mod.warm(season)
    today = _baseball_today()
    ph = season_phase.phase(today)
    if ph["mode"] == "live":
        LIVE.get((ph["season"], today.isoformat()))
    else:
        FORECASTS.get(ph["season"])
    STARTER_ODDS.get(ph["season"])
    RUN_PREVENTION.get(ph["season"])
    RUN_SCORING.get(ph["season"])
    PITCH_CALLING.get(ph["season"])


def _player(person_id: int, season: int) -> dict | None:
    """One player card, cached. None if statsapi has no such player."""
    key = (person_id, season)
    hit = _player_cache.get(key)
    if hit and time.monotonic() - hit[0] < PLAYER_TTL:
        return hit[1]

    person = mlb_api.get_person(person_id, season)
    if not person:
        return None
    card = projection.player_card(person, _teams(season))
    # Ability ratings, season Statcast and (for pitchers) the pitch arsenal.
    # profile() never raises: if Savant is unreachable the card keeps its bio
    # and season line and says why the bars are missing, rather than the whole
    # request failing.
    card.update(ratings_mod.profile(person_id, card["isPitcher"], season))
    card["sabermetrics"] = _sabermetrics(season)["pitching" if card["isPitcher"] else "hitting"].get(str(person_id))
    # The projection the Projections page shows for him: the coming season all
    # winter, and from Opening Day this season's, as it stood that day, with
    # what he has done since (season_phase.projection_base). wRC+, PA and WAR
    # for a hitter; FIP-, innings and WAR for a pitcher. Like profile(), never raises.
    project = forecast_pitching_mod if card["isPitcher"] else forecast_mod
    try:
        base = season_phase.projection_base(season, _baseball_today())
    except Exception:
        base = season
    card["forecast"] = project.forecast(person_id, person.get("birthDate"), base)
    # A two-way player's card is his hitting, with his pitching beside it.
    card["pitching"] = _pitching_side(person, season, base) if card["twoWay"] else None
    _remember(_player_cache, key, card)
    return card


BOARD = PlayerBoard(_build_player_board, "players")
FORECASTS = PlayerBoard(_build_forecast_board, "projections")
PRESEASON = PlayerBoard(_build_preseason_page, "preseason")
STARTER_ODDS = PlayerBoard(_build_starter_odds, "starter-odds")
RUN_PREVENTION = PlayerBoard(_build_run_prevention, "run-prevention")
RUN_SCORING = PlayerBoard(_build_run_scoring, "run-scoring")
PITCH_CALLING = PlayerBoard(_build_pitch_calling, "pitch-calling")
WHAT_IF = {"/api/what-if/starters": STARTER_ODDS, "/api/what-if/runs": RUN_PREVENTION, "/api/what-if/scoring": RUN_SCORING,
           "/api/what-if/pitching": PITCH_CALLING}
STATS = PlayerBoard(_build_stat_sheet, "stats")
LIVE = LiveBoard(_build_live, "live")


def _snapshot(game_pk: int) -> dict:
    """One game's current state, cached for a few seconds."""
    hit = _snapshot_cache.get(game_pk)
    if hit and time.monotonic() - hit[0] < SNAPSHOT_TTL:
        return hit[1]
    snap = projection.snapshot(mlb_api.get_live_feed(game_pk))
    _remember(_snapshot_cache, game_pk, snap)
    return snap


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "barrels3d/0.1"

    # --- plumbing ----------------------------------------------------------

    def log_message(self, fmt, *args):  # quieter than the default one-line-per-request
        if self.path.startswith("/api/stream"):
            sys.stderr.write(f"[{self.log_date_time_string()}] {fmt % args}\n")

    def _cors(self) -> None:
        # Same origin in production, proxied by Vite in development: neither
        # needs this. It is only for calling the API from somewhere else, and
        # then only from the one origin named in CORS_ORIGIN -- never "*", which
        # would let any site on the internet use this server's MLB quota.
        if CORS_ORIGIN:
            self.send_header("Access-Control-Allow-Origin", CORS_ORIGIN)
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Vary", "Origin")

    def _json(self, payload, status: int = 200, headers: dict | None = None) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        self._cors()
        self.end_headers()
        self.wfile.write(body)

    def _encoded_json(self, plain: bytes, packed: bytes) -> None:
        """A body already encoded once, gzipped for whoever accepts that."""
        gzipped = "gzip" in self.headers.get("Accept-Encoding", "")
        body = packed if gzipped else plain
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Vary", "Accept-Encoding")
        if gzipped:
            self.send_header("Content-Encoding", "gzip")
        self._cors()
        self.end_headers()
        self.wfile.write(body)

    def _slow_down(self, why: str) -> None:
        self._json({"error": why}, status=429, headers={"Retry-After": "10"})

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    # --- routes ------------------------------------------------------------

    def do_HEAD(self):
        parsed = urlparse(self.path)
        if parsed.path.startswith("/api/") or not static_files.serve(self, parsed.path, head_only=True):
            self.send_response(404)
            self.send_header("Content-Length", "0")
            self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/")
        query = parse_qs(parsed.query)

        # Not the API: the site itself, if there is a build to serve.
        if not parsed.path.startswith("/api/"):
            if static_files.serve(self, parsed.path):
                return None
            return self._json({"error": "not found", "path": path}, status=404)

        if path != "/api/health" and not LIMITER.allow(client_address(self)):
            return self._slow_down("too many requests")

        try:
            if path == "/api/health":
                return self._json({"ok": True, "service": "barrels-3d", "time": _today()})

            if path == "/api/games":
                # The browser always says which day it means (its own -- see
                # liveClient.js); today on the server's clock is only a fallback.
                date_str = (query.get("date") or [_today()])[0]
                if not _DATE.match(date_str):
                    return self._json({"error": "date must be YYYY-MM-DD"}, status=400)
                games, age = _scoreboard(date_str)
                payload = {"date": date_str, "games": games}
                if age:
                    # Tell the client it is looking at a cached board rather
                    # than pretending everything is current.
                    payload["stale"] = True
                    payload["ageSeconds"] = round(age)
                return self._json(payload)

            if path == "/api/leaders":
                season = _played_season(query)
                # ?per=50 opens a category's full board. Clamped rather than
                # rejected: an out-of-range page size is not worth a 400.
                per = int((query.get("per") or [LEADERS_DEFAULT])[0])
                per = max(1, min(per, LEADERS_DEPTH))
                data, age = _leaders(season)
                payload = _slice_leaders(data, per)
                if age:
                    payload["stale"] = True
                    payload["ageSeconds"] = round(age)
                return self._json(payload)

            if path in ("/api/home-runs", "/api/home-runs/leaders"):
                make = home_runs.leaders if path.endswith("/leaders") else home_runs.recent
                data, age = _home_runs(make, _as_of(query))
                payload = dict(data)
                if age:
                    payload["stale"] = True
                    payload["ageSeconds"] = round(age)
                plain = json.dumps(payload, ensure_ascii=False).encode("utf-8")
                return self._encoded_json(plain, gzip.compress(plain))  # the leaders': 38 KB to 6

            if path == "/api/players":
                return self._json({"players": _players(_season(query))})

            if path == "/api/players/summary":
                ids = [i for i in (query.get("ids") or [""])[0].split(",") if i.isdigit()]
                if not ids or len(ids) > SUMMARY_MAX_IDS:
                    return self._json({"error": f"ids must be 1-{SUMMARY_MAX_IDS} player ids"}, status=400)
                return self._json({"summaries": _player_summaries(ids, _played_season(query))})

            if path == "/api/players/ratings":
                season = _season(query)
                ready = BOARD.get(season)
                if ready:
                    return self._encoded_json(*ready)
                if BOARD.failed(season):
                    return self._json({"error": "ratings are unavailable right now"}, status=503,
                                      headers={"Retry-After": "60"})
                return self._json({"building": True}, status=202, headers={"Retry-After": "3"})

            if path == "/api/players/stats":
                season = _season(query)
                ready = STATS.get(season)
                if ready:
                    return self._encoded_json(*ready)
                if STATS.failed(season):
                    return self._json({"error": "stats are unavailable right now"}, status=503,
                                      headers={"Retry-After": "60"})
                return self._json({"building": True}, status=202, headers={"Retry-After": "3"})

            if path == "/api/projections":
                # All winter, the coming season's projections, rebuilt hourly;
                # from Opening Day, the live standings (season_phase.py).
                as_of = _as_of(query)
                ph = season_phase.phase(as_of)
                if ph["mode"] == "live":
                    board, key = LIVE, (ph["season"], as_of.isoformat())
                else:
                    board, key = FORECASTS, ph["season"]
                ready = board.get(key)
                if ready:
                    return self._encoded_json(*ready)
                if board.failed(key):
                    return self._json({"error": "projections are unavailable right now"}, status=503,
                                      headers={"Retry-After": "60"})
                return self._json({"building": True}, status=202, headers={"Retry-After": "3"})

            if path in WHAT_IF:
                key = season_phase.phase(_as_of(query))["season"]
                board = WHAT_IF[path]
                ready = board.get(key)
                if ready:
                    return self._encoded_json(*ready)
                if board.failed(key):
                    return self._json({"error": "this is unavailable right now"}, status=503,
                                      headers={"Retry-After": "60"})
                return self._json({"building": True}, status=202, headers={"Retry-After": "3"})

            # The real moment of the day, and the pitch-calling game nothing links to.
            if path in ("/api/daily", "/api/daily/calling"):
                game = moments if path == "/api/daily" else daily
                asked = (query.get("day") or [""])[0]
                if ALLOW_AS_OF and _DATE.match(asked):
                    return self._json({**game.on(asked), "secondsLeft": 86400})
                return self._json(game.today())

            if path == "/api/daily/past":
                asked = (query.get("day") or [""])[0]
                upto = asked if ALLOW_AS_OF and _DATE.match(asked) else daily.clock()[0]
                return self._json({"days": moments.past(upto)})

            # Every moment there is, for trying them out: on the live site it would give the days away.
            if path == "/api/moments" and ALLOW_AS_OF:
                return self._json(moments.bank())

            # /api/what-if/pitching/pitcher/<id> and /batter/<id>
            if path.startswith("/api/what-if/pitching/"):
                kind, person_id = path.split("/")[4:]
                found = pitch_calling.man(kind, int(person_id))
                if not found:
                    return self._json({"error": "player not found"}, status=404)
                return self._encoded_json(*found)

            if path == "/api/projections/preseason":
                # A season's projections as they stood on its Opening Day, with
                # what everyone has done since.
                as_of = _as_of(query)
                seasons = _preseason_seasons(as_of)
                asked = (query.get("season") or [""])[0]
                season = int(asked) if asked else (seasons[0] if seasons else None)
                # Public: the stored seasons and the one under way. A development
                # server can rebuild any season since Statcast's second.
                if season is None or (season not in seasons
                                      and not (ALLOW_AS_OF and FIRST_SEASON < season <= as_of.year)):
                    return self._json({"error": "no frozen projections for that season"}, status=404)
                key = (season, as_of.isoformat())
                ready = PRESEASON.get(key)
                if ready:
                    return self._encoded_json(*ready)
                if PRESEASON.failed(key):
                    return self._json({"error": "those projections are unavailable right now"}, status=503,
                                      headers={"Retry-After": "60"})
                return self._json({"building": True}, status=202, headers={"Retry-After": "3"})

            # /api/player/<id>/hits and /strikeouts -- matched before the bare
            # /api/player/<id>.
            if path.startswith("/api/player/") and path.endswith(("/hits", "/strikeouts")):
                person_id = int(path.split("/")[3])
                season = _season(query)
                kind = path.rsplit("/", 1)[1]
                plays, age = (_player_hits if kind == "hits" else _player_strikeouts)(person_id, season)
                payload = {"personId": person_id, "season": season, kind: plays}
                if age:
                    payload["stale"] = True
                    payload["ageSeconds"] = round(age)
                return self._json(payload)

            if path.startswith("/api/player/"):
                person_id = int(path.rsplit("/", 1)[1])
                card = _player(person_id, _played_season(query))
                if not card:
                    return self._json({"error": "player not found"}, status=404)
                return self._json(card)

            # /api/game/<pk>/statcast -- matched before the bare /api/game/<pk>.
            if path.startswith("/api/game/") and path.endswith("/statcast"):
                game_pk = int(path.split("/")[3])
                rows, age = _game_statcast(game_pk)
                payload = {"gamePk": game_pk, "pitches": rows}
                if age:
                    payload["stale"] = True
                    payload["ageSeconds"] = round(age)
                return self._json(payload)

            if path.startswith("/api/game/"):
                game_pk = int(path.rsplit("/", 1)[1])
                return self._json(_snapshot(game_pk))

            if path.startswith("/api/stream/"):
                game_pk = int(path.rsplit("/", 1)[1])
                replay = (query.get("replay") or ["0"])[0] in ("1", "true", "yes")
                speed = float((query.get("speed") or ["6"])[0])
                speed = max(REPLAY_SPEED_RANGE[0], min(speed, REPLAY_SPEED_RANGE[1]))
                return self._stream(game_pk, replay, speed)

            return self._json({"error": "not found", "path": path}, status=404)

        except ValueError:
            return self._json({"error": "bad request"}, status=400)
        except Exception as exc:
            return self._json({"error": f"{type(exc).__name__}: {exc}"}, status=502)

    # --- SSE ---------------------------------------------------------------

    def _stream(self, game_pk: int, replay: bool, speed: float) -> None:
        addr = client_address(self)
        if not STREAMS.acquire(addr):
            return self._slow_down("too many open streams")
        try:
            feed = HUB.get(game_pk, replay=replay, speed=speed)
        except FeedLimitReached:
            STREAMS.release(addr)
            return self._json({"error": "server busy"}, status=503, headers={"Retry-After": "30"})
        q = feed.subscribe()

        # Everything after subscribe() is inside the try, headers included: a
        # browser that leaves before they are written must still give back its
        # subscription and its stream slot.
        try:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache, no-transform")
            self.send_header("Connection", "keep-alive")
            self.send_header("X-Accel-Buffering", "no")
            self._cors()
            self.end_headers()

            last_beat = time.monotonic()
            while True:
                try:
                    message = q.get(timeout=1.0)
                except Exception:
                    message = None

                if message is not None:
                    frame = (f"event: {message['kind']}\n"
                             f"data: {json.dumps(message['data'], ensure_ascii=False)}\n\n")
                    self.wfile.write(frame.encode("utf-8"))
                    self.wfile.flush()
                    last_beat = time.monotonic()
                elif time.monotonic() - last_beat > HEARTBEAT_SECONDS:
                    self.wfile.write(b": keep-alive\n\n")
                    self.wfile.flush()
                    last_beat = time.monotonic()

        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
            pass  # browser navigated away or closed the tab
        finally:
            feed.unsubscribe(q)
            STREAMS.release(addr)


# Errors that just mean "the browser went away" — a tab closed, a navigation, a
# Vite hot reload dropping an SSE connection. Normal and constant for a server
# that holds long-lived streams open.
_DISCONNECTS = (ConnectionAbortedError, ConnectionResetError, BrokenPipeError, TimeoutError)


class Server(ThreadingHTTPServer):
    """ThreadingHTTPServer that does not shout about client disconnects.

    socketserver's default handle_error() prints a full traceback for any
    exception escaping a handler. When a browser drops an SSE connection, the
    next keep-alive read raises ConnectionAbortedError (WinError 10053) *after*
    our streaming loop has already returned cleanly, so the stack trace was
    unavoidable from inside the handler and buried real errors in noise.
    """

    daemon_threads = True
    # Connections allowed to wait to be picked up. The default, 5, turns people
    # away: 200 at once had well over half refused, and none with this.
    request_queue_size = 128

    def handle_error(self, request, client_address):
        exc = sys.exc_info()[1]
        if isinstance(exc, _DISCONNECTS):
            return  # expected; nothing went wrong on our side
        super().handle_error(request, client_address)


def main() -> None:
    # Player names carry accents; a cp1252 console would otherwise crash logging.
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except AttributeError:
            pass

    # A host that hands us PORT expects us on every interface; locally, stay on
    # loopback so the dev backend is not reachable from the rest of the network.
    env_port = os.environ.get("PORT")
    parser = argparse.ArgumentParser(description="Barrels 3D live backend")
    parser.add_argument("--port", type=int, default=int(env_port or DEFAULT_PORT))
    parser.add_argument("--host", default=os.environ.get("HOST") or ("0.0.0.0" if env_port else "127.0.0.1"))
    args = parser.parse_args()

    global ALLOW_AS_OF
    ALLOW_AS_OF = args.host in ("127.0.0.1", "localhost", "::1") or os.environ.get("ALLOW_AS_OF") == "1"

    server = Server((args.host, args.port), Handler)
    # Player-card ratings need three seasons of Savant boards; fetch them now
    # rather than on the first card someone opens.
    threading.Thread(target=_warm, args=(datetime.now().year,),
                     name="ratings-warm", daemon=True).start()
    print(f"Barrels 3D backend on http://{args.host}:{args.port}")
    if static_files.available():
        print(f"  serving the built site from {static_files.ROOT}")
    print("  GET /api/games")
    print("  GET /api/leaders")
    print("  GET /api/game/<gamePk>")
    print("  GET /api/game/<gamePk>/statcast")
    print("  GET /api/stream/<gamePk>[?replay=1&speed=6]")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nshutting down")
    finally:
        HUB.shutdown()
        server.shutdown()


if __name__ == "__main__":
    main()
