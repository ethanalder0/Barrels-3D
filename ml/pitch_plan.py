"""An at-bat between two men, count by count, on the pitch odds (pitch_model.py).

`Matchup` works out, for every pitch he throws in every count, the odds of each
thing that can happen, at every spot on the grid. From there:

    usual()   the at-bat as it normally goes: his own mix in each count, thrown
              where he really throws it
    plan()    the at-bat that costs the fewest runs: in each count, what to
              throw and where to aim it, given everything that can follow

A PLAN AIMS, and misses. The pitch lands around the target with that pitcher's
own scatter (`Pitchers.miss`), so the edge of the zone costs what it costs him.

A PLAN STAYS NEAR HIS OWN MIX. The odds were measured on pitchers who mix. Left
alone, the best answer is one pitch every time, which no hitter would keep
missing. So each pitch pays for being unusual: `PRICE` runs times the log of how
much more than usual it is thrown. The answer to that is a mix of its own,
usual share x exp(-cost / PRICE).

THE SUGGESTION is that mix's likeliest pitch, after counting the ones already
thrown in the at-bat: a pitch used more than his share of it is marked down
(`suggest`). Nothing in the data says a repeat is worse. It is there because the
data has no at-bats of one pitch over and over to say so.
"""

from __future__ import annotations

import numpy as np

import pitch_model as pm

# What each end of an at-bat is worth to the hitter's side, in runs, against the
# average (pitch_atbats.py prints it afresh from the data).
WORTH = {"K": -0.267, "BB": 0.343, "HBP": 0.346, "out": -0.253, "1B": 0.442, "XB": 0.745, "HR": 1.531}
ENDS = ["K", "BB", "HBP", "out", "1B", "XB", "HR"]
PRICE = 0.02
NX, NZ = len(pm.GX), len(pm.GZ)
K = len(pm.TYPES)
IN_ZONE = ((np.abs(pm.GX)[:, None] < 0.83) & (pm.GZ >= 0) & (pm.GZ <= 1)).astype(int)
SPOT = (pm.GZ[None, :] > 0.5) * 2 + (pm.GX[:, None] > 0)
COUNTS = [(b, s) for b in range(4) for s in range(3)]


def smooth(h):
    """A histogram on the grid, each square shared a little with the ones around it."""
    for axis in (-1, -2):
        a = np.moveaxis(h, axis, -1)
        edge = np.concatenate([a[..., :1], a, a[..., -1:]], axis=-1)
        h = np.moveaxis(0.25 * edge[..., :-2] + 0.5 * a + 0.25 * edge[..., 2:], -1, axis)
    return h


