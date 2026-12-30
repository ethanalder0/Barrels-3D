"""The pitch-calling daily (/daily/calling): which at-bat it is today.

The days are worked out ahead by scripts/build_daily.mjs, into models/daily.json:
two men, the situation and the day's luck. They are handed out here rather than
with the site's files so that tomorrow's is not in the page for anyone to read.

A day is the site's baseball day (BASEBALL_TZ in app.py), midnight to midnight on
New York's summer clock all year, so everyone changes over together.
Past the last day in the file it starts again from the first.
"""

from __future__ import annotations

import json
from datetime import datetime, time, timedelta, timezone
from functools import lru_cache
from pathlib import Path

PATH = Path(__file__).resolve().parent / "models" / "daily.json"
EASTERN = timezone(timedelta(hours=-4))
SPARES = 3


@lru_cache(maxsize=1)
def _file() -> dict:
    return json.loads(PATH.read_text(encoding="utf-8"))


def on(day: str) -> dict:
    """{date, atBat, spares}. The spares are for a day whose two men now share a
    club, or are gone: the page takes the first of them that will do, which is the
    same one for everyone."""
    days, spares = _file()["days"], _file()["spares"]
    n = datetime.fromisoformat(day).toordinal()
    at_bat = days.get(day) or list(days.values())[n % len(days)]
    return {"date": day, "atBat": at_bat, "spares": [spares[(n + i) % len(spares)] for i in range(SPARES)]}


def clock(now: datetime | None = None) -> tuple[str, int]:
    """What day it is, and how many seconds are left of it."""
    now = (now or datetime.now(EASTERN)).astimezone(EASTERN)
    midnight = datetime.combine(now.date() + timedelta(days=1), time(), EASTERN)
    return now.date().isoformat(), max(1, int((midnight - now).total_seconds()))


def today(now: datetime | None = None) -> dict:
    """The same, with how many seconds are left of it."""
    day, left = clock(now)
    return {**on(day), "secondsLeft": left}
