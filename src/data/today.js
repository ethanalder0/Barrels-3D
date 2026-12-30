import { countAfter, endAfter, outOf } from './batting.js';
import { beatIt, cameThrough, isDay, isLine, streaks } from './dailyStats.js';
import { battingOf, inningOf, occasionOf, outcomeAs, outcomeOf, pct, spotOf } from './moment.js';

/* ---------------------------------------------------------------------------
   THE DAILY'S ONE TRY: what a browser keeps of it, and what there is to share.
   No React.
   ---------------------------------------------------------------------------
   One moment a day (server/moments.py), the same pitches for everyone who does the
   same with them, and one at-bat. Each pitch is written down as he starts to throw
   it, and what was done with it as soon as nothing can change that. So:

     closing the page before a pitch gets there takes it (`resumed`)
     closing it once the ball is hit keeps the ball that was hit
     opening it again goes on from the next pitch, or shows how it ended

   Kept as { today: { date, id, thrown, whats, swing }, days }: `whats` is each pitch's
   'ball', 'called', 'miss', 'foul' or 'fair', `swing` the last one if it was swung at, and
   `days` how each day ended, by date, as dailyStats.js has them. A day that is in there
   is over, wherever it was played: they can come from another device (`joined`).
   Clearing the browser's storage gets another try, which nothing here can help.
--------------------------------------------------------------------------- */

const STORAGE_KEY = 'barrels:today';
const LETTER = { ball: 'b', called: 'c', miss: 'm', foul: 'f', fair: 'p' };
const WHATS = ['ball', 'called', 'miss', 'foul', 'fair'];

const onlyDays = (days) => Object.fromEntries(Object.entries(days ?? {}).filter(([day, line]) => isDay(day) && isLine(line)));

export const fresh = (date, id) => ({ date, id, thrown: 0, whats: [], swing: null });

/** What is kept, with `today` that day's and that moment's, or a new one. */
export function readToday(date, id, store = globalThis.localStorage) {
  try {
    const { today, days } = JSON.parse(store.getItem(STORAGE_KEY)) ?? {};
    const good = today?.date === date && today.id === id && Number.isInteger(today.thrown) && Array.isArray(today.whats)
      && today.whats.every((w) => WHATS.includes(w)) && (today.whats.at(-1) !== 'fair' || today.swing);
    return {
      today: good ? today : fresh(date, id),
      days: onlyDays(days),
    };
  } catch {
    return { today: fresh(date, id), days: {} }; // private mode, or something else's idea of this key
  }
}

/** Every day there is, whichever at-bat is on. */
export const readDays = (store) => readToday('', '', store).days;

/** Days another tab has put there since are left alone. `dropped` is one to take out. */
export function writeToday(kept, store = globalThis.localStorage, dropped = null) {
  try {
    const { [dropped]: _, ...days } = { ...readDays(store), ...kept.days };
    store.setItem(STORAGE_KEY, JSON.stringify({ ...kept, days }));
  } catch {
    // Storage blocked: today's at-bat lasts as long as the page.
  }
}

/** Days from somewhere else put in with the ones here, which win if both have one: { days, added }. */
export function joined(here, there) {
  const more = Object.entries(there).filter(([day]) => !here[day]);
  return { days: { ...here, ...Object.fromEntries(more) }, added: more.length };
}

/** Puts them away, and leaves the at-bat that is on as it is. */
export function writeDays(days, store = globalThis.localStorage) {
  try {
    store.setItem(STORAGE_KEY, JSON.stringify({ ...JSON.parse(store.getItem(STORAGE_KEY) ?? '{}'), days }));
    return true;
  } catch {
    return false;
  }
}

/** The count after those pitches, and how the at-bat ended if it has: { count, end }. */
export function stateOf(whats) {
  let count = { balls: 0, strikes: 0 };
  for (const what of whats) {
    const end = endAfter(count, what);
    if (end) return { count, end };
    count = countAfter(count, what);
  }
  return { count, end: null };
}

