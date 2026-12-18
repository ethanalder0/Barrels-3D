"""The projections as they stood on Opening Day, frozen for the season.

All winter the Projections page is rebuilt every hour from the 40-man rosters,
because signings and trades keep changing them -- with a lockout, right up to
Opening Day. On Opening Day it stops: what was projected then is what the
season is judged against, and the live standings (live_standings.py) start
from it.

A frozen copy has to survive the server restarting, which on a host like
Heroku wipes the disk. Two things make that safe:

  * The projections can be made again exactly. A player's projection reads
    only seasons that are over, and MLB answers a roster for any past date, so
    building from the rosters ON Opening Day gives the same numbers on any day
    of the season.
  * The record is a file in the repository, models/preseason/<season>.json,
    written by scripts/freeze_preseason.py once Opening Day has passed. Next
    winter the models are refitted and would project the same rosters a little
    differently; the file is what was actually shown. When it exists it wins.

What is frozen is the projection. What each player and club has done since is
added fresh whenever the page is built (with_actuals), so the page shows how
far off each projection is.
"""

from __future__ import annotations

import json
import sys
import threading
from datetime import datetime, timezone
from pathlib import Path

import forecast
import forecast_board
import forecast_pitching
import mlb_api
import team_projection

SNAPSHOT_DIR = Path(__file__).resolve().parent / "models" / "preseason"

_built: dict[int, dict] = {}
_lock = threading.Lock()


def path_for(season: int) -> Path:
    return SNAPSHOT_DIR / f"{season}.json"


def stored_seasons() -> list[int]:
    """Seasons with a frozen file, newest first."""
    if not SNAPSHOT_DIR.exists():
        return []
    return sorted((int(p.stem) for p in SNAPSHOT_DIR.glob("*.json") if p.stem.isdigit()), reverse=True)


def build(season: int, opening_day: str, teams: dict, fielding_of) -> dict:
    """Every projection for `season`, from each club's 40-man roster on Opening Day.

    teams: team id -> MLB team record. fielding_of: person id -> Defense + Legs.
    Raises if MLB's API does; a frozen page is all or nothing.
    """
    base = season - 1
    rosters = {tid: mlb_api.get_roster(tid, on=opening_day) for tid in teams}
    ids = sorted({pid for roster in rosters.values() for pid in roster})
    people = mlb_api.get_people(ids)
    club_of = {pid: teams[tid].get("abbreviation") for tid, roster in rosters.items() for pid in roster}
    rows = [{"id": pid, "name": (people.get(pid) or {}).get("name"), "team": club_of.get(pid),
             "pos": (people.get(pid) or {}).get("pos")} for pid in ids]
    births = {pid: (people.get(pid) or {}).get("birth") for pid in ids}
    board = forecast_board.build(rows, births, base)
    # What a player has done since is added when the page is served, never frozen.
    for row in (*board["hitters"], *board["pitchers"]):
        row.pop("actual", None)
    standings = team_projection.build(base, teams, fielding_of, on=opening_day)
    return {"season": season, "base": base, "frozenOn": opening_day,
            "builtAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "bandLevel": board["bandLevel"], "hitters": board["hitters"], "pitchers": board["pitchers"],
            "standings": standings}


def get(season: int, opening_day: str, teams: dict, fielding_of) -> dict:
    """The frozen projections for `season`: the stored file if there is one,
    otherwise built once from Opening Day's rosters and kept in memory."""
    with _lock:
        if season in _built:
            return _built[season]
    stored = path_for(season)
    if stored.exists():
        snap = json.loads(stored.read_text(encoding="utf-8"))
        snap["source"] = "stored"
    else:
        snap = build(season, opening_day, teams, fielding_of)
        snap["source"] = "rebuilt"
    with _lock:
        _built[season] = snap
    return snap


def write(snapshot: dict) -> Path:
    """Store a frozen season for good (scripts/freeze_preseason.py)."""
    SNAPSHOT_DIR.mkdir(parents=True, exist_ok=True)
    out = path_for(snapshot["season"])
    body = {k: v for k, v in snapshot.items() if k != "source"}
    out.write_text(json.dumps(body, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return out


# --- what happened since -------------------------------------------------------

def _hitting_actuals(season: int) -> dict[str, dict]:
    got = forecast.season(season)
    if not got:
        return {}
    out = {}
    for pid, row in got.rows.items():
        if row.get("pa") and got.wrc.get(pid) is not None:
            war = (got.parts.get(pid) or {}).get("war")
            out[pid] = {"wrcPlus": round(got.wrc[pid]), "pa": round(row["pa"]),
                        "war": None if war is None else round(war, 1)}
    return out


def _pitching_actuals(season: int) -> dict[str, dict]:
    got = forecast_pitching.season(season)
    if not got:
        return {}
    out = {}
    for pid, row in got.rows.items():
        if row.get("ip"):
            out[pid] = {"fipMinus": None if row.get("fipMinus") is None else round(row["fipMinus"]),
                        "ip": round(row["ip"], 1),
                        "war": None if row.get("war") is None else round(row["war"], 1)}
    return out


def with_actuals(snapshot: dict, records: dict[str, dict] | None, games: int = 162) -> dict:
    """The frozen projections with what each player and club has done since.

    records: club abbreviation -> {w, l, rs, ra} so far (live_standings.records),
    or None if they could not be read. Each club gets its record, the pace that
    record would finish at, and how far that is from the projection.
    """
    season = snapshot["season"]
    try:
        hitting = _hitting_actuals(season)
    except Exception as exc:
        sys.stderr.write(f"[preseason] hitting actuals {season}: {type(exc).__name__}: {exc}\n")
        hitting = {}
    try:
        pitching = _pitching_actuals(season)
    except Exception as exc:
        sys.stderr.write(f"[preseason] pitching actuals {season}: {type(exc).__name__}: {exc}\n")
        pitching = {}
    out = {**snapshot,
           "hitters": [{**r, "actual": hitting.get(str(r["id"]))} for r in snapshot["hitters"]],
           "pitchers": [{**r, "actual": pitching.get(str(r["id"]))} for r in snapshot["pitchers"]]}
    standings = snapshot.get("standings")
    if standings and records:
        clubs = {}
        for abbr, club in standings["clubs"].items():
            rec = records.get(abbr)
            if rec and rec["w"] + rec["l"]:
                played = rec["w"] + rec["l"]
                pace = rec["w"] / played * games
                rec = {**rec, "played": played, "pace": round(pace, 1),
                       "paceVsProjection": round(pace - club["winsExact"], 1)}
            clubs[abbr] = {**club, "actual": rec}
        out["standings"] = {**standings, "clubs": clubs}
    return out
