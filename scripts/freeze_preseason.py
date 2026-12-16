"""Store a season's Opening Day projections for good: server/models/preseason/<season>.json.

From Opening Day the server freezes the Projections page by making it again
from each club's 40-man roster on that day (server/preseason.py), which gives
the same numbers all season. Run this once Opening Day has passed and commit
the file, so the record survives next winter's refit of the models, which would
project the same rosters a little differently.

    python scripts/freeze_preseason.py --season 2027

It refuses before Opening Day, when the rosters are still moving; --force
builds anyway, from the rosters as they stand on the listed Opening Day.
"""

from __future__ import annotations

import argparse
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "server"))
sys.dont_write_bytecode = True

import mlb_api  # noqa: E402
import preseason  # noqa: E402
import ratings  # noqa: E402
import season_phase  # noqa: E402


def main():
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except AttributeError:
            pass
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--season", type=int, required=True)
    ap.add_argument("--force", action="store_true", help="build even before Opening Day")
    args = ap.parse_args()

    dates = season_phase.season_dates(args.season)
    if not dates:
        sys.exit(f"MLB has no dates for {args.season}")
    day = dates["openingDay"]
    if day > date.today() and not args.force:
        sys.exit(f"Opening Day {args.season} is {day}: the rosters can still change. --force to build anyway.")
    print(f"projecting {args.season} from the 40-man rosters on {day}...")
    snap = preseason.build(args.season, day.isoformat(), mlb_api.get_teams(args.season),
                           ratings.fielding_runs(args.season - 1))
    out = preseason.write(snap)
    clubs = (snap.get("standings") or {}).get("clubs") or {}
    print(f"wrote {out.relative_to(ROOT)}: {len(snap['hitters'])} hitters, {len(snap['pitchers'])} pitchers, "
          f"{len(clubs)} clubs")


if __name__ == "__main__":
    main()
