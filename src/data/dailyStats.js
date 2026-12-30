/* ---------------------------------------------------------------------------
   THE DAILY'S STATS: a hitter's line out of the days a browser has kept, and the
   code that carries them to another one. No React.
   ---------------------------------------------------------------------------
   A day is { end, runs, whats, before, after, real }, and { mph, angle, feet } as well
   if it was put in play:

     end      moment.js endOf()'s: 'K', 'BB', '1B', '2B', 'HR', 'GO', 'DP', 'FO' or 'SF'
     whats    a letter for each pitch: b ball, c called, m miss, f foul, p in play
     before, after, real   the club's chance of winning before it, after yours and after
                           the real one, so what each added is there to be added up

   Nothing here is ever sent anywhere. There are no accounts: the days are in the
   browser (today.js), and the code is the only way they leave it.
--------------------------------------------------------------------------- */

const ENDS = ['K', 'BB', '1B', '2B', 'HR', 'GO', 'DP', 'FO', 'SF'];
const PITCHES = 'bcmfp';
const BASES = { '1B': 1, '2B': 2, HR: 4 };
const SAME = 0.02; // of a win: moment.js's, for coming to the same thing

/* What each is worth on the way to first and beyond, as FanGraphs has them for recent
   seasons. They move by a hundredth or so a year, which is nothing over a season of these. */
const WOBA = { BB: 0.69, '1B': 0.88, '2B': 1.25, HR: 2.04 };
export const USUAL_WOBA = 0.315; // and about what a major leaguer hits

const chance = (v) => typeof v === 'number' && v >= 0 && v <= 1;
const orNull = (v, low, high) => v === null || (typeof v === 'number' && v >= low && v <= high);
const inPlay = (end) => end !== 'K' && end !== 'BB';
export const isDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
export const dayBefore = (date) => new Date(Date.parse(`${date}T12:00:00Z`) - 864e5).toISOString().slice(0, 10);

/** Whether it is a day at all, and not something else's idea of one. */
export function isLine(d) {
  return Boolean(d) && ENDS.includes(d.end) && Number.isInteger(d.runs) && d.runs >= 0 && d.runs <= 4
    && typeof d.whats === 'string' && /^[bcmfp]{1,120}$/.test(d.whats) && chance(d.before) && chance(d.after) && chance(d.real)
    && (!inPlay(d.end) || (orNull(d.mph, 0, 140) && d.mph !== null && orNull(d.angle, -90, 90) && d.angle !== null && orNull(d.feet, 0, 700)));
}

export const cameThrough = (d) => d.after > d.before;
/** 1 for better than the real one, -1 for worse, 0 for the same. */
export const beatIt = (d) => (Math.abs(d.after - d.real) < SAME ? 0 : Math.sign(d.after - d.real));

/** Days in a row: up to `date` or the day before, and the most there have been. */
export function streaks(days, date) {
  let now = 0;
  for (let day = days[date] ? date : dayBefore(date); days[day]; day = dayBefore(day)) now += 1;
  let best = 0;
  let run = 0;
  Object.keys(days).sort().forEach((day) => {
    run = days[dayBefore(day)] ? run + 1 : 1;
    best = Math.max(best, run);
  });
  return { now, best };
}

const sum = (list, of) => list.reduce((total, d) => total + of(d), 0);
const most = (list, of) => list.reduce((best, d) => (best && of(best) >= of(d) ? best : d), null);

/**
 * Everything there is to say about them. Rates are null with nothing to divide by.
 * `added` and `theirs` are wins: yours, and the real hitters' in the same at-bats.
 */
export function statsOf(days) {
  const list = Object.keys(days).sort().map((date) => ({ date, ...days[date] }));
  const n = (...ends) => list.filter((d) => ends.includes(d.end)).length;
  const pa = list.length;
  const [bb, k, hr] = [n('BB'), n('K'), n('HR')];
  const hits = n('1B', '2B', 'HR');
  const ab = pa - bb - n('SF');
  const over = (a, b) => (b ? a / b : null);
  const put = list.filter((d) => inPlay(d.end));
  const pitches = list.map((d) => d.whats).join('');
  const swings = pitches.replace(/[bc]/g, '').length;
  const avg = over(hits, ab), obp = over(hits + bb, pa), slg = over(sum(list, (d) => BASES[d.end] ?? 0), ab);
  let [you, them] = [0, 0];
  return {
    list, pa, ab, hits, doubles: n('2B'), hr, bb, k, avg, obp, slg, woba: over(sum(list, (d) => WOBA[d.end] ?? 0), pa),
    rbi: sum(list, (d) => (d.end === 'DP' ? 0 : d.runs)), walkOffs: list.filter((d) => d.after === 1).length,
    added: sum(list, (d) => d.after - d.before), theirs: sum(list, (d) => d.real - d.before),
    came: list.filter(cameThrough).length, beat: list.filter((d) => beatIt(d) > 0).length,
    missed: over(pitches.replace(/[^m]/g, '').length, swings), hardHit: over(put.filter((d) => d.mph >= 95).length, put.length),
    hardest: most(put, (d) => d.mph), longest: most(list.filter((d) => d.end === 'HR' && d.feet), (d) => d.feet),
    race: list.map((d) => ({ date: d.date, you: (you += d.after - d.before), them: (them += d.real - d.before) })),
  };
}

