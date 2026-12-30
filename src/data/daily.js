/* ---------------------------------------------------------------------------
   The daily at-bat: one pitcher, one hitter, runners on and a close game, the
   same for everyone that day. No React.

   The odds of each pitch start as the Pitch Caller's (pitchCalling.js), and `gameOf`
   sharpens them: he hits his spots, and a pitch left over the middle gets hit. What
   an ending is WORTH there is runs in an empty inning, and here is the pitcher's
   club's chance of winning the game:

     prepareDaily   the tables ml/daily_situations.py measured, once
     gameOf         two men's skill, as createMatchup takes it
     createDay      a matchup in a situation
       .chance      the club's chance of winning as the at-bat starts
       .options     every pitch and square he could be asked for now, best first,
                    each with the share of the others it beats, 0 to 100: its grade
       .play        throw it: what happens, to the runners and the score too
     replay         a day's calls thrown again, which is all that is ever saved

   LUCK IS SHARED. The nth pitch of a day is thrown with the same draws for
   everyone (`luckFor`), so two people who call the same at-bat see the same one.
--------------------------------------------------------------------------- */

import { FIRST_PITCH, PITCH_NAMES, RESULTS, countOf, endOf } from './pitchCalling.js';

/** The squares there are to aim at, from in to away and from low to high. */
export const ACROSS = [-1, -0.5, 0, 0.5, 1];
export const UP = [-0.2, 0.17, 0.5, 0.83, 1.2];
export const targetOf = ([i, j]) => ({ x: ACROSS[i], z: UP[j] });
const CELLS = UP.flatMap((_, j) => ACROSS.map((__, i) => [i, j]));

const [BALL, CALLED, WHIFF, FOUL, HBP, OUT, SINGLE, EXTRA, HOMER] = RESULTS.keys();
const OVER = 3;
const INNINGS = 9;

const sum = (list) => list.reduce((a, b) => a + b, 0);
const sigmoid = (v) => 1 / (1 + Math.exp(-v));
export const onBase = (bases) => [1, 2, 4].filter((b) => bases & b).length;

export function prepareDaily(raw) {
  const fresh = raw.rest['00'];
  const known = new Map();
  /** The home club's chance as a half-inning starts, both sides average, even after nine. */
  function starting(inning, bottom, lead) {
    if (inning > INNINGS) return lead > 0 ? 1 : lead < 0 ? 0 : 0.5;
    if (inning === INNINGS && bottom && lead > 0) return 1;
    const key = `${inning}|${bottom}|${lead}`;
    if (!known.has(key)) {
      known.set(key, sum(fresh.map((p, runs) => p * (bottom ? starting(inning + 1, false, lead + runs) : starting(inning, true, lead - runs)))));
    }
    return known.get(key);
  }
  /** The same in the middle of the top of one: the club in the field is the home club. */
  function chance({ inning, bases, outs, lead }) {
    if (outs >= OVER) return starting(inning, true, lead);
    return sum(raw.rest[`${bases}${outs}`].map((p, runs) => p * starting(inning, true, lead - runs)));
  }
  return { ...raw, chance };
}

/* --- sharper than life ---------------------------------------------------------- */

/* A GAME HAS TO ANSWER FOR THE CALL. In the real odds a pitcher misses by about a
   foot and a hung curveball is a hit one time in five, so what you called hardly shows.
   Here he misses by about half as much, and a pitch over the middle is hit harder.
   Both go by how good the two men are, out of 1, from the site's ratings (percentiles,
   public/data/daily_skill.json): his command says how far he misses; the hitter's
   power and contact, and how good the pitcher's stuff is, say what a mistake costs.

   None of this is measured. The sizes were picked by playing it. */
const UNRATED = 0.35;
const FAST = new Set(['FF', 'SI', 'FC']);
const mix = (from, to, by) => from + (to - from) * by;

/** How much of a mistake a pitch is, 0 to 1, by where it crosses. A slow one is worst a little up: it hung. */
export function meatOf(code, x, z) {
  const up = z - (FAST.has(code) ? 0.52 : 0.62);
  return Math.exp(-0.5 * ((x / 0.42) ** 2 + (up / (FAST.has(code) || up < 0 ? 0.25 : 0.3)) ** 2));
}

