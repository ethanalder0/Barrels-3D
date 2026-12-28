/* ---------------------------------------------------------------------------
   node src/data/runPrevention.selftest.js

   The run prevention page: the adding up, the slider, and no coming back.
--------------------------------------------------------------------------- */

import {
  INITIAL_RUNS, blankLineup, clubLineup, fieldersFor, inningsOf, lastName, lineupOf, ordinal, outings, pitchersFor,
  prepareRuns, ranking, rate, score, signed, withPitcher, withoutPitcher,
} from './runPrevention.js';

let failures = 0;
function check(label, ok, detail = '') {
  if (!ok) failures += 1;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${label}${detail ? `   ${detail}` : ''}`);
}
const near = (a, b, by = 1e-9) => Math.abs(a - b) < by;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const pen = (team, from) => Array.from({ length: 8 }, (_, i) => ({ id: `${team}r${i + 1}`, name: `R ${team}${i + 1}`, team, fipMinus: from + 4 * i, starter: false }));
const club = (team, at) => ({ best: { SS: `${team}ss` }, regulars: { SS: `${team}old` }, ace: `${team}ace`, pen: pen(team).map((p) => p.id), park: at });
const data = prepareRuns({
  runsPerNine: 4.5,
  tiring: { perInning: 0.14, middle: 3.2, relief: 0.77, short: 2, long: 5 },
  fielders: ['AAA', 'BBB'].flatMap((t, i) => [
    { id: `${t}ss`, name: `${t} Short`, team: t, at: { SS: 16.2 - 8.1 * i, '2B': 5 } }, { id: `${t}old`, name: `${t} Old`, team: t, at: { SS: -16.2 } }]),
  pitchers: [
    { id: 'AAAace', name: 'A Ace', team: 'AAA', fipMinus: 70, starter: true }, { id: 'BBBace', name: 'B Ace', team: 'BBB', fipMinus: 75, starter: true },
    ...pen('AAA', 100), ...pen('BBB', 70)],
  teams: { AAA: club('AAA', 1.1), BBB: club('BBB', 0.9) },
  everyone: { best: { SS: 'AAAss' }, ace: 'AAAace', pen: pen('BBB').map((p) => p.id) },
});
const ace = data.byId.pitcher.get('AAAace');
const closer = data.byId.pitcher.get('BBBr1');

console.log('the runs');
check('a starter is himself in the middle of a start', near(rate(data, ace, 3.2, 6), 4.5 * 0.7));
check('and loses a little every inning', near(rate(data, ace, 6, 6) - rate(data, ace, 5, 6), 0.14));
check('a reliever is himself for one inning', near(rate(data, closer, 1, 1), 4.5 * 0.7));
check('an ace gains by relieving, once', near(rate(data, ace, 1, 1), 4.5 * 0.7 - 0.77));
check('a closer asked for six loses it', near(rate(data, closer, 3.2, 6), 4.5 * 0.7 + 0.77));
const average = (p, length) => Array.from({ length }, (_, i) => rate(data, p, i + 1, length)).reduce((a, b) => a + b) / length;
check('every extra inning costs, whoever he is', [ace, closer].every((p) => [2, 3, 4, 5, 6, 7, 8, 9].every((n) => average(p, n) > average(p, n - 1))));

console.log('a lineup');
const blank = score(data, {}, blankLineup().arms);
check('nobody anywhere is an average team', near(blank.total, 4.5) && blank.each.length === 9 && near(blank.starter + blank.bullpen + blank.defense, 0));
const full = clubLineup(data, 'AAA', INITIAL_RUNS);
const got = score(data, full.field, full.arms, 1.1);
check('the parts add up to the difference', near(got.average - got.total, got.starter + got.bullpen + got.defense), got.total.toFixed(2));
check('a glove is his season over 162 games', near(got.defense, (16.2 / 162) * 1.1));
check('the ace, then the bullpen, its best last', same(full.arms, [...Array(6).fill('AAAace'), 'AAAr3', 'AAAr2', 'AAAr1']));
check('one inning needs all eight', same(clubLineup(data, 'AAA', { ...INITIAL_RUNS, innings: 1 }).arms.slice(0, 3), ['AAAace', 'AAAr8', 'AAAr7']));
check('nine needs none', outings(clubLineup(data, 'AAA', { ...INITIAL_RUNS, innings: 9 }).arms).length === 1);
check('regulars', clubLineup(data, 'BBB', { ...INITIAL_RUNS, gloves: 'regulars' }).field.SS === 'BBBold');

console.log('the slider');
const custom = [...Array(6).fill('AAAace'), 'BBBr1', 'BBBr1', 'BBBr2'];
const spares = data.teams.BBB.pen;
check('sooner: the best left cover, best last', same(inningsOf(custom, 4, spares), [...Array(4).fill('AAAace'), 'BBBr4', 'BBBr3', 'BBBr1', 'BBBr1', 'BBBr2']));
check('longer: he takes their innings', same(inningsOf(custom, 8, spares), [...Array(8).fill('AAAace'), 'BBBr2']));
check('out of arms is an average one', same(inningsOf(custom, 4), [...Array(4).fill('AAAace'), null, null, 'BBBr1', 'BBBr1', 'BBBr2']));
check('no starter, nothing to move', same(inningsOf(blankLineup().arms, 3), blankLineup().arms));
for (let n = 1; n <= 9; n += 1) {
  const arms = inningsOf(custom, n, spares);
  const ids = outings(arms).map((o) => o.id).filter(Boolean);
  if (new Set(ids).size !== ids.length || arms.length !== 9) check(`nobody comes back at ${n}`, false, arms.join());
}
const order = (innings) => ranking(data, { ...INITIAL_RUNS, innings }).map((r) => r.team);
check('a long start favors the ace', order(9)[0] === 'AAA');
check('a short one favors the deep bullpen', order(1)[0] === 'BBB');
const home = ranking(data, { ...INITIAL_RUNS, park: 'own' });
check('each in its own park', near(home.find((r) => r.team === 'BBB').average, 4.05) && near(home.find((r) => r.team === 'AAA').average, 4.95));

console.log('what is showing');
check('at first, the best team there is', lineupOf(data, INITIAL_RUNS, 'BBB').team === 'BBB' && !lineupOf(data, INITIAL_RUNS, 'BBB').custom);
const changed = lineupOf(data, { ...INITIAL_RUNS, team: 'BBB', field: {}, arms: custom, innings: 5 }, 'AAA');
check('a changed one keeps its club’s bullpen', changed.custom && changed.arms[5 - 0] === 'BBBr3', changed.arms.join());

console.log('picking');
check('he takes the rest of the outing', same(withPitcher(full.arms, 4, 'BBBr1', 6), [...Array(4).fill('AAAace'), 'BBBr1', 'BBBr1', 'AAAr3', 'AAAr2', 'AAAr1']));
check('the man before stays on for one more', same(withPitcher(full.arms, 6, 'AAAace', 6).slice(5), ['AAAace', 'AAAace', 'AAAr2', 'AAAr1']));
check('nobody comes back', withPitcher(full.arms, 7, 'AAAace', 6) === null && withPitcher(full.arms, 8, 'AAAr3', 6) === null);
check('the next man can come in early', same(withPitcher(full.arms, 5, 'AAAr3', 6).slice(4), ['AAAace', 'AAAr3', 'AAAr3', 'AAAr2', 'AAAr1']));
check('the first man in is the starter', same(withPitcher(blankLineup().arms, 0, 'AAAace', 6), [...Array(6).fill('AAAace'), null, null, null]));
check('later ones take an inning', same(withPitcher(blankLineup().arms, 7, 'AAAr1', 6).map(Boolean), [0, 0, 0, 0, 0, 0, 0, 1, 0].map(Boolean)));
check('taken out for the rest of it', same(withoutPitcher(full.arms, 4), [...Array(4).fill('AAAace'), null, null, 'AAAr3', 'AAAr2', 'AAAr1']));
const list = pitchersFor(data, full.arms, 8, 6);
check('the list knows who has left', list.find((r) => r.player.id === 'AAAace').left && !list.find((r) => r.player.id === 'AAAr1').left && list.length === data.pitchers.length);
check('and is in order', list.every((r, i) => !i || r.value >= list[i - 1].value));
const shorts = fieldersFor(data, { SS: 'BBBss', '2B': 'AAAss' }, 'SS');
check('fielders: here, elsewhere, free', shorts[0].elsewhere === '2B' && shorts[1].on && shorts[2].elsewhere === null && shorts.length === 4);

console.log('words');
check('last names', lastName('Bobby Witt Jr.') === 'Witt' && lastName('Elly De La Cruz') === 'De La Cruz' && lastName('Ichiro') === 'Ichiro');
check('signs', signed(0.004) === '0.00' && signed(-0.004) === '0.00' && signed(1.5) === '+1.50' && signed(-13.4, 0) === '−13');
check('ordinals', ['1st', '2nd', '3rd', '4th', '11th', '12th', '21st', '30th'].join() === [1, 2, 3, 4, 11, 12, 21, 30].map(ordinal).join());

console.log(failures ? `\n${failures} FAILED` : '\nAll run prevention checks passed.');
process.exit(failures ? 1 : 0);
