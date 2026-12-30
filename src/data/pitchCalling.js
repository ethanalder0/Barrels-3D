/* ---------------------------------------------------------------------------
   Calling pitches: an at-bat between two men, worked out in the browser. No
   React.

   This is ml/pitch_plan.py over again, which says why each step is what it is,
   and pitchCalling.selftest.js holds the two to the same answers. The page needs
   it here because the odds move as the target is dragged.

     prepareLeague   the league's tables, once (public/data/pitch_league.json)
     createMatchup   two men: the odds of every pitch he throws in every count
       .suggest      what to throw next, and where
       .oddsOf       what one pitch does, wherever it is aimed
       .ends         how the at-bat ends from here if the plan is followed
       .rest         the same, for one choice of the next pitch
       .deal         throw it: one result, drawn from those odds
       .tendency     what he would throw on his own, and where

   A TARGET is { x, z }: feet from the middle of the plate, plus away from the
   hitter, and height in his zone, 0 at the bottom and 1 at the top. A STATE is
   { last, balls, strikes, used }: the pitch before (0 for none, else one more
   than its place in `types`) and how many of each so far.
--------------------------------------------------------------------------- */

const SPLITS = {
  all: () => 0, zone: (g, zone) => zone, spot: (g, zone, spot) => spot, group: (g) => g.group,
  throws: (g) => g.throws, switch: (g) => g.throws, bats: (g) => g.bats, 'type.throws': (g) => g.type * 2 + g.throws, // the other man's side
  type: (g) => g.type, 'group.zone': (g, zone) => g.group * 2 + zone, 'type.zone': (g, zone) => g.type * 2 + zone,
};
const GROUP = { FF: 0, SI: 0, FC: 0, SL: 1, ST: 1, SV: 1, CU: 1, CH: 2, FS: 2, KN: 2 };
const COUNTS = 12;
const KINDS = 5; // no pitch before, the same one, or a fastball, breaking ball or offspeed
const NEAR = 1e-7; // a branch rarer than this is dropped
const PITCHES = 12; // how far ahead an at-bat is followed

/** What can happen to a pitch, in the order the odds come in. */
export const RESULTS = ['ball', 'called', 'whiff', 'foul', 'hbp', 'out', '1B', 'XB', 'HR'];
const [BALL, CALLED, WHIFF, FOUL, HBP, OUT, SINGLE, EXTRA, HOMER] = RESULTS.keys();
export const ENDS = ['K', 'BB', 'HBP', 'out', '1B', 'XB', 'HR'];

export const PITCH_NAMES = {
  FF: 'Fastball', SI: 'Sinker', FC: 'Cutter', SL: 'Slider', ST: 'Sweeper', SV: 'Slurve', CU: 'Curveball', CH: 'Changeup', FS: 'Splitter', KN: 'Knuckleball',
};
export const FIRST_PITCH = (types) => ({ last: 0, balls: 0, strikes: 0, used: types.map(() => 0) });

const sigmoid = (v) => 1 / (1 + Math.exp(-v));

/** A table written as steps, each from the one before. */
function unstep({ scale, steps }, then = (v) => v) {
  const out = new Float64Array(steps.length);
  let sum = 0;
  for (let i = 0; i < steps.length; i += 1) {
    sum += steps[i];
    out[i] = then(sum / scale);
  }
  return out;
}

export function prepareLeague(raw) {
  const [nx, nz] = [raw.x.length, raw.z.length];
  const zone = [], spot = [];
  raw.x.forEach((x) => raw.z.forEach((z) => {
    zone.push(Math.abs(x) < 0.83 && z >= 0 && z <= 1 ? 1 : 0);
    spot.push((z > 0.5 ? 2 : 0) + (x > 0 ? 1 : 0));
  }));
  return {
    ...raw, nx, nz, squares: nx * nz, zone, spot,
    tables: Object.fromEntries(Object.entries(raw.tables).map(([k, t]) => [k, { axes: t.axes, at: unstep(t) }])),
    ever: unstep(raw.ever, Math.exp),
    where: unstep(raw.where, Math.exp),
  };
}

/* --- what he usually does --------------------------------------------------- */

const sum = (list) => list.reduce((a, b) => a + b, 0);

