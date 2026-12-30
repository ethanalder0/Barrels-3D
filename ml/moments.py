"""The bank of real moments: at-bats from the biggest spots there have been, to hit in.

    python ml/fetch.py 2023 --playoffs      # and 2024, 2025 and 2026, once each
    python ml/moments.py

Every plate appearance since 2023, playoffs too, is a candidate if his club was tied
or behind, he swung his way out of it (no walks, no bunts), and the Pitch Caller has
both men, since they throw and hit as they do now. They are ranked by LEVERAGE, how
far the at-bat could swing the game against an ordinary one, times how much the game
itself mattered (`STAGE`, a judgment). No man, pitcher or game is in it too often.

What each way an at-bat can end is worth is worked out here, so that the page only has
to look it up: every runner does what runners most often do on it, and the chance of
winning is Statcast's for where that leaves things, averaged over every time it has come up.

Writes server/models/moments.json, a list, biggest first. Each is

    id, date, stage, game, venue, night    the game: "World Series", 1
    inning, bottom, outs, bases, us, them  us is the club batting; bases are bits 1, 2, 4
    home, away, final                      [away, home] at the end of it
    pitcher, batter                        { id, name, number }
    chance, leverage
    ends                                   { K: [bases, outs, runs, chance], ... }: K, BB,
                                           1B, 2B, HR, GO, DP, FO and SF, those there can be
    real                                   { event, mph, angle, feet, runs, chance }
"""

from __future__ import annotations

import json
import sys
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "server"))
import mlb_api  # noqa: E402

RAW = ROOT / "ml" / "data" / "raw"
OUT = ROOT / "server" / "models" / "moments.json"
MEN = ROOT / "server" / "models" / "pitch_calling.zip"

HOW_MANY = 365
STAGE = {"W": 3.0, "L": 2.2, "D": 1.8, "F": 1.8, "R": 1.0}
STAGES = {"W": "World Series", "L": "League Championship Series", "D": "Division Series", "F": "Wild Card Series", "R": ""}
MOST = {"batter": 5, "pitcher": 6, "game_pk": 1}
MOST_PLAYOFF = 3     # from one game, when it is a playoff game

COLUMNS = ["game_type", "game_pk", "game_date", "at_bat_number", "pitch_number", "inning", "inning_topbot", "outs_when_up",
           "on_1b", "on_2b", "on_3b", "bat_score", "fld_score", "post_bat_score", "events", "bb_type", "bat_win_exp",
           "delta_home_win_exp", "batter", "pitcher", "home_team", "away_team", "launch_speed", "launch_angle",
           "hit_distance_sc", "post_home_score", "post_away_score"]
AIR = ("fly_ball", "line_drive", "popup")
OUTS = ("field_out", "force_out", "grounded_into_double_play", "sac_fly", "fielders_choice_out", "double_play", "sac_fly_double_play")
ENDED = {"single", "double", "triple", "home_run", "strikeout", "strikeout_double_play", "field_error", "fielders_choice", *OUTS}
STATE = ["inn", "bottom", "bases", "outs", "lead"]
WOBBLE = 0.02
ENOUGH = 12     # times a situation has come up before its own average is believed


def appearances() -> pd.DataFrame:
    files = sorted(RAW.glob("*/pitches_*.parquet")) + sorted(RAW.glob("*/playoffs_*.parquet"))
    with ThreadPoolExecutor(4) as pool:
        d = pd.concat(pool.map(lambda f: pd.read_parquet(f, columns=COLUMNS), files), ignore_index=True)
    d = d.sort_values(["game_pk", "at_bat_number", "pitch_number"], kind="stable")
    d = d.drop_duplicates(["game_pk", "at_bat_number"], keep="last").reset_index(drop=True)
    d["bases"] = d["on_1b"].notna() * 1 + d["on_2b"].notna() * 2 + d["on_3b"].notna() * 4
    d["outs"] = d["outs_when_up"].astype(int)
    d["lead"] = (d["bat_score"] - d["fld_score"]).astype(int)
    d["bottom"] = d["inning_topbot"] == "Bot"
    d["inn"] = d["inning"].clip(upper=10).astype(int)      # the tenth is every inning after it
    d["runs"] = (d["post_bat_score"] - d["bat_score"]).clip(0, 4).astype(int)
    half = d.groupby(["game_pk", "inning", "bottom"], sort=False)
    d["bases2"], d["outs2"] = half["bases"].shift(-1), half["outs"].shift(-1)
    last = d["bases2"].isna()
    d["walkoff"] = last & (d["inning"] >= 9) & d["bottom"] & (d["lead"] + d["runs"] > 0)
    d.loc[last, ["bases2", "outs2"]] = [0, 3]
    d["over"] = d["game_pk"] != d["game_pk"].shift(-1)
    return d


