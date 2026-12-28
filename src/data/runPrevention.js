/* ---------------------------------------------------------------------------
   How few runs would they allow? A glove at every position, an arm in every
   inning, and what it adds up to. The players' numbers and the fitted ones come
   from server/run_prevention.py; the adding up is here, so a pick answers at
   once. Plain functions, tested by runPrevention.selftest.js.

   What the page shows is one small object, so it fits in an address:

     team     the club it starts from, 'ALL' for the best of everyone, or null:
              the best team there is
     innings  how many the starter goes. The leaderboard uses it too
     gloves   'best' or 'regulars', for a club as it comes
     park     null for a neutral one, 'own' for each club's, or a club's
     field    { position: id } once he has changed something, or null
     arms     nine ids or nulls, one an inning, likewise. `innings` may since
              have moved, so what is pitched comes from inningsOf()
--------------------------------------------------------------------------- */

export const POSITIONS = {
  C: 'Catcher', '1B': 'First base', '2B': 'Second base', '3B': 'Third base', SS: 'Shortstop',
  LF: 'Left field', CF: 'Center field', RF: 'Right field',
};
export const INNINGS = 9;
export const EVERYONE = 'ALL';
export const INITIAL_RUNS = { team: null, innings: 6, gloves: 'best', park: null, field: null, arms: null };
const GAMES = 162;
const nobody = () => Array(INNINGS).fill(null);

/** The server's payload with its players findable by id. */
export function prepareRuns(data) {
  return {
    ...data,
    byId: {
      fielder: new Map(data.fielders.map((f) => [f.id, f])),
      pitcher: new Map(data.pitchers.map((p) => [p.id, p])),
    },
  };
}

/* --- the runs ------------------------------------------------------------- */

/**
 * Runs per nine innings he allows in the k-th inning of an outing `length`
 * innings long, in front of average gloves.
 *
 * Everyone is put on a starter's footing first: a reliever's number is better
 * than he would be as one, by `relief`. A short outing gives that back, whoever
 * he is, and by `long` innings it is gone. So an ace who pitches one inning gets
 * better, and a closer asked for six gets worse.
 */
export function rate(data, pitcher, k, length) {
  const { perInning, middle, relief, short, long } = data.tiring;
  const asStarter = (data.runsPerNine * pitcher.fipMinus) / 100 + (pitcher.starter ? 0 : relief);
  const fresh = Math.min(1, Math.max(0, (long - length) / (long - short)));
  // In his first inning a starter is already this much better than his usual.
  const early = perInning * (middle - 1);
  return asStarter + perInning * (k - middle) - fresh * (relief - early);
}

/** The innings as outings: [{ id, from, length }], `from` counting from 0. */
export function outings(arms) {
  const out = [];
  arms.forEach((id, i) => {
    const last = out.at(-1);
    if (last && last.id === id) last.length += 1;
    else out.push({ id, from: i, length: 1 });
  });
  return out;
}

/**
 * What a lineup allows: `each` inning's runs and their `total`, what an
 * `average` team would there, and the runs saved by the `starter`, the
 * `bullpen` and the `defense`, which add up to the difference. Anyone missing
 * is average. `factor` is the park's.
 */
export function score(data, field, arms, factor = 1) {
  const average = data.runsPerNine / INNINGS;
  let defense = 0;
  Object.entries(field).forEach(([pos, id]) => {
    defense += (data.byId.fielder.get(id)?.at[pos] ?? 0) / GAMES;
  });
  const each = [];
  const saved = [0, 0];
  outings(arms).forEach(({ id, length }, n) => {
    const pitcher = data.byId.pitcher.get(id);
    for (let k = 1; k <= length; k += 1) {
      const runs = pitcher ? rate(data, pitcher, k, length) / INNINGS : average;
      saved[n ? 1 : 0] += average - runs;
      each.push((runs - defense / INNINGS) * factor);
    }
  });
  return {
    each,
    total: each.reduce((a, b) => a + b, 0),
    average: data.runsPerNine * factor,
    starter: saved[0] * factor,
    bullpen: saved[1] * factor,
    defense: defense * factor,
  };
}

/* --- lineups -------------------------------------------------------------- */

/** The starter's innings when `arms` is him and then the bullpen; 0 for nobody. */
export const starterInnings = (arms) => (arms[0] ? outings(arms)[0].length : 0);

/** The best relievers go last. Fewer than wanted leaves innings to an average arm. */
function bullpen(ids, innings) {
  const picked = ids.slice(0, innings).reverse();
  return [...Array(innings - picked.length).fill(null), ...picked];
}

/** A club (or everyone) as it comes: its ace for so many innings, then its best relievers. */
export function clubLineup(data, team, { innings, gloves }) {
  const club = team === EVERYONE ? data.everyone : data.teams[team];
  return {
    field: (team !== EVERYONE && gloves === 'regulars' ? club.regulars : club.best) ?? {},
    arms: [...Array(innings).fill(club.ace), ...bullpen(club.pen, INNINGS - innings)],
  };
}

/**
 * The same arms with the starter going `innings`. Going longer he takes the next
 * men's innings; coming out sooner, the best unused relievers (`spares`, best
 * first) cover for him, or an average arm once those run out.
 */
