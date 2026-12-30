/* Batting practice: what a swing does, the same every time, and the pitches he sees.
   Run: npm run selftest:batting */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PITCH_NAMES, across, createMatchup, offGround, prepareLeague, replayOf } from './pitchCalling.js';
import { FAIR, HARD, LEAD, LEVEL, TOUCH, adviceOf, basesOf, countAfter, flyIt, hitterOf, isStrike, meet, nextPitch, swingAt } from './batting.js';
import { buildPlay, withSwing } from '../replay/play.js';
import { parkFor } from '../replay/field/park.js';
import { contactVariantFor } from '../audio/crack.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const league = prepareLeague(read('../../public/data/pitch_league.json'));
const table = read('../../public/data/batted.json');
const men = read('./pitchCalling.fixture.json').map(({ pitcher, batter }) => createMatchup(league, pitcher, batter));
const park = parkFor(null, 'NYY');
const near = (got, want, by, what) => assert.ok(Math.abs(got - want) <= by, `${what}: ${got} is not ${want}`);
const seeded = (seed) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

const best = { top: 114, reach: 0.48 };
const ball = { x: 0, y: 2.5 };
const at = (dx, dy, late, bats = 'R', who = best) => meet(who, bats, { aim: { x: dx, y: 2.5 + dy }, ball, late });

// The table is the size it says it is.
['R', 'L'].forEach((bats) => assert.equal(table.bases[bats].length, table.velo.n * table.angle.n * table.pull.n));

// Met dead center and on time, it is hit as hard as he can, on a line, and is a hit whoever he is.
for (const bats of ['R', 'L']) for (let top = 94; top <= 120; top += 2) {
  const met = at(0, 0, 0, bats, { top, reach: 0.45 });
  assert.ok(met.what === 'fair' && met.mph === top && met.angle === LEVEL && met.spray === 0);
  assert.ok(flyIt(table, park, bats, met, { x: 0, y: 2.5, z: -1.4 }).bases > 0, `${top} mph from the ${bats} side`);
}

// Under it goes up and over it goes down, further from the middle is softer, and early is pulled.
assert.ok(at(0, -0.1, 0).angle > LEVEL + 8 && at(0, 0.1, 0).angle < LEVEL - 8);
assert.ok(at(0, 0, 0).mph > at(0.1, 0, 0).mph && at(0.1, 0, 0).mph > at(0.1, 0.2, 0).mph && at(0, 0, 0).mph > at(0, 0, 30).mph);
assert.ok(at(0, 0, -25).spray < -20 && at(0, 0, 25).spray > 20 && at(0, 0, -25, 'L').spray > 20);
near(at(0, 0, FAIR).spray, 45, 1e-9, 'on the line');
// Past the line is foul, and past that is a miss, as is the ball clear of the circle. One on its edge is fouled back.
assert.equal(at(0, 0, FAIR + 1).what, 'foul');
assert.equal(at(0, 0, -TOUCH - 1).what, 'miss');
assert.equal(at(0.7, 0, 0).what, 'miss');
assert.ok(at(0.55, 0, 0).what === 'foul' && at(0.55, 0, 0).back && at(0, -0.46, 0).back);
for (let i = 0; i < 400; i += 1) {
  const met = at((i % 20) / 20 - 0.5, Math.floor(i / 20) / 20 - 0.5, (i * 37) % 200 - 100);
  assert.ok(met.what === 'miss' || (met.mph > 15 && met.mph <= best.top && Math.abs(met.spray) <= 85), JSON.stringify(met));
}

// A ball lifted is out of the park, the same one off a weaker bat is not, and the wall decides which.
const from = { x: 0, y: 2.5, z: -1.4 };
const lifted = flyIt(table, park, 'R', at(0, -0.13, -10), from);
assert.ok(lifted.result === 'Home run' && lifted.bases === 4 && lifted.flight.gone && lifted.feet > 380, lifted.result);
assert.equal(flyIt(table, park, 'R', at(0, -0.13, -10, 'R', { top: 96, reach: 0.48 }), from).bases, 0);
assert.equal(basesOf(table, 'R', { mph: 95, angle: 50, spray: 0 }), 0);
const grounder = flyIt(table, park, 'R', at(0, 0.25, 20), from);
assert.ok(grounder.result === 'Groundout' && grounder.feet === null && grounder.flight.endDistance > 100 && grounder.flight.endDistance < 137, `${grounder.result} ${grounder.flight.endDistance}`);
const single = flyIt(table, park, 'R', at(0, 0, 0), from);
assert.ok(single.bases === 1 && single.flight.endDistance > single.feet + 15, `a hit bounces on: ${single.feet} to ${single.flight.endDistance}`);
const caught = flyIt(table, park, 'R', at(0, -0.24, 0), from);
assert.ok(caught.result === 'Flyout' && Math.abs(caught.flight.endDistance - caught.feet) < 3, `${caught.result} ${caught.feet} ${caught.flight.endDistance}`);

