import { fromHitGrid } from '../replay/field/spec.js';

/* ---------------------------------------------------------------------------
   The home page's field: three still pictures of an empty ballpark, and the
   camera each was taken with.

   The home runs are drawn over the picture as SVG, by putting their paths
   through the same camera. So the pictures never change from day to day, and
   the page never loads the 3D engine. Change a camera here and the pictures
   have to be taken again:  node scripts/render_home_field.mjs

     width, height   the picture's frame, in CSS pixels; also the SVG's viewBox
     fov             vertical, in degrees
     pos, at         where the camera is and what it looks at, in feet: x toward
                     first base, y up, z toward the backstop; home plate is 0
     anchor          which side the picture holds to when the page crops it,
                     so home plate stays in frame
     media           when it is used; the first match wins

   The headline sits at the top left, so each camera is placed to keep a day's
   paths out from under it at every width the shot is used for.
--------------------------------------------------------------------------- */

export const SHOTS = [
  { id: 'phone', width: 390, height: 680, fov: 66, pos: [105, 125, 175], at: [5, 112, -170], anchor: 'xMinYMax', media: '(max-width: 700px)' },
  { id: 'tablet', width: 1280, height: 780, fov: 66, pos: [190, 150, 130], at: [60, 95, -165], anchor: 'xMinYMax', media: '(max-width: 1279px)' },
  { id: 'wide', width: 1920, height: 860, fov: 54, pos: [190, 150, 130], at: [-110, 82, -165], anchor: 'xMaxYMax', media: 'all' },
];

export const shotSrc = (shot, night) => `/images/home-field-${shot.id}-${night ? 'night' : 'day'}.webp`;

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => a.map((v) => v / Math.hypot(...a));

/** A function from a point on the field, in feet, to [x, y] in the shot's frame. */
export function projector(shot) {
  const forward = unit(sub(shot.at, shot.pos));
  const right = unit(cross(forward, [0, 1, 0]));
  const up = cross(right, forward);
  const scale = shot.height / 2 / Math.tan((shot.fov * Math.PI) / 360);
  return ([x, y, z]) => {
    const to = sub([x, y, z], shot.pos);
    const k = scale / dot(to, forward);
    return [shot.width / 2 + dot(to, right) * k, shot.height / 2 - dot(to, up) * k];
  };
}

/** The path of a flight ([x, y, z] points) as SVG path data. */
export function flightPath(points, project) {
  return points.map((p, i) => `${i ? 'L' : 'M'}${project(p).map((v) => v.toFixed(1)).join(' ')}`).join('');
}

/* ---------------------------------------------------------------------------
   Flights

   A replay's flight comes from src/replay/ball/trajectory.js, which also works
   out walls, bounces and rolls and takes about 40 ms a ball. A page of forty
   home runs needs only the arc, so this is the same physics cut down to that,
   with the same drag and lift and longer time steps: from the measured exit
   speed, launch angle and direction, find the backspin that brings the ball
   down at the measured distance. The self-test holds it to the full solver.
--------------------------------------------------------------------------- */

const G = 32.174; // ft/s^2
const MPH = 5280 / 3600; // ft/s
const CONTACT = 3; // ft off the ground
const DT = 1 / 40;
/* From trajectory.js: K, CD, and the lift curve CL_MAX x S / (S_HALF + S),
   where S is spin (rad/s) x the ball's radius / speed. */
const K = 0.00549; // per ft
const CD = 0.385;
const CL_MAX = 0.5;
const S_HALF = 0.26;
const RADIUS = 0.121; // ft
const SPINS = [0, 700, 1400, 2100, 2800, 3500, 4200]; // rpm, to look for the longest flight in

/** Height against distance, in feet: [[along, up], ...] down to the ground. */
function arc(speed, angle, rpm, drag = 1) {
  const spin = ((rpm * Math.PI) / 30) * RADIUS;
  // The spin axis stays put as the ball turns over, so lift is square to the
  // way the ball is going now.
  const push = (vx, vy) => {
    const v = Math.hypot(vx, vy);
    const d = K * CD * drag * v;
    const s = spin / v;
    const l = ((K * CL_MAX * s) / (S_HALF + s)) * v;
    return [-d * vx - l * vy, -d * vy + l * vx - G];
  };
  let along = 0;
  let up = CONTACT;
  let vx = speed * Math.cos(angle);
  let vy = speed * Math.sin(angle);
  const points = [[along, up]];
  for (let i = 0; i < 500; i += 1) {
    const [ax, ay] = push(vx, vy);
    const mx = vx + (ax * DT) / 2;
    const my = vy + (ay * DT) / 2;
    const [bx, by] = push(mx, my);
    vx += bx * DT;
    vy += by * DT;
    if (up + my * DT <= 0) {
      const part = up / -(my * DT); // stop on the ground, not a step past it
      points.push([along + mx * DT * part, 0]);
      break;
    }
    along += mx * DT;
    up += my * DT;
    points.push([along, up]);
  }
  return points;
}

