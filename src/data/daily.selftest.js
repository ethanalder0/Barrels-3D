/* The daily at-bat: what endings are worth, the grades, the shared luck, the words
   and what a browser keeps. Run: npm run selftest:daily */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FIRST_PITCH, createMatchup, prepareLeague } from './pitchCalling.js';
import {
  ACROSS, UP, averageOf, createDay, drawSpot, finished, gameOf, letterOf, luckFor, markOf, meatOf, prepareDaily, readDaily, replay, shareOf, squareOf, storyOf, titleOf, writeDaily,
} from './daily.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const league = prepareLeague(read('../../public/data/pitch_league.json'));
const tables = prepareDaily(read('../../public/data/daily_tables.json'));
const pairs = read('./pitchCalling.fixture.json');
const skills = read('../../public/data/daily_skill.json');
const men = pairs.map(({ pitcher, batter }) => createMatchup(league, pitcher, batter, gameOf(skills, pitcher, batter)));
const near = (got, want, by, what) => assert.ok(Math.abs(got - want) <= by, `${what}: ${got} is not ${want}`);
const sum = (list) => list.reduce((a, b) => a + b, 0);
const spot = { inning: 8, bases: 1, outs: 1, lead: 1, luck: 11 };

// The chance of winning goes the way it should.
{
  const c = (patch) => tables.chance({ ...spot, ...patch });
  assert.ok(c({ lead: 2 }) > c({}) && c({}) > c({ lead: 0 }) && c({ lead: 0 }) > c({ lead: -1 }), 'more runs');
  assert.ok(c({ outs: 2 }) > c({}) && c({ bases: 0 }) > c({}) && c({ bases: 7 }) < c({ bases: 3 }), 'outs and runners');
  near(tables.chance({ inning: 1, bases: 0, outs: 0, lead: 0 }), 0.5, 0.001, 'level at the start');
  assert.equal(tables.chance({ inning: 9, bases: 0, outs: 3, lead: 1 }), 1, 'the last out with a lead is the game');
  // Every list of moves is one, and no move loses a man or a run.
  Object.entries(tables.moves).forEach(([key, ends]) => {
    const [bases, outs] = key.split('').map(Number);
    ['GO', 'AO', '1B', 'XB'].forEach((end) => {
      near(sum(ends[end].map((m) => m[0])), 1, 0.001, `${key} ${end}`);
      ends[end].forEach(([, b, o, r]) => assert.ok(o >= outs && o <= 3 && r <= 3 && (o === 3 || (b & 1) + ((b >> 1) & 1) + (b >> 2) + r + (o - outs) <= (bases & 1) + ((bases >> 1) & 1) + (bases >> 2) + 1), `${key} ${end}`));
    });
  });
}

men.forEach((matchup) => {
  const day = createDay(league, tables, matchup, spot);
  const { worth } = day;
  const who = `${matchup.pitcher.id} to ${matchup.batter.id}`;
  // With a man on first and one out, a ground ball out is worth more than a strikeout.
  assert.ok(worth.GO > worth.K && worth.K > day.chance && worth.BB < day.chance && worth.HR < worth.XB && worth.XB < worth['1B'], who);

  const first = FIRST_PITCH(matchup.types);
  const all = day.options(first);
  assert.equal(all.length, matchup.types.length * 25, who);
  assert.ok(all[0].beats === 100 && all.at(-1).beats === 0 && all.every((c, i) => !i || c.beats <= all[i - 1].beats), who);
  // The value of the at-bat to come is about what the at-bat is worth now, a little better for good calls.
  assert.ok(all[0].value > day.chance - 0.06 && all[0].value < day.chance + 0.12, `${who}: ${all[0].value} from ${day.chance}`);

  // Hitters catch on: the same call again, in the same count, does worse.
  const heart = { type: 0, cell: [2, 2] };
  const now = { last: 1, balls: 1, strikes: 1, used: matchup.types.map((_, i) => (i ? 0 : 2)) };
  const beats = (cells) => day.options(now, cells).find((c) => c.type === 0 && c.cell[0] === 3 && c.cell[1] === 1).beats;
  assert.ok(beats([[3, 1], [3, 1]]) < beats([[0, 0], [4, 4]]), `${who}: a spot gone back to`);

  // The same calls give the same at-bat, and one more goes on from it.
  const calls = Array.from({ length: 30 }, (_, i) => [matchup.types[i % matchup.types.length], i % 5, (i * 2) % 5]);
  const whole = replay(day, calls);
  assert.ok(whole.over && whole.pitches.at(-1).after && whole.pitches.length < 30, who);
  assert.deepEqual(replay(day, calls), whole, `${who}: again`);
  const some = replay(day, calls.slice(0, whole.pitches.length - 1));
  assert.ok(!some.over);
  assert.deepEqual(some.pitches, whole.pitches.slice(0, -1), `${who}: part way`);
  assert.equal(replay(day, [['ZZ', 0, 0]]).pitches.length, 0, 'a pitch he does not have');
  assert.equal(replay(day, [[matchup.types[0], 9, 0]]).pitches.length, 0, 'a square there is not');
  assert.ok(day.play(first, heart, 0).beats >= 0);
});