export function gameOf(skills, pitcher, batter) {
  const [command, stuff] = (skills.pitchers[pitcher.id] ?? []).map((v) => v / 100);
  const [power, contact] = (skills.batters[batter.id] ?? []).map((v) => v / 100);
  const hang = mix(1.2, 0.8, stuff ?? UNRATED); // the same mistake is easier to live with at 100
  const [drive, touch] = [power, contact].map((v) => hang * mix(0.3, 1.25, v ?? UNRATED));
  const stray = mix(0.6, 0.3, command ?? UNRATED); // feet, for a fastball: two in three are inside it, each way
  return {
    miss: (code) => (FAST.has(code) ? [stray, stray * 0.4] : [stray * 1.15, stray * 0.5]),
    lift: (code, x, z) => {
      const meat = meatOf(code, x, z);
      return { whiff: -1.1 * touch * meat, fair: 0.9 * touch * meat, hit: 0.75 * touch * meat, extra: 0.7 * drive * meat, hr: 0.7 * drive * meat };
    },
  };
}

/** What a walk or a homer does to the runners: nothing about it is left to chance. */
function forced({ bases, outs }, end) {
  if (end === 'K') return outs + 1 >= OVER ? [0, OVER, 0] : [bases, outs + 1, 0];
  if (end === 'HR') return [0, outs, onBase(bases) + 1];
  if (bases === 7) return [7, outs, 1];
  return [bases & 1 ? (bases & 2 ? 7 : bases | 2) : bases | 1, outs, 0]; // BB, HBP
}

/* --- the grade --------------------------------------------------------------- */

/* HITTERS CATCH ON. Left alone, the odds see nothing wrong with the same good pitch to
   the same good spot every time, because they were measured on pitchers who mix and
   nobody has tried it. The Pitch Caller marks down a pitch thrown more than its share
   for the same reason (`suggest`), and the daily does as well: PRICE is that rule's,
   in runs. Going back to a square counts twice as much. This is a judgment, not a
   measurement. It is in the grade alone: the odds a pitch is thrown on do not know.

   Over about 30 matchups, on average, out of 100: his usual pitch low and away every
   time 45, which without the rule is 76; down the middle every time about 10, with it
   or without; sensible mixing 67; at random 48. */
const PRICE = 0.02;
const WORN_SPOT = 2;

export const MARKS = [[75, 'Good'], [40, 'Fair'], [0, 'Poor']];
export const markOf = (beats) => MARKS.find(([least]) => beats >= least)[1];
const LETTERS = [[90, 'A'], [75, 'B'], [60, 'C'], [45, 'D'], [0, 'F']];
export const letterOf = (average) => LETTERS.find(([least]) => average >= least)[1];

/* --- luck ---------------------------------------------------------------------- */

