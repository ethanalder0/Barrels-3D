import report from './starterOddsReport.json' with { type: 'json' };

/* ---------------------------------------------------------------------------
   Would he make a good starter? What the Starter Converter works out from the
   server's chances (server/starter_odds.py). Plain functions, tested by
   starterOdds.selftest.js.
--------------------------------------------------------------------------- */

const toFive = (n) => Math.max(5, Math.round(n / 5) * 5);

/** Best season first. `top` is about how many starters a year get there. */
export const TIERS = [
  { id: 'great', label: 'Great', war: 4 },
  { id: 'good', label: 'Good or better', war: 2.5 },
  { id: 'decent', label: 'Decent or better', war: 1.5 },
].map((t) => ({ ...t, top: toFive(report.startersAYear[t.id]) }));

/** A chance as so many in 100, for show: "14", or "<1" for the smallest. */
export function inHundred(chance) {
  const n = Math.round(100 * chance);
  return n < 1 ? '<1' : String(n);
}

/** 100 tries, best first: 'great', 'good', 'decent' or 'short' of them all. */
export function hundredTries(chances) {
  const upTo = Object.fromEntries(TIERS.map((t) => [t.id, Math.round(100 * chances[t.id])]));
  return Array.from({ length: 100 }, (_, i) => TIERS.find((t) => i < upTo[t.id])?.id ?? 'short');
}

/** The same four, one row each on the page, best first. `from` is the least WAR in it. */
export const ROWS = [
  { id: 'great', label: 'Great', note: '4+ WAR', from: 4 },
  { id: 'good', label: 'Good', note: '2.5 to 4 WAR', from: 2.5 },
  { id: 'decent', label: 'Decent', note: '1.5 to 2.5 WAR', from: 1.5 },
  { id: 'short', label: 'Not good enough', note: 'Under 1.5 WAR', from: -Infinity },
];

/** Which row a season belongs in. */
export const tierOf = (war) => ROWS.find((r) => war >= r.from).id;

/** The chart's edges: room for every try and every reliever who can be picked. */
export function frameOf(tries, pitchers) {
  const fips = [...tries, ...pitchers].map((p) => p.fipMinus);
  const wars = tries.map((t) => t.war);
  return {
    best: Math.min(...fips) - 1,
    worst: Math.max(...fips) + 1,
    hi: Math.max(7.3, ...wars.map((w) => w + 1.2)), // the line's label goes above them
    lo: Math.min(-1.7, ...wars.map((w) => w - 0.4)),
  };
}

/** How far down the chart each row starts and ends, 0 to 1. */
export function bandsOf({ hi, lo }) {
  const down = (war) => (hi - Math.min(hi, Math.max(lo, war))) / (hi - lo);
  return ROWS.map((r, i) => ({ id: r.id, from: i ? down(ROWS[i - 1].from) : 0, to: down(r.from) }));
}

/**
 * Where each named ball's name goes: beside it, on the side away from the
 * line, unless that runs off the chart. Names too close to read are moved down
 * (`moved`), and all of them back up if that runs off the bottom.
 */
export function placeNames(points, { width, height, line, top, letter, gap = 21 }) {
  const placed = points.map((p) => {
    const room = 28 + p.text.length * letter;
    const fits = { '-1': p.x - room >= 0, 1: p.x + room <= width };
    const away = p.x <= line ? -1 : 1;
    return { ...p, side: fits[away] || !fits[-away] ? away : -away };
  }).sort((a, b) => a.y - b.y);
  placed.forEach((p, i) => { p.textY = Math.max(p.y, i ? placed[i - 1].textY + gap : top); });
  for (let i = placed.length - 1, floor = height - 10; i >= 0; i -= 1, floor -= gap) {
    placed[i].textY = Math.min(placed[i].textY, floor);
  }
  return placed.map((p) => ({ ...p, moved: Math.abs(p.textY - p.y) > 6 }));
}

/** What a ball says when it is pointed at. One a hair under a line says so. */
export function tryText({ name, season, war }) {
  const shown = Number(war.toFixed(1));
  const under = tierOf(shown) !== tierOf(war);
  return `${name}, ${season}: ${under ? 'just under ' : ''}${warText(war)} WAR`;
}

/** The line under his name: his club, and how old he will be. */
export function whoLine(pitcher, clubName, season, clubsKnown = true) {
  const club = clubName && (pitcher.minors ? `${clubName} minors` : clubName);
  return [club ?? (clubsKnown ? 'Free agent' : null), `age ${pitcher.age} in ${season}`]
    .filter(Boolean).join(', ').replace(/^a/, 'A');
}

/** A WAR with a true minus sign. */
export const warText = (war) => war.toFixed(1).replace('-', '−');
