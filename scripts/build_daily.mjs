/* The daily at-bats: who, in what spot, and the day's luck, a year ahead.

     node scripts/build_daily.mjs --from 2026-12-29 --days 300

   After scripts/build_daily_skill.mjs. Needs the back end running, for who is any good
   this year (--api, by default http://localhost:8787). Writes server/models/daily.json. Days already in the file
   and before --from are kept as they are, so what has been played does not change.

   A DAY HAS TO BE A PUZZLE. The odds make plenty of at-bats dull: one good pitch down
   the middle over and over is close to the best there is. So each candidate is played
   out by five kinds of player (`STYLES`) and kept only if

     - throwing down the middle does badly
     - somebody who pitches as fans say to does better than chance, and can do better yet
     - the best calls use more than one pitch
     - it matters: a homer costs a fifth of a win next to a strikeout, or more

   and then its luck, which everyone shares, is the first that makes a game of it: it
   seldom ends on the first pitch, it can go either way, and better calls end better. */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { cpus } from 'node:os';
import { inflateRawSync } from 'node:zlib';
import { FIRST_PITCH, createMatchup, prepareLeague } from '../src/data/pitchCalling.js';
import { averageOf, createDay, drawSpot, gameOf, luckFor, prepareDaily } from '../src/data/daily.js';

const at = (path) => new URL(`../${path}`, import.meta.url);
const read = (path) => JSON.parse(readFileSync(at(path), 'utf8'));
const OUT = 'server/models/daily.json';
const SEED = 20261229;
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;

/* --- the men, out of the server's zip ------------------------------------------------ */

function unzip(path) {
  const b = readFileSync(at(path));
  const out = new Map();
  let i = b.length - 22;
  while (b.readUInt32LE(i) !== 0x06054b50) i -= 1;
  let p = b.readUInt32LE(i + 16);
  for (let n = b.readUInt16LE(i + 10); n > 0; n -= 1) {
    const [method, size, name, extra, note, from] = [b.readUInt16LE(p + 10), b.readUInt32LE(p + 20), b.readUInt16LE(p + 28), b.readUInt16LE(p + 30), b.readUInt16LE(p + 32), b.readUInt32LE(p + 42)];
    const start = from + 30 + b.readUInt16LE(from + 26) + b.readUInt16LE(from + 28);
    out.set(b.toString('utf8', p + 46, p + 46 + name), () => JSON.parse(method ? inflateRawSync(b.subarray(start, start + size)) : b.subarray(start, start + size)));
    p += 46 + name + extra + note;
  }
  return out;
}

/* --- playing it out ------------------------------------------------------------------- */

const cellIn = (all, type, [i, j]) => all.find((c) => c.type === type && c.cell[0] === i && c.cell[1] === j);

/** Each gets the choices best first, the count, how many pitches so far, his pitches by how often he throws them, and a die. */
const STYLES = {
  best: (all) => all[0],
  good: (all, _s, _n, _o, die) => all[Math.floor(die() * all.length * 0.3)],
  anything: (all, _s, _n, _o, die) => all[Math.floor(die() * all.length)],
  middle: (all, _s, _n, order) => cellIn(all, order[0], [2, 2]),
  // Two strikes, something slow off the plate; three balls, the fastball over it; else his pitches in turn: hard ones up, slow ones down.
  fan: (all, s, n, order, die) => {
    const slow = order.find((t) => !['FF', 'SI', 'FC'].includes(all.find((c) => c.type === t).code)) ?? order[0];
    if (s.strikes === 2) return cellIn(all, slow, die() < 0.5 ? [3, 0] : [2, 0]);
    if (s.balls === 3) return cellIn(all, order[0], die() < 0.5 ? [3, 3] : [3, 1]);
    const type = order[n % Math.min(3, order.length)];
    const hard = ['FF', 'SI', 'FC'].includes(all.find((c) => c.type === type).code);
    return cellIn(all, type, (hard ? [[3, 1], [1, 3], [3, 3]] : [[3, 1], [1, 1], [2, 1]])[Math.floor(die() * 3)]);
  },
};

function through(day, style, luck, die, order) {
  day.spot.luck = luck;
  let state = FIRST_PITCH(day.matchup.types);
  const pitches = [];
  for (;;) {
    const cells = pitches.map((p) => p.cell);
    const pitch = day.play(state, STYLES[style](day.options(state, cells), state, pitches.length, order, die), pitches.length, cells);
    pitches.push(pitch);
    if (pitch.after) return { pitches, grade: averageOf(pitches), chance: pitch.after.chance };
    state = pitch.next;
  }
}

function judge(day, no) {
  // Something riding on it: a strikeout and a homer well apart in the chance of winning.
  if (day.worth.K - day.worth.HR < 0.2) return { no, why: 'little at stake' };
  const die = luckFor(SEED, no);
  const usual = day.matchup.types.map((_, t) => mean(day.matchup.share.map((row) => row[t])));
  const order = usual.map((_, t) => t).sort((a, b) => usual[b] - usual[a]);
  const run = (style, n, luck) => Array.from({ length: n }, () => through(day, style, luck ?? Math.floor(die() * 1e9), die, order));
  const middle = mean(run('middle', 16).map((g) => g.grade));
  if (middle > 60) return { no, why: 'middle' };
  const fan = mean(run('fan', 16).map((g) => g.grade));
  if (fan < 58 || fan > 88) return { no, why: 'fan' };
  const best = run('best', 8).filter((g) => g.pitches.length > 2);
  if (best.length && mean(best.map((g) => new Set(g.pitches.map((p) => p.code)).size)) < 1.7) return { no, why: 'one pitch' };
  for (let k = 0; k < 40; k += 1) {
    const luck = Math.floor(die() * 1e9);
    const games = [...run('fan', 7, luck), ...run('good', 7, luck), ...run('anything', 7, luck)];
    if (games.filter((g) => g.pitches.length === 1).length > 1 || mean(games.map((g) => g.pitches.length)) < 3.4) continue;
    const [well, badly] = [games.filter((g) => g.chance >= day.chance), games.filter((g) => g.chance < day.chance)];
    if (well.length < 7 || badly.length < 5) continue;
    if (mean(well.map((g) => g.grade)) < mean(badly.map((g) => g.grade)) + 6) continue;
    return { no, luck, middle: Math.round(middle), fan: Math.round(fan), win: well.length / games.length };
  }
  return { no, why: 'luck' };
}

