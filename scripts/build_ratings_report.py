"""Build the numbers behind the "How Overall works" page.

Rates every player with server/ratings.py, then lines the ratings up against
the season's results from MLB's stats API:

    Team Overall vs wins           Team Hitting vs runs scored
    Team Pitching vs runs allowed  hitter and pitcher Overall vs WAR

Output:
    src/data/ratingsReport.json    the points for each chart, each chart's best
                                   straight line, and the spread of each part
                                   of the hitter Overall

The page picks its outliers and quotes its numbers from this file, so a
rebuild is all a new season needs. WAR comes from statsapi's sabermetrics feed,
which covers qualified players only.

CLUBS ARE BUILT FROM WHO PLAYED FOR THEM. Each player counts for every club he
played for that season, weighted by his time there (plate appearances, or
pitches over 3.9 for a pitcher, as on the site), with the same formula as Team
stats (ratings.team_numbers). Team stats itself counts everyone for the club he
is on now, which is right for "how good is this club" but not for checking a
finished season: after the season, traded players and free agents would count
for the wrong club or for none.

Every season since --since (2020 left out) is rated the same way, for the
page's figure over many seasons. Rating a season takes a few minutes (three
seasons of Savant boards, then every player who played).

    python scripts/build_ratings_report.py [--season 2026] [--since 2016]
"""

from __future__ import annotations

import argparse
import json
import math
import statistics as st
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "server"))
sys.dont_write_bytecode = True

import app  # noqa: E402
import mlb_api  # noqa: E402
import projection  # noqa: E402
import ratings  # noqa: E402
import statcast  # noqa: E402

OUT = ROOT / "src" / "data" / "ratingsReport.json"

# Position groups for the hitter chart's check on positional bias.
POSITION_GROUPS = {"C": ("C",), "SS/CF": ("SS", "CF"), "2B/3B": ("2B", "3B"),
                   "LF/RF": ("LF", "RF"), "1B/DH": ("1B", "DH", "TWP")}


def pearson(xs, ys):
    mx, my = st.fmean(xs), st.fmean(ys)
    sx = math.sqrt(sum((x - mx) ** 2 for x in xs))
    sy = math.sqrt(sum((y - my) ** 2 for y in ys))
    return sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / (sx * sy)


def fit(xs, ys) -> dict:
    """The best straight line, y = slope * x + intercept, and how well it fits."""
    mx, my = st.fmean(xs), st.fmean(ys)
    slope = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / sum((x - mx) ** 2 for x in xs)
    return {"n": len(xs), "r": round(pearson(xs, ys), 3),
            "slope": round(slope, 4), "intercept": round(my - slope * mx, 3)}


def get(path: str) -> dict:
    resp = mlb_api.session().get(f"{mlb_api.BASE}/v1{path}", timeout=mlb_api.TIMEOUT * 3)
    resp.raise_for_status()
    return resp.json()


def war_table(season: int, group: str) -> dict[str, dict]:
    splits = get(f"/stats?stats=sabermetrics&group={group}&season={season}&sportId=1&limit=300")
    return {str(s["player"]["id"]): {"name": s["player"].get("fullName"), "war": s["stat"].get("war")}
            for s in splits["stats"][0]["splits"] if s["stat"].get("war") is not None}


def standings(season: int) -> dict[int, dict]:
    """team id -> the season's record and runs."""
    out = {}
    payload = get(f"/standings?leagueId=103,104&season={season}&standingsTypes=regularSeason")
    for record in payload["records"]:
        for t in record["teamRecords"]:
            out[t["team"]["id"]] = {"w": t["wins"], "l": t["losses"],
                                    "rs": t.get("runsScored"), "ra": t.get("runsAllowed")}
    return out


def stints(season: int, team: int, group: str) -> list[dict]:
    payload = get(f"/stats?stats=season&group={group}&season={season}&sportId=1"
                  f"&playerPool=ALL&teamId={team}&limit=1000")
    return payload["stats"][0]["splits"] if payload.get("stats") else []


ATTRIBUTES = {"hitter": ratings._attribute_list(ratings.HITTER_ATTRIBUTES),
              "pitcher": ratings._attribute_list(ratings.PITCHER_ATTRIBUTES)}