class Pitchers:
    """What each pitcher throws, where, and how far he misses, from his pitches."""

    def __init__(self, d, newest, fade=0.5, near_mix=30, near_spot=60):
        d = d[d["season"] >= newest - 2]
        w = fade ** (newest - d["season"].to_numpy(float))
        self.near_mix, self.near_spot = near_mix, near_spot
        self.ids, i = np.unique(d["pitcher"].to_numpy(np.int64), return_inverse=True)
        side = (d["bats"] == "R").to_numpy(int)
        t, s = d["type"].to_numpy(int), d["same"].to_numpy(int)
        c = d["balls"].to_numpy(int) * 3 + d["strikes"].to_numpy(int)
        n = len(self.ids)
        self.mix = np.bincount(np.ravel_multi_index((i, side, c, t), (n, 2, 12, K)), w, n * 24 * K).reshape(n, 2, 12, K)
        league = np.bincount(np.ravel_multi_index((s, c, t), (2, 12, K)), w, 24 * K).reshape(2, 12, K) + 1
        share = league / league.sum(2, keepdims=True)
        overall = league.sum(1, keepdims=True) / league.sum((1, 2), keepdims=True)
        self.tilt = share / overall
        ix = np.clip(np.round((d["x"].to_numpy(float) - pm.GX[0]) / 0.25), 0, NX - 1).astype(int)
        iz = np.clip(np.round((d["z"].to_numpy(float) - pm.GZ[0]) / 0.15), 0, NZ - 1).astype(int)
        # By the count, all twelve: a full count is thrown over the plate, where
        # 0-2 is not, and putting them together walks a quarter too many.
        where = np.bincount(np.ravel_multi_index((t, s, c, ix, iz), (K, 2, 12, NX, NZ)), w,
                            24 * K * NX * NZ).reshape(K, 2, 12, NX, NZ)
        ever = smooth(where.sum(2, keepdims=True)) + 0.05
        where = smooth(where) + 200 * ever / ever.sum((3, 4), keepdims=True)
        # Smoothed only to compare one count with another; his own pitches are
        # left where they went, since blurring them throws more of them wide.
        self.where = where / where.sum((3, 4), keepdims=True)
        self.ever = (ever / ever.sum((3, 4), keepdims=True))[:, :, 0]
        order = np.argsort(i, kind="stable")
        self.rows = np.split(np.column_stack([t, side, c, ix, iz])[order], np.cumsum(np.bincount(i))[:-1])
        self.w = np.split(w[order], np.cumsum(np.bincount(i))[:-1])

    def usual(self, pitcher, bats, same, types=None):
        """(types he throws, share by count, where by count)."""
        i = int(np.searchsorted(self.ids, pitcher))
        side = int(bats == "R")
        mine = self.mix[i, side]
        both = self.mix[i].sum((0, 1))
        his = mine.sum(0) + 20 * both / both.sum()
        his = his / his.sum()
        types = np.flatnonzero(his >= 0.03) if types is None else types
        prior = his * self.tilt[same]
        prior /= prior.sum(1, keepdims=True)
        share = (mine + self.near_mix * prior)[:, types]
        share /= share.sum(1, keepdims=True)
        rows, w = self.rows[i], self.w[i]
        spots = []
        for t in types:
            m = (rows[:, 0] == t) & (rows[:, 1] == side)
            h = np.bincount(np.ravel_multi_index((rows[m, 2], rows[m, 3], rows[m, 4]), (12, NX, NZ)), w[m],
                            12 * NX * NZ).reshape(12, NX, NZ)
            # His other counts tell more about him than the league does.
            whole = h.sum(0) + 40 * self.ever[t, same]
            near = whole / whole.sum() * self.where[t, same] / self.ever[t, same]
            near /= near.sum((1, 2), keepdims=True)
            h = h + self.near_spot * near
            spots.append(h / h.sum((1, 2), keepdims=True))
        return types, share, np.array(spots)

    def miss(self, spots, types):
        """How far he misses, across and up (grid squares), for each type.

        Nobody records where a pitch was meant to go, so all the spread of a type
        in one count to one side is taken as missing: about a foot on average.
        That is the most it could be, and it matters: at 70% of it a plan would
        promise a walk 1% of the time instead of 8%. But it is what the pitches
        look like. In 490 of 500 such groups one cloud fits better than several."""
        px, pz = spots.sum(3), spots.sum(2)                       # [type, count, square]
        out = []
        for p in (px, pz):
            at = np.arange(p.shape[2])
            mean = (p * at).sum(2, keepdims=True)
            out.append(np.sqrt((p * (at - mean) ** 2).sum(2)).mean(1))
        return out


def effect_grid(e, who, types, bats, throws):
    """One man's effect as [type, x, z]."""
    i = np.searchsorted(e.ids, who)
    if i == len(e.ids) or e.ids[i] != who:
        return 0.0
    row = e.table[i]
    out = np.zeros((len(types), NX, NZ))
    for j, t in enumerate(types):
        g = pm.GROUP_OF[t]
        out[j] = {"all": lambda: row[0], "zone": lambda: row[IN_ZONE], "spot": lambda: row[SPOT],
                  "group": lambda: row[g], "type": lambda: row[t], "group.zone": lambda: row[g * 2 + IN_ZONE],
                  "type.zone": lambda: row[t * 2 + IN_ZONE],
                  "throws": lambda: row[int(throws == "R")], "switch": lambda: row[int(throws == "R")],
                  "bats": lambda: row[int(bats == "R")],
                  "type.throws": lambda: row[t * 2 + int(throws == "R")]}[e.split]()
    return out