/** Which pitches he throws to this side, how often in each count, and where. */
function usualOf(league, pitcher, right, same) {
  const { types: all, squares, tilt } = league;
  const kinds = all.length;
  const mine = Array.from({ length: COUNTS }, () => new Array(kinds).fill(0));
  const both = new Array(kinds).fill(0);
  const thrown = all.map(() => null);
  let cell = 0;
  pitcher.gaps.forEach((gap, i) => {
    cell += gap;
    const n = pitcher.n[i] / 4;
    const square = cell % squares;
    const count = Math.floor(cell / squares) % COUNTS;
    const side = Math.floor(cell / (squares * COUNTS)) % 2;
    const type = Math.floor(cell / (squares * COUNTS * 2));
    both[type] += n;
    if (side !== right) return;
    mine[count][type] += n;
    thrown[type] ??= new Float64Array(COUNTS * squares);
    thrown[type][count * squares + square] = n;
  });

  const bothSum = sum(both);
  let his = both.map((n, t) => sum(mine.map((m) => m[t])) + (20 * n) / bothSum);
  const hisSum = sum(his);
  his = his.map((n) => n / hisSum);
  const picks = all.map((_, t) => t).filter((t) => his[t] >= 0.03);

  const share = mine.map((row, c) => {
    const prior = his.map((h, t) => h * tilt[same][c][t]);
    const priorSum = sum(prior);
    const got = picks.map((t) => row[t] + (league.nearMix * prior[t]) / priorSum);
    const gotSum = sum(got);
    return got.map((v) => v / gotSum);
  });

  const spots = picks.map((t) => {
    const h = thrown[t] ?? new Float64Array(COUNTS * squares);
    const ever = (t * 2 + same) * squares;
    const where = ever * COUNTS;
    const whole = new Float64Array(squares);
    for (let i = 0; i < h.length; i += 1) whole[i % squares] += h[i];
    for (let g = 0; g < squares; g += 1) whole[g] += 40 * league.ever[ever + g];
    const out = new Float64Array(COUNTS * squares);
    for (let c = 0; c < COUNTS; c += 1) {
      let total = 0;
      let all12 = 0;
      for (let g = 0; g < squares; g += 1) total += whole[g] * league.where[where + c * squares + g];
      for (let g = 0; g < squares; g += 1) {
        const i = c * squares + g;
        out[i] = h[i] + (league.nearSpot * whole[g] * league.where[where + i]) / total;
        all12 += out[i];
      }
      for (let g = 0; g < squares; g += 1) out[c * squares + g] /= all12;
    }
    return out;
  });
  return { picks, share, spots };
}

/** How far each pitch strays, across and up, in squares of the grid. */
function missOf({ nx, nz }, spots) {
  const spread = (at, size) => {
    let mean = 0;
    let square = 0;
    for (let i = 0; i < size; i += 1) {
      mean += at[i] * i;
      square += at[i] * i * i;
    }
    return Math.sqrt(square - mean * mean);
  };
  return spots.map((spot) => {
    let across = 0;
    let up = 0;
    for (let c = 0; c < COUNTS; c += 1) {
      const px = new Float64Array(nx);
      const pz = new Float64Array(nz);
      for (let x = 0; x < nx; x += 1) for (let z = 0; z < nz; z += 1) {
        const p = spot[(c * nx + x) * nz + z];
        px[x] += p;
        pz[z] += p;
      }
      across += spread(px, nx) / COUNTS;
      up += spread(pz, nz) / COUNTS;
    }
    return [across, up];
  });
}

/* --- the odds ----------------------------------------------------------------- */

/** A man's own part of one question, for one pitch: log odds in every square. */
function effectOf(league, effects, stage, type, sides, into) {
  const g = { type, group: GROUP[league.types[type]], ...sides };
  Object.entries(effects[stage] ?? {}).forEach(([split, row]) => {
    for (let i = 0; i < into.length; i += 1) into[i] += row[SPLITS[split](g, league.zone[i], league.spot[i])];
  });
}

/** One question's odds for one pitch: [strikes or count, square], before what the last pitch adds. */
function stageOf(league, stage, type, same, men, sides) {
  const { axes, at } = league.tables[stage];
  const { squares } = league;
  const own = new Float64Array(squares);
  men.forEach((man) => effectOf(league, man.effects, stage, type, sides, own));
  const place = { type, group: GROUP[league.types[type]], same };
  const size = { type: league.types.length, group: 3, same: 2, balls: 4, strikes: 3 };
  const out = new Float64Array(COUNTS * squares);
  for (let c = 0; c < COUNTS; c += 1) {
    const now = { ...place, balls: Math.floor(c / 3), strikes: c % 3 };
    const from = axes.reduce((i, a) => i * size[a] + now[a], 0) * squares;
    for (let g = 0; g < squares; g += 1) out[c * squares + g] = at[from + g] + own[g];
  }
  return out;
}

