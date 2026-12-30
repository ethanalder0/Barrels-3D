// The daily's one try: what is kept, what leaving the page does, the record and the share text.
//   npm run selftest:today
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beatOf, outcomeOf, verdictOf } from './moment.js';
import { beatIt, codeOf, daysFrom, isLine } from './dailyStats.js';
import { counted, fresh, howOf, joined, matchOf, outcomeOn, pitched, readDays, readToday, recordOf, resumed, shareOf, stateOf, throwing, writeDays, writeToday } from './today.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const bank = read('../../server/models/moments.json');
const { start, ids } = read('../../server/models/moment_days.json');
const box = (text = null) => ({ text, getItem() { return this.text; }, setItem(_, v) { this.text = v; } });
const DAY = '2027-01-05';
const swing = (what, more = {}) => ({ what, result: 'Single', bases: 1, mph: 101.23, angle: 12, feet: 250, off: 0.1, over: 0, across: 0.1, late: 3, pitch: { code: 'FF', mph: 95, at: {} }, flight: { grounded: false, samples: [1, 2] }, ...more });

// Every moment has a day, and only one.
assert.match(start, /^\d{4}-\d{2}-\d{2}$/);
assert.deepEqual([...ids].sort(), bank.map((m) => m.id).sort());
const at = ids.map((id) => bank.find((m) => m.id === id));
at.forEach((m, i) => at.slice(i + 1, i + 6).forEach((o) => assert.ok(m.batter.id !== o.batter.id && m.pitcher.id !== o.pitcher.id && m.id.split('-')[0] !== o.id.split('-')[0], `${m.id} and ${o.id} are days apart`)));

// Pitches add up to a count and an end.
assert.deepEqual(stateOf([]), { count: { balls: 0, strikes: 0 }, end: null });
assert.deepEqual(stateOf(['ball', 'called', 'foul', 'foul', 'foul']), { count: { balls: 1, strikes: 2 }, end: null });
assert.equal(stateOf(['called', 'miss', 'foul', 'miss']).end, 'K');
assert.equal(stateOf(['ball', 'ball', 'called', 'ball', 'ball']).end, 'BB');
assert.equal(stateOf(['fair']).end, 'play');

// Leaving with a pitch on its way takes it: no second look.
const none = { today: fresh(DAY, 'x'), days: {} };
assert.equal(resumed(none, () => assert.fail('nothing was thrown')), none);
let kept = pitched(throwing(none, 1), 'called', null);
assert.equal(resumed(kept, () => assert.fail('that one is settled')), kept);
kept = resumed(throwing(kept, 2), (count, n) => { assert.deepEqual([count, n], [{ balls: 0, strikes: 1 }, 2]); return true; });
assert.deepEqual(kept.today.whats, ['called', 'called']);
kept = resumed(throwing(kept, 3), () => true);
assert.deepEqual(howOf(kept.today), { end: 'K', swing: null }, 'and can strike him out');

// Leaving once it is hit keeps the ball that was hit, but not its whole flight.
const store = box();
let hit = pitched(throwing({ today: fresh(DAY, 'x'), days: {} }, 1), 'fair', swing('fair'));
writeToday(hit, store);
assert.ok(store.text.length < 500 && !store.text.includes('samples'));
assert.deepEqual(readToday(DAY, 'x', store), hit);
assert.equal(howOf(readToday(DAY, 'x', store).today).swing.bases, 1);
assert.equal(resumed(hit, () => assert.fail()), hit);

// Another day, or another moment on that day, starts clean and keeps the record.
const kirk = bank.find((m) => m.id === '813024-99');
hit = counted(hit, kirk);
assert.deepEqual(hit.days[DAY], { end: '1B', runs: 1, whats: 'p', before: kirk.chance, after: kirk.ends['1B'][3], real: 0, mph: 101.2, angle: 12, feet: 250 });
assert.equal(counted(hit, kirk), hit, 'a day counts once');
assert.equal(counted(none, kirk), none, 'and not before it is over');
writeToday(hit, store);
assert.deepEqual(readToday('2027-01-06', 'y', store), { today: fresh('2027-01-06', 'y'), days: hit.days });
assert.deepEqual(readToday(DAY, 'y', store).today, fresh(DAY, 'y'));

// Another tab's days are not written over, and a day taken out stays out.
writeToday({ today: fresh('2027-01-06', 'y'), days: {} }, store);
assert.deepEqual(readDays(store), hit.days);
writeToday({ today: fresh(DAY, 'x'), days: {} }, store, DAY);
assert.deepEqual(readDays(store), {});