export function inningsOf(arms, innings, spares = []) {
  const was = starterInnings(arms);
  if (!was || was === innings) return arms;
  if (innings > was) return arms.map((id, i) => (i < innings ? arms[0] : id));
  const cover = bullpen(spares.filter((id) => !arms.includes(id)), was - innings);
  return arms.map((id, i) => (i >= innings && i < was ? cover[i - innings] : id));
}

/** Every club's best, fewest runs first, on the page's settings. */
export function ranking(data, view) {
  return Object.keys(data.teams)
    .map((team) => {
      const { field, arms } = clubLineup(data, team, view);
      return { team, arms, ...score(data, field, arms, parkFactor(data, view.park, team)) };
    })
    .sort((a, b) => a.total - b.total);
}

/** The club whose park the game is in, or null for a neutral one. */
export function parkClub(data, park, team) {
  const club = park === 'own' ? team : park;
  return data.teams[club] ? club : null;
}

export const parkFactor = (data, park, team) => data.teams[parkClub(data, park, team)]?.park ?? 1;

/** What the page shows: `{ team, custom, field, arms }`. */
export function lineupOf(data, view, best) {
  const team = view.team ?? (view.field ? null : best);
  const from = team && clubLineup(data, team, view);
  if (!view.field) return { team, custom: false, ...from };
  const spares = (team === EVERYONE ? data.everyone : data.teams[team])?.pen;
  return { team, custom: true, field: view.field, arms: inningsOf(view.arms ?? nobody(), view.innings, spares) };
}

/** A blank field and nobody pitching, keeping the park and the innings. */
export const blankLineup = () => ({ team: null, field: {}, arms: nobody() });

/* --- picking -------------------------------------------------------------- */

/**
 * The innings a new pitcher in inning `i` would take: [first, last]. The rest of
 * the outing it falls in, or just that one if it is nobody's -- except the first,
 * where he is the starter and goes `innings`.
 */
export function takes(arms, i, id, innings) {
  if (id != null && id === arms[i - 1] && id !== arms[i]) return [i, i]; // the man before him stays on
  let end = i;
  if (arms[i]) {
    while (end < INNINGS - 1 && arms[end + 1] === arms[i]) end += 1;
  } else if (i === 0) {
    while (end < innings - 1 && !arms[end + 1]) end += 1;
  }
  return [i, end];
}

/** The innings with him in from `i`, or null if that would bring back a man who has left. */
export function withPitcher(arms, i, id, innings) {
  if (arms[i] === id) return arms;
  const [from, to] = takes(arms, i, id, innings);
  const next = arms.map((was, k) => (k >= from && k <= to ? id : was));
  const his = outings(next).filter((o) => o.id === id);
  return his.length === 1 ? next : null;
}

/** The innings with inning `i`'s pitcher taken out for the rest of his outing. */
export function withoutPitcher(arms, i) {
  const [from, to] = takes(arms, i, null, 1);
  return arms.map((id, k) => (k >= from && k <= to ? null : id));
}

/** His runs per nine over the outing he has in `arms`. */
export function outingRate(data, arms, id) {
  const { length } = outings(arms).find((o) => o.id === id);
  let sum = 0;
  for (let k = 1; k <= length; k += 1) sum += rate(data, data.byId.pitcher.get(id), k, length);
  return sum / length;
}

/** Everyone who has played the position, best first: `{ player, value, elsewhere, on }`. */
export function fieldersFor(data, field, pos) {
  const at = Object.fromEntries(Object.entries(field).map(([p, id]) => [id, p]));
  return data.fielders
    .filter((f) => pos in f.at)
    .map((f) => ({ player: f, value: f.at[pos], on: at[f.id] === pos, elsewhere: at[f.id] && at[f.id] !== pos ? at[f.id] : null }))
    .sort((a, b) => b.value - a.value);
}

/** Every pitcher for inning `i`, fewest runs first; `left` when he is already out of the game. */
export function pitchersFor(data, arms, i, innings) {
  return data.pitchers
    .map((p) => {
      const next = withPitcher(arms, i, p.id, innings);
      return { player: p, on: arms[i] === p.id, left: !next, value: outingRate(data, next ?? [p.id], p.id) };
    })
    .sort((a, b) => a.value - b.value);
}

/* --- words ---------------------------------------------------------------- */

const SUFFIX = / (Jr\.|Sr\.|II|III|IV)$/;
/** 'Bobby Witt Jr.' → 'Witt'. */
export const lastName = (name) => name.replace(SUFFIX, '').split(' ').slice(1).join(' ') || name;

/** A gain or a loss with its sign, and no sign on what rounds to nothing. */
export function signed(value, digits = 2) {
  const text = Math.abs(value).toFixed(digits);
  if (Number(text) === 0) return text;
  return `${value > 0 ? '+' : '−'}${text}`;
}

export function ordinal(n) {
  const teen = n % 100 > 10 && n % 100 < 14;
  return `${n}${(teen ? null : ['th', 'st', 'nd', 'rd'][n % 10]) ?? 'th'}`;
}
