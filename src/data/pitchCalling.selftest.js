/* The page's pitch plans against the ones they were tested as (ml/pitch_plan.py,
   four at-bats saved by ml/pitch_export.py), and the at-bat's own rules.
   Run: npm run selftest:pitching */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ENDS, FIRST_PITCH, RESULTS, across, battedBall, countOf, createMatchup, endOf, lines, offGround, placeOf, planFrom, prepareLeague, replayOf,
} from './pitchCalling.js';
import { buildPlay } from '../replay/play.js';
import { parkFor } from '../replay/field/park.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const league = prepareLeague(read('../../public/data/pitch_league.json'));
const checks = read('./pitchCalling.fixture.json');

const near = (got, want, by, what) => assert.ok(Math.abs(got - want) <= by, `${what}: ${got} is not ${want}`);
let worst = 0;
let slowest = 0;

checks.forEach(({ pitcher, batter, types, share, miss, usual, value, states }) => {
  const who = `${pitcher.id} to ${batter.id}`;
  const began = performance.now();
  const m = createMatchup(league, pitcher, batter);
  slowest = Math.max(slowest, performance.now() - began);

  assert.deepEqual(m.types, types, who);
  share.forEach((row, c) => row.forEach((v, t) => near(m.share[c][t], v, 1e-3, `${who} share`)));
  miss[0].forEach((v, t) => near(m.miss[t][0], v, 0.02, `${who} miss across`));
  miss[1].forEach((v, t) => near(m.miss[t][1], v, 0.02, `${who} miss up`));
  const u = m.usual();
  ENDS.forEach((k) => near(u[k], usual[k], 0.002, `${who} usual ${k}`));
  near(m.value[0][0], value[0][0][0], 5e-4, `${who} value`);
  value.slice(1).forEach((byBalls, last) => byBalls.forEach((row, b) => row.forEach((v, s) => {
    if (b + s) near(m.value[last + 1][b * 3 + s], v, 5e-4, `${who} value after ${types[last]} at ${b}-${s}`);
  })));

  states.forEach(({ at: [last, balls, strikes, used], pick, aim, ends, odds }) => {
    const state = { last, balls, strikes, used };
    const got = m.suggest(state);
    const where = `${who} at ${balls}-${strikes}`;
    assert.equal(got.type, pick, `${where}: the pitch`);
    near(got.target.x, league.x[aim[0]], 0.251, `${where}: target across`);
    near(got.target.z, league.z[aim[1]], 0.151, `${where}: target up`);
    const o = m.oddsOf(state, { type: pick, target: { x: league.x[aim[0]], z: league.z[aim[1]] } });
    RESULTS.forEach((k, i) => near(o[i], odds[k], 1e-3, `${where}: ${k}`));
    near(o.reduce((a, b) => a + b), 1, 1e-6, `${where}: adds up`);
    const e = m.ends(state);
    ENDS.forEach((k) => {
      worst = Math.max(worst, Math.abs(e[k] - ends[k]));
      near(e[k], ends[k], 0.003, `${where}: ends in ${k}`);
    });
    // Throwing the suggestion and then following the plan is the plan.
    const r = m.rest(state, got);
    ENDS.forEach((k) => near(r[k], e[k], 1e-3, `${where}: rest ${k}`));
  });
});

const { pitcher, batter } = checks[0];
const m = createMatchup(league, pitcher, batter);
const first = FIRST_PITCH(m.types);

// What is dealt is what was promised, for one pitch and for a whole at-bat.
{
  let seed = 7;
  const random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  const choice = { type: m.types.indexOf('CH'), target: { x: 0.9, z: -0.1 } };
  const state = { last: 1, balls: 1, strikes: 2, used: m.types.map((_, i) => (i ? 0 : 3)) };
  const odds = m.oddsOf(state, choice);
  const N = 40000;
  const got = RESULTS.map(() => 0);
  for (let i = 0; i < N; i += 1) got[RESULTS.indexOf(m.deal(state, choice, random).what)] += 1;
  RESULTS.forEach((k, i) => near(got[i] / N, odds[i], 4 * Math.sqrt(0.25 / N) , `dealt ${k}`));

  // On the zone's bottom edge, the marks of strikes are up in it and of balls below,
  // and there are as many of each as that square's odds say.
  const edge = [[0, 0], [0, 0], [0, 0]]; // [strikes, taken]: all, its top third, its bottom third
  for (let i = 0; i < 60000; i += 1) {
    const { what, at: { x, z } } = m.deal(first, { type: 0, target: { x: 0.5, z: 0 } }, random);
    if ((what !== 'called' && what !== 'ball') || Math.abs(x - 0.5) > 0.125 || Math.abs(z) > 0.075) continue;
    [true, z > 0.025, z < -0.025].forEach((here, k) => {
      if (here) { edge[k][0] += what === 'called'; edge[k][1] += 1; }
    });
  }
  const [all, top, bottom] = edge.map(([strikes, taken]) => strikes / taken);
  const square = league.x.findIndex((x) => Math.abs(x - 0.5) < 1e-6) * league.nz + league.z.findIndex((z) => Math.abs(z) < 1e-6);
  assert.ok(edge[0][1] > 1000, 'enough taken on the edge');
  near(all, 1 / (1 + Math.exp(-league.tables.called.at[square])), 4 * Math.sqrt(0.25 / edge[0][1]), 'called on the edge');
  assert.ok(top > bottom + 0.25, `marks fit their calls: ${top} up, ${bottom} down`);

  const ended = Object.fromEntries(ENDS.map((k) => [k, 0]));
  const M = 6000;
  for (let i = 0; i < M; i += 1) {
    let at = first;
    for (;;) {
      const call = m.suggest(at);
      const { what } = m.deal(at, call, random);
      const end = endOf(at, what);
      if (end) { ended[end] += 1; break; }
      at = m.after(at, call.type, what);
    }
  }
  const said = m.ends(first);
  ENDS.forEach((k) => near(ended[k] / M, said[k], 4 * Math.sqrt((said[k] * (1 - said[k])) / M) + 0.002, `played out ${k}`));
}

