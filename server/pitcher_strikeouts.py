"""Every strikeout a pitcher had in a season, from Savant's Statcast search.

The pitcher card's strike zone chart, the counterpart of a hitter's spray chart
(player_hits.py). Strikeouts only, not every pitch: a season of them is 100 to
250 dots where all his pitches would be 2,500, and each one is a play worth
watching. One row is the pitch that ended the at-bat, so it is where strike
three crossed the plate.

`game` and `ab` name the replay the same way a hit's do, and the search is the
same request with the pitcher asked for instead of the batter.

Each pitch is also given a Stuff+ (stuff_model.pitch_stuff_plus), measured
against his season on the boards the ratings already load: his arm angle and his
primary fastball.
"""

from __future__ import annotations

import math
import re

import player_hits
import stuff_model
from player_hits import _int, _num

EVENTS = "strikeout|strikeout\\.\\.double\\.\\.play|"
RESULTS = ("strikeout", "strikeout_double_play")
MAX_ROWS = 500  # the modern record is 383

# "Christian Koss strikes out swinging.", and after a challenge, "... call on
# the field was upheld: Christian Koss called out on strikes."
_BATTER = re.compile(r"(?:^|: )([^:]+?) (?:strikes out|called out on strikes)")


PLATE_FRONT = 17 / 12  # ft from the back point of the plate
_FLIGHT = ("release_pos_x", "release_pos_y", "release_pos_z", "vx0", "vy0", "vz0", "ax", "ay", "az")


def _crossing(row: dict) -> tuple[float | None, float | None]:
    """Where the pitch crossed the front edge of the plate, in feet.

    Not Savant's plate_x / plate_z: from 2026 those are measured at the middle
    of the plate, where the pitch is about an inch lower. The game feed and the
    3D replay use the front edge in every season, and a dot belongs where its
    replay shows the ball. So it is worked out from the tracked flight: the
    release point, and velocity (at 50 ft) and acceleration. Within 0.005 ft of
    the feed on 108 strikeouts from 2023, 2025 and 2026.
    """
    flight = [_num(row.get(k)) for k in _FLIGHT]
    if None in flight or not flight[7]:
        return _num(row.get("plate_x")), _num(row.get("plate_z"))
    x, y, z, vx, vy, vz, ax, ay, az = flight

    def when(feet: float) -> float:
        return (-vy - math.sqrt(max(0.0, vy * vy - 2 * ay * (50 - feet)))) / ay

    a, b = when(y), when(PLATE_FRONT)
    return (x + vx * (b - a) + ax * (b * b - a * a) / 2,
            z + vz * (b - a) + az * (b * b - a * a) / 2)


def parse(rows: list[dict], fastball=None, arm_angle=None) -> list[dict]:
    """Savant rows to the card's strikeouts, oldest first.

    A pitch with no tracked location is dropped, as a hit with no coordinates
    is. That includes a strike three called on the pitch clock, where no pitch
    was thrown.
    """
    out = []
    for row in rows[:MAX_ROWS]:
        x, z = _crossing(row)
        top, bottom = _num(row.get("sz_top")), _num(row.get("sz_bot"))
        game, ab = _int(row.get("game_pk")), _int(row.get("at_bat_number"))
        if row.get("events") not in RESULTS or None in (x, z, top, bottom, game, ab) or top <= bottom:
            continue
        code = row.get("pitch_type") or None
        velo = _num(row.get("release_speed"))
        # Feet from the catcher's side, plus toward first base; Stuff wants
        # inches, plus toward his arm side. See ml/stuff_prepare.py.
        hb, ivb = _num(row.get("pfx_x")), _num(row.get("pfx_z"))
        hb = None if hb is None else hb * 12 * (-1 if row.get("p_throws") == "R" else 1)
        ivb = None if ivb is None else ivb * 12
        batter = _BATTER.search(row.get("des") or "")
        # He pitches for the visitors in the bottom of an inning.
        away = row.get("inning_topbot") == "Bot"
        out.append({
            "game": game,
            "date": row.get("game_date") or None,
            "ab": ab - 1,
            "result": "K",
            "batter": batter.group(1).strip() if batter else None,
            "called": row.get("description") == "called_strike",
            "code": "CU" if code == "KC" else code,
            "pitch": row.get("pitch_name") or None,
            "px": round(x, 3),
            "pz": round(z, 3),
            "zone": {"top": top, "bottom": bottom},
            "velo": velo,
            "spin": _int(row.get("release_spin_rate")),
            "stuff": stuff_model.pitch_stuff_plus(code, velo, hb, ivb, arm_angle, fastball),
            "opp": (row.get("home_team") if away else row.get("away_team")) or None,
            "away": away,
        })
    out.sort(key=lambda k: (k["date"] or "", k["game"], k["ab"]))
    return out


def season_strikeouts(person_id: int, season: int, boards) -> list[dict]:
    """`boards` is the season's statcast.SeasonStatcast, or None to go without Stuff+."""
    rows = player_hits.fetch(person_id, season, EVENTS, role="pitcher")
    if boards is None:
        return parse(rows)
    pid = str(person_id)
    return parse(rows, stuff_model.primary_fastball(boards.movement.get(pid) or {}),
                 (boards.pitching.get(pid) or {}).get("armAngle"))