/**
 * `game`, for the daily at-bat alone, makes the two men what a game wants of them
 * (gameOf in data/daily.js): `miss(code)` is how far that pitch strays, [across, up],
 * in feet and in the height of the zone, and `lift(code, x, z)` is log odds to add
 * to the questions about a swing at a pitch that crosses there, { whiff, fair, ... }.
 */
export function createMatchup(league, pitcher, batter, game = null) {
  const { squares, nx, nz, worth, price } = league;
  const bats = batter.bats[pitcher.throws] ?? Object.values(batter.bats)[0];
  const same = bats === pitcher.throws ? 1 : 0;
  const { picks, share, spots } = usualOf(league, pitcher, bats === 'R' ? 1 : 0, same);
  const types = picks.map((t) => league.types[t]);
  const n = types.length;
  const miss = game
    ? types.map(game.miss).map(([x, z]) => [x / (league.x[1] - league.x[0]), z / (league.z[1] - league.z[0])])
    : missOf(league, spots);
  const men = [batter, pitcher];
  const sides = { throws: pitcher.throws === 'R' ? 1 : 0, bats: bats === 'R' ? 1 : 0 };
  const average = types.map((_, t) => sum(share.map((row) => row[t])) / COUNTS);

  const stages = picks.map((t) => Object.fromEntries(Object.keys(league.tables).map((s) => [s, stageOf(league, s, t, same, men, sides)])));
  if (game) {
    types.forEach((code, t) => {
      for (let g = 0; g < squares; g += 1) {
        const lift = Object.entries(game.lift(code, league.x[Math.floor(g / nz)], league.z[g % nz]));
        for (let c = 0; c < COUNTS; c += 1) lift.forEach(([stage, by]) => { stages[t][stage][c * squares + g] += by; });
      }
    });
  }
  const groups = types.map((t) => GROUP[t]);
  // before[last][type]: which "pitch before" this is. `last` is 0 for none.
  const before = Array.from({ length: n + 1 }, (_, last) => types.map((_t, t) => (last === 0 ? 0 : last - 1 === t ? 1 : 2 + groups[last - 1])));
  const reached = types.map((_, t) => [...new Set(before.map((row) => row[t]))]);

  /** The nine odds of a pitch that crosses in square `g`, times `weight`, added into `into`. */
  function add(into, kind, t, c, g, weight) {
    const i = c * squares + g;
    const s = stages[t];
    const swing = sigmoid(s.swing[i] + league.before.swing[kind][groups[t]]);
    const whiff = sigmoid(s.whiff[i] + league.before.whiff[kind][groups[t]]);
    const hit = sigmoid(s.hbp[i]);
    const called = sigmoid(s.called[i]);
    const take = (1 - swing) * weight;
    const touch = swing * (1 - whiff) * weight;
    const fairOdds = sigmoid(s.fair[i]);
    const homer = sigmoid(s.hr[i]);
    const fell = sigmoid(s.hit[i]);
    const extra = sigmoid(s.extra[i]);
    const fair = touch * fairOdds;
    into[HBP] += take * hit;
    into[CALLED] += take * (1 - hit) * called;
    into[BALL] += take * (1 - hit) * (1 - called);
    into[WHIFF] += swing * whiff * weight;
    into[FOUL] += touch * (1 - fairOdds);
    into[HOMER] += fair * homer;
    into[EXTRA] += fair * (1 - homer) * fell * extra;
    into[SINGLE] += fair * (1 - homer) * fell * (1 - extra);
    into[OUT] += fair * (1 - homer) * (1 - fell);
  }

  /* --- aiming --- */

  const toSquare = ({ x, z }) => [(x - league.x[0]) / (league.x[1] - league.x[0]), (z - league.z[0]) / (league.z[1] - league.z[0])];
  const toTarget = ([ax, az]) => ({ x: league.x[ax], z: league.z[az] });

  /** Where a pitch aimed at `at` lands, along one side of the grid. */
  function scatter(at, by, size) {
    const out = new Float64Array(size);
    let total = 0;
    for (let i = 0; i < size; i += 1) {
      out[i] = Math.exp(-((i - at) ** 2) / (2 * by * by));
      total += out[i];
    }
    return out.map((v) => v / total);
  }

  /** `tell(out, z)`, if given, sees the odds so far after each square, with its row. */
  function oddsAt(kind, t, c, at, tell = null) {
    const kx = scatter(at[0], miss[t][0], nx);
    const kz = scatter(at[1], miss[t][1], nz);
    const out = new Float64Array(RESULTS.length);
    for (let x = 0; x < nx; x += 1) for (let z = 0; z < nz; z += 1) {
      const w = kx[x] * kz[z];
      if (w > 1e-9) add(out, kind, t, c, x * nz + z, w);
      tell?.(out, z);
    }
    return out;
  }

  const kept = new Map();
  function keptOdds(kind, t, c, aim) {
    const key = ((((kind * n + t) * COUNTS + c) * nx + aim[0]) * nz) + aim[1];
    if (!kept.has(key)) kept.set(key, oddsAt(kind, t, c, aim));
    return kept.get(key);
  }

  /* --- the plan: the best answer in every count, last count first --- */

  const sure = [], strike = [], ball = [], foul = [];
  const kernels = miss.map(([across, up]) => [
    Array.from({ length: nx }, (_, i) => scatter(i, across, nx)), Array.from({ length: nz }, (_, i) => scatter(i, up, nz)),
  ]);
  /** Every square's value, as it is for a pitch aimed there. */
  function aimed(v, from, t, into) {
    const [kx, kz] = kernels[t];
    const half = new Float64Array(squares);
    for (let x = 0; x < nx; x += 1) for (let a = 0; a < nz; a += 1) {
      let s = 0;
      for (let z = 0; z < nz; z += 1) s += v[from + x * nz + z] * kz[a][z];
      half[x * nz + a] = s;
    }
    for (let a = 0; a < nx; a += 1) for (let x = 0; x < nx; x += 1) {
      const k = kx[a][x];
      if (k > 1e-12) for (let z = 0; z < nz; z += 1) into[from + a * nz + z] += k * half[x * nz + z];
    }
  }
  types.forEach((_, t) => reached[t].forEach((kind) => {
    const raw = [0, 1, 2, 3].map(() => new Float64Array(COUNTS * squares));
    const done = [0, 1, 2, 3].map(() => new Float64Array(COUNTS * squares));
    const o = new Float64Array(RESULTS.length);
    for (let c = 0; c < COUNTS; c += 1) {
      if ((kind === 0) !== (c === 0)) continue; // nothing came before the first pitch alone
      for (let g = 0; g < squares; g += 1) {
        o.fill(0);
        add(o, kind, t, c, g, 1);
        const i = c * squares + g;
        raw[0][i] = o[HBP] * worth.HBP + o[HOMER] * worth.HR + o[EXTRA] * worth.XB + o[SINGLE] * worth['1B'] + o[OUT] * worth.out;
        raw[1][i] = o[CALLED] + o[WHIFF];
        raw[2][i] = o[BALL];
        raw[3][i] = o[FOUL];
      }
      raw.forEach((v, k) => aimed(v, c * squares, t, done[k]));
    }
    [sure, strike, ball, foul].forEach((into, k) => { into[t * KINDS + kind] = done[k]; });
  }));

  const value = Array.from({ length: n + 1 }, () => new Float64Array(COUNTS));
  const mix = value.map(() => Array.from({ length: COUNTS }, () => new Float64Array(n)));
  const aim = value.map(() => Array.from({ length: COUNTS }, () => types.map(() => 0)));
  const habit = spots.map((spot, t) => spot.map((p, i) => Math.log(Math.max(p * share[Math.floor(i / squares)][t], 1e-9))));

  const like = new Float64Array(n * squares);
  function settle(last, b, s) {
    const c = b * 3 + s;
    let peak = -Infinity;
    for (let t = 0; t < n; t += 1) {
      const k = t * KINDS + before[last][t];
      const onStrike = s === 2 ? worth.K : value[t + 1][c + 1];
      const onBall = b === 3 ? worth.BB : value[t + 1][c + 3];
      const onFoul = value[t + 1][s === 2 ? c : c + 1];
      for (let g = 0; g < squares; g += 1) {
        const i = c * squares + g;
        const cost = sure[k][i] + strike[k][i] * onStrike + ball[k][i] * onBall + foul[k][i] * onFoul;
        const v = habit[t][i] - cost / price;
        like[t * squares + g] = v;
        if (v > peak) peak = v;
      }
    }
    let total = 0;
    for (let t = 0; t < n; t += 1) {
      let mine = 0;
      let best = 0;
      for (let g = 0; g < squares; g += 1) {
        const v = like[t * squares + g];
        mine += Math.exp(v - peak);
        if (v > like[t * squares + best]) best = g;
      }
      mix[last][c][t] = mine;
      aim[last][c][t] = best;
      total += mine;
    }
    for (let t = 0; t < n; t += 1) mix[last][c][t] /= total;
    return -price * (peak + Math.log(total));
  }
  for (let b = 3; b >= 0; b -= 1) for (let s = 2; s >= 0; s -= 1) {
    const c = b * 3 + s;
    // With two strikes a foul comes back to the same count, so go round until it holds.
    for (let round = 0; round < (s === 2 ? 60 : 1); round += 1) {
      let moved = 0;
      const next = value.map((_, last) => ((last === 0) === (c === 0) ? settle(last, b, s) : 0));
      next.forEach((v, last) => {
        moved = Math.max(moved, Math.abs(v - value[last][c]));
        value[last][c] = v;
      });
      if (moved < 1e-7) break;
    }
  }

  /* --- using it --- */

  /** What to throw next: { type (its place in `types`), target }. */
  function suggest({ last, balls, strikes, used }) {
    const c = balls * 3 + strikes;
    const total = sum(used);
    let best = 0;
    let high = -Infinity;
    for (let t = 0; t < n; t += 1) {
      const worn = Math.log((1 + used[t]) / (1 + total * average[t]));
      const v = Math.log(Math.max(mix[last][c][t], 1e-12)) - Math.max(worn, 0);
      if (v > high) [best, high] = [t, v];
    }
    return { type: best, target: targetFor({ last, balls, strikes }, best) };
  }

  /** The best place to aim one of his pitches here. */
  function targetFor({ last, balls, strikes }, type) {
    const g = aim[last][balls * 3 + strikes][type];
    return toTarget([Math.floor(g / nz), g % nz]);
  }

  function oddsOf({ last, balls, strikes }, { type, target }) {
    const at = toSquare(target);
    const kind = before[last][type];
    const c = balls * 3 + strikes;
    const near = at.map(Math.round);
    return at.every((v, i) => Math.abs(v - near[i]) < 1e-6) ? keptOdds(kind, type, c, near) : oddsAt(kind, type, c, at);
  }

  /**
   * One pitch's odds, and how many of its outs in play are on the ground: `share`
   * is that by the square's height, for this pitch. For the daily at-bat, where a
   * ground ball can be two outs (data/daily.js).
   */
  function groundedOdds({ last, balls, strikes }, { type, target }, share) {
    let ground = 0;
    let had = 0;
    const odds = oddsAt(before[last][type], type, balls * 3 + strikes, toSquare(target), (out, z) => {
      ground += (out[OUT] - had) * share[z];
      had = out[OUT];
    });
    return { odds, ground };
  }

  /** What follows a pitch that settles nothing. */
  function after({ balls, strikes, used }, type, what) {
    return {
      last: type + 1, used: used.map((v, t) => v + (t === type ? 1 : 0)),
      balls: balls + (what === 'ball' ? 1 : 0), strikes: what === 'ball' ? strikes : Math.min(2, strikes + 1),
    };
  }

  const nobody = () => Object.fromEntries(ENDS.map((k) => [k, 0]));
  const tidy = (ends) => {
    const total = sum(ENDS.map((k) => ends[k]));
    const out = Object.fromEntries(ENDS.map((k) => [k, ends[k] / total]));
    return { ...out, runs: sum(ENDS.map((k) => worth[k] * out[k])) };
  };

  /** One pitch's odds put on the board: what ends it, and what goes on. */
  function split(state, choice, p, ends, on) {
    const o = oddsOf(state, choice);
    ends.HR += p * o[HOMER];
    ends.XB += p * o[EXTRA];
    ends['1B'] += p * o[SINGLE];
    ends.out += p * o[OUT];
    ends.HBP += p * o[HBP];
    const down = p * (o[CALLED] + o[WHIFF]);
    if (state.strikes === 2) ends.K += down;
    else on(down, after(state, choice.type, 'strike'));
    if (state.balls === 3) ends.BB += p * o[BALL];
    else on(p * o[BALL], after(state, choice.type, 'ball'));
    on(p * o[FOUL], after(state, choice.type, 'foul'));
  }

  /**
   * How the at-bat ends from `state`: { K, BB, HBP, out, 1B, XB, HR, runs }.
   * `calls` are the counts somebody has planned for himself, { '1-2': choice }.
   */
  function ends(state, calls = {}) {
    const got = nobody();
    let at = [[1, state]];
    for (let i = 0; i < PITCHES && at.length; i += 1) {
      const next = new Map();
      at.forEach(([p, from]) => split(from, calls[countOf(from)] ?? suggest(from), p, got, (q, to) => {
        if (q <= NEAR) return;
        const key = `${to.last}|${to.balls}|${to.strikes}|${to.used}`;
        const there = next.get(key);
        if (there) there[0] += q;
        else next.set(key, [q, to]);
      }));
      at = [...next.values()];
    }
    return tidy(got);
  }

  /** The same with `choice` thrown now. What can follow is worked out once and kept. */
  const later = new Map();
  let laterFor = null;
  function rest(state, choice, calls = {}) {
    const mine = JSON.stringify(calls);
    if (laterFor !== mine) {
      later.clear();
      laterFor = mine;
    }
    const got = nobody();
    split(state, choice, 1, got, (q, to) => {
      const key = `${to.last}|${to.balls}|${to.strikes}|${to.used}`;
      if (!later.has(key)) later.set(key, ends(to, calls));
      const then = later.get(key);
      ENDS.forEach((k) => { got[k] += q * then[k]; });
    });
    return tidy(got);
  }

  /** How it goes when he pitches the way he always has. */
  function usual() {
    const got = nobody();
    const thrown = new Map();
    const oddsFor = (kind, t, c) => {
      const key = `${kind}|${t}|${c}`;
      if (!thrown.has(key)) {
        const o = new Float64Array(RESULTS.length);
        for (let g = 0; g < squares; g += 1) {
          const w = spots[t][c * squares + g];
          if (w > 1e-9) add(o, kind, t, c, g, w);
        }
        thrown.set(key, o);
      }
      return thrown.get(key);
    };
    let at = [{ p: 1, last: 0, c: 0 }];
    for (let i = 0; i < 25; i += 1) {
      const next = Array.from({ length: (n + 1) * COUNTS }, () => 0);
      at.forEach(({ p, last, c }) => types.forEach((_, t) => {
        const q = p * share[c][t];
        const o = oddsFor(before[last][t], t, c);
        const [b, s] = [Math.floor(c / 3), c % 3];
        got.HR += q * o[HOMER];
        got.XB += q * o[EXTRA];
        got['1B'] += q * o[SINGLE];
        got.out += q * o[OUT];
        got.HBP += q * o[HBP];
        const to = (t + 1) * COUNTS;
        if (s === 2) got.K += q * (o[CALLED] + o[WHIFF]);
        else next[to + c + 1] += q * (o[CALLED] + o[WHIFF]);
        if (b === 3) got.BB += q * o[BALL];
        else next[to + c + 3] += q * o[BALL];
        next[to + (s === 2 ? c : c + 1)] += q * o[FOUL];
      }));
      at = next.map((p, i2) => ({ p, last: Math.floor(i2 / COUNTS), c: i2 % COUNTS })).filter((v) => v.p > 0);
    }
    return tidy(got);
  }

  /**
   * Throw it. He misses the target by as much as he usually does, and then one
   * thing happens, out of everything that could have, as often as it would.
   */
  function deal(state, choice, random = Math.random) {
    const at = toSquare(choice.target);
    const draw = (weights) => {
      let left = random() * sum(weights);
      const i = weights.findIndex((w) => (left -= w) < 0);
      return i < 0 ? weights.length - 1 : i;
    };
    const x = draw(Array.from(scatter(at[0], miss[choice.type][0], nx)));
    const z = draw(Array.from(scatter(at[1], miss[choice.type][1], nz)));
    const o = new Float64Array(RESULTS.length);
    add(o, before[state.last][choice.type], choice.type, state.balls * 3 + state.strikes, x * nz + z, 1);
    const what = RESULTS[draw(Array.from(o))];
    // Anywhere in the square: the grid is no place for a pitch to line up on. But a
    // square on the zone's edge is part in and part out, so a pitch he took goes
    // where its call was likely. The odds of the call itself are not touched.
    const within = () => (random() - 0.5) * 0.98;
    let spot = [x + within(), z + within()];
    if (what === 'called' || what === 'ball') {
      const spots = [spot, ...Array.from({ length: 11 }, () => [x + within(), z + within()])];
      const strike = spots.map((s) => sigmoid(between(stages[choice.type].called, state.balls * 3 + state.strikes, s)));
      spot = spots[draw(what === 'called' ? strike : strike.map((p) => 1 - p))];
    }
    return {
      what,
      at: { x: league.x[0] + spot[0] * (league.x[1] - league.x[0]), z: league.z[0] + spot[1] * (league.z[1] - league.z[0]) },
    };
  }

  /** What he throws in this count and where, drawn from what he really has: { type, at }. */
  function tendency({ balls, strikes }, random = Math.random) {
    const c = balls * 3 + strikes;
    const draw = (weights) => {
      let left = random() * sum(weights);
      const i = weights.findIndex((w) => (left -= w) < 0);
      return i < 0 ? weights.length - 1 : i;
    };
    const type = draw(share[c]);
    const g = draw(Array.from(spots[type].subarray(c * squares, (c + 1) * squares)));
    const within = () => (random() - 0.5) * 0.98;
    const [x, z] = [Math.floor(g / nz) + within(), (g % nz) + within()];
    return { type, at: { x: league.x[0] + x * (league.x[1] - league.x[0]), z: league.z[0] + z * (league.z[1] - league.z[0]) } };
  }

  /** A question's log odds between the middles of the squares. */
  function between(table, c, [x, z]) {
    const ix = Math.min(nx - 2, Math.max(0, Math.floor(x)));
    const iz = Math.min(nz - 2, Math.max(0, Math.floor(z)));
    const [fx, fz] = [Math.min(1, Math.max(0, x - ix)), Math.min(1, Math.max(0, z - iz))];
    const v = (i, k) => table[c * squares + i * nz + k];
    return (v(ix, iz) * (1 - fx) + v(ix + 1, iz) * fx) * (1 - fz) + (v(ix, iz + 1) * (1 - fx) + v(ix + 1, iz + 1) * fx) * fz;
  }

  return {
    types, share, value, miss, bats, pitcher, batter,
    /** The ellipse half of his pitches land inside: feet across, and height in the zone. */
    ring: (type) => [1.1774 * miss[type][0] * (league.x[1] - league.x[0]), 1.1774 * miss[type][1] * (league.z[1] - league.z[0])],
    suggest, targetFor, oddsOf, groundedOdds, ends, rest, usual, after, deal, tendency,
  };
}