// The rules of an at-bat.
assert.equal(endOf({ balls: 0, strikes: 2 }, 'foul'), null);
assert.equal(endOf({ balls: 0, strikes: 2 }, 'whiff'), 'K');
assert.equal(endOf({ balls: 0, strikes: 1 }, 'called'), null);
assert.equal(endOf({ balls: 3, strikes: 2 }, 'ball'), 'BB');
assert.equal(endOf({ balls: 1, strikes: 0 }, 'HR'), 'HR');
assert.equal(countOf(m.after({ ...first, strikes: 2 }, 0, 'foul')), '0-2');
assert.equal(countOf(m.after(first, 0, 'ball')), '1-0');

// The grid: all twelve counts from the start, and only what is left later on.
{
  const all = planFrom(m, first);
  assert.equal(Object.keys(all).length, 12);
  const some = planFrom(m, { last: 1, balls: 1, strikes: 2, used: m.types.map((_, i) => (i ? 0 : 3)) });
  assert.deepEqual(Object.keys(some).sort(), ['1-2', '2-2', '3-2']);
  // A count planned by hand is used, there and in what comes before it.
  const mine = { type: m.types.indexOf('SI'), target: { x: 0, z: 0.5 } };
  const planned = planFrom(m, first, { '0-2': mine });
  assert.ok(planned['0-2'].own && !planned['0-1'].own);
  assert.deepEqual(planned['0-2'].choice, mine);
  assert.ok(planned['0-2'].ends.K < all['0-2'].ends.K - 0.05);
  assert.ok(planned['0-0'].ends.K < all['0-0'].ends.K);
}

near(lines(m.ends(first)).reduce((a, l) => a + l.p, 0), 1, 1e-9, 'lines add up');
assert.equal(placeOf({ x: 0, z: 0.8 }), 'up');
assert.equal(placeOf({ x: 1, z: -0.1 }), 'low and away, off the plate');
assert.equal(placeOf({ x: -0.5, z: 0.5 }), 'belt high and in');

['HR', 'XB', '1B', 'out'].forEach((what) => {
  assert.ok(battedBall(league, m, what).mph > 0);
  assert.ok(battedBall(league, { bats: 'L', batter: { balls: {} } }, what).result);
});

// What the engine plays is what was drawn: the pitch crosses where it was dealt,
// moving as his really does, and the hitter does what the result says.
{
  const park = parkFor(null, 'NYM');
  const names = { id: 'x', homeTeam: 'NYM', awayTeam: 'NYY' };
  let over = 0;
  const ends = { ball: null, called: 'K', whiff: 'K', foul: null, hbp: 'HBP', out: 'out', '1B': '1B', XB: 'XB', HR: 'HR' };
  const swings = { ball: 'take', called: 'take', hbp: 'take', whiff: 'miss', foul: 'foul' };
  m.types.forEach((code, type) => RESULTS.forEach((what) => {
    for (let i = 0; i < 4; i += 1) {
      const ball = ['out', '1B', 'XB', 'HR'].includes(what) ? battedBall(league, m, what) : null;
      const at = { x: (i - 1.5) / 2, z: i / 3 };
      const play = buildPlay(replayOf(m, names, { id: `${code}${what}${i}`, type, code, what, at, mph: pitcher.pitches[code][0], end: ends[what], ball }), park);
      const where = `${code} ${what}`;
      near(play.pitch.crossing.x, across(m, at.x), 0.05, `${where} crosses, across`);
      near(play.pitch.crossing.y, offGround(m, at.z), 0.05, `${where} crosses, up`);
      if (ball) assert.ok(play.contactTime != null && !play.foul, `${where} is put in play`);
      else assert.equal(play.swing, swings[what], where);
      if (what === 'HR') over += play.mode === 'homer' ? 1 : 0;
    }
  }));
  assert.equal(over, m.types.length * 4, 'every home run leaves');
}

console.log(`pitch calling: ok (furthest from the Python ${(worst * 100).toFixed(2)} points, slowest matchup ${slowest.toFixed(0)} ms)`);