men.forEach((matchup) => {
  const who = `${matchup.pitcher.id} to ${matchup.batter.id}`;
  const hitter = hitterOf(matchup.batter, 70);
  assert.ok(hitter.top > 90 && hitter.top < 123 && hitter.reach > 0.4 && hitter.reach < 0.52, who);
  assert.ok(hitterOf(matchup.batter, 90).reach > hitterOf(matchup.batter, 10).reach);

  // He throws what he throws, in about the shares he throws it.
  const random = seeded(7);
  const seen = matchup.types.map(() => 0);
  const N = 3000;
  for (let i = 0; i < N; i += 1) seen[nextPitch(matchup, { balls: 1, strikes: 2 }, { random }).type] += 1;
  seen.forEach((n, t) => near(n / N, matchup.share[5][t], 0.035, `${who} ${matchup.types[t]}`));
  for (let i = 0; i < 100; i += 1) assert.ok(isStrike(matchup, nextPitch(matchup, { balls: 0, strikes: 0 }, { strikes: true, random }).at), who);
  for (let i = 0; i < 20; i += 1) {
    const { code, at, mph, strike } = nextPitch(matchup, { balls: 3, strikes: 0 }, { strikes: i % 2 === 0, middle: true, random });
    assert.ok(code === 'FF' && at.x === 0 && at.z === 0.5 && strike, who);
    near(mph, matchup.pitcher.pitches.FF[0], 2 * matchup.pitcher.pitches.FF[1] + 0.06, who);
  }
  const without = (gone) => ({ ...matchup, types: matchup.types.map((c) => (gone.includes(c) ? 'KN' : c)), pitcher: { pitches: { KN: [70, 1], ...matchup.pitcher.pitches } } });
  assert.equal(nextPitch(without(['FF']), {}, { middle: true, random }).code, 'SI', who); // no four-seamer
  assert.ok(isStrike(matchup, nextPitch(without(['FF', 'SI', 'FC']), {}, { middle: true, random }).at), who); // no fastball at all

  // One with no speed on file is never thrown.
  const [gone, ...left] = Object.entries(matchup.pitcher.pitches);
  const short = { ...matchup, pitcher: { ...matchup.pitcher, pitches: Object.fromEntries(left) } };
  for (let i = 0; i < 200; i += 1) assert.notEqual(nextPitch(short, { balls: 0, strikes: 0 }, { random }).code, gone[0], who);

  // A pitch in the engine's hands, swung at: the same swing gives the same ball, and it leaves from where the pitch was.
  const pitch = nextPitch(matchup, { balls: 0, strikes: 0 }, { strikes: true, random });
  assert.ok(PITCH_NAMES[pitch.code] && pitch.mph > 60 && pitch.mph < 108, who);
  const play = buildPlay({ ...replayOf(matchup, { id: 'x' }, { ...pitch, id: 'x', what: 'called' }), pitchRate: 0.65, atPlate: { lead: LEAD } }, park);
  assert.ok(play.contactTime === null && play.atPlate.pressed === null && play.pitchRate === 0.65);
  near(play.pitch.crossing.y, offGround(matchup, pitch.at.z), 0.01, who);
  near(play.pitch.crossing.x, across(matchup, pitch.at.x), 0.01, who);
  const swing = (late) => swingAt({
    table, park, matchup, hitter, path: play, rate: 0.65, aim: { x: play.pitch.crossing.x, y: play.pitch.crossing.y }, pressed: play.crossingTime - LEAD + (late / 1000) * 0.65,
  });
  [-40, 0, 40, 80].forEach((late) => {
    const [one, two] = [swing(late), swing(late)];
    near(one.late, late, 1e-6, who);
    const { exitVelo } = withSwing(play, { pressed: 0, at: one.at, flight: one.flight, foul: one.what === 'foul' });
    assert.equal(exitVelo, one.mph, who); // the engine hands it to the bat's sound
    if (one.what === 'fair') assert.equal(contactVariantFor({ exitVelo, barrel: HARD }), one.mph > HARD ? 'barrel' : one.mph > 90 ? 'muffled' : 'miffed', who);
    assert.deepEqual([one.mph, one.angle, one.spray, one.result, one.feet], [two.mph, two.angle, two.spray, two.result, two.feet], who);
    const pressed = play.crossingTime - LEAD + (late / 1000) * 0.65;
    assert.ok(one.at > pressed, who);
    const hit = withSwing(play, { pressed, at: one.at, flight: one.flight, foul: one.what === 'foul' });
    assert.ok(hit.samples.every((s, i) => !i || s.t >= hit.samples[i - 1].t), `${who}: time runs forward`);
    const gaps = hit.samples.map((s, i) => (i ? Math.hypot(s.x - hit.samples[i - 1].x, s.y - hit.samples[i - 1].y, s.z - hit.samples[i - 1].z) : 0));
    assert.ok(Math.max(...gaps) < 4, `${who}: no jump, ${Math.max(...gaps)}`);
    assert.ok(hit.contactTime === one.at && hit.duration > one.at && hit.foul === (one.what === 'foul'), who);
  });
  const missed = withSwing(play, { pressed: 1, at: 2 });
  assert.ok(missed.contactTime === null && missed.samples === play.samples && missed.swing === 'miss');
});

// The count goes the way a count goes.
const c = (balls, strikes) => ({ balls, strikes });
assert.deepEqual(countAfter(c(1, 1), 'ball'), c(2, 1));
assert.deepEqual(countAfter(c(1, 2), 'foul'), c(1, 2));
assert.deepEqual(countAfter(c(1, 0), 'foul'), c(1, 1));
[[c(3, 0), 'ball'], [c(0, 2), 'called'], [c(0, 2), 'miss'], [c(2, 1), 'fair']].forEach(([from0, what]) => assert.deepEqual(countAfter(from0, what), c(0, 0)));

assert.deepEqual(adviceOf(at(0, 0, 0)), ['Dead center', 'On time']);
assert.deepEqual(adviceOf(at(0, -0.2, -20)), ['Under the ball', 'A touch early']);
assert.deepEqual(adviceOf(at(0.3, 0.1, 80)), ['Off to the side', 'Too late']);

console.log('batting: ok');