// From one device to another: the days join up, and the one that was played there is over here.
const there = box();
writeToday(throwing({ today: fresh(DAY, 'x'), days: {} }, 1), there);
const both = joined({ '2027-01-04': hit.days[DAY] }, daysFrom(codeOf(hit.days)));
assert.equal(both.added, 1);
assert.ok(writeDays(both.days, there));
assert.equal(readToday(DAY, 'x', there).today.thrown, 1, 'the at-bat that is on stays');
assert.ok(readToday(DAY, 'x', there).days[DAY]);
assert.deepEqual(joined(both.days, { '2027-01-04': { ...hit.days[DAY], end: 'HR' } }), { days: both.days, added: 0 }, 'the one that is here wins');

// Every moment, every way it can end: the day kept says just what the at-bat did.
const quick = (bases, more = {}) => swing('fair', { bases, ...more });
bank.forEach((m) => [
  ['miss', 'miss', 'miss'], ['ball', 'ball', 'ball', 'ball'], quick(1), quick(2), quick(4), quick(0, { result: 'Groundout', mph: 84.96, angle: -5.01, feet: null, flight: { grounded: true } }),
  quick(0, { result: 'Groundout', mph: 99.99, angle: 3, feet: 20, flight: { grounded: true } }), quick(0, { result: 'Lineout', angle: 24.97, feet: 249.9 }),
  quick(0, { result: 'Flyout', angle: 25.01, feet: 250 }), quick(0, { result: 'Pop out', angle: 50.02, feet: 90 }),
].forEach((how) => {
  let k = { today: fresh(DAY, m.id), days: {} };
  if (Array.isArray(how)) how.forEach((w) => { k = pitched(k, w, null); });
  else k = pitched(k, 'fair', how);
  const outcome = outcomeOf(m, howOf(k.today));
  const line = counted(k, m).days[DAY];
  assert.ok(isLine(line), JSON.stringify(line));
  assert.deepEqual(outcomeOn(m, line), outcome, `${m.id} ${JSON.stringify(line)}`);
  assert.equal(beatIt(line), beatOf(m, outcome));
  assert.deepEqual(daysFrom(codeOf({ [DAY]: line })), { [DAY]: line });
  assert.equal(matchOf(line.after > line.before, beatIt(line)).toLowerCase().replace('same as', 'the same as'), verdictOf(m, outcome).toLowerCase().replace('you ', ''));
}));
for (const bad of [null, '', '7', '{', '[]', '{"today":{"date":"2027-01-05","id":"x","thrown":1,"whats":["fair"]}}', '{"today":{"date":"2027-01-05","id":"x","thrown":1,"whats":["homer"]},"days":{"soon":1}}']) {
  assert.deepEqual(readToday(DAY, 'x', box(bad)), { today: fresh(DAY, 'x'), days: {} }, String(bad));
}
assert.deepEqual(readToday(DAY, 'x', { getItem() { throw new Error('blocked'); } }).days, {});

// Days in a row, over the end of a month, and still standing the morning after.
const one = (after, real) => ({ ...hit.days[DAY], before: 0.4, after, real });
const days = { '2026-12-28': one(0.6, 0), '2026-12-30': one(0.2, 0.2), '2026-12-31': one(0.6, 1), '2027-01-01': one(0.6, 0) };
assert.deepEqual(recordOf(days, '2027-01-01'), { played: 4, came: 3, beat: 2, streak: 3 });
assert.equal(recordOf(days, '2027-01-02').streak, 3);
assert.equal(recordOf(days, '2027-01-03').streak, 0);

// What is shared says how it went, and nothing about how the real one did.
const share = (whats, how) => {
  const over = counted({ today: { ...fresh(DAY, kirk.id), whats, swing: how }, days: {} }, kirk);
  return shareOf({ number: 1, moment: kirk, line: over.days[DAY], url: 'barrels3d.app/daily' }).split('\n');
};
const single = share(['ball', 'foul', 'miss', 'fair'], swing('fair'));
assert.deepEqual(single.slice(0, 4), ['Barrels 3D daily, number 1', 'World Series, Game 7', 'Bottom of the 11th, one out, runners on first and third', '⬜🟨🟥🟩 Single, 101 mph']);
assert.match(single[4], /^Beat history\. TOR chance of winning: \d+% to \d+%$/);
assert.equal(share(['called', 'called', 'miss'], null)[3], '🟥🟥🟥 Strikeout');
bank.forEach((m) => {
  const { days: over } = counted({ today: { ...fresh(DAY, m.id), whats: ['ball', 'ball', 'ball', 'ball'] }, days: {} }, m);
  assert.doesNotMatch(shareOf({ number: 2, moment: m, line: over[DAY], url: 'u' }), /undefined|NaN|null/);
});

console.log(`the daily's one try: ${ids.length} days of moments, leaving, the record and sharing ok`);