/** What outcomeOf() asks for, once it is over; null until then. */
export function howOf({ whats, swing }) {
  const { end } = stateOf(whats);
  return end && { end, swing: end === 'play' ? swing : null };
}

const inToday = (kept, more) => ({ ...kept, today: { ...kept.today, ...more } });

/** He has started to throw the nth. */
export const throwing = (kept, n) => inToday(kept, { thrown: n });

/** And what was done with it. Of a swing, only what the page shows again is kept. */
export function pitched(kept, what, swing) {
  const some = swing && {
    ...Object.fromEntries(['what', 'result', 'bases', 'mph', 'angle', 'feet', 'off', 'over', 'across', 'late'].map((k) => [k, swing[k]])),
    pitch: { code: swing.pitch.code, mph: swing.pitch.mph }, flight: { grounded: Boolean(swing.flight?.grounded) },
  };
  return inToday(kept, { whats: [...kept.today.whats, what], swing: some || null });
}

/** The page is open again: a pitch he had started to throw went by. `strikeAt(count, n)` is whether that one was a strike. */
export function resumed(kept, strikeAt) {
  const { thrown, whats } = kept.today;
  const { count, end } = stateOf(whats);
  return end || thrown <= whats.length ? kept : pitched(kept, strikeAt(count, whats.length + 1) ? 'called' : 'ball', null);
}

const round = (v, by) => (v == null ? null : Math.floor(v * by + 1e-6) / by);

/** Once it is over, the day goes in with the others. It only does once. */
export function counted(kept, moment) {
  const { date, whats, swing } = kept.today;
  const how = howOf(kept.today);
  if (!how || kept.days[date]) return kept;
  const { end, runs, chance } = outcomeOf(moment, how);
  const line = { end, runs, whats: whats.map((w) => LETTER[w]).join(''), before: moment.chance, after: chance, real: moment.real.chance };
  if (how.swing) Object.assign(line, { mph: round(swing.mph, 10), angle: round(swing.angle, 10), feet: round(swing.feet, 1) });
  return { ...kept, days: { ...kept.days, [date]: line } };
}

/** outcomeOf()'s again, from a day that is over. */
export const outcomeOn = (moment, line) => outcomeAs(moment, line.end, line.end === 'FO' ? outOf(line.angle) : undefined);

/** { played, came, beat, streak }: the streak is days played in a row, up to `date` or the day before. */
export function recordOf(days, date) {
  const all = Object.values(days);
  return { played: all.length, came: all.filter(cameThrough).length, beat: all.filter((d) => beatIt(d) > 0).length, streak: streaks(days, date).now };
}

/** Against the real one, for somebody who has not had it yet: nothing about how that went. */
export const matchOf = (came, beat) => (beat > 0 ? 'Beat history' : beat < 0 ? 'History did better' : came ? 'Matched history' : 'Same as history');

const SQUARE = { b: '⬜', c: '🟥', m: '🟥', f: '🟨' };
const HIT = ['1B', '2B', 'HR'];

/** What to send to a friend. `line` is the day's. */
export function shareOf({ number, moment, line, url }) {
  const outcome = outcomeOn(moment, line);
  const spot = `${inningOf(moment)}, ${spotOf(moment).replace(/^./, (c) => c.toLowerCase())}`;
  const last = line.mph == null ? '' : `, ${Math.round(line.mph)} mph`;
  const squares = [...line.whats].map((w) => SQUARE[w] ?? (HIT.includes(line.end) ? '🟩' : '⬛')).join('');
  return [
    `Barrels 3D daily, number ${number}`, occasionOf(moment), spot, `${squares} ${outcome.title}${last}`,
    `${matchOf(cameThrough(line), beatIt(line))}. ${battingOf(moment)} chance of winning: ${pct(line.before)} to ${pct(line.after)}`, url,
  ].join('\n');
}
