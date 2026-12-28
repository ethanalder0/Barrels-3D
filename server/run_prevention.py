"""How few runs would they allow? The numbers behind the page where you put a
glove at every position and an arm in every inning.

The page adds it up itself (src/data/runPrevention.js), so a pick answers at
once. This gathers what it needs, for everyone and for each club:

  PITCHERS: projected FIP- (forecast_pitching.py). Not ERA, which has the
  defense behind him in it already; the gloves here would count twice.
  GLOVES: runs saved at each position he has played, against the average man
  there, over a season of 162 nine-inning games. Savant's fielding run value is
  not zero at every position: it grades the three outfield spots together, so an
  average center fielder is about +6 a season and an average left fielder -3.
  Each is set against his own position first (position_means). Then the last
  three seasons are pooled, his work at the positions around it is added at a
  discount, and the lot is pulled toward average.
  THE COST OF STAYING IN (`tiring`), in runs per nine innings. A starter gives
  up perInning more for each inning he has been out there, around the `middle`
  one of a usual start, where his FIP- stands as it is. In relief he is better by
  `relief`: men who started one season and relieved in another. (In the same
  season it looks larger, 1.05, but a man is often sent to the bullpen after
  bad luck.) A reliever's FIP- has that in it already, so it is taken back as
  his outing grows into a start: all his for SHORT innings or fewer, gone by
  LONG. Tiring counts in relief too, though the record does not show it: the
  relievers left in for a third inning are the ones having a good day.
  PARKS: runs scored there against runs on the road, both clubs, pulled in.
  CLUBS: the best glove at each position with nobody used twice, the regulars
  (most outs there last season), the ace and the best relievers.

Everything fitted is in models/run_prevention.json, by
scripts/build_run_prevention.py, with how it tested.
"""

from __future__ import annotations

from pathlib import Path

import mlb_api
import model_files
import statcast

POSITIONS = ("C", "1B", "2B", "3B", "SS", "LF", "CF", "RF")
GROUP = {"C": "C", "1B": "IF", "2B": "IF", "3B": "IF", "SS": "IF", "LF": "OF", "CF": "OF", "RF": "OF"}
SEASON_OUTS = 162 * 27
MIN_OUTS = 150                 # fifty innings there over three seasons, or he is not offered there
PEN = 8                        # a starter who goes one inning needs this many
PARK_SEASONS = 3
SHORT, LONG = 2, 5             # innings: still pure relief, and as good as a start. Judged, not fitted
MODEL_PATH = Path(__file__).resolve().parent / "models" / "run_prevention.json"


def load_model() -> dict | None:
    return model_files.load_json(MODEL_PATH, "run_prevention")


# --- gloves ------------------------------------------------------------------------------

def position_means(board: dict) -> dict[str, float]:
    """Runs per out of the average man at each position in one season."""
    runs, outs = dict.fromkeys(POSITIONS, 0.0), dict.fromkeys(POSITIONS, 0.0)
    for at in board.values():
        for pos, (r, o) in at.items():
            runs[pos] += r
            outs[pos] += o
    return {p: runs[p] / outs[p] if outs[p] else 0.0 for p in POSITIONS}


def glove(pid: str, pos: str, boards: list[dict], means: list[dict], model: dict) -> float:
    """Runs per out he should save at `pos`, against the average man there.

    boards: the last three seasons', latest first; means: position_means of each.
    model: {lags, near, shrink, ease}, ease in runs per out."""
    runs = outs = 0.0
    for weight, board, mean in zip(model["lags"], boards, means):
        for p, (r, o) in board.get(pid, {}).items():
            if p == pos:
                runs += weight * (r - mean[p] * o)
                outs += weight * o
            elif GROUP[p] == GROUP[pos]:
                runs += weight * model["near"] * (r - mean[p] * o + (model["ease"][pos] - model["ease"][p]) * o)
                outs += weight * model["near"] * o
    return runs / (outs + model["shrink"])


def gloves(boards: list[dict], fit: dict, plans: dict | None = None) -> dict[str, dict[str, float]]:
    """person id -> position -> runs a season, wherever he has played enough, and
    where he is going to (plans: person id -> position)."""
    plans = plans or {}
    means = [position_means(b) for b in boards]
    ease = {p: v / SEASON_OUTS for p, v in fit["ease"].items()}
    out: dict[str, dict[str, float]] = {}
    for pid in {pid for b in boards for pid in b}:
        for pos in POSITIONS:
            if sum(b.get(pid, {}).get(pos, (0, 0))[1] for b in boards) >= MIN_OUTS or plans.get(pid) == pos:
                rate = glove(pid, pos, boards, means, {**fit[GROUP[pos]], "ease": ease})
                out.setdefault(pid, {})[pos] = round(rate * SEASON_OUTS, 1)
    return out


def nine(options: dict[str, dict[str, float]], positions: tuple = POSITIONS) -> dict[str, str]:
    """position -> person id: as many positions filled as can be, then the most
    value, nobody twice. options: person id -> position -> value."""
    best = {0: (0.0, {})}
    for pid, at in sorted(options.items()):
        step = dict(best)
        for taken, (total, picks) in best.items():
            for pos, value in at.items():
                bit = 1 << positions.index(pos)
                if not taken & bit and (taken | bit not in step or total + value > step[taken | bit][0]):
                    step[taken | bit] = (total + value, {**picks, pos: pid})
        best = step
    return best[max(best, key=lambda m: (bin(m).count("1"), best[m][0]))][1]