def club_numbers(season: int, hitters_model, pitchers_model, team_ids) -> tuple[dict, dict]:
    """(team id -> Team Overall, Hitting, Starters, Relievers, Pitching, from the
    players who played for it; team id -> {person id: plate appearances}).

    A player traded midseason is a row for each club, weighted by his time there.
    Time is the site's unit: plate appearances for a hitter, pitches over 3.9
    for a pitcher. A two-way player is a row for each, as on the Players page."""
    time = {}  # (team id, person id) -> [plate appearances, pitches / 3.9]
    for tid in team_ids:
        for s in stints(season, tid, "hitting"):
            time.setdefault((tid, str(s["player"]["id"])), [0, 0])[0] += s["stat"].get("plateAppearances") or 0
        for s in stints(season, tid, "pitching"):
            time.setdefault((tid, str(s["player"]["id"])), [0, 0])[1] += (s["stat"].get("numberOfPitches") or 0) / 3.9
    people = mlb_api.get_people(sorted({pid for _, pid in time}))
    rated, rows, pa = {}, [], {}
    for (tid, pid), (plate, pitched) in time.items():
        pos = (people.get(pid) or {}).get("pos") or ("P" if pitched > plate else "DH")
        for pitcher in (False, True) if pos == "TWP" else (pos == "P",):
            if (pid, pitcher) not in rated:
                model = pitchers_model if pitcher else hitters_model
                rated[pid, pitcher] = ratings._board_row(
                    {"id": pid, "pos": pos}, model,
                    ratings.PITCHER_ATTRIBUTES if pitcher else ratings.HITTER_ATTRIBUTES)
            rows.append({**rated[pid, pitcher], "team": tid, "pt": pitched if pitcher else plate})
            if not pitcher and plate:
                pa.setdefault(tid, {})[pid] = plate
    return ratings.team_numbers(rows, ATTRIBUTES), pa


def models(season: int, current: bool):
    sc = statcast.season(season)[0] if current else statcast.history(season)
    if sc is None:
        raise RuntimeError(f"no Savant data for {season}")
    return sc, *ratings._models_for(sc, statcast.history(season - 1), statcast.history(season - 2))


def past_seasons(since: int, season: int) -> dict:
    """Team Overall against wins for every club-season from `since` to the
    season before this one, 2020's 60 games left out."""
    pairs, by_season = [], []
    for year in range(since, season):
        if year == 2020:
            continue
        sys.stderr.write(f"rating {year}...\n")
        _, hm, pm = models(year, current=False)
        results = standings(year)
        numbers, _ = club_numbers(year, hm, pm, results)
        rows = [(numbers[t]["overall"][0], results[t]["w"]) for t in results if (numbers.get(t) or {}).get("overall")]
        by_season.append({"season": year, "n": len(rows), "r": round(pearson(*zip(*rows)), 3)})
        pairs += rows
    return {"seasons": [since, season], "bySeason": by_season, "pairs": pairs}


