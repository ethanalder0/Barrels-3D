/* ---------------------------------------------------------------------------
   node src/data/runScoring.selftest.js

   The run scoring page: playing the innings out, the order, and the picks. The
   moves are the shipped ones, so the answers can be held to real baseball.
--------------------------------------------------------------------------- */

import { readFileSync } from 'node:fs';
import {
  INITIAL_SCORING, SPOTS, bestOrder, clubNine, hittersFor, moved, nineOf, playOut, prepareScoring, rankingNine, rateText, scoreNine,
} from './runScoring.js';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const { moves } = read('../../server/models/run_scoring.json');
const { check: sample, league } = read('./runScoringReport.json');

let failures = 0;
function check(label, ok, detail = '') {
  if (!ok) failures += 1;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${label}${detail ? `   ${detail}` : ''}`);
}
const near = (a, b, by = 1e-6) => Math.abs(a - b) < by;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// A league-average man with one thing about him changed, by `k` times.
const like = (e, k) => {
  const mix = league.map((share, i) => (i === e ? share * k : share));
  const all = mix.reduce((a, b) => a + b);
  return mix.map((m) => Number((m / all).toFixed(4)));
};
const man = (id, wrcPlus, mix, more) => ({ id, name: `Mr ${id}`, team: 'AAA', wrcPlus, pa: 600, legs: 0, at: ['DH'], mix, ...more });
const hitters = [
  man('slug', 140, like(6, 2.2), { at: ['1B', 'DH'] }), man('walk', 120, like(2, 1.8), { at: ['LF', 'DH'] }),
  man('whiff', 70, like(1, 1.5), { at: ['C', 'DH'] }), man('fast', 100, league, { at: ['CF', 'DH'], legs: 0.01 }),
  man('other', 95, like(3, 0.8), { team: 'BBB', at: ['SS', 'DH'] }),
];
const data = prepareScoring({
  runsPerNine: 4.5, league, moves, hitters,
  teams: {
    AAA: { best: { '1B': 'slug', LF: 'walk', C: 'whiff', CF: 'fast' }, regulars: { C: 'whiff' }, park: 1.1 },
    BBB: { best: { SS: 'other' }, regulars: {}, park: 1 },
  },
  everyone: { best: { '1B': 'slug', LF: 'walk' } },
});
const nobody = Array(9).fill(null);

console.log('playing it out');
const blank = playOut(data, nobody);
check('nine average men are an average team', near(blank.runs, 4.5) && data.scale > 0.95 && data.scale < 1.06, `scale ${data.scale.toFixed(3)}`);
check('who come up about 38 times', near(blank.pa.reduce((a, b) => a + b), 38, 1), blank.pa.map((n) => n.toFixed(2)).join(' '));
check('the first spot most, each less than the one before', blank.pa.every((n, i) => !i || n < blank.pa[i - 1]));
const unlike = prepareScoring({ ...data, hitters: sample.mixes.map((mix, i) => man(String(i), 100, mix)) });
const got = playOut(unlike, sample.mixes.map((_, i) => String(i)));
check('the same as the fit works it out', near(got.runs / unlike.scale, sample.runs, 0.01) && got.pa.every((n, i) => near(n, sample.pa[i], 0.01)), (got.runs / unlike.scale).toFixed(3));
const with1 = (id, spot = 3) => playOut(data, nobody.map((_, i) => (i === spot ? id : null))).runs;
check('a slugger helps, a strikeout hurts', with1('slug') > 4.6 && with1('whiff') < 4.45, `${with1('slug').toFixed(2)} ${with1('whiff').toFixed(2)}`);
check('legs are added by the turn at bat', near(with1('fast') - 4.5, 0.01 * blank.pa[3], 1e-3));

console.log('the order');
const field = clubNine(data, 'AAA', 'best');
const order = bestOrder(data, field);
const best = scoreNine(data, field, order);
check('all nine spots once', same([...order].sort(), [...SPOTS].sort()));
check('nothing beats it', Array.from({ length: 300 }, () => [...SPOTS].sort(() => Math.random() - 0.5))
  .every((o) => scoreNine(data, field, o).total < best.total + 0.01));
const back = scoreNine(data, field, bestOrder(data, field, true));
check('the worst is worse, and not by much', near(best.total - back.total, best.swing, 0.01) && best.swing > 0.01 && best.swing < 0.4, best.swing.toFixed(3));
check('the good bats early, the strikeouts late', order.indexOf('LF') < 4 && order.indexOf('C') > 5, order.join(' '));
check('the parts add up', near(back.total - back.average, back.bats + back.legs + back.order, 1e-9) && back.order < 0 && near(best.order, 0));
check('moving one closes the rest up', same(moved(['a', 'b', 'c', 'd'], 0, 2), ['b', 'c', 'a', 'd']) && same(moved(['a', 'b', 'c', 'd'], 3, 1), ['a', 'd', 'b', 'c']));
check('an empty spot adds nothing', best.each.filter((e) => !e.id).every((e) => e.added === 0));

console.log('the teams');
const own = rankingNine(data, { nine: 'best', park: 'own' });
const neutral = rankingNine(data, { nine: 'best', park: null });
check('most runs first', own[0].team === 'AAA' && own[0].top[0] === 'slug');
check('the park multiplies', near(own[0].total, neutral[0].total * 1.1, 1e-9));
check('on base and slugging like the league', near(neutral[1].obp, 0.32, 0.02) && near(neutral[1].slg, 0.4, 0.03), `${rateText(neutral[1].obp)} ${rateText(neutral[1].slg)}`);
const asComes = nineOf(data, INITIAL_SCORING, 'AAA');
check('it opens on the best team in its best order', asComes.team === 'AAA' && !asComes.custom && asComes.sorted && same(asComes.order, order));
const his = nineOf(data, { ...INITIAL_SCORING, field: { DH: 'slug' }, order: SPOTS }, 'AAA');
check('and keeps an order of your own', his.custom && his.team === null && !his.sorted && same(his.order, SPOTS));

console.log('picking');
const picks = hittersFor(data, field, 'DH');
check('anyone can be the designated hitter', picks.length === 5 && picks[0].elsewhere === '1B');
check('and only a shortstop plays short', same(hittersFor(data, field, 'SS').map((r) => r.player.id), ['other']));

console.log(failures ? `\n${failures} failed` : '\nall good');
process.exit(failures ? 1 : 0);
