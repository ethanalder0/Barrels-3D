import { createPark, GENERIC } from '../replay/field/park.js';
import {
  CORNER, GRASS_INSET, HOME_CIRCLE_RADIUS, HOME_TO_SECOND, INFIELD_ARC_CENTER_Z, INFIELD_ARC_RADIUS,
  WARNING_TRACK, fromHitGrid, polar,
} from '../replay/field/spec.js';

/* ---------------------------------------------------------------------------
   The home page's field, seen from overhead, and where home runs land on it.

   Everything is in feet, in the engine's own axes with height left out: x grows
   toward first base and y (the engine's z) toward the backstop, so center field
   is up and home plate is 0, 0. That is an SVG's own way up, so these numbers
   are drawn as they are.

   The home runs come from thirty parks and are drawn on one. It is the replay's
   stand-in park, 330 feet down the lines and 400 to center, so a ball that
   cleared a near fence can land inside this one.
--------------------------------------------------------------------------- */

/* The longest home runs are about 500 feet, and the longest pulled down a line
   about 450. A little more at the top, for the name over the ball. */
export const VIEW = { x: -325, y: -490, width: 650, height: 512 };

const steps = (from, to, n) => Array.from({ length: n + 1 }, (_, i) => from + ((to - from) * i) / n);
const path = (points, close) =>
  `${points.map(({ x, z }, i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${z.toFixed(1)}`).join('')}${close ? 'Z' : ''}`;

// The back edge of the infield dirt, from one foul line round to the other.
const dirtEdge = steps(0, Math.PI, 90)
  .map((a) => ({ x: -INFIELD_ARC_RADIUS * Math.cos(a), z: INFIELD_ARC_CENTER_Z - INFIELD_ARC_RADIUS * Math.sin(a) }))
  .filter(({ x, z }) => Math.abs(x) <= -z);

const side = CORNER.first.x - GRASS_INSET; // the infield grass, inside the base paths
const BAG = 2.4; // half a base's diagonal; twice life size, or it would not show

/** The paths that draw a park (replay/field/park.js) from overhead, with its own walls. */
export function fieldFor(park) {
  // A step a degree or less, so a wall's real corners are kept.
  const fence = (inset = 0) => steps(-45, 45, 180).map((t) => polar(t, park.fenceDistance(t) - inset));
  return {
    // Fair ground, rounded off behind the plate.
    outline: path([{ x: 0, z: HOME_CIRCLE_RADIUS }, { x: -HOME_CIRCLE_RADIUS, z: 0 }, ...fence(), { x: HOME_CIRCLE_RADIUS, z: 0 }], true),
    track: path(fence(WARNING_TRACK / 2)), // stroked WARNING_TRACK wide
    trackWidth: WARNING_TRACK,
    chalk: path([fence()[0], { x: 0, z: 0 }, fence().at(-1)]),
    dirt: path([{ x: 0, z: 0 }, ...dirtEdge], true),
    infield: path([
      { x: 0, z: -GRASS_INSET }, { x: side, z: CORNER.first.z }, { x: 0, z: GRASS_INSET - HOME_TO_SECOND }, { x: -side, z: CORNER.third.z },
    ], true),
    bases: [CORNER.first, CORNER.second, CORNER.third]
      .map(({ x, z }) => path([{ x, z: z - BAG }, { x: x + BAG, z }, { x, z: z + BAG }, { x: x - BAG, z }], true)).join(''),
  };
}

export const FIELD = fieldFor(createPark(GENERIC));

/**
 * Where a home run came down, as { x, y }, from its feed numbers (`hit`, as
 * /api/home-runs sends it). Null for one that was not fully tracked.
 */
export function landing(hit) {
  const { totalDistance, coordinates } = hit ?? {};
  if (![totalDistance, coordinates?.x, coordinates?.y].every(Number.isFinite)) return null;
  // The hit coordinates give the direction only; the distance is measured.
  const { x, z } = fromHitGrid(coordinates.x, coordinates.y);
  const reach = Math.hypot(x, z);
  return reach ? { x: (x / reach) * totalDistance, y: (z / reach) * totalDistance } : null;
}

/** "Where all 38 home runs landed"; `whose` is a name, for one hitter's. */
export function landedHeadline(count, whose) {
  if (whose) return `Where ${whose}’s ${count} home runs landed`;
  if (count === 1) return 'Where the one home run landed';
  return count === 2 ? 'Where both home runs landed' : `Where all ${count} home runs landed`;
}

/** An ISO day as "September 1". */
export function dayName(iso) {
  const d = new Date(`${iso}T12:00:00`);
  // A non-breaking space, so a date is never split across two lines.
  return `${d.toLocaleDateString('en-US', { month: 'long' })}\u00a0${d.getDate()}`;
}

/** "September 1", "October 15 to 27", "September 28 to October 2". */
export function daySpan(from, to) {
  if (from === to) return dayName(from);
  return from.slice(0, 7) === to.slice(0, 7)
    ? `${dayName(from)}\u00a0to\u00a0${Number(to.slice(8))}`
    : `${dayName(from)} to ${dayName(to)}`;
}
