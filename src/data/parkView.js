import { polar } from '../replay/field/spec.js';
import { fieldFor } from './homeField.js';

/* ---------------------------------------------------------------------------
   A ballpark seen from high behind home plate, for the lineup builders: its own
   walls (replay/field/park.js) at their own distances and heights.

   A plain perspective, with the lens shifted instead of tilted, so walls stand
   straight up. World axes are the engine's, in feet: x toward first base, y up,
   z toward the backstop.
--------------------------------------------------------------------------- */

const POLE = 330 * Math.SQRT1_2; // an ordinary foul pole, across and out from the plate
const CENTER = 400; // and an ordinary center field
const OFF_THE_WALL = 48; // feet an outfielder keeps, or a near wall would cut him off
const TALL = 14; // feet of wall worth a mention
const READABLE = 22; // pixels of wall that hold a number

/** Where each fielder stands, in feet from the plate: x, z. */
export const STAND = {
  C: [0, 12], '1B': [72, -118], '2B': [60, -182], SS: [-60, -182], '3B': [-72, -118],
  LF: [-152, -262], CF: [0, -336], RF: [152, -262], P: [0, -62],
};

/** The same men spread out for a small picture, or the infield's names would run together. */
export const SPREAD = { ...STAND, '1B': [74, -140], '2B': [50, -212], SS: [-50, -212], '3B': [-74, -140], P: [0, -78] };

/**
 * A camera by where things should land in a picture `width` wide: home plate at
 * height `plate`, the ground 400 feet out at `wall`, and a 330-foot pole `pole`
 * from the middle. `back` is how far behind the plate it is, in feet: further is
 * flatter. Returns (x, y, z) => { x, y, scale }, `scale` in pixels a foot there.
 */
export function cameraFor({ width, pole, wall, plate, back }) {
  const focal = (pole * (back + POLE)) / POLE;
  const drop = (plate - wall) / (1 / back - 1 / (back + CENTER)); // focal length x camera height
  const horizon = plate - drop / back;
  return (x, y, z) => {
    const scale = focal / (back - z);
    return { x: width / 2 + x * scale, y: horizon + drop / (back - z) - y * scale, scale };
  };
}

const line = (points) => points.map(({ x, y }) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L');
const points = (d) => [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map(([, x, z]) => [Number(x), Number(z)]);
const angles = Array.from({ length: 181 }, (_, i) => -45 + i / 2);

/**
 * The paths that draw `park` through `see` (cameraFor) in a `width` by `height`
 * picture, and its posted distances. Foul ground fills the picture from the poles
 * down, with no fence of its own.
 */
export function parkView(park, see, { width, height }) {
  const overhead = fieldFor(park);
  const flat = (d) => `M${line(points(d).map(([x, z]) => see(x, 0, z)))}Z`;
  const fence = (inset, up) => angles.map((t) => {
    const { x, z } = polar(t, park.fenceDistance(t) - inset);
    return see(x, up ? park.fenceHeight(t) : 0, z);
  });
  const foot = fence(0);
  const top = fence(0, true);
  const [left, right] = [foot[0], foot.at(-1)];
  const home = see(0, 0, 0);
  return {
    wall: `M${line([...top, ...[...foot].reverse()])}Z`,
    foul: `M${line([{ x: 0, y: left.y }, ...foot, { x: width, y: right.y }, { x: width, y: height }, { x: 0, y: height }])}Z`,
    fair: `M${line([home, ...foot])}Z`,
    track: `M${line([...foot, ...fence(15).reverse()])}Z`,
    dirt: flat(overhead.dirt),
    infield: flat(overhead.infield),
    chalk: `M${line([left, home, right])}`,
    bases: overhead.bases.split('Z').filter(Boolean).map(flat).join('') + flat('M0 -2.4L2.4 0L0 2.4L-2.4 0'),
    // Painted on the wall where it is tall enough to read, or else just over it.
    posts: [-45, 0, 45].map((theta) => {
      const feet = park.fenceDistance(theta);
      const { x, z } = polar(theta, feet);
      const at = see(x, 0, z);
      const tall = park.fenceHeight(theta) * at.scale;
      const on = tall >= READABLE;
      const out = Math.sign(theta) * (on ? -26 : Math.min(26, width / 40));
      return {
        feet: Math.round(feet), on,
        x: Math.min(width - 16, Math.max(16, at.x + out)),
        y: on ? at.y - tall / 2 + 6 : at.y - tall - 9,
      };
    }),
  };
}

/** Where a man stands, in feet from the plate, brought in from a near wall. */
export function standing(park, [x, z]) {
  const deep = Math.hypot(x, z);
  const angle = (Math.atan2(x, -z) * 180) / Math.PI;
  if (deep < 200 || Math.abs(angle) > 45) return [x, z];
  const k = Math.min(1, (park.fenceDistance(angle) - OFF_THE_WALL) / deep);
  return [x * k, z * k];
}

/** "The wall in left is 37 feet high.", or nothing for ordinary walls. */
export function wallNote(park) {
  const [left, center, right] = [-35, 0, 35].map(park.fenceHeight);
  const top = Math.max(left, center, right);
  if (top < TALL) return '';
  return `The wall in ${top === left ? 'left' : top === right ? 'right' : 'center'} is ${Math.round(top)} feet high.`;
}