/** The draws behind the nth pitch of a day: the same for everyone. */
export function luckFor(luck, n) {
  let a = (Math.imul(luck, 0x9e3779b1) ^ Math.imul(n + 1, 0x85ebca6b)) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = (list, weight, random) => {
  let left = random() * sum(list.map(weight));
  return list.find((item) => (left -= weight(item)) < 0) ?? list[list.length - 1];
};

/* Where an at-bat might come: bases and outs, then the lead, each with how often. */
const SPOTS = [[1, 0, 3], [1, 1, 5], [1, 2, 1], [2, 0, 1], [2, 1, 2], [2, 2, 2], [3, 0, 2], [3, 1, 3], [3, 2, 2], [4, 0, 1], [4, 1, 3], [4, 2, 2],
  [5, 0, 2], [5, 1, 3], [5, 2, 1], [6, 0, 1], [6, 1, 2], [6, 2, 2], [7, 0, 1], [7, 1, 3], [7, 2, 3], [0, 0, 1]];
const LEADS = [[0, 4], [1, 6], [2, 2], [-1, 1]];
const WHEN = { starter: [[5, 2], [6, 4], [7, 4], [8, 1]], reliever: [[7, 2], [8, 4], [9, 4]] };

/** Somewhere in a close game: a createDay `spot`. The luck is for whoever wants it. */
export function drawSpot(random, role = 'starter') {
  const draw = (list) => pick(list, (v) => v[v.length - 1], random);
  const [bases, outs] = draw(SPOTS);
  const inning = draw(WHEN[role])[0];
  return { inning, bases, outs, lead: Math.max(inning === INNINGS ? 0 : -1, draw(LEADS)[0]), luck: Math.floor(random() * 1e9) };
}

/* --- the at-bat ------------------------------------------------------------------ */

/** `spot` is { inning, bases, outs, lead, luck }: always the top of the inning, so the pitcher is at home. */
export function createDay(league, tables, matchup, spot) {
  const { types, share, batter, pitcher } = matchup;
  const now = tables.chance(spot);
  const from = (bases, outs, runs) => tables.chance({ ...spot, bases, outs, lead: spot.lead - runs });
  const moves = tables.moves[`${spot.bases}${spot.outs}`];
  const worth = Object.fromEntries([
    ...['K', 'BB', 'HR'].map((end) => [end, from(...forced(spot, end))]),
    ...['GO', 'AO', '1B', 'XB'].map((end) => [end, sum(moves[end].map(([p, ...to]) => p * from(...to)))]),
  ]);

  // How many of his outs in play are on the ground, by pitch and height.
  const same = matchup.bats === pitcher.throws ? 1 : 0;
  const { ground } = tables;
  const men = (ground.pitchers[pitcher.id] ?? 0) + (ground.batters[batter.id] ?? 0);
  const grounded = types.map((code) => ground.at[ground.types.indexOf(code)][same].map((v) => sigmoid(v + men)));

  /* --- what a pitch is worth --- */

  const seen = new Map();
  function oddsOf(state, type, cell) {
    const key = `${state.last}|${countOf(state)}|${type}|${cell}`;
    if (!seen.has(key)) seen.set(key, matchup.groundedOdds(state, { type, target: targetOf(cell) }, grounded[type]));
    return seen.get(key);
  }

  /** The club's chance after this pitch, given what each count that can follow is worth. */
  function valueOf(state, type, cell, then) {
    const { odds: o, ground: down } = oddsOf(state, type, cell);
    const strike = state.strikes === 2 ? worth.K : then(state.balls, state.strikes + 1);
    const ball = state.balls === 3 ? worth.BB : then(state.balls + 1, state.strikes);
    const foul = then(state.balls, Math.min(2, state.strikes + 1));
    return o[HBP] * worth.BB + o[HOMER] * worth.HR + o[EXTRA] * worth.XB + o[SINGLE] * worth['1B']
      + down * worth.GO + (o[OUT] - down) * worth.AO + (o[CALLED] + o[WHIFF]) * strike + o[BALL] * ball + o[FOUL] * foul;
  }

  const choices = types.flatMap((code, type) => CELLS.map((cell) => ({ type, code, cell })));

  // Each count at its best, last first. The pitch before hardly matters, so what is
  // still to come is worked out as if it had been the one he throws most.
  const usual = types.map((_, t) => sum(share.map((row) => row[t])));
  const main = usual.indexOf(Math.max(...usual)) + 1;
  const best = new Map();
  const settled = (balls, strikes) => best.get(`${balls}-${strikes}`);
  for (let balls = 3; balls >= 0; balls -= 1) for (let strikes = 2; strikes >= 0; strikes -= 1) {
    const state = { last: balls + strikes ? main : 0, balls, strikes };
    let value = now;
    for (let round = 0; round < (strikes === 2 ? 40 : 1); round += 1) {
      const held = value;
      const then = (b, s) => (b === balls && s === strikes ? held : settled(b, s)); // a foul on two strikes comes back here
      value = Math.max(...choices.map((c) => valueOf(state, c.type, c.cell, then)));
      if (Math.abs(value - held) < 1e-6) break;
    }
    best.set(countOf(state), value);
  }

  const run = now - from(spot.bases, spot.outs, 1); // what one costs, in the chance of winning
  const often = usual.map((v) => v / share.length);
  /** What the hitter's having seen it takes off a pitch. `cells` are the squares gone to already. */
  function worn({ used }, type, cell, cells) {
    const kind = Math.log((1 + used[type]) / (1 + sum(used) * often[type]));
    const there = cells.filter((c) => c[0] === cell[0] && c[1] === cell[1]).length;
    return PRICE * run * (Math.max(kind, 0) + WORN_SPOT * Math.log(1 + there));
  }

  /** Every pitch and square there is to choose now, best first: { type, code, cell, beats }. */
  function options(state, cells = []) {
    const all = choices
      .map((c) => ({ ...c, value: valueOf(state, c.type, c.cell, settled) - worn(state, c.type, c.cell, cells) }))
      .sort((a, b) => b.value - a.value);
    return all.map((c, i) => ({ ...c, beats: Math.round((100 * (all.length - 1 - i)) / (all.length - 1)) }));
  }

  /** How often this pitch ends the at-bat the way it did. */
  function chanceOf(state, type, cell, end, twice) {
    const { odds: o, ground: down } = oddsOf(state, type, cell);
    if (twice) return down * sum(moves.GO.filter((m) => m[2] >= spot.outs + 2).map((m) => m[0]));
    return { K: o[CALLED] + o[WHIFF], BB: o[BALL], HBP: o[HBP], GO: down, AO: o[OUT] - down, '1B': o[SINGLE], XB: o[EXTRA], HR: o[HOMER] }[end];
  }

  /**
   * Throw the nth pitch of the day, from 0: what it was, where it went, what it is
   * graded, and either `next`, the count after it, or `after`, how it all ended.
   */
  function play(state, { type, cell }, n, cells = []) {
    const random = luckFor(spot.luck, n);
    const target = targetOf(cell);
    const { what, at } = matchup.deal(state, { type, target }, random);
    const all = options(state, cells);
    const mine = all.find((c) => c.type === type && c.cell[0] === cell[0] && c.cell[1] === cell[1]);
    const code = types[type];
    const [mean, spread] = pitcher.pitches[code] ?? [88, 1];
    const mph = Math.round((mean + spread * (random() + random() - 1) * 1.7) * 10) / 10;
    // Aimed somewhere better than where it went: over the middle.
    const hung = meatOf(code, at.x, at.z) >= 0.5 && meatOf(code, target.x, target.z) < 0.5;
    const pitch = { type, code, cell, target, what, at, mph, hung, from: state, beats: mine?.beats ?? 0, best: all[0], end: endOf(state, what) };
    if (!pitch.end) return { ...pitch, next: matchup.after(state, type, what) };

    let how = pitch.end;
    if (how === 'out') {
      const row = Math.round((at.z - league.z[0]) / (league.z[1] - league.z[0]));
      how = random() < grounded[type][Math.min(league.nz - 1, Math.max(0, row))] ? 'GO' : 'AO';
    }
    const [bases, outs, runs] = moves[how] ? pick(moves[how], (m) => m[0], random).slice(1) : forced(spot, how);
    const after = { how, bases, outs, runs, lead: spot.lead - runs, twice: how === 'GO' && outs >= spot.outs + 2 };
    after.chance = from(bases, outs, runs);
    after.often = chanceOf(state, type, cell, how, after.twice);
    return { ...pitch, after, ball: ballFor(league, matchup, spot, after, random) };
  }

  /** What to know before the first pitch: each of his pitches put in the same place, low in the zone on 1-1. */
  const scout = types.map((code, type) => {
    const { odds: o, ground: down } = oddsOf({ last: main, balls: 1, strikes: 1 }, type, [2, 1]);
    const touched = o[FOUL] + o[OUT] + o[SINGLE] + o[EXTRA] + o[HOMER];
    return { code, mph: Math.round(pitcher.pitches[code]?.[0] ?? 88), misses: o[WHIFF] / (o[WHIFF] + touched), ground: down / o[OUT] };
  });

  return { chance: now, worth, scout, options, play, spot, matchup };
}

const LABEL = { g: 'Groundout', l: 'Lineout', f: 'Flyout', p: 'Pop out' };
const KIND = { g: 'ground_ball', l: 'line_drive', f: 'fly_ball', p: 'popup' };
const DEEP = 250; // feet: about what it takes to score a man from third

/** One of the hitter's real batted balls that fits what happened, or the league's from his side. */
function ballFor(league, matchup, spot, { how, runs, bases, outs, twice }, random) {
  const what = { GO: 'out', AO: 'out' }[how] ?? how;
  if (!league.balls[matchup.bats][what]) return null;
  const sacrifice = how === 'AO' && runs > 0;
  const fits = ([, , feet, , , kind]) => (how === 'GO' ? kind === 'g'
    : how !== 'AO' ? true
      : sacrifice ? kind !== 'g' && kind !== 'p' && feet >= DEEP
        : outs >= spot.outs + 2 ? kind === 'l'
          : kind !== 'g' && (outs >= OVER || !(spot.bases & 4) || feet < DEEP + 40));
  const own = (matchup.batter.balls[what] ?? []).filter(fits);
  const from = own.length >= 3 ? own : league.balls[matchup.bats][what].filter(fits);
  const [mph, angle, feet, x, y, kind] = from[Math.floor(random() * from.length)];
  const result = twice ? 'Double play' : sacrifice ? 'Sacrifice fly' : what === 'out' ? LABEL[kind]
    : how === 'XB' ? (bases === 4 ? 'Triple' : 'Double') : how === 'HR' ? (runs === 4 ? 'Grand slam' : 'Home run') : 'Single';
  return { result, mph, angle, feet, kind: KIND[kind], coordinates: { x, y } };
}

/**
 * The at-bat as far as these calls take it: { pitches, state, over, cells }. A call
 * is [pitch code, square across, square up]. The same calls always give the same
 * at-bat, so the calls are all a browser keeps.
 */
export function replay(day, calls) {
  const { types } = day.matchup;
  let state = FIRST_PITCH(types);
  const pitches = [];
  for (const [code, i, j] of calls) {
    const type = types.indexOf(code);
    if (type < 0 || ACROSS[i] === undefined || UP[j] === undefined) break;
    const pitch = day.play(state, { type, cell: [i, j] }, pitches.length, pitches.map((p) => p.cell));
    pitches.push(pitch);
    if (pitch.after) return { pitches, state, over: true };
    state = pitch.next;
  }
  return { pitches, state, over: false };
}

export const averageOf = (pitches) => Math.round(sum(pitches.map((p) => p.beats)) / pitches.length);

/* --- in words ----------------------------------------------------------------------- */

const ORDINAL = ['', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th'];
const NUMBER = ['No', 'One', 'Two', 'Three', 'Four'];
const ON = {
  0: 'nobody on', 1: 'runner on first', 2: 'runner on second', 3: 'runners on first and second', 4: 'runner on third',
  5: 'runners at the corners', 6: 'runners on second and third', 7: 'bases loaded',
};
/** The score as the at-bat starts, { us, them }. Only the lead matters to the odds; the rest is for the board. */
export const scoreOf = ({ lead, luck }) => {
  const them = 1 + (luck % 4);
  return { us: them + lead, them };
};
/** What the runners ask for, if they ask for anything. */
export function hintOf({ bases, outs }) {
  if (bases === 7) return outs < 2 ? 'A walk brings in a run, and a ground ball could get you two outs.' : 'A walk brings in a run.';
  if (outs === 2) return '';
  if (bases & 4) return bases & 1 ? 'A ground ball could get you two outs. A deep fly ball brings in a run.' : 'A deep fly ball brings in a run, so a strikeout is worth more than usual.';
  return bases & 1 ? 'A ground ball could get you two outs.' : '';
}
export const inningOf = ({ inning }) => `Top of the ${ORDINAL[inning]}`;
export const outsOf = (outs) => `${NUMBER[outs].toLowerCase()} out`;
export const onOf = (bases) => ON[bases];

/** Where a square is, in words. */
export function squareOf([i, j]) {
  const side = i < 2 ? 'in' : i > 2 ? 'away' : '';
  if (j === 0 || j === 4) return `${j ? 'over' : 'under'} the zone${side && `, ${side}`}`;
  const up = j < 2 ? 'low' : j > 2 ? 'high' : '';
  if (i === 0 || i === 4) return `${up ? `${up}, ` : ''}off the plate, ${side}`;
  return [up, side].filter(Boolean).join(' and ') || 'down the middle';
}

/** What a pitch that ended it is called at the top of the result. */
export function titleOf({ what, end, ball }) {
  return ball?.result ?? { K: what === 'called' ? 'Strikeout looking' : 'Strikeout swinging', BB: 'Walk', HBP: 'Hit by pitch' }[end];
}

/** What the last pitch left behind it, in a sentence or two. `club` and `other` are the two clubs' names. */
export function storyOf(spot, { after, code, from }, club, other) {
  const { bases, outs, runs, lead } = after;
  const the = (name) => `the ${name}`;
  const score = lead > 0 ? `${the(club)} still lead` : lead < 0 ? `${the(other)} ${spot.lead < 0 ? 'still' : 'now'} lead` : 'the game is tied';
  const scored = runs ? `${NUMBER[runs]} ${runs > 1 ? 'runs score' : 'run scores'}, and ${score}.` : '';
  const pitch = `It was a ${PITCH_NAMES[code].toLowerCase()} on ${countOf(from).replace('-', '–')}.`;
  if (outs >= OVER) return `${pitch} ${scored || `The inning is over${lead > 0 ? ` and ${score}` : lead < 0 ? `, but ${score}` : ' and the game is still tied'}.`}`;
  const left = `${NUMBER[outs]} out, ${ON[bases]}.`;
  return `${pitch} ${scored ? `${scored} ` : ''}${left}`;
}

/** What to send to a friend. */
export function shareOf({ date, pitches, title, letter, url }) {
  const day = new Date(`${date}T12:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
  const square = { Good: '🟩', Fair: '🟨', Poor: '🟥' };
  return `Barrels 3D, ${day}\n${title}. My calls: ${letter}\n${pitches.map((p) => square[markOf(p.beats)]).join('')}\n${url}`;
}

/* --- what a browser keeps -------------------------------------------------------------- */

const STORAGE_KEY = 'barrels:daily';
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '');
const dayBefore = (date) => new Date(Date.parse(`${date}T12:00:00Z`) - 864e5).toISOString().slice(0, 10);

/**
 * { date, luck, calls, streak, last }: today's calls so far, and the days in a row up
 * to `last`, the latest one finished. Calls made on another at-bat, the days having
 * been worked out again since, are not today's: its `luck` says which it is.
 */
export function readDaily(date, luck, store = globalThis.localStorage) {
  const none = { date, luck, calls: [], streak: 0, last: null };
  try {
    const kept = JSON.parse(store.getItem(STORAGE_KEY));
    if (!kept || !isDay(kept.date)) return none;
    const last = isDay(kept.last) ? kept.last : null;
    const streak = last && (last === date || last === dayBefore(date)) && kept.streak > 0 ? Math.floor(kept.streak) : 0;
    const calls = kept.date === date && kept.luck === luck && Array.isArray(kept.calls) ? kept.calls.filter((c) => Array.isArray(c) && c.length === 3) : [];
    return { date, luck, calls, streak, last };
  } catch {
    return none; // private mode, or something else's idea of this key
  }
}

export function writeDaily(kept, store = globalThis.localStorage) {
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(kept));
  } catch {
    /* storage blocked: today's at-bat lasts as long as the page */
  }
}

/** The day finished: one more in the row, once. */
export const finished = (kept) => (kept.last === kept.date ? kept
  : { ...kept, streak: kept.last === dayBefore(kept.date) ? kept.streak + 1 : 1, last: kept.date });
