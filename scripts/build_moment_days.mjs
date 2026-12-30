/* The daily's order: which real moment comes up on which day.

     node scripts/build_moment_days.mjs [--start 2027-01-15]

   After ml/moments.py. Writes server/models/moment_days.json, { start, ids }: the
   first day there ever was, and the moments from then on, one a day. Past the last it
   starts over. --start is for the day the game goes out, so that day is number 1;
   without it the one in the file stays.

   An order already in the file is kept, and only moments new to the bank are added at
   the end, so running it again never changes a day that has a moment. --again makes a
   whole new order.

   The order is shuffled, but not blindly: the playoff moments are spread evenly
   through it, and a man, a game or a home club does not come up again too soon. */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const OUT = new URL('../server/models/moment_days.json', import.meta.url);
const FIRST = '813024-99'; // Alejandro Kirk's double play, the last at-bat of the 2025 World Series: one worth having back
const APART = { batter: 25, pitcher: 20, game: 25, home: 2 }; // days before the same one again

const { values: { start: asked, again } } = parseArgs({ options: { start: { type: 'string' }, again: { type: 'boolean', default: false } } });
if (asked && !/^\d{4}-\d{2}-\d{2}$/.test(asked)) throw new Error('--start is a day, like 2027-01-15');
const bank = JSON.parse(readFileSync(new URL('../server/models/moments.json', import.meta.url), 'utf8'));
const old = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : { start: '2026-12-30', ids: [] };
const byId = new Map(bank.map((m) => [m.id, m]));

let seed = 20261230;
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const keys = (m) => ({ batter: m.batter.id, pitcher: m.pitcher.id, game: m.id.split('-')[0], home: m.home });

const ids = again ? [] : old.ids.filter((id) => byId.has(id));
const left = bank.filter((m) => !ids.includes(m.id));
/** How many days too soon it would be, over everything it shares with the days before. */
const tooSoon = (m) => {
  const mine = keys(m);
  return Object.entries(APART).reduce((total, [k, days]) => {
    const back = ids.slice(-days).reverse().findIndex((id) => keys(byId.get(id))[k] === mine[k]);
    return total + (back < 0 ? 0 : days - back);
  }, 0);
};
while (left.length) {
  // As many of the days so far are playoff ones as there are in what is left.
  const big = left.filter((m) => m.stage), small = left.filter((m) => !m.stage);
  const since = ids.slice().reverse().findIndex((id) => byId.get(id).stage);
  const due = !ids.length || since < 0 || (since + 1) * big.length >= left.length;
  const from = (due && big.length) || !small.length ? big : small;
  const pick = !ids.length && byId.has(FIRST) ? byId.get(FIRST) : from.map((m) => [tooSoon(m), random(), m]).sort((a, b) => a[0] - b[0] || a[1] - b[1])[0][2];
  ids.push(pick.id);
  left.splice(left.indexOf(pick), 1);
}

const start = asked ?? old.start;
writeFileSync(OUT, `${JSON.stringify({ start, ids }).replaceAll('","', '",\n"')}\n`);
const men = ids.map((id) => byId.get(id));
const soonest = (k) => Math.min(...men.map((m, i) => { const j = men.findIndex((o, n) => n > i && keys(o)[k] === keys(m)[k]); return j < 0 ? Infinity : j - i; }));
const gaps = men.flatMap((m, i) => (m.stage ? [i] : [])).map((v, i, l) => (i ? v - l[i - 1] : 0)).slice(1);
console.log(`${ids.length} days from ${start}. Soonest again: batter ${soonest('batter')}, pitcher ${soonest('pitcher')}, game ${soonest('game')}, park ${soonest('home')}. Between playoff days: ${Math.min(...gaps)} to ${Math.max(...gaps)}`);
men.slice(0, 10).forEach((m, i) => console.log(i + 1, m.batter.name, 'vs', m.pitcher.name, m.stage ? `${m.stage} Game ${m.game}` : `${m.away} at ${m.home}`, m.date, '| real:', m.real.event));