class Winning:
    """The batting club's chance, in any situation: Statcast's, averaged over every time
    it has come up, and from the runs such an inning brings when it hardly ever has."""

    def __init__(self, d: pd.DataFrame):
        seen = d.groupby(STATE)["bat_win_exp"].agg(["mean", "size"])
        self.table = seen.loc[seen["size"] >= ENOUGH, "mean"].to_dict()
        early = d[d["inning"] <= 8]
        final = early.groupby(["game_pk", "inning", "bottom"])["post_bat_score"].transform("max")
        more = (final - early["bat_score"]).clip(0, 8).astype(int)
        self.rest = {k: np.bincount(g, minlength=9) / len(g) for k, g in more.groupby([early["bases"], early["outs"]])}

    def at(self, inning, bottom, bases, outs, lead, ghost=True) -> float:
        if bottom and inning >= 9 and lead > 0:
            return 1.0
        if outs >= 3:
            return self._next(inning, bottom, lead, ghost)
        inn = self._inning(inning, ghost)
        known = self.table.get((inn, bottom, bases, outs, lead))
        return known if known is not None else float(sum(
            p * (1.0 if bottom and inning >= 9 and lead + r > 0 else self._next(inning, bottom, lead + r, ghost))
            for r, p in enumerate(self.rest[(bases, outs)]) if p > 0))

    @staticmethod
    def _inning(inning, ghost) -> int:
        """Extra innings are the tenth over again, or, with nobody put on second, the ninth."""
        return min(inning, 10 if ghost else 9)

    def _next(self, inning, bottom, lead, ghost) -> float:
        """The same once the half is over."""
        if inning >= 9 and (lead < 0 or bottom and lead > 0):
            return float(lead > 0)      # nobody else bats: the home club is ahead, or it has had its turn
        after = (inning + 1, False) if bottom else (inning, True)
        start = 2 if ghost and after[0] >= 10 else 0
        known = self.table.get((self._inning(after[0], ghost), after[1], start, 0, -lead))
        # So far apart that it has not come up: over, near enough.
        return float(lead > 0) if known is None else 1 - known


def usual(q: pd.DataFrame) -> tuple[int, int, int] | None:
    """What most often becomes of the runners: (bases, outs, runs)."""
    return tuple(int(v) for v in q.groupby(["bases2", "outs2", "runs"]).size().idxmax()) if len(q) >= 5 else None


def running(d: pd.DataFrame) -> dict:
    """{(bases, outs): {end: (bases, outs, runs)}}."""
    q = d[~d["walkoff"]]
    ground, air = q["bb_type"].eq("ground_ball") & q["events"].isin(OUTS), q["bb_type"].isin(AIR) & q["events"].isin(OUTS)
    more = q["outs2"] - q["outs"]
    kinds = {
        "1B": q["events"].eq("single") & more.eq(0), "2B": q["events"].eq("double") & more.eq(0),
        "GO": ground & more.eq(1), "DP": ground & more.eq(2) & q["bases"].mod(2).eq(1),
        "FO": air & more.eq(1) & q["runs"].eq(0), "SF": air & more.eq(1) & q["runs"].eq(1) & q["bases"].ge(4),
    }
    out = {}
    for bases in range(8):
        for outs in range(3):
            here = q["bases"].eq(bases) & q["outs"].eq(outs)
            ends = {k: usual(q[here & m]) for k, m in kinds.items()}
            on = bin(bases).count("1")
            ends["HR"] = (0, outs, on + 1)
            ends["K"] = (bases if outs < 2 else 0, outs + 1, 0)
            # A walk moves only the men it has to.
            ends["BB"] = (7, outs, 1) if bases == 7 else (bases | (1 if not bases & 1 else 2 if not bases & 2 else 4), outs, 0)
            if outs == 2:
                ends = {k: ((0, 3, 0) if k in ("GO", "FO") else v) for k, v in ends.items() if k not in ("DP", "SF")}
            out[(bases, outs)] = {k: v for k, v in ends.items() if v}
    return out