/** .333, 1.000, or a dash with nothing to go on. */
export const rate = (v) => (v == null ? '–' : v.toFixed(3).replace(/^0/, ''));
/** +1.24 wins and the like, with a real minus sign. */
export const signed = (v, places = 2) => {
  const text = Math.abs(v).toFixed(places);
  return Number(text) === 0 ? text : `${v < 0 ? '−' : '+'}${text}`;
};

/* --- the code ------------------------------------------------------------------------ */

/* About 20 letters a day: B3D1- and then, in base64 that survives a text message, how many
   days there are, each of them, and a sum over the lot that shows when some is missing. */
const MARK = 'B3D1-';
const EPOCH = Date.parse('2026-01-01');
const NOTHING = 0xffff;

const check = (bytes) => bytes.reduce((h, b) => Math.imul(h ^ b, 16777619), 2166136261) >>> 0;

export function codeOf(days) {
  const out = [];
  const small = (v) => { // seven bits at a time
    let left = v;
    for (; left > 127; left = Math.floor(left / 128)) out.push((left % 128) + 128);
    out.push(left);
  };
  const two = (v) => out.push((v >> 8) & 255, v & 255);
  const dates = Object.keys(days).filter((d) => isDay(d) && Date.parse(d) >= EPOCH && isLine(days[d])).sort();
  small(dates.length);
  let last = EPOCH;
  dates.forEach((date) => {
    const d = days[date];
    small(Math.round((Date.parse(date) - last) / 864e5));
    last = Date.parse(date);
    out.push(ENDS.indexOf(d.end) * 8 + d.runs);
    [d.before, d.after, d.real].forEach((p) => two(Math.round(p * 1000)));
    small(d.whats.length);
    for (let i = 0; i < d.whats.length; i += 2) out.push(PITCHES.indexOf(d.whats[i]) * 16 + Math.max(0, PITCHES.indexOf(d.whats[i + 1] ?? 'b')));
    if (inPlay(d.end)) [d.mph * 10, d.angle * 10 + 900, d.feet ?? NOTHING].forEach((v) => two(Math.round(v)));
  });
  const sumOf = check(out);
  two(sumOf >>> 16);
  two(sumOf & 0xffff);
  return MARK + btoa(String.fromCharCode(...out)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

/** The days in a code, however it was pasted. Throws an Error that says what is wrong with it. */
export function daysFrom(text) {
  // As it stands first, and then with what a message or a mail put in between the lines taken out.
  const tries = [text, text.replace(/\s+/g, '')].map((t) => t.match(/B3D1-([\w-]+)/)?.[1]).filter(Boolean);
  if (!tries.length) throw new Error('That is not a Barrels 3D code. It starts with B3D1.');
  for (const t of tries) {
    const days = read(t);
    if (days) return days;
  }
  throw new Error('Part of that code is missing. Copy the whole thing and try again.');
}

function read(body) {
  let bytes;
  try {
    bytes = Array.from(atob(body.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
  const end = bytes.length - 4;
  if (end < 1 || check(bytes.slice(0, end)) !== bytes.slice(end).reduce((v, b) => v * 256 + b, 0)) return null;
  let i = 0;
  const small = () => {
    let v = 0;
    for (let by = 1; ; by *= 128) {
      const b = bytes[i++];
      v += (b & 127) * by;
      if (!(b > 127)) return v;
    }
  };
  const two = () => bytes[i++] * 256 + bytes[i++];
  const days = {};
  let last = EPOCH;
  for (let left = small(); left > 0 && i < end; left -= 1) {
    last += small() * 864e5;
    const how = bytes[i++];
    const d = { end: ENDS[how >> 3], runs: how & 7 };
    [d.before, d.after, d.real] = [two(), two(), two()].map((v) => v / 1000);
    const many = small();
    d.whats = '';
    for (let n = 0; n < many; n += 2) {
      const b = bytes[i++];
      d.whats += PITCHES[b >> 4] + (n + 1 < many ? PITCHES[b & 15] : '');
    }
    if (inPlay(d.end)) {
      const [mph, angle, feet] = [two(), two(), two()];
      Object.assign(d, { mph: mph / 10, angle: (angle - 900) / 10, feet: feet === NOTHING ? null : feet });
    }
    if (!isLine(d)) return null;
    days[new Date(last).toISOString().slice(0, 10)] = d;
  }
  return days;
}
