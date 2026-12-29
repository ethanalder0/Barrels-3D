"""Players whose club has said it will play them somewhere new next season.

Everything else goes by where a man has played. This is for a move the feeds
cannot know about yet, kept by hand and by season, so an entry lapses by itself
once he has a season there. It moves his label and WAR on the Projections page
and his card, his club's projected standing, and where the builders under Tools put him.

His glove at the new position is run_prevention.py's estimate, from his work
there and at the positions around it. His old one does not carry over: a good
right fielder is not as many runs better than the average shortstop, and paying
him those as well as a shortstop's positional adjustment would count the move twice.
"""

from __future__ import annotations

import sys

import run_prevention
import statcast

# season -> person id -> position
PLANNED = {
    2027: {
        "665487": "SS",   # Fernando Tatis Jr., from right field (reported December 2026)
        "593428": "2B",   # Xander Bogaerts, from shortstop, to make room for Tatis (same reports)
    },
}


def at(pid, season: int) -> str | None:
    """Where he is to play in `season`, if that is a change."""
    return PLANNED.get(season, {}).get(str(pid))


def glove(pid, season: int) -> float:
    """Runs he should save over a full season at his planned position, against
    the average man there. Average if it cannot be worked out."""
    pid = str(pid)
    try:
        boards = [statcast.fielding_by_position(season - k) for k in (1, 2, 3)]
        return run_prevention.gloves(boards, run_prevention.load_model()["glove"], {pid: at(pid, season)})[pid][at(pid, season)]
    except Exception as exc:
        sys.stderr.write(f"[planned_positions] {pid} {season}: {type(exc).__name__}: {exc}\n")
        return 0.0
