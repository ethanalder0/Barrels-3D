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

/** The line under his name: his club, and how old he will be. */
export function whoLine(pitcher, clubName, season, clubsKnown = true) {
  const club = clubName && (pitcher.minors ? `${clubName} minors` : clubName);
  return [club ?? (clubsKnown ? 'Free agent' : null), `age ${pitcher.age} in ${season}`]
    .filter(Boolean).join(', ').replace(/^a/, 'A');
}

/** A WAR with a true minus sign. */
export const warText = (war) => war.toFixed(1).replace('-', '−');