class Matchup:
    """odds[what][before kind, type, balls, strikes, x, z] for two men."""

    def __init__(self, pieces, pitchers, pitcher, batter, bats, throws):
        same = int(bats == throws)
        self.types, self.share, self.spots = pitchers.usual(pitcher, bats, same)
        T = self.types
        lo = {}
        for stage in pm.STAGES:
            table = pieces[stage]["league"]
            axes = pm.AXES[stage]
            pick = {"type": T, "group": pm.GROUP_OF[T], "balls": np.arange(4), "strikes": np.arange(3)}
            if "same" in axes:
                table = np.take(table, same, axis=axes.index("same"))
                axes = [a for a in axes if a != "same"]
            for n, a in enumerate(axes):
                table = np.take(table, pick[a], axis=n)
            shape = [len(T) if set(axes) & {"type", "group"} else 1, 4 if "balls" in axes else 1,
                     3 if "strikes" in axes else 1, NX, NZ]
            lo[stage] = table.reshape(shape).astype(float)
            for e in pieces[stage]["men"]:
                g = effect_grid(e, batter if e.who == "batter" else pitcher, T, bats, throws)
                if not np.isscalar(g):
                    lo[stage] = lo[stage] + g[:, None, None]
            if "before" in pieces[stage]:
                by = pieces[stage]["before"][:, pm.GROUP_OF[T]]
                lo[stage] = lo[stage][None] + by[:, :, None, None, None, None]
        p = {s: pm.sigmoid(v) for s, v in lo.items()}
        swing, whiff = p["swing"], p["whiff"]
        take, touch = 1 - swing, swing * (1 - whiff)
        fair = touch * p["fair"]
        hit = fair * (1 - p["hr"]) * p["hit"]
        full = (5, len(T), 4, 3, NX, NZ)
        self.odds = {k: np.broadcast_to(v, full) for k, v in {
            "hbp": take * p["hbp"], "called": take * (1 - p["hbp"]) * p["called"],
            "ball": take * (1 - p["hbp"]) * (1 - p["called"]), "whiff": swing * whiff,
            "foul": touch * (1 - p["fair"]), "HR": fair * p["hr"], "XB": hit * p["extra"],
            "1B": hit * (1 - p["extra"]), "out": fair * (1 - p["hr"]) * (1 - p["hit"])}.items()}
        self.pitchers = pitchers
        spots = self.spots.reshape(len(T), 4, 3, NX, NZ)
        self.thrown = {k: np.einsum("ktbsxz,tbsxz->ktbs", v, spots) for k, v in self.odds.items()}

    def kinds(self):
        """before[last pitch or none, this pitch] -> which 'pitch before' it is."""
        last = np.concatenate([[-1], self.types])
        return np.array([[int(pm.before_kind(a, t)) for t in self.types] for a in last])

    def play(self, share, odds) -> dict:
        """The ends of the at-bat, for a mix share[last, count, type] and the odds
        of each pitch odds[what][last, type, balls, strikes]."""
        n = len(self.types)
        ends = dict.fromkeys(ENDS, 0.0)
        ends["pitches"] = 0.0
        at = np.zeros((n + 1, 4, 3))
        at[0, 0, 0] = 1
        for _ in range(25):
            use = at[:, None] * share.reshape(n + 1, 4, 3, n).transpose(0, 3, 1, 2)
            ends["pitches"] += use.sum()
            go = {k: (use * v).sum(0) for k, v in odds.items()}     # [type, balls, strikes]
            nxt = np.zeros_like(at)
            strike = go["called"] + go["whiff"]
            nxt[1:, :, 1:] += strike[:, :, :2]
            ends["K"] += strike[:, :, 2].sum()
            nxt[1:, 1:, :] += go["ball"][:, :3, :]
            ends["BB"] += go["ball"][:, 3, :].sum()
            nxt[1:, :, 1:] += go["foul"][:, :, :2]
            nxt[1:, :, 2] += go["foul"][:, :, 2]
            ends["HBP"] += go["hbp"].sum()
            for k in ("out", "1B", "XB", "HR"):
                ends[k] += go[k].sum()
            at = nxt
        ends["runs"] = sum(WORTH[k] * ends[k] for k in ENDS)
        return ends

    def usual(self) -> dict:
        kinds, n = self.kinds(), len(self.types)
        odds = {k: v[kinds, np.arange(n)] for k, v in self.thrown.items()}
        return self.play(np.broadcast_to(self.share, (n + 1, 12, n)), odds)

    def aimed(self) -> dict:
        """The odds of each thing by where the pitch is aimed, his misses in it."""
        across, up = self.pitchers.miss(self.spots, self.types)

        def spread(size, by):
            at = np.arange(size)
            k = np.exp(-((at[None, :] - at[:, None]) ** 2) / (2 * by[:, None, None] ** 2))
            return k / k.sum(2, keepdims=True)

        kx, kz = spread(NX, across), spread(NZ, up)
        return {k: np.einsum("ktbsxz,tax,tcz->ktbsac", v, kx, kz, optimize=True) for k, v in self.odds.items()}

    def plan(self, price=None):
        """The at-bat that costs the fewest runs.

        Returns the suggestion in every state (what came last, count): the
        pitch, the target, its odds, and the mix it was picked from. `value` is
        what the rest of the at-bat is worth from there."""
        price = PRICE if price is None else price
        n, kinds = len(self.types), self.kinds()
        odds = self.aimed()
        sure = sum(WORTH[k] * odds[o] for o, k in
                   (("hbp", "HBP"), ("HR", "HR"), ("XB", "XB"), ("1B", "1B"), ("out", "out")))
        # How usual each choice is: his share of the pitch times where he throws it.
        usual = self.share.reshape(4, 3, n).transpose(2, 0, 1)[:, :, :, None, None] * self.spots.reshape(n, 4, 3, NX, NZ)
        usual = np.maximum(usual, 1e-9)
        value = np.zeros((n + 1, 4, 3))
        strike, ball, foul = odds["called"] + odds["whiff"], odds["ball"], odds["foul"]
        t = np.arange(n)
        for _ in range(12):
            nxt = value[1:]                                       # after this type
            on_strike = np.concatenate([nxt[:, :, 1:], np.full((n, 4, 1), WORTH["K"])], axis=2)
            on_ball = np.concatenate([nxt[:, 1:, :], np.full((n, 1, 3), WORTH["BB"])], axis=1)
            on_foul = np.concatenate([nxt[:, :, 1:], nxt[:, :, 2:]], axis=2)
            cost = (sure + strike * on_strike[None, :, :, :, None, None] + ball * on_ball[None, :, :, :, None, None]
                    + foul * on_foul[None, :, :, :, None, None])  # [kind, type, b, s, ax, az]
            like = np.log(usual)[None] - cost / price
            each = np.stack([like[kinds[last], t] for last in range(n + 1)])    # [last, type, b, s, ax, az]
            peak = each.max((1, 4, 5), keepdims=True)
            new = -price * (peak[:, 0, :, :, 0, 0] + np.log(np.exp(each - peak).sum((1, 4, 5))))
            done = np.abs(new - value).max() < 1e-6
            value = new
            if done:
                break
        weight = np.exp(each - peak)
        weight /= weight.sum((1, 4, 5), keepdims=True)
        mix = weight.sum((4, 5))                                                    # [last, type, b, s]
        flat = weight.reshape(*mix.shape, -1).argmax(-1)
        aim = np.stack(np.unravel_index(flat, (NX, NZ)), -1)                        # best target for each type
        return {"value": value, "mix": mix, "aim": aim, "odds": odds, "weight": weight}

    def suggest(self, plan, last, balls, strikes, used):
        """(which of his pitches, where to aim it), given what was thrown last
        (0 for nothing, else 1 + its place in `types`) and how many of each so far."""
        used = np.asarray(used)
        share = self.share.mean(0)
        worn = np.log((1 + used) / (1 + used.sum() * share))
        j = int((np.log(np.maximum(plan["mix"][last, :, balls, strikes], 1e-12)) - np.maximum(worn, 0)).argmax())
        return j, tuple(int(a) for a in plan["aim"][last, j, balls, strikes])

    def follow(self, plan, start=None) -> dict:
        """The ends if the suggestion is thrown every time, from the first pitch or
        from `start`: (last, balls, strikes, how many of each so far)."""
        n, kinds = len(self.types), self.kinds()
        ends = dict.fromkeys([*ENDS, "pitches"], 0.0)
        at = {start or (0, 0, 0, (0,) * n): 1.0}
        for _ in range(12):
            nxt = {}
            for (last, b, s, used), p in at.items():
                j, (ax, az) = self.suggest(plan, last, b, s, used)
                o = {k: float(v[kinds[last, j], j, b, s, ax, az]) * p for k, v in plan["odds"].items()}
                then = used[:j] + (used[j] + 1,) + used[j + 1:]
                ends["pitches"] += p
                for k in ("HR", "XB", "1B", "out"):
                    ends[k] += o[k]
                ends["HBP"] += o["hbp"]
                strike = o["called"] + o["whiff"]
                for q, b2, s2, end in ((strike, b, s + 1, "K"), (o["ball"], b + 1, s, "BB"), (o["foul"], b, min(s + 1, 2), None)):
                    if b2 > 3 or s2 > 2:
                        ends[end] += q
                    elif q > 1e-7:
                        key = (j + 1, b2, s2, then)
                        nxt[key] = nxt.get(key, 0.0) + q
            at = nxt
        # The few still going are shared out like the rest.
        done = sum(ends[k] for k in ENDS)
        for k in ENDS:
            ends[k] /= done
        ends["runs"] = sum(WORTH[k] * ends[k] for k in ENDS)
        return ends