const carry = (points) => points.at(-1)[0];

/** The value between `short` and `long` whose flight carries `distance`. */
function search(flight, short, long, distance) {
  let a = short;
  let b = long;
  for (let i = 0; i < 12; i += 1) {
    const mid = (a + b) / 2;
    if (carry(flight(mid)) < distance) a = mid;
    else b = mid;
  }
  return flight((a + b) / 2);
}

/**
 * A home run's flight as [x, y, z] points, from its feed numbers (`hit`, as
 * /api/home-runs sends it). Null for one that was not fully tracked.
 */
export function homeRunFlight(hit) {
  const { launchSpeed, launchAngle, totalDistance, coordinates } = hit ?? {};
  if (![launchSpeed, launchAngle, totalDistance, coordinates?.x, coordinates?.y].every(Number.isFinite)) return null;

  const speed = launchSpeed * MPH;
  const angle = (launchAngle * Math.PI) / 180;
  const carries = SPINS.map((rpm) => carry(arc(speed, angle, rpm)));
  const longest = carries.indexOf(Math.max(...carries));
  let points;
  if (totalDistance > carries[longest]) { // further than spin can send it: thinner air
    points = search((drag) => arc(speed, angle, SPINS[longest], drag), 1, 0.6, totalDistance);
  } else if (totalDistance < carries[0]) { // shorter than with no spin at all: thicker air
    const rpm = Math.min(SPINS[longest], (Math.min(35, Math.max(0, launchAngle)) / 35) * 2200);
    points = search((drag) => arc(speed, angle, rpm, drag), 1.6, 1, totalDistance);
  } else {
    points = search((rpm) => arc(speed, angle, rpm), 0, SPINS[longest], totalDistance);
  }

  // The hit coordinates give the direction only; the distance is measured.
  const { x, z } = fromHitGrid(coordinates.x, coordinates.y);
  const reach = Math.hypot(x, z);
  return points.map(([along, up]) => [(x / reach) * along, up, (z / reach) * along]);
}

/* ---------------------------------------------------------------------------
   The day's best, and where their labels go
--------------------------------------------------------------------------- */

const MIN_LABELLED = 5; // fewer home runs than this, and "shortest" is no feat
const MIN_FENCE = 300; // ft: no park's fence is nearer, so anything shorter is an odd reading

const height = (points) => Math.max(...points.map((p) => p[1]));

/**
 * The day's longest, hardest hit, highest and shortest home runs, from
 * [{ key, hr, points }]: [{ title, value, flight }]. One ball can be several.
 */
export function dayBests(flights) {
  if (flights.length < MIN_LABELLED) return [];
  const most = (list, of) => list.reduce((a, b) => (of(b) > of(a) ? b : a));
  const distance = (f) => f.hr.hit.totalDistance;
  const over = flights.filter((f) => distance(f) >= MIN_FENCE);
  const longest = most(flights, distance);
  const hardest = most(flights, (f) => f.hr.hit.launchSpeed);
  const highest = most(flights, (f) => height(f.points));
  const shortest = over.length ? most(over, (f) => -distance(f)) : null;
  return [
    { title: 'Longest', value: `${Math.round(distance(longest))} ft`, flight: longest },
    { title: 'Hardest hit', value: `${hardest.hr.hit.launchSpeed.toFixed(1)} mph`, flight: hardest },
    { title: 'Highest', value: `${Math.round(height(highest.points))} ft up`, flight: highest },
    shortest && { title: 'Shortest', value: `${Math.round(distance(shortest))} ft`, flight: shortest },
  ].filter(Boolean);
}

