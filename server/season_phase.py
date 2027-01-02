"""Where the calendar is: still projecting the coming season, or living it.

The Projections page has two lives a year.

  UPCOMING  From the end of one postseason to the next Opening Day, it projects
            the coming season from every club's 40-man roster, rebuilt each
            hour, so the winter's signings and trades move it.
  LIVE      From Opening Day to the end of the postseason, the projections made
            on Opening Day are frozen (preseason.py) and the page becomes live
            standings with the odds (live_standings.py), updated as games end.

Opening Day is the first regular-season game on MLB's schedule that has not
been cancelled or postponed, so a lockout that pushes the season back moves the
switch with it. If the schedule cannot be read, MLB's listed season start
stands in. The season's last day is the end of the postseason, from the same
season record.

Every function takes the day to judge by, so the whole thing can be run as of
any date (app.py's ?asOf=, on a development server only).
"""

from __future__ import annotations

import sys
import threading
import time
from datetime import date

import mlb_api

DATES_TTL = 6 * 3600.0
UNPLAYED = ("Cancelled", "Postponed")

_cache: dict[int, tuple[float, dict]] = {}
_lock = threading.Lock()


def _iso(text) -> date | None:
    try:
        return date.fromisoformat(str(text)[:10])
    except (TypeError, ValueError):
        return None


def _first_game(season: int) -> date | None:
    """The first regular-season game on the schedule that is going ahead."""
    resp = mlb_api.session().get(f"{mlb_api.BASE}/v1/schedule", timeout=mlb_api.TIMEOUT * 3, params={
        "sportId": 1, "season": season, "gameType": "R",
        "fields": "dates,date,games,officialDate,status,detailedState"})
    resp.raise_for_status()
    days = [_iso(g.get("officialDate") or d.get("date"))
            for d in resp.json().get("dates") or [] for g in d.get("games") or []
            if (g.get("status") or {}).get("detailedState") not in UNPLAYED]
    days = [d for d in days if d]
    return min(days) if days else None


def season_dates(season: int) -> dict | None:
    """{openingDay, regularSeasonEnd, postseasonEnd} as dates, cached; None if
    MLB has no record of the season."""
    with _lock:
        hit = _cache.get(season)
        if hit and time.monotonic() - hit[0] < DATES_TTL:
            return hit[1]
    try:
        resp = mlb_api.session().get(f"{mlb_api.BASE}/v1/seasons/{season}", params={"sportId": 1},
                                     timeout=mlb_api.TIMEOUT)
        resp.raise_for_status()
        rec = (resp.json().get("seasons") or [None])[0]
        if not rec:
            return None
        listed = _iso(rec.get("regularSeasonStartDate"))
        try:
            first = _first_game(season)
        except Exception as exc:
            sys.stderr.write(f"[season_phase] {season} schedule failed ({type(exc).__name__}); "
                             "using the listed start\n")
            first = None
        out = {"openingDay": first or listed,
               "regularSeasonEnd": _iso(rec.get("regularSeasonEndDate")),
               "postseasonEnd": _iso(rec.get("postSeasonEndDate")) or _iso(rec.get("seasonEndDate"))}
        if not out["openingDay"]:
            return None
    except Exception as exc:
        sys.stderr.write(f"[season_phase] {season} failed: {type(exc).__name__}: {exc}\n")
        return hit[1] if hit else None
    with _lock:
        _cache[season] = (time.monotonic(), out)
    return out


def phase(today: date) -> dict:
    """What the Projections page shows on `today`.

    {"mode": "upcoming" | "live", "season": the season projected or under way,
     "openingDay", "regularSeasonEnd", "postseasonEnd": ISO dates or None}

    If MLB's dates cannot be read at all, the page stays as it is all winter:
    projecting, from the rosters as they are.
    """
    year = today.year
    dates = season_dates(year)
    if dates and today < dates["openingDay"]:
        return _out("upcoming", year, dates)
    if dates and (dates["postseasonEnd"] is None or today <= dates["postseasonEnd"]):
        return _out("live", year, dates)
    if dates:  # this season is over: project the next one
        return _out("upcoming", year + 1, season_dates(year + 1))
    return _out("upcoming", year if today.month < 4 else year + 1, None)


def latest_played(today: date) -> int:
    """The season a player's numbers come from on `today`: the one under way, or
    until Opening Day the last one played. The calendar year is not it: from New
    Year to Opening Day that season has no games, and every card would be blank."""
    now = phase(today)
    return now["season"] - 1 if now["mode"] == "upcoming" else now["season"]


def _out(mode: str, season: int, dates: dict | None) -> dict:
    iso = lambda d: d.isoformat() if d else None  # noqa: E731
    dates = dates or {}
    return {"mode": mode, "season": season, "openingDay": iso(dates.get("openingDay")),
            "regularSeasonEnd": iso(dates.get("regularSeasonEnd")),
            "postseasonEnd": iso(dates.get("postseasonEnd"))}


def projection_base(card_season: int, today: date) -> int:
    """Which season a card's projection is made FROM, so it shows the right season.

    The projection shown now is for phase(today)["season"], made from the season
    before it: all winter for the coming season, and from Opening Day the same
    season, frozen, with what he has done so far beside it. A card for an
    earlier season keeps projecting the season after it, which has been played
    and can be checked.
    """
    target = phase(today)["season"]
    return target - 1 if card_season >= target - 1 else card_season
