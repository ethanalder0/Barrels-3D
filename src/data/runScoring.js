/* ---------------------------------------------------------------------------
   How many runs would they score? Nine hitters in order, played out one plate
   appearance at a time. The hitters' numbers and the fitted ones come from
   server/run_scoring.py; the innings are played here, so a pick or a new order
   answers at once. Plain functions, tested by runScoring.selftest.js.

   Nothing is simulated. An inning is followed as odds over its 24 situations
   (outs * 8 + bases), so the same nine always score the same.

   What the page shows is one small object, so it fits in an address:

     team   the club it starts from, 'ALL' for the best bats of everyone, or
            null: the best team there is
     nine   'best' or 'regulars', for a club as it comes
     park   null for a neutral one, 'own' for each club's, or a club's
     field  { position: id } once he has changed somebody, or null
     order  nine positions, first to bat first, once he has moved somebody, or
            null for the best order. By position, so a new man bats where the old
            one did.
--------------------------------------------------------------------------- */

import { EVERYONE, POSITIONS as GLOVES, parkFactor } from './runPrevention.js';

export const POSITIONS = { ...GLOVES, DH: 'Designated hitter' };
export const SPOTS = Object.keys(POSITIONS);
export const INITIAL_SCORING = { team: null, nine: 'best', park: null, field: null, order: null };
const EVENTS = ['out', 'strikeout', 'walk', 'single', 'double', 'triple', 'homeRun'];
const OUTS = 2; // the first two of them
const INNINGS = 9;
const SITUATIONS = 24;
const WIDTH = SITUATIONS + 1; // and the inning over
const AT_BATS = [0, 0, 0, 1, 2, 3, 4]; // bases a hit is worth

/** The server's payload with its players findable by id, and an average hitter. */
export function prepareScoring(raw) {
  const data = { ...raw, byId: new Map(raw.hitters.map((h) => [h.id, h])), bats: new Map(), orders: new Map() };
  data.links = links(raw.moves);
  data.nobody = hitter(data, { mix: raw.league, legs: 0 });
  // Nine average hitters score what the league does, to the last cent.
  data.scale = 1;
  data.scale = raw.runsPerNine / playOut(data, Array(9).fill(null)).runs;
  return data;
}

/* --- the runs ------------------------------------------------------------- */

/** The situations each one can lead to: those from `s` are `to[start[s]]` up to `to[start[s + 1]]`. */
function links(moves) {
  const start = [0];
  const to = [];
  const index = new Map();
  for (let s = 0; s < SITUATIONS; s += 1) {
    const found = new Set(EVENTS.flatMap((event) => moves[event][s].filter((_, i) => i % 2 === 1)));
    [...found].forEach((t) => {
      index.set(s * WIDTH + t, to.length);
      to.push(t);
    });
    start.push(to.length);
  }
  return { start: Int32Array.from(start), to: Int32Array.from(to), index };
}

/** What his plate appearance does to an inning: from each situation, the odds of each link, and runs. */
function hitter({ moves, links: { to, index } }, { mix, legs }) {
  const next = new Float64Array(to.length);
  const runs = new Float64Array(SITUATIONS);
  // The shares are rounded off on the way here. Unless they are made whole again
  // a little of every inning would never end.
  const whole = mix.reduce((a, b) => a + b, 0);
  EVENTS.forEach((event, e) => {
    const share = mix[e] / whole;
    moves[event].forEach(([scored, ...odds], from) => {
      runs[from] += share * scored;
      let sum = 0;
      for (let i = 1; i < odds.length; i += 2) sum += odds[i];
      for (let i = 0; i < odds.length; i += 2) next[index.get(from * WIDTH + odds[i])] += (share * odds[i + 1]) / sum;
    });
  });
  return { next, runs, legs };
}

function batOf(data, id) {
  const man = data.byId.get(id);
  if (!man) return data.nobody;
  if (!data.bats.has(id)) data.bats.set(id, hitter(data, man));
  return data.bats.get(id);
}

/**
 * Nine innings from nine ids, first to bat first (null: an average man):
 * `{ runs, pa, legs }`, plate appearances by spot, and the runs of the total
 * that came from running the bases well.
 */
export function playOut(data, ids, least = 1e-7) {
  const bats = ids.map((id) => batOf(data, id));
  const { start, to } = data.links;
  const runs = new Float64Array(9);
  const seen = new Float64Array(81); // [first up, spot]: plate appearances
  const lead = new Float64Array(81); // [first up, spot]: odds he is first up next inning
  let now = new Float64Array(WIDTH);
  let then = new Float64Array(WIDTH);
  for (let first = 0; first < 9; first += 1) {
    now.fill(0);
    now[0] = 1;
    let left = 1; // odds the inning is still going
    for (let spot = first, n = 0; left > least && n < 200; spot = (spot + 1) % 9, n += 1) {
      const bat = bats[spot];
      seen[first * 9 + spot] += left;
      then.fill(0);
      for (let s = 0; s < SITUATIONS; s += 1) {
        const odds = now[s];
        if (odds) {
          runs[first] += odds * bat.runs[s];
          for (let k = start[s]; k < start[s + 1]; k += 1) then[to[k]] += odds * bat.next[k];
        }
      }
      const over = then[SITUATIONS];
      lead[first * 9 + ((spot + 1) % 9)] += over;
      left -= over;
      [now, then] = [then, now];
    }
  }
  let up = [1, 0, 0, 0, 0, 0, 0, 0, 0];
  let total = 0;
  const pa = Array(9).fill(0);
  for (let inning = 0; inning < INNINGS; inning += 1) {
    const after = Array(9).fill(0);
    up.forEach((odds, first) => {
      total += odds * runs[first];
      for (let spot = 0; spot < 9; spot += 1) {
        pa[spot] += odds * seen[first * 9 + spot];
        after[spot] += odds * lead[first * 9 + spot];
      }
    });
    up = after;
  }
  const legs = pa.reduce((sum, n, spot) => sum + n * bats[spot].legs, 0);
  return { runs: total * data.scale + legs, pa, legs };
}

