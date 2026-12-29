/* ---------------------------------------------------------------------------
   node src/data/starterOdds.selftest.js

   The Starter Converter's arithmetic, and the figures its text quotes.
--------------------------------------------------------------------------- */

import { readFileSync } from 'node:fs';
import { TIERS, hundredTries, inHundred, warText, whoLine } from './starterOdds.js';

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

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