export const countOf = ({ balls, strikes }) => `${balls}-${strikes}`;

/* --- the at-bat, as it is thrown ----------------------------------------------- */

/** What a pitch settles: one of ENDS, or null when there is another to come. */
export function endOf({ balls, strikes }, what) {
  if (what === 'called' || what === 'whiff') return strikes === 2 ? 'K' : null;
  if (what === 'ball') return balls === 3 ? 'BB' : null;
  if (what === 'foul') return null;
  return what === 'hbp' ? 'HBP' : what;
}

/**
 * Every count from here, reached the likeliest way, for the grid: { '1-2':
 * { state, choice, ends, own } }. Counts already behind are not in it.
 */
export function planFrom(matchup, from, calls = {}) {
  const out = {};
  const seen = new Map([[countOf(from), from]]);
  for (let gone = from.balls + from.strikes; gone <= 5; gone += 1) {
    for (let balls = from.balls; balls < 4; balls += 1) {
      const strikes = gone - balls;
      const state = strikes >= from.strikes && strikes < 3 ? seen.get(countOf({ balls, strikes })) : null;
      if (!state) continue;
      const own = calls[countOf(state)];
      const choice = own ?? matchup.suggest(state);
      out[countOf(state)] = { state, choice, own: Boolean(own), ends: matchup.rest(state, choice, calls) };
      ['strike', 'ball'].forEach((what) => {
        const next = matchup.after(state, choice.type, what);
        const key = countOf(next);
        if ((what === 'ball' ? balls < 3 : strikes < 2) && !seen.has(key)) seen.set(key, next);
      });
    }
  }
  return out;
}