/* --- the order ------------------------------------------------------------ */

const idsIn = (field, order) => order.map((pos) => field[pos] ?? null);

/**
 * The order these nine score most in, as positions; or, `worst`, least. From
 * the best bat down (or up) it trades spots until no trade helps. There are
 * 362,880 orders, and this finds the best or one within a hundredth of a run.
 */
export function bestOrder(data, field, worst = false) {
  const key = `${worst}${SPOTS.map((pos) => field[pos] ?? 0).join()}`;
  if (data.orders.has(key)) return data.orders.get(key);
  const sign = worst ? -1 : 1;
  const worth = (order) => sign * playOut(data, idsIn(field, order), 1e-4).runs;
  const bat = (pos) => data.byId.get(field[pos])?.wrcPlus ?? 100;
  let order = [...SPOTS].sort((a, b) => sign * (bat(b) - bat(a)));
  let most = worth(order);
  for (let better = true; better;) {
    better = false;
    for (let i = 0; i < 8; i += 1) {
      for (let j = i + 1; j < 9; j += 1) {
        const trade = [...order];
        [trade[i], trade[j]] = [order[j], order[i]];
        const got = worth(trade);
        if (got > most + 1e-5) {
          [order, most, better] = [trade, got, true];
        }
      }
    }
  }
  data.orders.set(key, order);
  return order;
}

/** The order with the man at `from` moved to `to`, the rest closing up. */
export function moved(order, from, to) {
  const next = [...order];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/* --- a lineup ------------------------------------------------------------- */

/**
 * What nine score: `total`, an `average` team there, and the difference in
 * three parts that add up to it: their `bats` in the best order, their `legs`,
 * and what this `order` gives away to the best one, with the `swing` between
 * that and the worst. `each` spot has its plate appearances, and the runs `added` over an average hitter batting there.
 */
export function scoreNine(data, field, order, factor = 1) {
  const ids = idsIn(field, order);
  const got = playOut(data, ids);
  const best = playOut(data, idsIn(field, bestOrder(data, field)));
  const worst = playOut(data, idsIn(field, bestOrder(data, field, true)));
  return {
    total: got.runs * factor,
    average: data.runsPerNine * factor,
    bats: (best.runs - best.legs - data.runsPerNine) * factor,
    legs: got.legs * factor,
    order: (got.runs - got.legs - best.runs + best.legs) * factor,
    swing: (best.runs - worst.runs) * factor,
    each: ids.map((id, i) => ({
      pos: order[i], id, pa: got.pa[i],
      added: id ? (got.runs - playOut(data, ids.map((other, k) => (k === i ? null : other))).runs) * factor : 0,
    })),
    ...slash(data, ids, got.pa),
  };
}

/** Only the total of scoreNine, for these men in `order`, or in their best one when that is null. */
export const totalNine = (data, field, order, factor = 1) => playOut(data, idsIn(field, order ?? bestOrder(data, field))).runs * factor;

/** The nine's on-base and slugging together, by how often each bats. */
export function slash(data, ids, pa) {
  let on = 0;
  let bases = 0;
  let atBats = 0;
  ids.forEach((id, i) => {
    const mix = data.byId.get(id)?.mix ?? data.league;
    mix.forEach((share, e) => {
      if (e >= OUTS) on += pa[i] * share;
      bases += pa[i] * share * AT_BATS[e];
      if (EVENTS[e] !== 'walk') atBats += pa[i] * share;
    });
  });
  return { obp: on / pa.reduce((a, b) => a + b, 0), slg: bases / atBats };
}

/** A club's nine as they come, or everyone's best. */
export function clubNine(data, team, nine) {
  const club = team === EVERYONE ? data.everyone : data.teams[team];
  return (team !== EVERYONE && nine === 'regulars' ? club.regulars : club.best) ?? {};
}

/** Every club in its best order, most runs first, on the page's settings. */
export function rankingNine(data, { nine, park }) {
  return Object.keys(data.teams)
    .map((team) => {
      const field = clubNine(data, team, nine);
      const ids = idsIn(field, bestOrder(data, field));
      const got = playOut(data, ids);
      const factor = parkFactor(data, park, team);
      const top = ids.filter(Boolean).sort((a, b) => data.byId.get(b).wrcPlus - data.byId.get(a).wrcPlus);
      return { team, top: top.slice(0, 3), total: got.runs * factor, legs: got.legs * factor, ...slash(data, ids, got.pa) };
    })
    .sort((a, b) => b.total - a.total);
}

/** What the page shows: `{ team, custom, field, order, sorted }`; `sorted` while the order is the best one. */
export function nineOf(data, view, best) {
  const team = view.team ?? (view.field ? null : best);
  const field = view.field ?? clubNine(data, team, view.nine);
  return { team, custom: Boolean(view.field || view.order), field, order: view.order ?? bestOrder(data, field), sorted: !view.order };
}

/* --- picking -------------------------------------------------------------- */

/** Everyone who can play there, best bat first: `{ player, on, elsewhere }`. */
export function hittersFor(data, field, pos) {
  const at = Object.fromEntries(Object.entries(field).map(([p, id]) => [id, p]));
  return data.hitters
    .filter((h) => h.at.includes(pos))
    .map((h) => ({ player: h, on: at[h.id] === pos, elsewhere: at[h.id] && at[h.id] !== pos ? at[h.id] : null }));
}

/** .345, as a batting line is written. */
export const rateText = (value) => value.toFixed(3).replace(/^0/, '');
