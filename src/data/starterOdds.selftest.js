/* ---------------------------------------------------------------------------
   node src/data/starterOdds.selftest.js

   The Starter Converter's arithmetic, and the figures its text quotes.
--------------------------------------------------------------------------- */

import { readFileSync } from 'node:fs';
import { ROWS, TIERS, bandsOf, frameOf, hundredTries, inHundred, placeNames, tierOf, tryText, warText, whoLine } from './starterOdds.js';

let failures = 0;
function check(label, ok, detail = '') {
  if (!ok) failures += 1;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${label}${detail ? `   ${detail}` : ''}`);
}
const count = (tries, tier) => tries.filter((t) => t === tier).length;

console.log('a hundred tries');
const miller = hundredTries({ decent: 0.687, good: 0.457, great: 0.178 });
check('always a hundred', miller.length === 100);
check('great, then the rest of good, then the rest of decent',
  count(miller, 'great') === 18 && count(miller, 'good') === 28 && count(miller, 'decent') === 23 && count(miller, 'short') === 31);
check('best first', miller[0] === 'great' && miller[17] === 'great' && miller[18] === 'good' && miller[99] === 'short');
const walker = hundredTries({ decent: 0.137, good: 0.041, great: 0.004 });
check('a chance under one in 200 fills no ball', count(walker, 'great') === 0 && walker[0] === 'good');
check('and reads as under 1', inHundred(0.004) === '<1' && inHundred(0) === '<1' && inHundred(0.137) === '14');
check('no chance at all is a hundred misses', count(hundredTries({ decent: 0, good: 0, great: 0 }), 'short') === 100);

console.log('who he is');
const him = { age: 28, minors: false };
check('on a club', whoLine(him, 'Padres', 2027) === 'Padres, age 28 in 2027');
check('in the minors', whoLine({ ...him, minors: true }, 'Royals', 2027) === 'Royals minors, age 28 in 2027');
check('a free agent', whoLine(him, undefined, 2027) === 'Free agent, age 28 in 2027');
check('not called one when the clubs are not known', whoLine(him, undefined, 2027, false) === 'Age 28 in 2027');
check('a true minus', warText(-0.5) === '−0.5' && warText(4) === '4.0');

console.log('the figures in the text');
const report = JSON.parse(readFileSync(new URL('./starterOddsReport.json', import.meta.url)));
const model = JSON.parse(readFileSync(new URL('../../server/models/starter_odds.json', import.meta.url)));
check('are from the model the server runs', report.tries.n === model.examples.tries && report.through === model.through
  && JSON.stringify(report.quarters) === JSON.stringify(model.backtest.leftOut.quarters));
check('count the tries', TIERS.every((t) => report.tries[t.id] > 0) && report.tries.great < report.tries.good && report.tries.good < report.tries.decent);
check('most tries fail, as the page says', report.tries.decent / report.tries.n < 0.3);
check('it beats the average, as the page says', report.vsAverage.ci95[1] < 0 && report.pastOnly.vsAverage.ci95[1] < 0 && report.vsPastFip.ci95[1] < 0);
check('and is cautious at the top in the harder test', report.pastOnly.top.said < report.pastOnly.top.happened);
check('fewer starters reach each line', TIERS[0].top < TIERS[1].top && TIERS[1].top < TIERS[2].top, TIERS.map((t) => t.top).join('/'));

console.log('the chances worked by hand');
const ex = report.example;
const near = (a, b, by = 1e-6) => Math.abs(a - b) < by;
const total = (list) => list.reduce((sum, v) => sum + v, 0);
check('the FIP- adds up', near(ex.start + total(ex.stats.map((s) => s.adds)) + ex.ageAdds + ex.reliefAdds + ex.thinAdds, ex.fipMinus), `${ex.name} ${ex.fipMinus.toFixed(2)}`);
check('each stat is what its line says', ex.stats.every((s) => near((s.him - s.league + s.cost) * s.kept * s.worth, s.adds)));
check('so is the line for few batters', near((ex.thinWorth * ex.thinBatters) / (ex.batters + ex.thinBatters), ex.thinAdds));
check('the innings add up', near(ex.innings.start + ex.innings.fipAdds + total(ex.innings.past.map((p) => p.adds)) + ex.innings.ageAdds, ex.innings.total));
const warOf = (ip, fip) => (ip / 9) * (ex.war.base + ex.war.fipMinus * (fip - 100));
check('the WAR is the formula\'s', near(warOf(ex.innings.total, ex.fipMinus), ex.war.expected) && ex.replays.every((r) => near(warOf(r.ip, r.fipMinus), r.war)));
check('the correction gives his chances', TIERS.every((t) => {
  const { first, final } = ex.chances[t.id];
  return near(1 / (1 + Math.exp(-(ex.correction.const + ex.correction.slope * Math.log(first / (1 - first))))), final);
}));
check('it uses the model the server runs', ex.start === model.rate.const && ex.innings.start === model.innings.const
  && ex.correction.slope === model.correction.slope && ex.season === model.through + 1 && ex.fipMinus > model.bestTried);

console.log('the chart of real tries');
const inRow = (id) => model.tries.filter((t) => tierOf(t.war) === id).length;
check('puts each season in its row', tierOf(4) === 'great' && tierOf(3.982) === 'good' && tierOf(1.5) === 'decent' && tierOf(1.497) === 'short' && tierOf(-2) === 'short');
check('counts what the text counts', inRow('great') === report.tries.great && inRow('great') + inRow('good') === report.tries.good
  && inRow('great') + inRow('good') + inRow('decent') === report.tries.decent && model.tries.length === report.tries.n, ROWS.map((r) => inRow(r.id)).join('/'));
const frame = frameOf(model.tries, [{ fipMinus: 124 }]);
check('has room for everyone', model.tries.every((t) => t.fipMinus > frame.best && t.fipMinus < frame.worst && t.war > frame.lo && t.war < frame.hi) && frame.worst > 124);
const bands = bandsOf(frame);
check('its rows meet and fill it', bands[0].from === 0 && bands[3].to === 1 && bands.every((b, i) => b.to > b.from && (!i || b.from === bands[i - 1].to)));
check('a season just short of a line says so', tryText({ name: 'A', season: 2021, war: 3.982 }) === 'A, 2021: just under 4.0 WAR' && tryText({ name: 'B', season: 1997, war: -0.25 }) === 'B, 1997: −0.3 WAR' && tryText({ name: 'C', season: 2005, war: 5.2 }) === 'C, 2005: 5.2 WAR');
const room = { width: 700, height: 600, line: 400, top: 44, letter: 8 };
const at = (x, y, text = 'John Smoltz, 2005') => ({ x, y, text });
const sides = placeNames([at(380, 100), at(420, 200), at(690, 300), at(20, 400)], room);
check('names point away from the line, and stay on the chart', sides.map((n) => n.side).join() === '-1,1,-1,1', sides.map((n) => n.side).join());
const crowd = placeNames([at(300, 590), at(310, 590), at(320, 588), at(330, 2), at(340, 3)], room);
check('names never sit on each other or run off', crowd.every((n, i) => n.textY >= 44 && n.textY <= 590 && (!i || n.textY - crowd[i - 1].textY >= 21)), crowd.map((n) => n.textY).join());
check('a name that moved gets a leader line', crowd[0].moved && !sides[0].moved);

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