/** The ends as the page lists them: a hit batter goes with the walks. */
export const lines = (e) => [
  { id: 'k', name: 'Strikeout', p: e.K }, { id: 'out', name: 'Out in play', p: e.out }, { id: 'hit', name: 'Hit', p: e['1B'] + e.XB },
  { id: 'hr', name: 'Home run', p: e.HR }, { id: 'bb', name: 'Walk', p: e.BB + e.HBP },
];

/** Where a target is, in words, from the hitter's side. */
export function placeOf({ x, z }) {
  const up = z > 1 ? 'above the zone' : z >= 0.66 ? 'up' : z >= 0.34 ? 'belt high' : z >= 0 ? 'low' : 'below the zone';
  if (Math.abs(x) < 0.3) return up;
  const short = z > 0.66 ? 'up' : z < 0.34 ? 'low' : 'belt high';
  const side = x > 0 ? 'away' : 'in';
  return `${short} and ${side}${Math.abs(x) > 0.83 ? ', off the plate' : z > 1 || z < 0 ? ', out of the zone' : ''}`;
}

/* --- what a ball in play looks like ----------------------------------------------- */

const BALL_KIND = { g: 'ground_ball', l: 'line_drive', f: 'fly_ball', p: 'popup' };
const OUT_BY = { g: 'Groundout', l: 'Lineout', f: 'Flyout', p: 'Pop out' };
const HIT_BY = { HR: 'Home run', '1B': 'Single' };
const FEW = 4; // under this many of his own, the league's from his side are used