def build(season: int, since: int) -> dict:
    _, hitters_model, pitchers_model = models(season, current=True)
    teams = app._teams(season)
    # Positions for the hitter chart's groups, from today's rosters.
    people = app._roster_people(season)
    position = {p["id"]: p["pos"] for p in projection.board_rows(
        people, teams, mlb_api.get_current_teams([p["id"] for p in people]))}

    # Clubs: Team Overall, Hitting and Pitching, from who played for them,
    # against the season's results.
    results = standings(season)
    numbers, club_pa = club_numbers(season, hitters_model, pitchers_model, results)
    abbr = {tid: (teams.get(tid) or {}).get("abbreviation") for tid in results}
    clubs = [{"team": abbr[t], "overall": v["overall"][0], "hitting": v["hitting"][0], "pitching": v["pitching"][0],
              **results[t], "_id": t}
             for t, v in numbers.items() if v["overall"] and abbr.get(t)]

    # A club's position players' Defense, weighted by their plate appearances
    # there, for the runs-allowed chart's note.
    club_defense = {}
    for c in clubs:
        pairs = [((hitters_model.rate(pid) or {}).get("value") or {}, n) for pid, n in club_pa.get(c["_id"], {}).items()]
        pairs = [(v["defense"], n) for v, n in pairs if v]
        if pairs:
            club_defense[c["team"]] = sum(v * n for v, n in pairs) / sum(n for _, n in pairs)

    history = past_seasons(since, season) if since < season else {"seasons": [season, season], "bySeason": [],
                                                                   "pairs": []}
    pooled = history["pairs"] + [(c["overall"], c["w"]) for c in clubs]
    by_season = history["bySeason"] + [{"season": season, "n": len(clubs),
                                        "r": round(pearson([c["overall"] for c in clubs], [c["w"] for c in clubs]), 3)}]

    # Qualified players: Overall against WAR.
    def players(group, model):
        out = []
        for pid, w in war_table(season, group).items():
            rated = model.rate(pid)
            pct = (rated or {}).get("overall", {}).get("pct")
            if pct is not None:
                out.append({"id": pid, "name": w["name"], "pos": position.get(pid), "overall": pct,
                            "war": round(w["war"], 1)})
        return out

    hitters = players("hitting", hitters_model)
    pitchers = players("pitching", pitchers_model)
    hitter_fit = fit([p["overall"] for p in hitters], [p["war"] for p in hitters])

    groups = {}
    for name, members in POSITION_GROUPS.items():
        res = [p["war"] - (hitter_fit["slope"] * p["overall"] + hitter_fit["intercept"])
               for p in hitters if p["pos"] in members]
        if res:
            groups[name] = {"n": len(res), "aboveLine": round(st.fmean(res), 2)}

    # The spread of each part of the hitter Overall, over every rated hitter.
    parts = {k: [] for k in ("bat", "defense", "fielding", "position", "legs")}
    for pid in hitters_model._overall_pool():
        rated = hitters_model.rate(pid)
        if rated and rated.get("value"):
            for k in parts:
                parts[k].append(rated["value"][k])

    return {
        "season": season,
        "built": date.today().isoformat(),
        "clubs": [{"team": c["team"], "overall": c["overall"], "hitting": c["hitting"],
                   "pitching": c["pitching"], "w": c["w"], "l": c["l"], "rs": c["rs"], "ra": c["ra"]}
                  for c in sorted(clubs, key=lambda c: c["team"])],
        "hitters": [{k: p[k] for k in ("name", "pos", "overall", "war")} for p in hitters],
        "pitchers": [{k: p[k] for k in ("name", "overall", "war")} for p in pitchers],
        "fits": {
            "wins": fit([c["overall"] for c in clubs], [c["w"] for c in clubs]),
            "runsScored": fit([c["hitting"] for c in clubs], [c["rs"] for c in clubs]),
            "runsAllowed": fit([c["pitching"] for c in clubs], [c["ra"] for c in clubs]),
            "hitters": hitter_fit,
            "pitchers": fit([p["overall"] for p in pitchers], [p["war"] for p in pitchers]),
        },
        "winsOverSeasons": {"seasons": history["seasons"], **fit(*zip(*pooled)), "bySeason": by_season},
        "runDifferentialVsWins": round(pearson([c["rs"] - c["ra"] for c in clubs], [c["w"] for c in clubs]), 3),
        "defenseVsRunsAllowed": round(pearson([club_defense[c["team"]] for c in clubs if c["team"] in club_defense],
                                              [c["ra"] for c in clubs if c["team"] in club_defense]), 3),
        "positionGroups": groups,
        "hitterParts": {k: {"sd": round(st.pstdev(v), 1), "min": round(min(v), 1), "max": round(max(v), 1)}
                        for k, v in parts.items()},
        "ratedHitters": len(parts["bat"]),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--season", type=int, default=date.today().year)
    parser.add_argument("--since", type=int, default=2016, help="first season of the many-season figure")
    args = parser.parse_args()
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except AttributeError:
            pass
    report = build(args.season, args.since)
    OUT.write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    fits = report["fits"]
    print(f"wrote {OUT.relative_to(ROOT)}: " + ", ".join(f"{k} r={v['r']}" for k, v in fits.items()))
    over = report["winsOverSeasons"]
    print(f"Team Overall vs wins, {over['seasons'][0]}-{over['seasons'][1]}: r={over['r']} over {over['n']} "
          "club-seasons; " + ", ".join(f"{s['season']} {s['r']}" for s in over["bySeason"]))


if __name__ == "__main__":
    main()