def shares(d) -> dict:
    """How at-bats end, for what one is worth on average."""
    e = d["events"]
    ground = d["bb_type"].eq("ground_ball") & e.isin(OUTS)
    n = {"K": e.str.startswith("strikeout"), "BB": e.isin(["walk", "hit_by_pitch"]), "1B": e.eq("single"), "2B": e.isin(["double", "triple"]),
         "HR": e.eq("home_run"), "GO": ground, "FO": e.isin(OUTS) & ~ground}
    total = {k: int(v.fillna(False).sum()) for k, v in n.items()}
    return {k: v / sum(total.values()) for k, v in total.items()}


def play_out(row, runs_of, win) -> tuple[float, dict]:
    """(his club's chance now, {end: [bases, outs, runs, chance]})."""
    ghost = row.game_type == "R"
    here = win.at(row.inning, row.bottom, row.bases, row.outs, row.lead, ghost)
    ends = {}
    for end, (bases, outs, runs) in runs_of[(row.bases, row.outs)].items():
        if row.bottom and row.inning >= 9 and row.lead + runs > 0 and end != "HR":
            runs = 1 - row.lead     # it is over when the winning run is in
        ends[end] = [bases, outs, runs, round(win.at(row.inning, row.bottom, bases, outs, row.lead + runs, ghost), 3)]
    return here, ends


def swing(here, ends, share) -> float:
    """How far an at-bat moves it, on average."""
    return sum(p * abs(ends[k][3] - here) for k, p in share.items() if k in ends)


def pick(d) -> pd.DataFrame:
    """The biggest, with nobody in it too often."""
    kept, seen = [], {k: {} for k in MOST}
    for row in d.sort_values("rank", ascending=False).itertuples():
        if all(seen[k].get(getattr(row, k), 0) < (MOST_PLAYOFF if k == "game_pk" and row.game_type != "R" else most) for k, most in MOST.items()):
            kept.append(row.Index)
            for k in MOST:
                seen[k][getattr(row, k)] = seen[k].get(getattr(row, k), 0) + 1
            if len(kept) == HOW_MANY:
                break
    return d.loc[kept]


def games(ids) -> tuple[dict, dict]:
    """What MLB says of each game: its place in the series and its park, and who wore what."""
    get = lambda path: mlb_api.session().get(f"{mlb_api.BASE}/v1/{path}", timeout=20).json()
    of = {}
    for i in range(0, len(ids), 50):
        for day in get("schedule?sportId=1&gamePks=" + ",".join(map(str, ids[i:i + 50])))["dates"]:
            for g in day["games"]:
                # A game put off is listed twice; the one that was played has a winner.
                if g["gamePk"] not in of or g["status"].get("codedGameState") == "F":
                    of[g["gamePk"]] = g
    def box(pk):
        teams = get(f"game/{pk}/boxscore")["teams"]
        return pk, {p["person"]["id"]: (p["person"]["fullName"], p.get("jerseyNumber") or None) for t in teams.values() for p in t["players"].values()}
    with ThreadPoolExecutor(4) as pool:
        return of, dict(pool.map(box, ids))


