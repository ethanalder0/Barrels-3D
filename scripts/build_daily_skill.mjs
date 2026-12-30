/* How good everybody is, for the daily at-bat.

     node scripts/build_daily_skill.mjs [--api http://localhost:8787]

   Needs the back end running, for the ratings. Writes public/data/daily_skill.json,
   percentiles from 0 to 100, for everyone the Pitch Caller has odds for:

     pitchers   { id: [command, stuff, overall] }
     batters    { id: [power, contact, overall] }

   It is a file, rather than the ratings as they stand, so that an at-bat thrown again
   from its calls (data/daily.js) comes out as it did. Rebuild the days after it. */

import { writeFileSync } from 'node:fs';

const api = process.argv.includes('--api') ? process.argv[process.argv.indexOf('--api') + 1] : 'http://localhost:8787';
const get = async (path) => (await fetch(`${api}/api/${path}`)).json();
const [board, men] = [await get('players/ratings'), await get('what-if/pitching')];
if (!board.players || !men.pitchers) throw new Error('the ratings are still being put together; try again in a minute');

const MADE_OF = {
  pitcher: [{ command: 1 }, { stuff: 0.6, batMissing: 0.4 }],
  hitter: [{ gamePower: 0.6, rawPower: 0.4 }, { contactQuality: 0.6, batToBall: 0.4 }],
};
const rated = (kind, list) => {
  const place = Object.fromEntries(board.attributes[kind].map((a, i) => [a.key, i]));
  const rows = new Map(board.players.filter((p) => p.kind === kind).map((p) => [p.id, p]));
  return Object.fromEntries(list.flatMap(({ id }) => {
    const p = rows.get(id);
    const made = p && MADE_OF[kind].map((parts) => {
      const has = Object.entries(parts).filter(([key]) => p.r[place[key]]);
      const total = has.reduce((a, [, w]) => a + w, 0);
      return total ? Math.round(has.reduce((a, [key, w]) => a + w * p.r[place[key]][0], 0) / total) : null;
    });
    return made && p.ovr && made.every((v) => v != null) ? [[id, [...made, Math.round(p.ovr[0])]]] : [];
  }));
};
const out = { pitchers: rated('pitcher', men.pitchers), batters: rated('hitter', men.batters) };
writeFileSync(new URL('../public/data/daily_skill.json', import.meta.url), JSON.stringify(out).replaceAll('],', '],\n'));
console.log(Object.keys(out.pitchers).length, 'of', men.pitchers.length, 'pitchers,', Object.keys(out.batters).length, 'of', men.batters.length, 'hitters');
