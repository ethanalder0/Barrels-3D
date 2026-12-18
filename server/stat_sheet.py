"""Every player's card-back stats at once, for the Player stats page's stat
categories (Traditional, Expected & batted ball, Speed & defense).

The card builds these one player at a time from statsapi's person record, the
qualified-only sabermetrics board and the season's Statcast boards
(app._player). For the whole league this reads the same numbers from the
league-wide feeds instead:

  traditional   statsapi `stats=season&playerPool=All`: everyone's season line
  WAR, wRC+,    statsapi `stats=sabermetrics&playerPool=All`: everyone, not
  FIP, ERA-     just the qualified, so a reliever has an FIP here
  the rest      statcast.SeasonStatcast: the boards the card reads, wOPS and
                xOPS on the season's OPS scale (statcast.ops_scale)

Nothing is rated or projected here; a number missing at its source is left
out, and the page shows a dash, as the card does.
"""

from __future__ import annotations

import statcast


def _num(v):
    """statsapi sends rates as strings ('.282', '-.--', '3.41'); numbers or None."""
    if v is None:
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _innings(v) -> float | None:
    """'123.1' is 123 and one out; as a number of innings, 123.333."""
    n = _num(v)
    if n is None:
        return None
    whole = int(n)
    return round(whole + round((n - whole) * 10) / 3, 3)


def _keep(d: dict) -> dict:
    return {k: v for k, v in d.items() if v is not None}


def _by_id(splits: list[dict]) -> dict[str, dict]:
    return {str((s.get("player") or {}).get("id")): s.get("stat") or {}
            for s in splits if (s.get("player") or {}).get("id")}


def hitting(line: dict, saber: dict, sc_row: dict | None, scale: dict | None) -> dict:
    """One hitter: traditional and expected & batted ball."""
    sc_row = sc_row or {}
    return _keep({
        "g": line.get("gamesPlayed"), "pa": line.get("plateAppearances"),
        "avg": _num(line.get("avg")), "obp": _num(line.get("obp")),
        "slg": _num(line.get("slg")), "ops": _num(line.get("ops")),
        "hr": line.get("homeRuns"), "rbi": line.get("rbi"), "sb": line.get("stolenBases"),
        "war": None if saber.get("war") is None else round(saber["war"], 1),
        "woba": sc_row.get("woba") if sc_row.get("woba") is not None else saber.get("woba"),
        "wops": statcast.to_ops(scale, sc_row.get("woba")),
        "xwoba": sc_row.get("xwoba"), "xops": statcast.to_ops(scale, sc_row.get("xwoba")),
        "xba": sc_row.get("xba"), "xslg": sc_row.get("xslg"),
        "iso": sc_row.get("iso"), "xiso": sc_row.get("xiso"),
        "barrelPct": sc_row.get("barrelPct"), "hardHitPct": sc_row.get("hardHitPct"),
        "exitVelo": sc_row.get("exitVelo"), "launchAngle": sc_row.get("launchAngle"),
        "kPct": sc_row.get("kPct"), "bbPct": sc_row.get("bbPct"),
        "sweetSpotPct": sc_row.get("sweetSpotPct"),
        "wrcPlus": None if saber.get("wRcPlus") is None else round(saber["wRcPlus"]),
    })


def pitching(line: dict, saber: dict, sc_row: dict | None) -> dict:
    """One pitcher: traditional and expected & plate discipline."""
    sc_row = sc_row or {}
    return _keep({
        "g": line.get("gamesPitched"), "gs": line.get("gamesStarted"),
        "w": line.get("wins"), "l": line.get("losses"),
        "era": _num(line.get("era")), "ip": _innings(line.get("inningsPitched")),
        "k": line.get("strikeOuts"), "bb": line.get("baseOnBalls"),
        "whip": _num(line.get("whip")), "sv": line.get("saves"),
        "war": None if saber.get("war") is None else round(saber["war"], 1),
        "xera": sc_row.get("xera"),
        "fip": None if saber.get("fip") is None else round(saber["fip"], 2),
        "xfip": None if saber.get("xfip") is None else round(saber["xfip"], 2),
        "eraMinus": None if saber.get("eraMinus") is None else round(saber["eraMinus"]),
        "kPct": sc_row.get("kPct"), "bbPct": sc_row.get("bbPct"),
        "whiffPct": sc_row.get("whiffPct"), "edgePct": sc_row.get("edgePct"),
        "xwoba": sc_row.get("xwoba"), "hardHitPct": sc_row.get("hardHitPct"),
        "fastballVelo": sc_row.get("fastballVelo"),
    })


def fielding(sc: statcast.SeasonStatcast, pid: str) -> dict:
    """Speed & defense: the card's tiles, a catcher's glove in its parts."""
    run, fld, c = sc.running.get(pid) or {}, sc.fielding.get(pid) or {}, sc.catching.get(pid) or {}
    return _keep({
        "sprintSpeed": run.get("sprintSpeed"), "hpTo1b": run.get("hpTo1b"),
        "oaa": fld.get("oaa"), "runsPrevented": fld.get("runsPrevented"),
        "catchRuns": c.get("runValue"), "framingRuns": c.get("framingRuns"),
        "blockingRuns": c.get("blockingRuns"), "throwingRuns": c.get("throwingRuns"),
    })


def build(season: int, sc: statcast.SeasonStatcast | None, lines: dict[str, list[dict]],
          sabers: dict[str, list[dict]]) -> dict:
    """lines / sabers: group ('hitting', 'pitching') -> get_season_stats_all splits.

    {season, hitters: {pid: {...}}, pitchers: {pid: {...}}}. A two-way player
    is in both; a hitter's speed and defense ride on his hitting entry.
    """
    scale = statcast.ops_scale(sc) if sc is not None else None
    hit_lines, pit_lines = _by_id(lines.get("hitting") or []), _by_id(lines.get("pitching") or [])
    hit_saber, pit_saber = _by_id(sabers.get("hitting") or []), _by_id(sabers.get("pitching") or [])
    hitters, pitchers = {}, {}
    for pid in set(hit_lines) | set(sc.batting if sc else ()):
        row = hitting(hit_lines.get(pid, {}), hit_saber.get(pid, {}), sc.batting.get(pid) if sc else None, scale)
        if sc is not None:
            row.update(fielding(sc, pid))
        if row:
            hitters[pid] = row
    for pid in set(pit_lines) | set(sc.pitching if sc else ()):
        row = pitching(pit_lines.get(pid, {}), pit_saber.get(pid, {}), sc.pitching.get(pid) if sc else None)
        if row:
            pitchers[pid] = row
    return {"season": season, "hitters": hitters, "pitchers": pitchers}