def main() -> int:
    d = appearances()
    print(f"{len(d):,} plate appearances, {(d['game_type'] != 'R').sum():,} of them in the playoffs")
    win, runs_of, share = Winning(d), running(d), shares(d)

    # What an ordinary one is worth, to measure the big ones by.
    some = d.sample(20000, random_state=7)
    usual_swing = float(np.mean([swing(*play_out(r, runs_of, win), share) for r in some.itertuples()]))

    # Where a double play and a sacrifice fly become the likelier thing, for data/moment.js.
    dp = d[d["bb_type"].eq("ground_ball") & d["events"].isin(OUTS) & d["bases"].mod(2).eq(1) & d["outs"].lt(2)].dropna(subset=["launch_speed"])
    print("double plays by exit velocity:", dp.assign(two=dp["outs2"] - dp["outs"] == 2).groupby((dp["launch_speed"] // 10 * 10).clip(40, 110))["two"].mean().round(2).to_dict())
    sf = d[d["bb_type"].isin(AIR) & d["events"].isin(OUTS) & d["bases"].ge(4) & d["outs"].lt(2)].dropna(subset=["hit_distance_sc"])
    print("a man in from third by distance:", (sf["runs"] > 0).groupby((sf["hit_distance_sc"] // 20 * 20).clip(160, 380)).mean().round(2).to_dict())

    with zipfile.ZipFile(MEN) as z:
        index = json.loads(z.read("index.json"))
    known = {k: {int(i) for i in index[k + "s"]} for k in ("pitcher", "batter")}
    q = d[d["inning"].ge(6) & d["lead"].between(-4, 0) & d["events"].isin(ENDED)]
    print(f"{len(q):,} late and close, and", end=" ")
    q = q[q["pitcher"].isin(known["pitcher"]) & q["batter"].isin(known["batter"])].copy()
    print(f"{len(q):,} with both men on the list")
    out = [play_out(r, runs_of, win) for r in q.itertuples()]
    q["here"], q["ends"] = [o[0] for o in out], [o[1] for o in out]
    q["leverage"] = [swing(h, e, share) / usual_swing for h, e in out]
    q["rank"] = q["leverage"] * q["game_type"].map(STAGE).astype(float)
    # A hit has to help, and more bases more, give or take the averages' own wobble.
    good = [e["HR"][3] >= e["2B"][3] - WOBBLE and e["2B"][3] >= e["1B"][3] - WOBBLE and e["1B"][3] > h > e["K"][3] for h, e in out]
    print(f"left out for odds that do not add up: {len(q) - sum(good)}")
    best = pick(q[good])

    of, wore = games(sorted({int(g) for g in best["game_pk"]}))
    final = d.groupby("game_pk")[["post_away_score", "post_home_score"]].max()
    bank = []
    for r in best.itertuples():
        g, shirts = of[r.game_pk], wore[r.game_pk]
        man = lambda pid: {"id": int(pid), "name": shirts[pid][0], "number": shirts[pid][1]}
        moved = r.delta_home_win_exp * (1 if r.bottom else -1)
        won = (r.post_bat_score > r.fld_score) if r.over else None
        bank.append({
            "id": f"{r.game_pk}-{r.at_bat_number}", "date": str(r.game_date)[:10], "stage": STAGES[r.game_type],
            "league": g["seriesDescription"].split()[0] if r.game_type in "LD" else None,
            "game": g.get("seriesGameNumber") if r.game_type != "R" else None, "venue": g["venue"]["name"], "night": g["dayNight"] == "night",
            "inning": int(r.inning), "bottom": bool(r.bottom), "outs": r.outs, "bases": int(r.bases), "us": int(r.bat_score), "them": int(r.fld_score),
            "home": r.home_team, "away": r.away_team, "final": [int(v) for v in final.loc[r.game_pk]],
            "pitcher": man(r.pitcher), "batter": man(r.batter), "chance": round(r.here, 3), "leverage": round(r.leverage, 1), "ends": r.ends,
            "real": {"event": r.events, "runs": r.runs, "chance": float(won) if won is not None else round(float(np.clip(r.here + moved, 0.001, 0.999)), 3),
                     **{k: None if pd.isna(v) else round(float(v), n) if n else int(v) for k, v, n in
                        (("mph", r.launch_speed, 1), ("angle", r.launch_angle, 0), ("feet", r.hit_distance_sc, 0))}},
        })
    OUT.write_text("[\n" + ",\n".join(json.dumps(m, separators=(",", ":"), ensure_ascii=False) for m in bank) + "\n]\n", encoding="utf-8")
    print(OUT.name, len(bank), "moments,", OUT.stat().st_size // 1024, "KB")
    print(pd.Series([m["stage"] or "regular season" for m in bank]).value_counts().to_dict())
    print("leverage", min(m["leverage"] for m in bank), "to", max(m["leverage"] for m in bank), "| real:", pd.Series([m["real"]["event"] for m in bank]).value_counts().to_dict())
    return 0


if __name__ == "__main__":
    sys.exit(main())
