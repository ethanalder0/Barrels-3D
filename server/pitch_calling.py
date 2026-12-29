"""The Pitch Caller: who can be picked, and what the page needs about each.

The odds are worked out in the browser (src/data/pitchCalling.js), from the
league's tables, which are a file of the site's own, and one file for each man:
his effects on the odds, a pitcher's own pitches, a hitter's own batted balls.
Those are in models/pitch_calling.zip, by ml/pitch_export.py, and are read out
of it as they are asked for.

Who is on the list is settled there too: enough pitches over the last three
seasons, some of them in the last two. His name, number and club are today's.
"""

from __future__ import annotations

import gzip
import json
import zipfile
from functools import lru_cache
from pathlib import Path

MODEL_PATH = Path(__file__).resolve().parent / "models" / "pitch_calling.zip"
KINDS = ("pitcher", "batter")


@lru_cache(maxsize=256)
def man(kind: str, person_id: int) -> tuple[bytes, bytes] | None:
    """(json, gzipped json) for one man, or None if he is not on the list."""
    if kind not in KINDS:
        return None
    with zipfile.ZipFile(MODEL_PATH) as z:
        try:
            plain = z.read(f"{kind}/{person_id}.json")
        except KeyError:
            return None
    return plain, gzip.compress(plain)


def board(people: dict[str, dict], clubs: dict) -> dict:
    """people: person id -> his record in the season's list. clubs: person id ->
    (club, in its minors). `club` in a row is the last one he played for, whose
    uniform a free agent wears."""
    with zipfile.ZipFile(MODEL_PATH) as z:
        index = json.loads(z.read("index.json"))

    def rows(kind: str, seen: str) -> list[dict]:
        out = []
        for pid, row in sorted(index[kind].items(), key=lambda kv: -kv[1][seen]):
            person = people.get(pid)
            if person and person.get("fullName"):
                team, minors = clubs.get(pid, (None, False))
                out.append({"id": pid, "name": person["fullName"], "number": person.get("primaryNumber"),
                            "pos": (person.get("primaryPosition") or {}).get("abbreviation"), "team": team,
                            "minors": minors, **{k: v for k, v in row.items() if k != seen}})
        return out

    return {"season": index["season"], "pitchers": rows("pitchers", "thrown"), "batters": rows("batters", "seen")}