def shortlist(options: dict, n: int = 10, positions: tuple = POSITIONS) -> dict:
    """The best `n` at each position: enough that nine() finds the same answer."""
    keep = {pid for pos in positions
            for pid in sorted((p for p in options if pos in options[p]), key=lambda p: -options[p][pos])[:n]}
    return {pid: options[pid] for pid in keep}


# --- parks -------------------------------------------------------------------------------

def park_gaps(season: int) -> dict[str, tuple[int, float]]:
    """club -> (its park's id, runs a game there over runs a game on the road, less 1)."""
    teams = mlb_api.get_teams(season)
    tally: dict[int, dict] = {}
    for group in ("hitting", "pitching"):
        for split in mlb_api.get_home_road(season, group):
            side = tally.setdefault(split["team"]["id"], {}).setdefault(split["split"]["code"], [0, 0])
            side[0] += split["stat"]["runs"]
            side[1] += split["stat"]["gamesPlayed"]
    return {teams[t]["abbreviation"]: (teams[t]["venue"]["id"], (s["h"][0] / s["h"][1]) / (s["a"][0] / s["a"][1]) - 1)
            for t, s in tally.items() if t in teams and {"h", "a"} <= set(s)}


def parks(season: int, fit: dict) -> dict[str, dict]:
    """club -> {park: runs in its park, 1.0 a neutral one, from its last seasons
    there; venue: the park's name}."""
    names = {t["abbreviation"]: t["venue"]["name"] for t in mlb_api.get_teams(season).values()}
    years = [park_gaps(season - k) for k in range(PARK_SEASONS)]
    out = {}
    for club, (venue, _) in years[0].items():
        past = [y[club][1] for y in years if club in y and y[club][0] == venue]
        out[club] = {"park": round(1 + sum(past) / (len(past) + fit["seasons"]), 3), "venue": names[club]}
    return out


# --- the page ----------------------------------------------------------------------------

def planned(options: dict[str, dict[str, float]], plans: dict) -> dict[str, dict[str, float]]:
    """The same options, but a man who is moving is only at his new position."""
    return {pid: {plans[pid]: at[plans[pid]]} if plans.get(pid) in at else at for pid, at in options.items()}


def regulars(options: dict[str, dict], last: dict, plans: dict) -> dict[str, str]:
    """Whoever played each position most last season (last: its board), except
    where somebody is moving to: that job is his."""
    moving = {plans[pid]: pid for pid in options if pid in plans}
    return nine({pid: {p: last.get(pid, {}).get(p, (0, 0))[1] for p in at if moving.get(p, pid) == pid}
                 for pid, at in planned(options, plans).items()})


def club_picks(fielders: list[dict], pitchers: list[dict], last: dict, plans: dict) -> dict:
    """One club's: {best, regulars, ace, pen}. last: last season's board. plans:
    person id -> the position he is moving to."""
    options = {f["id"]: f["at"] for f in fielders}
    arms = sorted(pitchers, key=lambda p: (p["fipMinus"], p["name"]))
    return {"best": nine(planned(options, plans)), "regulars": regulars(options, last, plans),
            "ace": next((p["id"] for p in arms if p["starter"]), None),
            "pen": [p["id"] for p in arms if not p["starter"]][:PEN]}


def board(season_year: int, names: dict[str, str], pitchers: list[dict], clubs: dict, plans: dict) -> dict:
    """names: person id -> name. pitchers: forecast_board.build()'s. clubs:
    person id -> (club, in its minors). plans: person id -> the position he is
    moving to (planned_positions.py)."""
    model = load_model()
    if model is None:
        raise RuntimeError("no run prevention model")
    boards = [statcast.fielding_by_position(season_year - k) for k in range(3)]
    if not boards[0]:
        raise RuntimeError(f"no fielding data for {season_year}")
    club = lambda pid: dict(zip(("team", "minors"), clubs.get(pid, (None, False))))
    fielders = [{"id": pid, "name": names[pid], **club(pid), "at": at}
                for pid, at in gloves(boards, model["glove"], plans).items() if pid in names]
    arms = [{"id": p["id"], "name": p["name"], **club(p["id"]), "fipMinus": p["fipMinus"],
             "starter": p["role"] == "starter"} for p in pitchers]
    fielders.sort(key=lambda f: f["name"])
    arms.sort(key=lambda p: (p["fipMinus"], p["name"]))
    park = parks(season_year, model["park"])
    on = lambda rows, abbr: [r for r in rows if r["team"] == abbr and not r["minors"]]
    teams = {abbr: {**club_picks(on(fielders, abbr), on(arms, abbr), boards[0], plans), **park[abbr]} for abbr in sorted(park)}
    everyone = club_picks([{"id": pid, "at": at} for pid, at in
                           shortlist(planned({f["id"]: f["at"] for f in fielders}, plans)).items()],
                          arms, boards[0], plans)
    league = mlb_api.get_league_totals(season_year)
    return {"season": season_year + 1, "runsPerNine": round(9 * league["runs"] / league["ip"], 3),
            "tiring": {**model["tiring"], "short": SHORT, "long": LONG},
            "fielders": fielders, "pitchers": arms, "teams": teams,
            "everyone": {k: everyone[k] for k in ("best", "ace", "pen")}}
