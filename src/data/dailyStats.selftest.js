// The daily's stats and its backup code.
//   npm run selftest:dailystats
import assert from 'node:assert/strict';
import { beatIt, cameThrough, codeOf, daysFrom, isDay, isLine, rate, signed, statsOf, streaks } from './dailyStats.js';

const play = (end, more = {}) => ({ end, runs: 0, whats: 'bcp', before: 0.4, after: 0.2, real: 0, mph: 90.1, angle: 12.3, feet: 200, ...more });
const quiet = (end, more = {}) => ({ end, runs: 0, whats: end === 'BB' ? 'bbbb' : 'cfmm', before: 0.4, after: 0.2, real: 0, ...more });

// A line worked out by hand: 8 up, a walk and a sacrifice fly out of the at-bats, 3 for 6.
const days = {
  '2026-12-30': play('HR', { runs: 3, after: 1, mph: 105.6, angle: 26.8, feet: 414 }),
  '2026-12-31': play('1B', { after: 0.55, runs: 1 }),
  '2027-01-01': play('2B', { after: 0.7, real: 1 }),
  '2027-01-03': quiet('BB', { after: 0.5 }),
  '2027-01-04': quiet('K'),
  '2027-01-05': play('SF', { after: 0.45, runs: 1, feet: 301 }),
  '2027-01-06': play('DP', { after: 0, runs: 1, angle: -12.4, feet: null, mph: 99 }),
  '2027-01-07': play('FO', { real: 0.2 }),
};
const s = statsOf(days);
assert.deepEqual([s.pa, s.ab, s.hits, s.doubles, s.hr, s.bb, s.k, s.rbi, s.walkOffs], [8, 6, 3, 1, 1, 1, 1, 5, 1]);
assert.deepEqual([s.avg, s.obp, s.slg].map(rate), ['.500', '.500', '1.167']);
assert.equal(rate(s.woba), rate((0.69 + 0.88 + 1.25 + 2.04) / 8));
assert.ok(Math.abs(s.added - 0.4) < 1e-9 && Math.abs(s.theirs - -2) < 1e-9, `${s.added} ${s.theirs}`);
assert.ok(Math.abs(s.race.at(-1).you - s.added) < 1e-9 && Math.abs(s.race.at(-1).them - s.theirs) < 1e-9);
assert.deepEqual([s.hardest.mph, s.longest.feet, s.came], [105.6, 414, 5]);
assert.equal(s.missed, 2 / 9, 'two misses in nine swings: six in play, a foul and two misses');
assert.equal(s.hardHit, 2 / 6);
assert.deepEqual(streaks(days, '2027-01-08'), { now: 5, best: 5 });
assert.deepEqual(streaks(days, '2027-01-09'), { now: 0, best: 5 });
assert.deepEqual([beatIt(days['2027-01-01']), beatIt(days['2027-01-07']), beatIt(days['2026-12-30']), cameThrough(days['2027-01-04'])], [-1, 0, 1, false]);

const none = statsOf({});
assert.deepEqual([none.pa, none.avg, none.woba, none.missed, none.hardest, rate(none.avg)], [0, null, null, null, null, '–']);
assert.deepEqual([signed(1.236), signed(-0.4), signed(-0.001), signed(0.6, 0)], ['+1.24', '−0.40', '0.00', '+1']);
assert.ok(isDay('2027-02-28') && !isDay('2027-02-30') && !isDay('soon') && !isDay(null));
assert.ok(!isLine([1, 1]) && !isLine(null) && !isLine({ ...play('1B'), mph: undefined }) && !isLine({ ...play('1B'), after: 2 }) && !isLine(quiet('XX')));

// There and back, as it was.
const code = codeOf(days);
assert.match(code, /^B3D1-[\w-]+$/);
assert.deepEqual(daysFrom(code), days);
assert.deepEqual(daysFrom(codeOf({})), {});
assert.deepEqual(daysFrom(codeOf({ ...days, '2027-02-01': [1, 1], soon: play('HR') })), days, 'what is not a day is left out');

// However it was sent: wrapped, in a sentence, on lines of its own.
assert.deepEqual(daysFrom(`  ${code.replace(/(.{30})/g, '$1\n')}  `), days);
assert.deepEqual(daysFrom(`here is my code ${code} see you there`), days);

// A part of one, or one with a letter wrong, is never taken for the whole.
for (let n = 6; n < code.length; n += 1) assert.throws(() => daysFrom(code.slice(0, n)), /missing/, `${n}`);
for (let n = 5; n < code.length - 2; n += 3) assert.throws(() => daysFrom(`${code.slice(0, n)}${code[n] === 'Q' ? 'R' : 'Q'}${code.slice(n + 1)}`), /missing/, `${n}`);
for (const bad of ['', 'hello', 'B3D1', 'B3D2-abcdef']) assert.throws(() => daysFrom(bad), /not a Barrels 3D code/);

// Two years of them, of every kind and at the edges of what there can be.
const lots = {};
const ends = ['K', 'BB', '1B', '2B', 'HR', 'GO', 'DP', 'FO', 'SF'];
for (let i = 0; i < 730; i += 1) {
  const end = ends[i % 9];
  const more = { before: (i * 7 % 1001) / 1000, after: (i * 13 % 1001) / 1000, real: (i * 29 % 1001) / 1000, runs: i % 5, whats: 'bcmfp'.repeat(25).slice(i % 5, (i % 5) + 1 + (i % 120)) };
  lots[new Date(Date.UTC(2026, 11, 30 + i * (i % 50 ? 1 : 1))).toISOString().slice(0, 10)] = end === 'K' || end === 'BB' ? quiet(end, more)
    : play(end, { ...more, mph: (300 + (i * 11) % 900) / 10, angle: ((i * 17) % 1800 - 900) / 10, feet: i % 4 ? (i * 3) % 600 : null });
}
assert.deepEqual(daysFrom(codeOf(lots)), lots);
const year = Object.fromEntries(Object.keys(lots).slice(0, 365).map((d, i) => [d, i % 3 ? play('GO', { whats: 'bcfp' }) : quiet('K')]));
console.log(`the daily's stats: the line, streaks and backup code ok (a day is ${codeOf({ '2027-01-01': play('1B') }).length} letters, a year ${codeOf(year).length})`);
