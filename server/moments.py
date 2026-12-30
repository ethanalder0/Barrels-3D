"""The daily at-bat: which real moment it is today.

ml/moments.py finds the moments (models/moments.json) and scripts/build_moment_days.mjs
puts them in order (models/moment_days.json): the first day there ever was, and one
moment for each day from then. They are handed out here a day at a time rather than with
the site's files, so tomorrow's is not in the page for anyone to read.

A day is daily.py's: midnight to midnight on New York's summer clock, so everyone
changes over together. Past the last moment it starts again from the first.
"""

from __future__ import annotations

import json
from datetime import date, datetime, timedelta
from functools import lru_cache
from pathlib import Path

import daily

MODELS = Path(__file__).resolve().parent / "models"


@lru_cache(maxsize=1)
def bank() -> list[dict]:
    """Every one of them, biggest first."""
    return json.loads((MODELS / "moments.json").read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def _days() -> tuple[date, list[dict]]:
    order = json.loads((MODELS / "moment_days.json").read_text(encoding="utf-8"))
    by_id = {m["id"]: m for m in bank()}
    return date.fromisoformat(order["start"]), [by_id[i] for i in order["ids"]]


def on(day: str) -> dict:
    """{date, number, moment}. The first day is number 1."""
    start, moments = _days()
    n = (date.fromisoformat(day) - start).days
    return {"date": day, "number": n + 1, "moment": moments[n % len(moments)]}


def past(day: str) -> dict:
    """{date: who it was and which game} for every day up to that one, for a page about them."""
    start, moments = _days()
    keep = ("stage", "league", "game", "home", "away")
    n = (date.fromisoformat(day) - start).days
    return {(start + timedelta(days=i)).isoformat(): {**{k: m[k] for k in keep}, "batter": m["batter"]["name"], "pitcher": m["pitcher"]["name"]}
            for i, m in ((i, moments[i % len(moments)]) for i in range(n + 1))}


def today(now: datetime | None = None) -> dict:
    """The same, with how many seconds are left of it."""
    day, left = daily.clock(now)
    return {**on(day), "secondsLeft": left}
