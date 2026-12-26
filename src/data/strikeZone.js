/* ---------------------------------------------------------------------------
   The strike zone a season's strikeouts are drawn on (StrikeoutChart.jsx),
   from the catcher's side, in SVG units. No React.

   One zone for every batter. The top and bottom of the real one move with his
   height, by half a foot between the shortest and tallest, so a pitch drawn at
   its own height would land on the wrong side of a shared line. Inside the
   zone a pitch keeps its share of the way up; outside, it keeps its distance
   in feet from the edge it missed. Side to side the plate is the same for
   everyone.
--------------------------------------------------------------------------- */

const SCALE = 40; // SVG units to the foot
const HALF_PLATE = 17 / 24; // ft
// The league-average zone: DEFAULT_ZONE in replay/strikezone.js.
const TOP = 3.2;
const BOTTOM = 1.62;

export const VIEW = { w: 220, h: 192 };
const CENTER = VIEW.w / 2;
const GROUND = 180; // the y of 0 ft
const EDGE = 5; // a pitch further out than the chart is drawn this far inside it

const y = (feet) => GROUND - feet * SCALE;

export const ZONE = {
  x: CENTER - HALF_PLATE * SCALE,
  y: y(TOP),
  w: 2 * HALF_PLATE * SCALE,
  h: (TOP - BOTTOM) * SCALE,
};

/** Home plate below it, the point toward the catcher. */
export const PLATE = [
  [ZONE.x, GROUND - 4],
  [ZONE.x + ZONE.w, GROUND - 4],
  [ZONE.x + ZONE.w - 3, GROUND + 2],
  [CENTER, GROUND + 8],
  [ZONE.x + 3, GROUND + 2],
]
  .map((p) => p.join(','))
  .join(' ');

/** A pitch's height moved from its batter's zone to the chart's. */
function sharedHeight(pz, { top, bottom }) {
  if (pz >= top) return TOP + (pz - top);
  if (pz <= bottom) return BOTTOM - (bottom - pz);
  return BOTTOM + ((pz - bottom) / (top - bottom)) * (TOP - BOTTOM);
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Where a pitch { px, pz, zone } goes on the chart. */
export function placePitch({ px, pz, zone }) {
  return {
    cx: clamp(CENTER + px * SCALE, EDGE, VIEW.w - EDGE),
    cy: clamp(y(sharedHeight(pz, zone)), EDGE, VIEW.h - EDGE),
  };
}
