// The real moments' own arithmetic and words, over every one in the bank.
//   npm run selftest:moment
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { teamFor } from './teamStyle.js';
import { endAfter } from './batting.js';
import { DEEP, TWO, beatOf, dieFor, endOf, inningOf, occasionOf, outcomeOf, pct, readMoments, realOf, spotOf, verdictOf, writeMoments } from './moment.js';

const bank = JSON.parse(readFileSync(new URL('../../server/models/moments.json', import.meta.url), 'utf8'));
const fair = (bases, more = {}) => ({ end: 'play', swing: { bases, mph: 100, feet: 300, result: 'Flyout', flight: {}, ...more } });
const grounder = (mph) => fair(0, { mph, feet: null, flight: { grounded: true } });

assert.ok(bank.length >= 300 && new Set(bank.map((m) => m.id)).size === bank.length);

bank.forEach((m) => {
  const who = `${m.id} ${m.batter.name}`;
  assert.ok(teamFor(m.home)?.name && teamFor(m.away)?.name && m.home !== m.away, who);
  assert.ok(m.us <= m.them && m.outs < 3 && m.bases < 8 && m.chance > 0 && m.chance < 1, who);
  const all = {
    K: { end: 'K' }, BB: { end: 'BB' }, single: fair(1), double: fair(2), triple: fair(3), homer: fair(4), slow: grounder(TWO - 1), hard: grounder(TWO),
    shallow: fair(0, { feet: DEEP - 1 }), deep: fair(0, { feet: DEEP }),
  };
  const got = Object.fromEntries(Object.entries(all).map(([k, how]) => [k, outcomeOf(m, how)]));
  Object.entries(got).forEach(([k, o]) => {
    assert.ok(o.chance >= 0 && o.chance <= 1 && o.outs >= m.outs && o.outs <= 3 && o.title && !/undefined|NaN/.test(o.title + o.story), `${who} ${k}: ${o.title}. ${o.story}`);
    // Nobody is lost: everyone who was on, and he himself, is on, in or out.
    const men = (b) => [1, 2, 4].filter((x) => b & x).length;
    const won = m.bottom && m.inning >= 9 && m.us + o.runs > m.them;
    if (o.outs < 3 && !won) assert.equal(men(o.bases) + o.runs + (o.outs - m.outs), men(m.bases) + 1, `${who} ${k}`);
    // The game is over exactly when it is.
    const done = won || (o.outs === 3 && m.inning >= 9 && m.us + o.runs < m.them);
    assert.equal(o.chance === 0 || o.chance === 1, done, `${who} ${k} ${o.chance}`);
    if (done) assert.match(o.story, won ? / win \d/ : / lose \d/, who);
  });
  assert.ok(got.homer.chance >= got.single.chance - 0.05 && got.single.chance > m.chance && m.chance > got.K.chance && got.BB.chance >= m.chance, who);
  assert.equal(got.homer.runs, 1 + [1, 2, 4].filter((x) => m.bases & x).length, who);
  assert.ok(!/undefined|NaN|null/.test([realOf(m), occasionOf(m), inningOf(m), spotOf(m), verdictOf(m, got.K)].join()), realOf(m));
  assert.equal(beatOf(m, { chance: m.real.chance }), 0);
});

// The biggest of them, and the double play that ended the 2025 World Series.
const slam = bank.find((m) => m.id === '775300-83');
assert.equal(occasionOf(slam), 'World Series, Game 1');
assert.equal(occasionOf(bank.find((m) => m.id === '813036-71')), 'NL Championship Series, Game 1');
assert.equal(inningOf(slam), 'Bottom of the 10th');
assert.equal(spotOf(slam), 'Two out, the bases loaded');
assert.equal(realOf(slam), 'Freeman hit a walk-off grand slam, 110 mph off the bat and 413 feet. The Dodgers won 6–3.');
assert.deepEqual([outcomeOf(slam, fair(4)).title, outcomeOf(slam, fair(4)).story], ['Walk-off grand slam', 'The Dodgers win 6–3.']);
assert.deepEqual([outcomeOf(slam, fair(1)).title, outcomeOf(slam, fair(1)).story], ['Walk-off single', 'The Dodgers win 4–3.']);
assert.equal(outcomeOf(slam, { end: 'K' }).story, 'The Dodgers lose 3–2.');
assert.equal(verdictOf(slam, outcomeOf(slam, { end: 'K' })), 'History did better');
assert.equal(verdictOf(slam, outcomeOf(slam, fair(1))), 'You matched history');
const kirk = bank.find((m) => m.id === '813024-99');
assert.equal(endOf(kirk, grounder(100)), 'DP');
assert.equal(endOf(kirk, fair(0, { feet: 320 })), 'SF');
assert.equal(verdictOf(kirk, outcomeOf(kirk, fair(1))), 'You beat history');

assert.deepEqual([['ball', 3, 0], ['ball', 2, 0], ['called', 0, 2], ['miss', 3, 2], ['foul', 0, 2], ['fair', 0, 0]].map(([what, balls, strikes]) => endAfter({ balls, strikes }, what)),
  ['BB', null, 'K', 'K', null, 'play']);

const rolls = (...how) => { const die = dieFor(...how); return [die(), die(), die()]; };
assert.deepEqual(rolls(slam, 1), rolls(slam, 1));
assert.notDeepEqual(rolls(slam, 1), rolls(slam, 2));
assert.notDeepEqual(rolls(slam, 1), rolls(slam, 1, 1));
const many = bank.flatMap((m) => rolls(m, 1));
assert.ok(Math.abs(many.reduce((a, b) => a + b, 0) / many.length - 0.5) < 0.03);

assert.deepEqual([0, 0.002, 0.5, 0.999, 1].map(pct), ['0%', '1%', '50%', '99%', '100%']);
const store = { box: {}, getItem(k) { return this.box[k] ?? null; }, setItem(k, v) { this.box[k] = v; } };
assert.deepEqual(readMoments(store), { at: 0, done: {} });
writeMoments({ at: 3, done: { a: 1 } }, store);
assert.deepEqual(readMoments(store), { at: 3, done: { a: 1 } });
store.box['barrels:moments'] = '{"at":-2,"done":7}';
assert.deepEqual(readMoments(store), { at: 0, done: {} });

console.log('moment: ok');
