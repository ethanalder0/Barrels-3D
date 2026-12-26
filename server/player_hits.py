"""Every hit a batter had in a season, from Baseball Savant's Statcast search.

The card's spray chart. Hits only (singles, doubles, triples, home runs), not
every ball in play: a season of hits is about a third as many dots, and each
one is a play worth watching.

Each row keeps what the replay needs to find the play again: the game and its
at-bat. Savant's `at_bat_number` is GUMBO's `atBatIndex + 1`, the same join
game_statcast.py checked 276 of 276 on a full game, so `ab` here is the index
the game snapshot names its at-bats by (`ab-<index>`).

`hc_x` / `hc_y` are the same hit coordinates GUMBO carries as
`hitData.coordinates`, so the card draws them with the conversion the game
block already uses.

Checked against MLB's season line: 57 hits and 18 home runs for one hitter in
2026, on both.
"""

from __future__ import annotations

import csv
import io

import mlb_api

URL = "https://baseballsavant.mlb.com/statcast_search/csv"

# Savant's event filter. The dots in "home..run" are its own escaping.
HIT_EVENTS = "single|double|triple|home\\.\\.run|"
RESULT = {"single": "1B", "double": "2B", "triple": "3B", "home_run": "HR"}

# One season of a regular's hits is under 200 rows; this only stops a runaway
# response from becoming a runaway payload.
MAX_ROWS = 400


def _num(value):
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _int(value):
    n = _num(value)
    return None if n is None else int(n)


def fetch(person_ids: int | list[int], season: int, events: str = HIT_EVENTS,
          role: str = "batter") -> list[dict]:
    """The rows Savant returns for a batter's regular-season hits, or several batters'.

    With `role` "pitcher", the events those pitchers gave up or recorded.
    """
    people = person_ids if isinstance(person_ids, list) else [person_ids]
    params = {
        "all": "true",
        "hfAB": events,
        "hfGT": "R|",
        "hfSea": f"{season}|",
        "player_type": role,
        f"{role}s_lookup[]": [str(p) for p in people],
        "type": "details",
    }
    resp = mlb_api.session().get(URL, params=params, timeout=max(mlb_api.TIMEOUT, 30))
    resp.raise_for_status()
    text = resp.content.decode("utf-8-sig", errors="replace")
    # An unknown player or an empty season comes back as a header and nothing
    # else; anything that is not CSV (an error page) has no game_pk column.
    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames or "game_pk" not in reader.fieldnames:
        raise ValueError("Savant search did not return CSV")
    return list(reader)


def parse(rows: list[dict]) -> list[dict]:
    """Savant rows to the card's hits, oldest first.

    A hit with no coordinates is dropped: it has nowhere to go on the chart,
    and the replay could not rebuild its flight either.
    """
    hits = []
    for row in rows[:MAX_ROWS]:
        result = RESULT.get(row.get("events"))
        x, y = _num(row.get("hc_x")), _num(row.get("hc_y"))
        game, ab = _int(row.get("game_pk")), _int(row.get("at_bat_number"))
        if not result or x is None or y is None or game is None or ab is None:
            continue
        top = row.get("inning_topbot") == "Top"
        hits.append({
            "game": game,
            "date": row.get("game_date") or None,
            "ab": ab - 1,
            "result": result,
            "x": x,
            "y": y,
            "ev": _num(row.get("launch_speed")),
            "la": _num(row.get("launch_angle")),
            "dist": _int(row.get("hit_distance_sc")),
            "traj": row.get("bb_type") or None,
            "inning": _int(row.get("inning")),
            # The batter is the visitor in the top of an inning.
            "opp": (row.get("home_team") if top else row.get("away_team")) or None,
            "away": top,
            "des": (row.get("des") or "").strip() or None,
        })
    hits.sort(key=lambda h: (h["date"] or "", h["ab"]))
    return hits


def season_hits(person_id: int, season: int) -> list[dict]:
    return parse(fetch(person_id, season))
