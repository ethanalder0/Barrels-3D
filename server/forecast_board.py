"""Every rostered player's projection for next season, for the Projections page.

The same numbers as the Projection section on each card -- forecast.py for a
hitter's wRC+, forecast_pitching.py for a pitcher's FIP-, innings and WAR --
gathered for everyone on a roster. Nothing is projected here that a card would
not show: a hitter with no MLB plate appearances in three seasons (or a
pitcher with no pitch) is left off, not ranked at a made-up average.

Two-way players (position TWP) are on both lists.
"""

from __future__ import annotations

import forecast
import forecast_pitching


def _who(row: dict) -> dict:
    return {"id": row["id"], "name": row["name"], "team": row.get("team"), "pos": row.get("pos")}


def build(rows: list[dict], births: dict, season_year: int) -> dict:
    """rows: projection.board_rows(); births: personId -> birth date.

    Projects the season after `season_year`. Hitters come sorted by wRC+,
    pitchers by WAR; the page re-sorts on any column.
    """
    hitters, pitchers = [], []
    for row in rows:
        pos, birth = row.get("pos"), births.get(row["id"])
        if not birth:
            continue
        if pos != "P":
            f = forecast.forecast(row["id"], birth, season_year)
            if f and f.get("wrcPlus") is not None:
                hitters.append({**_who(row), "age": f["age"], "wrcPlus": f["wrcPlus"], "band": f["band"],
                                "careerPA": f["careerPA"], "actual": f.get("actual")})
        if pos in ("P", "TWP"):
            f = forecast_pitching.forecast(row["id"], birth, season_year)
            if f and f.get("fipMinus") is not None:
                pitchers.append({**_who(row), "age": f["age"], "role": f["role"],
                                 "fipMinus": f["fipMinus"], "band": f["band"], "ip": f["ip"],
                                 "war": f["war"], "warBand": f["warBand"], "actual": f.get("actual")})
    hitters.sort(key=lambda r: -r["wrcPlus"])
    pitchers.sort(key=lambda r: -r["war"])
    return {"season": season_year, "target": season_year + 1, "bandLevel": round(forecast.BAND * 100),
            "hitters": hitters, "pitchers": pitchers}