/** One label per ball: "Highest and shortest", ["126 ft up", "339 ft"]. */
export function bestLabels(bests) {
  const byBall = new Map();
  for (const b of bests) byBall.set(b.flight.key, [...(byBall.get(b.flight.key) ?? []), b]);
  const words = new Intl.ListFormat('en-US', { type: 'conjunction' });
  return [...byBall.values()].map((group) => ({
    key: group[0].flight.key,
    flight: group[0].flight,
    title: words.format(group.map((b, i) => (i ? b.title.toLowerCase() : b.title))),
    values: group.map((b) => b.value),
  }));
}

/** A function from the shot's frame to pixels in a box it is cropped to fill. */
export function cropped(shot, width, tall) {
  const k = Math.max(width / shot.width, tall / shot.height);
  const left = shot.anchor.startsWith('xMax') ? width - shot.width * k : 0;
  const top = tall - shot.height * k;
  return ([x, y]) => [left + x * k, top + y * k];
}

const overlaps = (a, b, gap = 0) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap
  && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/**
 * Where each label goes, as [{ x, y }] in pixels, or null for one with no room.
 *
 *   labels   [{ w, h, path }], its size and its ball's path, in pixels
 *   box      { width, height, top }; `top` is the header's bottom edge
 *   avoid    [{ x, y, w, h }] that nothing may cover: the headline and controls
 *   paths    every other path drawn, in pixels, better not covered
 *
 * Each label is tried at a few places round the top of its own path, and the
 * best set of places that do not touch is kept. A place nearer the top of some
 * other label's path counts against it: it would read as that ball's name.
 */
export function placeLabels(labels, box, avoid, paths) {
  const GAP = 8;
  const tops = labels.map(({ path }) => {
    const seen = path.filter(([x, y]) => x > 0 && x < box.width && y > box.top);
    return seen.length ? seen.reduce((a, b) => (b[1] < a[1] ? b : a)) : null;
  });
  const marked = labels.map((l) => l.path);
  // From a point to the nearest edge of a rectangle.
  const away = ([x, y], r) => Math.hypot(Math.max(r.x - x, 0, x - r.x - r.w), Math.max(r.y - y, 0, y - r.y - r.h));
  const options = labels.map(({ w, h }, i) => {
    if (!tops[i]) return [];
    const [ax, ay] = tops[i];
    const tries = [];
    for (const up of [0, 22, 44]) {
      const y = ay - h - GAP - up;
      tries.push([ax - w / 2, y, up], [ax - w * 0.15, y, up + 6], [ax - w * 0.85, y, up + 6]);
    }
    for (const down of [-10, 14, 40]) {
      tries.push([ax + 30, ay + down, 24 + down / 4], [ax - w - 30, ay + down, 24 + down / 4],
        [ax + 52, ay + down, 34 + down / 4], [ax - w - 52, ay + down, 34 + down / 4]);
    }
    return tries
      .map(([x, y, cost]) => ({ x: Math.max(12, Math.min(box.width - w - 12, x)), y, w, h, cost }))
      .filter((r) => r.y >= box.top && r.y + r.h <= box.height && !avoid.some((a) => overlaps(r, a, GAP)))
      .map((r) => {
        const covered = (list) => list.filter((p) => p.some(([x, y]) => x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h)).length;
        const astray = tops.some((t, j) => t && j !== i && away(t, r) < away(tops[i], r));
        return { ...r, cost: r.cost + covered(marked) * 60 + covered(paths) * 2 + (astray ? 80 : 0) };
      })
      .sort((a, b) => a.cost - b.cost);
  });

  let best = { cost: Infinity, places: [] };
  const walk = (i, places, cost) => {
    if (cost >= best.cost) return;
    if (i === labels.length) {
      best = { cost, places };
      return;
    }
    for (const o of options[i]) {
      if (!places.some((p) => p && overlaps(p, o, GAP))) walk(i + 1, [...places, o], cost + o.cost);
    }
    walk(i + 1, [...places, null], cost + 1000);
  };
  walk(0, [], 0);
  return best.places.map((p) => p && { x: p.x, y: p.y });
}

/** "September 1", "October 15 to 27", "September 28 to October 2". */
export function daySpan(from, to) {
  const [a, b] = [from, to].map((iso) => new Date(`${iso}T12:00:00`));
  // Non-breaking spaces, so a date is never split across two lines.
  const long = (d) => `${d.toLocaleDateString('en-US', { month: 'long' })}\u00a0${d.getDate()}`;
  if (from === to) return long(a);
  return a.getMonth() === b.getMonth()
    ? `${long(a)}\u00a0to\u00a0${b.getDate()}`
    : `${long(a)} to ${long(b)}`;
}