/** One of his real batted balls that ended this way. */
export function battedBall(league, matchup, what, random = Math.random) {
  const own = matchup.batter.balls[what] ?? [];
  const from = own.length >= FEW ? own : league.balls[matchup.bats][what];
  const [mph, angle, feet, x, y, kind, base] = from[Math.floor(random() * from.length)];
  return {
    result: what === 'out' ? OUT_BY[kind] : what === 'XB' ? (base === '3B' ? 'Triple' : 'Double') : HIT_BY[what],
    mph, angle, feet, kind: BALL_KIND[kind], coordinates: { x, y },
  };
}

const OUTCOME = { ball: 'ball', called: 'called', whiff: 'swinging', foul: 'foul', hbp: 'hbp' };
const ENDED = { K: 'Strikeout', BB: 'Walk', HBP: 'Hit By Pitch' };

/** Feet across the plate as the engine has it, plus toward first base, from feet away from the hitter. */
export const across = (matchup, x) => (matchup.bats === 'R' ? x : -x);
/** Feet off the ground, from height in his zone, and back. */
export const offGround = ({ batter: { zone: [low, high] } }, z) => low + z * (high - low);
export const inZone = ({ batter: { zone: [low, high] } }, y) => (y - low) / (high - low);

/** One pitch of ours as the at-bat the replay engine plays. `names` is what is the same all day: the men, their clubs and numbers, and `half` if the home club is up. */
export function replayOf(matchup, names, pitch = null) {
  const { pitcher, batter, bats } = matchup;
  const [low, high] = batter.zone;
  const [, , moveX, moveZ] = pitcher.pitches[pitch?.code] ?? [];
  const [side, height, extension] = pitcher.release;
  const ball = pitch?.ball;
  return {
    half: 'top', inningLabel: 'T1', ...names, batSide: bats, pitchHand: pitcher.throws, zone: { bottom: low, top: high },
    eventId: pitch?.id ?? names.id,
    result: ball?.result ?? ENDED[pitch?.end] ?? 'At bat',
    kind: !pitch?.end ? 'live' : pitch.end === 'out' || pitch.end === 'K' ? 'out' : 'hit',
    pitches: pitch ? [{
      number: 1, code: pitch.code, type: PITCH_NAMES[pitch.code], velo: pitch.mph, outcome: OUTCOME[pitch.what] ?? 'inplay', isInPlay: Boolean(ball),
      release: { x: side, z: height, extension }, move: moveX == null ? null : { x: moveX, z: moveZ },
      plate: { x: across(matchup, pitch.at.x), z: offGround(matchup, pitch.at.z), szTop: high, szBottom: low },
    }] : [],
    ...(ball && {
      exitVelo: ball.mph, launchAngle: ball.angle, distance: ball.feet,
      hit: { launchSpeed: ball.mph, launchAngle: ball.angle, totalDistance: ball.feet, trajectory: ball.kind, coordinates: ball.coordinates },
    }),
  };
}