if (!isMainThread) {
  const league = prepareLeague(read('public/data/pitch_league.json'));
  const tables = prepareDaily(read('public/data/daily_tables.json'));
  const men = unzip('server/models/pitch_calling.zip');
  const skills = read('public/data/daily_skill.json');
  workerData.forEach(({ no, pitcher, batter, spot }) => {
    const [p, b] = [men.get(`pitcher/${pitcher}.json`)(), men.get(`batter/${batter}.json`)()];
    const matchup = createMatchup(league, p, b, gameOf(skills, p, b));
    parentPort.postMessage(judge(createDay(league, tables, matchup, { ...spot }), no));
  });
} else {
  const arg = (name, or) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : or);
  const [from, days] = [arg('from', new Date().toISOString().slice(0, 10)), Number(arg('days', 300))];
  const board = await (await fetch(`${arg('api', 'http://localhost:8787')}/api/players/ratings`)).json();
  if (!board.players) throw new Error('the ratings are still being put together; try again in a minute');
  const index = unzip('server/models/pitch_calling.zip').get('index.json')();
  const known = (kind, list, seen) => list.filter((p) => p.ovr?.[0] != null && index[kind][p.id]?.[seen] >= 800);
  const top = (list, n) => [...list].sort((a, b) => b.ovr[0] - a.ovr[0]).slice(0, n);
  const arms = known('pitchers', board.players.filter((p) => p.kind === 'pitcher'), 'thrown');
  const pitchers = [...top(arms.filter((p) => p.role === 'SP'), 75), ...top(arms.filter((p) => p.role === 'RP'), 15)];
  const batters = top(known('batters', board.players.filter((p) => p.kind !== 'pitcher'), 'seen'), 95);
  console.log(pitchers.length, 'pitchers,', batters.length, 'hitters');

  const die = luckFor(SEED, 1e6);
  const shuffled = (list) => list.map((v) => [die(), v]).sort((a, b) => a[0] - b[0]).map((v) => v[1]);
  const jobs = [];
  const met = new Set();
  while (jobs.length < days * 2.2) {
    const bats = shuffled(batters);
    shuffled(pitchers).forEach((p, i) => {
      const b = bats[i];
      if (p.team === b.team || met.has(`${p.id}/${b.id}`)) return;
      met.add(`${p.id}/${b.id}`);
      const { luck: _, ...spot } = drawSpot(die, p.role === 'RP' ? 'reliever' : 'starter'); // the luck is judge()'s to choose
      jobs.push({ no: jobs.length, pitcher: p.id, batter: b.id, spot });
    });
  }

  const n = Math.min(8, Math.max(1, cpus().length - 2));
  const found = [];
  const why = {};
  await Promise.all(Array.from({ length: n }, (_, w) => new Promise((done, fail) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: jobs.filter((_j, i) => i % n === w) });
    worker.on('message', (r) => { if (r.why) why[r.why] = (why[r.why] ?? 0) + 1; else found.push(r); });
    worker.on('error', fail);
    worker.on('exit', done);
  })));
  console.log('of', jobs.length, 'tried,', found.length, 'are puzzles; the rest fail on', why);

  // In the order they were drawn, nobody twice in three weeks, and the spot never the same two days running.
  const kept = existsSync(at(OUT)) ? read(OUT).days : {};
  const out = Object.fromEntries(Object.entries(kept).filter(([date]) => date < from));
  const left = found.sort((a, b) => a.no - b.no).map((r) => ({ ...jobs[r.no], ...r }));
  const rows = [];
  for (let i = 0; i < days; i += 1) {
    const lately = rows.slice(-21);
    const k = left.findIndex((j) => !lately.some((r) => r.pitcher === j.pitcher || r.batter === j.batter)
      && !rows.slice(-2).some((r) => r.spot.bases === j.spot.bases && r.spot.outs === j.spot.outs));
    if (k < 0) { console.log('ran out after', i, 'days'); break; }
    const [row] = left.splice(k, 1);
    rows.push(row);
    const date = new Date(Date.parse(`${from}T12:00:00Z`) + i * 864e5).toISOString().slice(0, 10);
    out[date] = { pitcher: row.pitcher, batter: row.batter, ...row.spot, luck: row.luck };
  }
  // For a day whose two men have ended up on one club, or left the game.
  const spares = left.slice(0, 12).map((row) => ({ pitcher: row.pitcher, batter: row.batter, ...row.spot, luck: row.luck }));
  writeFileSync(at(OUT), `{"spares":${JSON.stringify(spares)},\n"days":{\n${Object.entries(out).map(([d, v]) => `"${d}":${JSON.stringify(v)}`).join(',\n')}\n}}\n`);
  console.log(Object.keys(out).length, 'days,', spares.length, 'spares | down the middle', Math.round(mean(rows.map((r) => r.middle))), '| a fan', Math.round(mean(rows.map((r) => r.fan))), '| ends well', mean(rows.map((r) => r.win)).toFixed(2));
}