// Skill: a better arm misses by less, a better bat makes more of a mistake, and a pitch on the corner is left alone.
{
  const { pitcher, batter } = pairs[0];
  const made = (arm, bat) => gameOf({ pitchers: { [pitcher.id]: [...arm, 50] }, batters: { [batter.id]: [...bat, 50] } }, pitcher, batter);
  const stray = (command) => made([command, 50], [50, 50]).miss('SL')[0];
  assert.ok(stray(95) < stray(50) && stray(50) < stray(5));
  assert.ok(meatOf('SL', 0, 0.62) === 1 && meatOf('SL', 0, 0.9) > meatOf('FF', 0, 0.9) && meatOf('FF', 0.8, 0.1) < 0.05);
  /** A slider or whatever he throws second, on 1-1, thrown exactly there: how often it is a homer, and a hit. */
  const thrown = (game, target) => {
    const m = createMatchup(league, pitcher, batter, { ...game, miss: () => [0.01, 0.01] });
    const o = m.oddsOf({ last: 1, balls: 1, strikes: 1 }, { type: 1, target });
    return [o[8], o[6] + o[7] + o[8]];
  };
  const [heart, corner] = [{ x: 0, z: 0.6 }, { x: 0.75, z: 0 }];
  const plain = { lift: () => ({}) };
  const [real, weak, strong] = [plain, made([50, 90], [10, 10]), made([50, 10], [95, 95])].map((g) => thrown(g, heart));
  assert.ok(real[0] < weak[0] && weak[0] * 1.8 < strong[0] && real[1] < weak[1] && weak[1] < strong[1], 'a mistake costs more against a good bat');
  near(thrown(made([50, 10], [95, 95]), corner)[1], thrown(plain, corner)[1], 0.02, 'a pitch on the corner is as it was');
  assert.ok(createMatchup(league, pitcher, batter, gameOf({ pitchers: {}, batters: {} }, pitcher, batter)).miss.flat().every((v) => v > 0.3 && v < 4), 'nobody rated');
}

// Practice's situations are ones there could be.
{
  const die = luckFor(3, 3);
  for (let i = 0; i < 400; i += 1) {
    const s = drawSpot(die, i % 2 ? 'reliever' : 'starter');
    assert.ok(s.inning >= 5 && s.inning <= 9 && s.outs < 3 && s.bases < 8 && s.lead <= 2 && s.lead >= (s.inning === 9 ? 0 : -1) && tables.moves[`${s.bases}${s.outs}`]);
  }
}

// What is dealt is what the odds say, for the ends the daily adds, and it all fits together.
{
  const day = createDay(league, tables, men[2], { ...spot, bases: 5 }); // Webb, a ground ball pitcher
  const state = { last: 1, balls: 0, strikes: 2, used: men[2].types.map((_, i) => (i ? 0 : 2)) };
  const N = 12000;
  const got = {};
  let often = null;
  const seen = new Set();
  for (let luck = 0; luck < N; luck += 1) {
    day.spot.luck = luck;
    const p = day.play(state, { type: 0, cell: [2, 1] }, 2);
    if (!p.after) continue;
    const { how, runs, outs, bases, lead, twice, chance } = p.after;
    got[how] = (got[how] ?? 0) + 1;
    if (twice) { got.twice = (got.twice ?? 0) + 1; often = p.after.often; }
    assert.equal(lead, spot.lead - runs);
    assert.ok(chance >= 0 && chance <= 1);
    assert.equal(Boolean(p.ball), ['GO', 'AO', '1B', 'XB', 'HR'].includes(how), how);
    if (how === 'GO') assert.equal(p.ball.kind, 'ground_ball');
    if (how === 'AO') assert.notEqual(p.ball.kind, 'ground_ball');
    if (p.ball?.result === 'Sacrifice fly') assert.ok(p.ball.feet >= 250 && runs === 1 && outs > spot.outs);
    if (how === 'HR') assert.ok(runs === 3 && bases === 0);
    assert.ok(titleOf(p).length > 3);
    const story = storyOf(day.spot, p, 'Giants', 'Dodgers');
    assert.ok(!/undefined|NaN|null/.test(story), story);
    seen.add(story);
  }
  near(got.twice / N, often, 4 * Math.sqrt((often * (1 - often)) / N) + 0.001, 'double plays');
  assert.ok(seen.size > 8);
  if (process.argv.includes('--say')) console.log([...seen].join('\n'));
}

// Luck: even, the same every time, and another day's is another.
{
  const draws = Array.from({ length: 20000 }, (_, i) => luckFor(i, 0)());
  near(sum(draws) / draws.length, 0.5, 0.01, 'luck is fair');
  const [a, b] = [luckFor(5, 1), luckFor(5, 1)];
  assert.deepEqual([a(), a(), a()], [b(), b(), b()]);
  assert.notEqual(luckFor(5, 1)(), luckFor(5, 2)());
  assert.notEqual(luckFor(5, 1)(), luckFor(6, 1)());
}

// Words.
assert.equal(squareOf([2, 2]), 'down the middle');
assert.equal(squareOf([3, 1]), 'low and away');
assert.equal(squareOf([2, 0]), 'under the zone');
assert.equal(squareOf([4, 0]), 'under the zone, away');
assert.equal(squareOf([0, 2]), 'off the plate, in');
assert.equal(new Set(UP.flatMap((_, j) => ACROSS.map((__, i) => squareOf([i, j])))).size, 21, 'only the corners off the zone share a name');
assert.deepEqual([markOf(75), markOf(74), markOf(39)], ['Good', 'Fair', 'Poor']);
assert.deepEqual([100, 90, 89, 60, 45, 44].map(letterOf), ['A', 'A', 'B', 'C', 'D', 'F']);
assert.equal(averageOf([{ beats: 100 }, { beats: 51 }]), 76);
assert.equal(shareOf({ date: '2026-12-29', pitches: [{ beats: 90 }, { beats: 50 }, { beats: 3 }], title: 'Walk', letter: 'D', url: 'u' }), 'Barrels 3D, December 29\nWalk. My calls: D\n🟩🟨🟥\nu');

// What a browser keeps.
{
  const box = new Map();
  const store = { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, v) };
  const blocked = { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); } };
  assert.deepEqual(readDaily('2027-01-01', 7, store), { date: '2027-01-01', luck: 7, calls: [], streak: 0, last: null });
  let kept = finished({ ...readDaily('2027-01-01', 7, store), calls: [['FF', 2, 2]] });
  assert.equal(finished(kept), kept, 'a day counts once');
  writeDaily(kept, store);
  assert.deepEqual(readDaily('2027-01-01', 7, store).calls, [['FF', 2, 2]]);
  const other = readDaily('2027-01-01', 8, store);
  assert.deepEqual([other.calls, other.streak], [[], 1], 'calls on an at-bat since changed are not played on the new one');
  const next = readDaily('2027-01-02', 7, store);
  assert.deepEqual([next.calls, next.streak], [[], 1], 'a new day, and the row goes on');
  kept = finished(next);
  assert.equal(kept.streak, 2);
  writeDaily(kept, store);
  assert.equal(readDaily('2027-01-04', 7, store).streak, 0, 'a day missed ends it');
  assert.equal(finished(readDaily('2027-01-04', 7, store)).streak, 1);
  box.set('barrels:daily', '{"date":5}');
  assert.equal(readDaily('2027-01-01', 7, store).streak, 0);
  box.set('barrels:daily', 'junk');
  assert.equal(readDaily('2027-01-01', 7, store).streak, 0);
  assert.equal(readDaily('2027-01-01', 7, blocked).streak, 0);
  writeDaily(kept, blocked);
}

console.log('daily at-bat: ok');
