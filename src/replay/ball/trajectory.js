/* ---------------------------------------------------------------------------
   BALL FLIGHT — reconstructing a batted ball from what was actually tracked.
   ---------------------------------------------------------------------------
   This is not a replay of a recorded path. MLB gives us four numbers — exit
   velocity, launch angle, a landing/fielding coordinate and a distance — and
   from those we rebuild a flight that both looks physical AND ends where the
   tracked data says it ended. Those two goals fight each other, and resolving
   that fight is the whole job of this file.

   Why a real integration is unavoidable: a drag-free parabola is not remotely
   close. 108.4 mph at 27 degrees has a vacuum range of 635 ft. The tracked
   distance for that ball is 428. Drag and lift account for a third of the
   flight, so there is no closed form worth having.

   THE THREE MODES. `distance` does not mean the same thing on every batted
   ball, so the solver decides what it is looking at from the physics rather
   than from the label on it (a mislabelled trajectory then cannot break a
   replay):

     intercept  The ball is still in the air when it reaches `distance`. That
                is a catch — the number is where the fielder was, not where the
                ball would have landed. Fly the natural arc, stop there, and
                the height it stops at IS the catch height. A 99 mph liner at
                8 degrees with distance 121 is a lineout to short, and this
                mode puts it in the shortstop's glove at about chest height
                without being told any of that.

     carry      The ball lands short of `distance` but could reach it with
                plausible backspin. Solve the spin. This is every fly ball and
                home run: the flight stays physical and the landing point is
                exactly the tracked one.

     ground     The ball lands far short and no amount of backspin would fix
                it — you cannot lift a -2 degree ball 96 feet through the air.
                So `distance` includes bounce and roll. Fly to first contact,
                then bounce and roll, solving the rolling friction to stop on
                the number.

     homer      The feed says the ball left the park. Then the one thing the
                replay must get right is that it clears the wall, so this mode
                lands the ball on the tracked distance where it can and past
                the wall where it cannot, and never falls back to `ground` or
                `intercept` — a home run drawn landing short and rolling
                through the fence was the bug that added this mode.

   THE WALL. A ball that meets the outfield wall below its top comes back off
   it (see wallContact). The solve itself flies through walls: Statcast's
   distance is a projection to where the ball would have come down on open
   ground, so that is what the solve matches. The wall then interrupts the
   flight that is drawn. A ball the feed says stayed in play is also kept from
   clearing the wall in the model; see keepInPark.

   What is NOT modelled, and is a deliberate omission rather than an oversight:
   sidespin. A real ball hooks toward the foul line it was pulled to. Nothing
   in the feed measures it, so inventing a hook would be inventing data. The
   flight is straight in plan view; the spray angle from the coordinates
   carries all of the direction.

   Units are feet, seconds, and slugs, consistent with field/spec.js.
--------------------------------------------------------------------------- */

import { thetaOf, polar } from '../field/spec.js';
import { createPark } from '../field/park.js';

/* --- Physical constants ------------------------------------------------- */

const G = 32.174; // ft/s^2

/* A major-league ball: 5 to 5.25 oz, 9 to 9.25 in around. Midpoints. */
const WEIGHT_LB = 5.125 / 16;
const MASS = WEIGHT_LB / G; // slugs
export const BALL_RADIUS = 9.125 / Math.PI / 2 / 12; // ft, from the circumference
const AREA = Math.PI * BALL_RADIUS ** 2;
const AIR_DENSITY = 0.0023769; // slug/ft^3, sea level

/* Every aerodynamic force here is (1/2) rho A C v^2 / m. Fold the constants
   that never change into one number so the inner loop is a multiply. */
const K = (AIR_DENSITY * AREA) / (2 * MASS); // ~0.00549 per ft

/* Drag coefficient, roughly flat across the speeds a batted ball sees.
   Calibrated, not looked up: swept against the tracked distances until the
   backspin the solver needs came out in the range a bat actually imparts.
   At 0.35 a 428 ft home run only needed 995 rpm and a 389 ft fly ball 562 —
   the model was carrying the ball too far on its own, so the solve was
   compensating with implausibly little lift. At 0.385 those become 1822 and
   1371 rpm, and 100 mph at 30 degrees carries 393 ft, which is where
   Statcast puts it.

   There is a cliff not far above: by 0.42 the model cannot reach these
   distances at any spin, and the solver drops to `ground` mode. If flights
   ever start coming back as `ground` that should have flown, this number is
   the first place to look. */
const CD = 0.385;

/* Lift from backspin, as a function of the spin parameter S = omega*r/v.
   Saturating and smooth: Cl = CL_MAX * S / (S_HALF + S). Calibrated so that
   2000 rpm at 100 mph gives Cl ~ 0.20, the usual measured value.

   The shape matters more than the calibration, and specifically it must have
   no corner in it. A linear fit with a hard cap looks equivalent and is not:
   S grows as the ball slows, so late in any flight the cap binds, and past
   that point carry stops responding to spin at all. Measured on the earlier
   version, carry peaked at 1700 rpm and was flat from 3500 up — which quietly
   destroys the assumption the carry solve below is built on, that more
   backspin is always more carry. This form stays monotonic across the whole
   usable range.

   Absolute calibration is the less critical half: the solver adjusts spin to
   hit a known distance, so an error here surfaces as an implausible spin in
   the result rather than as a wrong landing point. That is what `spinRpm` is
   in the output for.

   Monotonic in lift is not the same as monotonic in carry. Above about 30
   degrees, more backspin keeps lifting the ball but sends it up rather than
   out: 106.7 mph at 36 degrees carries furthest at around 2200 rpm, and less
   at 3800. The solver finds that peak (see `farthest`) rather than assuming
   the top of the spin range is the longest flight. */
const CL_MAX = 0.5;
const S_HALF = 0.26;
const liftCoefficient = (s) => (CL_MAX * s) / (S_HALF + s);

/* --- Model defaults ----------------------------------------------------- */

export const DEFAULTS = {
  contactHeight: 3.0, // ft; roughly where a swing meets the ball
};

/**
 * What the ball lands on.
 *
 * `field` is grass and dirt: it bounces well and rolls a long way, which is
 * why a ball in the gap keeps going. `seats` is everything past the fence —
 * a ball landing in the stands hits chairs and people, barely bounces, and
 * stops within a few feet. Without that distinction a home run kept bouncing
 * for another ninety feet through the bleachers.
 */
export const SURFACES = {
  field: { restitution: 0.45, bounce: 0.75, roll: 0.24 },
  seats: { restitution: 0.15, bounce: 0.3, roll: 2.2 },
};

/**
 * The backspin a bat actually imparts, by launch angle.
 *
 * A ball driven at 30-plus degrees leaves with 2000-2500 rpm; a low line drive
 * carries a few hundred, and a chopper often has topspin. One flat nominal is
 * wrong at the ends and it shows: at a fly ball's 2000 rpm, an 8 degree liner
 * gets so much lift that the model had it caught 15 ft in the air — over the
 * shortstop's head on a play the feed calls a sharp liner to short. Sloped, it
 * arrives at a catchable height on its own.
 *
 * This only sets the starting flight and the arc of an intercepted ball. The
 * carry solve overrides it outright.
 */
export function nominalSpin(launchAngle) {
  return (Math.max(0, Math.min(35, launchAngle)) / 35) * 2200;
}

/** Has this point cleared the outfield fence for its own spray angle? */
const beyondFence = (park, p) =>
  Math.hypot(p.x, p.z) > park.fenceDistance(thetaOf(p.x, p.z));

/* The park a solve runs in when none is named. Built once: the solver is called
   per batted ball and rebuilding a park each time would redo its foul-area
   solve for nothing. */
const DEFAULT_PARK = createPark();

/* The most backspin the solver may use, by launch angle. A bat puts a few
   hundred rpm on a low line drive and a grounder, and 2000+ only on a ball hit
   in the air. With one flat 3800 ceiling a 2 degree ball with a 150 ft tracked
   distance was "solved" by giving it absurd lift, so a grounder skimmed 150 ft
   in the air and then bounced on, high and far. Capped this way it cannot, and
   a number that far out falls to `ground` mode: fly to first contact, then
   hop and roll to the tracked spot, which is what a grounder does. */
const maxSpinFor = (launchAngle) =>
  300 + (Math.max(0, Math.min(30, launchAngle)) / 30) * 3500; // rpm
/* The highest a fielder can glove a ball, ft. A catch the solver places above
   this is not a catch anyone made; see the intercept branch. */
const REACH_HEIGHT = 8;

/* Launched at or above this, a caught ball is a fly ball or a pop-up, and its
   replay ends on the grass at the fielder's spot rather than in his glove. A
   flatter ball is a liner, and those are caught in the air. */
const LOFTED_ANGLE = 20; // degrees

/* How far the landing solve for an out-of-reach catch may thicken the air.
   Past this the flight stops looking like a baseball, so it gives up. */
const DRAG_BOUNDS = [1, 6];

/* How far a fly ball's air may be thinned to reach its tracked distance when
   no backspin in range gets it there. The drag coefficient is calibrated at
   its limit (see CD), so the longest drives land a little past the model's
   reach: in June 2026 a quarter of all home runs did, and fell to `ground`
   mode, drawn landing short and rolling the rest. Home runs now have their
   own solve; this is the same rescue for a fly ball that stayed in play, a
   400 ft double to the center-field wall, so it flies into the wall instead
   of rolling up to it. A few percent less drag is a smaller lie than a fly
   ball that rolls 40 ft. Past this floor the ball really is short of the
   number and `ground` takes it as before. */
const FLY_DRAG_MIN = 0.8;

/* A home run. It must clear the wall, so the solve gets more room than any
   other ball: more spin, thinner air to reach a long number and thicker to
   come down on a short one. A short number on a home run is common -- one
   that lands in a front row above a high wall has a projected distance that
   barely reaches it.

   `pastWall` is where a home run lands at the least when the tracked number
   is short of the park's wall in the model: five-number park outlines are a
   few feet out in the corners, and the feed is right that it went out.
   `clearance` is how far over the top of the wall it must pass. */
const HOME_RUN = { spinMax: 4500, dragRange: [0.6, 1.6], pastWall: 10, clearance: 2 };

/* A ball the feed says stayed in play, but whose modelled arc clears the wall,
   is brought down until it meets the wall at least this far below the top.
   This was 236 of 19,592 balls in play across June 2026, nearly all doubles
   and triples, drawn as home runs. */
const WALL_BALL_UNDER = 1.5; // ft

/* Off the wall. The part of the ball's speed into the wall comes back at
   `restitution`; the speed along it and the vertical speed keep `friction`.
   One wall for every park: padding and the Monster's metal do differ, but
   nothing in the feed measures a carom, and one plausible bounce is better
   than thirty invented ones. */
const WALL = { restitution: 0.45, friction: 0.8 };

const DT = 1 / 480; // integration step
const OUT_HZ = 120; // sample rate of the returned path
const MAX_TIME = 15; // s, a hard stop so nothing can loop forever

/* --- Vector helpers ----------------------------------------------------- */

const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (v) => Math.hypot(v[0], v[1], v[2]);
const unit = (v) => {
  const n = norm(v);
  return n < 1e-9 ? [0, 0, 0] : [v[0] / n, v[1] / n, v[2] / n];
};
const lerp = (a, b, f) => a.map((c, k) => c + (b[k] - c) * f);

/* --- The outfield wall --------------------------------------------------- */

/**
 * The wall's inward normal at angle `theta`: horizontal, pointing back toward
 * home.
 *
 * Not the radial direction. That is right only for a wall that is an arc
 * around home plate, and the walls that matter most are not: the Monster is a
 * straight run at 37 degrees to the foul line, and a ball coming off it
 * radially would come off at the wrong angle. The tangent from two nearby
 * points on the wall gives the normal of whatever shape the park actually has.
 */
function wallNormal(park, theta) {
  const e = 0.25;
  const a = polar(theta - e, park.fenceDistance(theta - e));
  const b = polar(theta + e, park.fenceDistance(theta + e));
  let nx = -(b.z - a.z);
  let nz = b.x - a.x;
  const n = Math.hypot(nx, nz) || 1;
  nx /= n;
  nz /= n;
  const mid = polar(theta, 1);
  if (nx * mid.x + nz * mid.z > 0) {
    nx = -nx;
    nz = -nz;
  }
  return [nx, 0, nz];
}

/**
 * Where a step from `a` to `b` reaches the outfield wall, or null if it does
 * not. Only a step from inside to outside counts, and only in fair territory:
 * once out, a ball does not meet the wall again from behind.
 *
 * Heights are left to the caller. See wallContact for a ball that hits it, and
 * overTheWall for how far a flight clears it.
 */
function wallCrossing(park, a, b) {
  const thetaB = thetaOf(b[0], b[2]);
  if (Math.abs(thetaB) > 45) return null;
  const outB = Math.hypot(b[0], b[2]) - (park.fenceDistance(thetaB) - BALL_RADIUS);
  if (outB < 0) return null;
  const outA = Math.hypot(a[0], a[2]) - (park.fenceDistance(thetaOf(a[0], a[2])) - BALL_RADIUS);
  if (outA >= 0) return null;
  const f = -outA / (outB - outA);
  const at = lerp(a, b, f);
  return { f, at, theta: thetaOf(at[0], at[2]) };
}

/** A step that hits the wall below its top, or null. `at` is nudged back off
 *  the wall so the next step starts in front of it. */
export function wallContact(park, a, b) {
  const c = wallCrossing(park, a, b);
  if (!c || c.at[1] >= park.fenceHeight(c.theta)) return null;
  const normal = wallNormal(park, c.theta);
  return { ...c, normal, at: [c.at[0] + normal[0] * 0.05, c.at[1], c.at[2] + normal[2] * 0.05] };
}

/** How far over (+) or under (-) the top of the wall a path passes, in ft;
 *  null if it never reaches the wall. */
function overTheWall(park, samples) {
  for (let i = 1; i < samples.length; i++) {
    const p = samples[i - 1];
    const q = samples[i];
    const c = wallCrossing(park, [p.x, p.y, p.z], [q.x, q.y, q.z]);
    if (c) return c.at[1] - park.fenceHeight(c.theta);
  }
  return null;
}

/** Velocity coming off the wall. */
function offTheWall(vel, normal) {
  const into = vel[0] * normal[0] + vel[2] * normal[2]; // < 0: toward the wall
  if (into >= 0) return vel;
  const along = [vel[0] - into * normal[0], vel[2] - into * normal[2]];
  const back = -into * WALL.restitution;
  return [
    along[0] * WALL.friction + back * normal[0],
    vel[1] * WALL.friction,
    along[1] * WALL.friction + back * normal[2],
  ];
}

/* --- Integration -------------------------------------------------------- */

/**
 * Acceleration on a ball at velocity `vel`.
 *
 * `axis` is the spin axis, fixed in space for the whole flight — spin does not
 * swing around to follow the velocity, and recomputing it per step both is
 * wrong and blows up when the ball is momentarily vertical. Because it is
 * fixed, |axis x vhat| falls below 1 as the flight curves, which is exactly
 * the physics: only the component of spin across the velocity lifts.
 */
export function accel(vel, axis, spinRad, dragScale, liftScale = 1) {
  const v = norm(vel);
  if (v < 1e-6) return [0, -G, 0];

  const drag = -K * CD * dragScale * v; // times vel, below
  // liftScale exaggerates break for pitches (tuning.js); batted balls use 1.
  const lift = K * liftCoefficient((spinRad * BALL_RADIUS) / v) * v * v * liftScale;
  const m = cross(axis, [vel[0] / v, vel[1] / v, vel[2] / v]);

  return [
    drag * vel[0] + lift * m[0],
    drag * vel[1] + lift * m[1] - G,
    drag * vel[2] + lift * m[2],
  ];
}

/** One RK4 step. Shared with the pitch solver. */
export function step(pos, vel, axis, spinRad, dragScale, dt, liftScale = 1) {
  const a1 = accel(vel, axis, spinRad, dragScale, liftScale);
  const v2 = vel.map((c, i) => c + a1[i] * (dt / 2));
  const a2 = accel(v2, axis, spinRad, dragScale, liftScale);
  const v3 = vel.map((c, i) => c + a2[i] * (dt / 2));
  const a3 = accel(v3, axis, spinRad, dragScale, liftScale);
  const v4 = vel.map((c, i) => c + a3[i] * dt);
  const a4 = accel(v4, axis, spinRad, dragScale, liftScale);

  return [
    pos.map((c, i) => c + (dt / 6) * (vel[i] + 2 * v2[i] + 2 * v3[i] + v4[i])),
    vel.map((c, i) => c + (dt / 6) * (a1[i] + 2 * a2[i] + 2 * a3[i] + a4[i])),
  ];
}

/**
 * Fly the ball until it touches the ground, recording the path.
 * Returns the samples, the moment of first contact, and the state there.
 *
 * With `wall` (a park), the flight also ends if it hits the outfield wall
 * below the top. Then `wall` in the result is the point of contact, `hangTime`
 * is when it happened, and `vel` is already the velocity coming off it.
 */
function flight({ exitVelo, launchAngle, sprayAngle, spinRpm, contactHeight, dragScale, origin, wall = null }) {
  const speed = (exitVelo * 5280) / 3600; // mph -> ft/s
  const theta = (launchAngle * Math.PI) / 180;
  const phi = (sprayAngle * Math.PI) / 180;

  // Spray angle follows spec.polar(): 0 is center field (-Z), + toward first.
  const horizontal = speed * Math.cos(theta);
  let vel = [horizontal * Math.sin(phi), speed * Math.sin(theta), -horizontal * Math.cos(phi)];
  /* Where the bat met the ball. Distances stay measured from the world origin
     (the back point of the plate, which is what MLB measures from), so moving
     the launch point does not move the target — it only changes the spin the
     solve needs by a hair. */
  let pos = origin ? [...origin] : [0, contactHeight, 0];

  // Pure backspin: the axis is across the velocity, horizontal, oriented so
  // the Magnus force comes out upward.
  const axis = unit(cross(unit(vel), [0, 1, 0]));
  const spinRad = (spinRpm * 2 * Math.PI) / 60;

  const samples = [];
  const every = Math.max(1, Math.round(1 / (OUT_HZ * DT)));
  let t = 0;
  let i = 0;
  samples.push({ t: 0, x: pos[0], y: pos[1], z: pos[2] });

  for (; t < MAX_TIME; i++) {
    const [nextPos, nextVel] = step(pos, vel, axis, spinRad, dragScale, DT);

    const hit = wall && wallContact(wall, pos, nextPos);
    if (hit) {
      t += DT * hit.f;
      const contact = { t, x: hit.at[0], y: hit.at[1], z: hit.at[2] };
      samples.push(contact);
      return {
        samples,
        hangTime: t,
        pos: hit.at,
        vel: offTheWall(lerp(vel, nextVel, hit.f), hit.normal),
        grounded: false,
        wall: contact,
      };
    }

    if (nextPos[1] <= BALL_RADIUS && nextVel[1] < 0) {
      // Land on the exact crossing rather than the step that overshot it.
      const f = (pos[1] - BALL_RADIUS) / (pos[1] - nextPos[1]);
      const land = pos.map((c, k) => c + (nextPos[k] - c) * f);
      const landVel = vel.map((c, k) => c + (nextVel[k] - c) * f);
      t += DT * f;
      samples.push({ t, x: land[0], y: land[1], z: land[2] });
      return { samples, hangTime: t, pos: land, vel: landVel, grounded: true };
    }

    pos = nextPos;
    vel = nextVel;
    t += DT;
    if (i % every === 0) samples.push({ t, x: pos[0], y: pos[1], z: pos[2] });
  }
  return { samples, hangTime: t, pos, vel, grounded: false };
}

/**
 * Bounce and roll from a ground contact until the ball stops.
 *
 * `rollFriction` is in g, and is the knob the ground mode solves on.
 * `wall` (a park) puts the outfield wall in the way: a ball that bounces or
 * rolls into it comes back off it. Without one a ball that lands near the
 * track keeps rolling straight through the fence and out into the stands,
 * which looks exactly as broken as it sounds. Leave it out only for a ball
 * that is already past the wall.
 */
function groundPhase(start, startVel, startTime, surface, out, wall = null) {
  const rollFriction = surface.roll;
  let pos = [...start];
  let vel = [...startVel];
  let t = startTime;
  const every = Math.max(1, Math.round(1 / (OUT_HZ * DT)));
  let i = 0;

  while (t < MAX_TIME) {
    const speed = Math.hypot(vel[0], vel[2]);
    const bouncing = Math.abs(vel[1]) > 2 || pos[1] > BALL_RADIUS * 1.5;

    if (bouncing) {
      // In the air between hops: gravity and drag only, spin is spent.
      const [nextPos, nextVel] = step(pos, vel, [0, 0, 0], 0, 1, DT);
      const hit = wall && wallContact(wall, pos, nextPos);
      if (hit) {
        pos = hit.at;
        vel = offTheWall(lerp(vel, nextVel, hit.f), hit.normal);
      } else if (nextPos[1] <= BALL_RADIUS && nextVel[1] < 0) {
        pos = [nextPos[0], BALL_RADIUS, nextPos[2]];
        /* A ball does not bounce the same off every impact: it gives back
           less of a hard hit. A flat restitution sent steep chops (and every
           first hop) up and away; scaled by impact speed, hard grounders stay
           low and tight while a slow dribble still hops. */
        const e = surface.restitution * Math.max(0.55, 1 - Math.abs(nextVel[1]) / 120);
        vel = [nextVel[0] * surface.bounce, -nextVel[1] * e, nextVel[2] * surface.bounce];
      } else {
        pos = nextPos;
        vel = nextVel;
      }
    } else {
      if (speed < 1) break; // come to rest
      const decel = rollFriction * G * DT;
      const scale = Math.max(0, (speed - decel) / speed);
      vel = [vel[0] * scale, 0, vel[2] * scale];
      const next = [pos[0] + vel[0] * DT, BALL_RADIUS, pos[2] + vel[2] * DT];
      const hit = wall && wallContact(wall, pos, next);
      if (hit) {
        pos = [hit.at[0], BALL_RADIUS, hit.at[2]];
        vel = offTheWall(vel, hit.normal);
      } else {
        pos = next;
      }
    }

    t += DT;
    if (i++ % every === 0) out.push({ t, x: pos[0], y: pos[1], z: pos[2] });
  }
  out.push({ t, x: pos[0], y: pos[1], z: pos[2] });
  return { t, pos };
}

/* --- Path measurements -------------------------------------------------- */

const groundDistance = (p) => Math.hypot(p.x, p.z);

/** Where a path first reaches horizontal distance `d`, interpolated. */
function crossing(samples, d) {
  for (let i = 1; i < samples.length; i++) {
    const a = groundDistance(samples[i - 1]);
    const b = groundDistance(samples[i]);
    if (b >= d && b > a) {
      const f = (d - a) / (b - a);
      const p = samples[i - 1];
      const q = samples[i];
      return {
        index: i,
        t: p.t + (q.t - p.t) * f,
        x: p.x + (q.x - p.x) * f,
        y: p.y + (q.y - p.y) * f,
        z: p.z + (q.z - p.z) * f,
      };
    }
  }
  return null;
}

/** Truncate a path at a crossing point, keeping the samples before it. */
function truncate(samples, at) {
  return [...samples.slice(0, at.index), { t: at.t, x: at.x, y: at.y, z: at.z }];
}

/* --- Root finding ------------------------------------------------------- */

/**
 * Find where `g(x).y` reaches `goal` between `a` and `b`, given g at both ends
 * (`ga`, `gb`) on opposite sides of the goal. Returns the evaluation closest to
 * the goal: within `tol` unless `maxIter` ran out first.
 *
 * Every evaluation here is a whole flight, about a millisecond each, and every
 * curve searched -- carry against spin, carry against drag, height at the wall
 * against landing distance -- is smooth and monotonic across its bracket. That
 * is the case regula falsi is fast on, and bisection is not. A bisection to a
 * fraction of a foot took 13 to 30 flights; this takes 3 to 6. The Illinois
 * step (halving the end that has not moved) keeps it from stalling when the
 * curve bends, which a plain secant can.
 */
function seek(g, a, ga, b, gb, goal, tol, maxIter = 24) {
  let fa = ga.y - goal;
  let fb = gb.y - goal;
  let best = Math.abs(fa) <= Math.abs(fb) ? ga : gb;
  let side = 0;
  for (let i = 0; i < maxIter && Math.abs(best.y - goal) > tol && fa !== fb; i++) {
    const x = (a * fb - b * fa) / (fb - fa);
    const gx = g(x);
    const fx = gx.y - goal;
    if (Math.abs(fx) < Math.abs(best.y - goal)) best = gx;
    if (fx === 0) break;
    if (fx * fb > 0) {
      b = x;
      fb = fx;
      if (side === -1) fa /= 2;
      side = -1;
    } else {
      a = x;
      fa = fx;
      if (side === 1) fb /= 2;
      side = 1;
    }
  }
  return best;
}

/* How close a solve lands to its number before it stops, ft. Well inside the
   2 ft a solve must reach to count as solved. */
const LAND_TOL = 0.25;

function apexOf(samples) {
  let best = samples[0];
  for (const s of samples) if (s.y > best.y) best = s;
  return best;
}

/* --- The solver --------------------------------------------------------- */

/**
 * Rebuild a batted ball.
 *
 * @param {object} p
 * @param {number} p.exitVelo      mph off the bat
 * @param {number} p.launchAngle   degrees above horizontal
 * @param {number} p.sprayAngle    degrees, 0 = center field, + toward first
 * @param {number} [p.distance]    ft; the tracked distance, whatever it means
 * @param {number} [p.contactHeight]
 * @param park  which ballpark this is in. It decides where the wall is, and so
 *              whether a ball is gone or off the wall — the one place a park
 *              changes an outcome rather than a picture. Defaults to generic.
 * @returns a path plus what the solve had to do to produce it
 */
export function solveTrajectory(p, park = DEFAULT_PARK) {
  const contactHeight = p.contactHeight ?? DEFAULTS.contactHeight;
  const base = {
    origin: p.origin ?? null,
    exitVelo: p.exitVelo,
    launchAngle: p.launchAngle,
    sprayAngle: p.sprayAngle ?? 0,
    contactHeight,
    /* Air is thinner at altitude and the ball carries. Coors Field is about
       0.82 here. Exposed for that, and for calibration sweeps. */
    dragScale: p.dragScale ?? 1,
  };

  /* `drag` multiplies the park's own; `wall` is the park when the flight
     being drawn should meet its wall. Every flight the solve MEASURES leaves
     it out, because the number being matched is a projection to open ground
     (see THE WALL, at the top of this file). */
  const fly = (spinRpm, drag = 1, wall = null) =>
    flight({ ...base, spinRpm, dragScale: base.dragScale * drag, wall });
  const nominal = p.spinRpm ?? nominalSpin(p.launchAngle);

  // The natural flight, before any distance is imposed on it.
  const natural = fly(nominal);
  const naturalCarry = groundDistance(natural.samples[natural.samples.length - 1]);

  // The wall this ball is headed for.
  const fenceAt = park.fenceDistance(base.sprayAngle);

  /**
   * Attach the measurements every caller wants to a solved path.
   *
   * Two different points matter and conflating them is a mistake waiting to
   * happen, because which one the feed's distance refers to depends on the
   * mode: it is the touchdown on a `carry` ball, the resting place on a
   * `ground` ball, and the catch on an `intercept`. `trackedTime` is whichever
   * of those this branch solved for, and `tracked` is the point to mark. On a
   * ball that hit the wall it is the moment it hit: the touchdown the number
   * describes is behind the wall, where the ball never got to.
   */
  const result = (solve) => {
    const end = solve.samples[solve.samples.length - 1];
    const apex = apexOf(solve.samples);
    const at = sampleAt(
      { samples: solve.samples },
      Math.min(solve.trackedTime ?? end.t, end.t),
    );
    /* Where the flight first came down, and whether that was past the wall
       and nobody caught it — a home run. Display only: the path itself is
       unchanged, but there is nothing out there to land on, so the ball
       renderer flies it on into space instead (see ball.js). */
    const touchdown = sampleAt({ samples: solve.samples }, solve.hangTime ?? end.t);
    const gone =
      !p.caught && touchdown.y <= BALL_RADIUS * 1.01 && beyondFence(park, touchdown);
    return {
      rollFriction: null,
      wall: null, // where it hit the wall, if it did
      ...solve,
      apexHeight: apex.y,
      apexTime: apex.t,
      duration: end.t,
      tracked: { x: at.x, z: at.z }, // what the data pins down
      trackedDistance: groundDistance(at),
      rest: { x: end.x, z: end.z }, // where the ball finally stops
      endHeight: end.y,
      endDistance: groundDistance(end),
      rollDistance: groundDistance(end) - groundDistance(at),
      gone,
    };
  };

  /* --- Landing on a number --------------------------------------------- */

  const carryAt = (rpm, drag = 1) => {
    const f = fly(rpm, drag);
    const carry = groundDistance(f.samples[f.samples.length - 1]);
    return { f, rpm, drag, carry, y: carry }; // `y`: what seek() reads
  };

  /**
   * The longest flight with backspin up to `cap`.
   *
   * Carry rises with spin to a peak and, on a steep ball, falls after it (see
   * liftCoefficient). So the top of the range is checked against a point just
   * under it first. If carry is still rising there, the top is the peak, which
   * is true of nearly every ball and costs one extra flight. Otherwise a
   * golden-section search finds the peak, to within PEAK_RPM: carry is flat
   * at the top (2000 and 2500 rpm both carry 412 ft at 106.7 mph and 36
   * degrees), so finding it more exactly buys nothing.
   */
  const PEAK_RPM = 150;
  function farthest(cap) {
    const top = carryAt(cap);
    if (cap <= 0 || top.carry >= carryAt(cap * 0.92).carry) return top;
    const r = (Math.sqrt(5) - 1) / 2;
    let a = 0;
    let b = cap;
    let m1 = carryAt(b - r * (b - a));
    let m2 = carryAt(a + r * (b - a));
    while (b - a > PEAK_RPM) {
      if (m1.carry < m2.carry) {
        a = m1.rpm;
        m1 = m2;
        m2 = carryAt(a + r * (b - a));
      } else {
        b = m2.rpm;
        m2 = m1;
        m1 = carryAt(b - r * (b - a));
      }
    }
    return m1.carry >= m2.carry ? m1 : m2;
  }

  /** The backspin, between none and the peak, that lands on `target`. */
  function spinFor(target, bracket) {
    const { lo, peak } = bracket;
    const best = seek((rpm) => carryAt(rpm), 0, lo, peak.rpm, peak, target, LAND_TOL);
    return { ...best, reached: Math.abs(best.carry - target) < 2 };
  }

  /** The drag, at a fixed spin, that lands on `target`. Carry falls as drag
   *  rises. Out of range it is the nearer bound, marked not reached. `known`
   *  is a flight at this spin already flown, reused where it is an end. */
  function dragFor(target, rpm, [lo, hi], known = null) {
    const at = (drag) => (known && known.rpm === rpm && known.drag === drag ? known : carryAt(rpm, drag));
    const thin = at(lo);
    if (target >= thin.carry) return { ...thin, reached: target - thin.carry < 2 };
    const thick = at(hi);
    if (target <= thick.carry) return { ...thick, reached: thick.carry - target < 2 };
    const best = seek((drag) => carryAt(rpm, drag), lo, thin, hi, thick, target, LAND_TOL);
    return { ...best, reached: Math.abs(best.carry - target) < 2 };
  }

  /**
   * Land on `target`: by spin where spin can do it, and otherwise by drag.
   * Thinner air past the longest flight spin gives, thicker air short of the
   * flight with no spin at all. `bracket` is those two flights, which do not
   * depend on the target and so are flown once per solve.
   */
  function carryTo(target, bracket, [dragLo, dragHi]) {
    const { lo, peak } = bracket;
    if (target > peak.carry) return dragFor(target, peak.rpm, [dragLo, 1], peak);
    if (target >= lo.carry) return spinFor(target, bracket);
    return dragFor(target, Math.min(nominal, peak.rpm), [1, dragHi]);
  }

  /**
   * The path drawn for a solved carry: the flight, then whatever the ball does
   * after it -- off the wall, or bouncing and rolling where it came down.
   */
  function played(c, mode, solved) {
    const extra = c.drag !== 1 ? { dragScale: base.dragScale * c.drag } : {};

    /* A home run is solved to clear the wall and is drawn without one, so it
       can never come back off it. A caught ball was caught before the wall. */
    const meetsWall = !p.caught && mode !== 'homer';
    const shown = meetsWall ? fly(c.rpm, c.drag, park) : c.f;
    const samples = [...shown.samples];

    if (shown.wall) {
      groundPhase(shown.pos, shown.vel, shown.hangTime, SURFACES.field, samples, park);
      return {
        samples,
        carry: c.carry,
        hangTime: shown.hangTime,
        trackedTime: shown.hangTime,
        spinRpm: c.rpm,
        rollFriction: SURFACES.field.roll,
        wall: shown.wall,
        mode,
        solved,
        ...extra,
      };
    }

    /* The tracked distance is where the ball LANDED, and a play does not end
       when the ball lands — it bounces and rolls until someone picks it up.
       Ending the path at touchdown made every fly ball stop dead the instant
       it hit the grass, which is the single most unnatural thing the replay
       did. The landing point stays exactly on the tracked number; the roll
       past it is simulated, because nothing in the feed describes it. */
    const touchdown = samples[samples.length - 1];
    const out = beyondFence(park, touchdown);
    const surface = out ? SURFACES.seats : SURFACES.field;

    /* A ball caught on the fly does not roll — a fielder ended the play at the
       landing point. `caught` is an outcome the feed states outright, not a
       physics guess, which is why it is allowed to steer this when the
       trajectory label is not allowed to steer the mode. */
    if (!p.caught) {
      groundPhase(shown.pos, shown.vel, shown.hangTime, surface, samples, out ? null : park);
    }

    return {
      samples,
      carry: c.carry,
      hangTime: shown.hangTime,
      trackedTime: shown.hangTime, // the number describes the landing
      spinRpm: c.rpm,
      rollFriction: p.caught ? 0 : surface.roll,
      mode,
      solved,
      ...extra,
    };
  }

  /**
   * A ball the feed says stayed in play, brought down until it meets the wall
   * instead of clearing it.
   *
   * Statcast is right that it stayed in, and the model's arc is the thing that
   * is off -- by a few feet of height at the wall, or a few feet of where a
   * five-number park puts the wall. The flight that changes least is one
   * that meets the wall just under the top: between WALL_BALL_UNDER and a
   * couple of feet further down. Height at the wall rises smoothly with the
   * landing distance, so search the landing distance between just past the
   * wall, which meets it near the ground, and the solve's own.
   *
   * This used to be a bisection with a bisection inside it, about 135 flights
   * and up to a quarter of a second on one ball; seek() does it in about 20.
   */
  function keepInPark(c, bracket, drags) {
    const under = -WALL_BALL_UNDER;
    const withOver = (x) => ({ ...x, y: overOf(x) });
    const high = withOver(c);
    if (p.homeRun !== false || p.caught || !(high.y > under)) return c;

    const lowAt = fenceAt + 1;
    const low = withOver(carryTo(lowAt, bracket, drags));
    if (!(low.y <= under)) {
      // A wall too low to meet below the top even landing at its foot: land
      // it short of the wall instead.
      return { ...carryTo(fenceAt - 5, bracket, drags), kept: true };
    }
    const best = seek(
      (target) => withOver(carryTo(target, bracket, drags)),
      lowAt, low, c.carry, high,
      under - 1, 1,
    );
    return { ...(best.y <= under ? best : low), kept: true };
  }

  /** Height over (+) or under (-) the top of the wall where a carry meets it.
   *  One that comes down before the wall counts as under it by the whole
   *  wall, which keeps the measure monotonic for seek(). */
  function overOf(x) {
    return overTheWall(park, x.f.samples) ?? -park.fenceHeight(base.sprayAngle) - 1;
  }

  /**
   * A home run: over the wall, always.
   *
   * Lands on the tracked number when the number is past the wall, and
   * `pastWall` beyond the wall when the park's modelled wall is further out
   * than the number. Then, if the flight does not clear the top by
   * `clearance`, it is sent further out until it does -- a low liner into a
   * high wall can land past it and still meet it on the way. Height at the
   * wall rises with the landing distance, so that is a seek() for a flight
   * clearing by `clearance` to `clearance` + 3 ft, within HR_REACH further out.
   */
  const HR_REACH = 120; // ft
  function homeRun() {
    const bracket = { lo: carryAt(0), peak: farthest(HOME_RUN.spinMax) };
    const want = hasDistance ? distance : naturalCarry;
    const target = Math.max(want, fenceAt + HOME_RUN.pastWall);
    const withOver = (x) => ({ ...x, y: overOf(x) });
    let c = withOver(carryTo(target, bracket, HOME_RUN.dragRange));
    if (c.y < HOME_RUN.clearance) {
      const far = withOver(carryTo(target + HR_REACH, bracket, HOME_RUN.dragRange));
      if (far.y < HOME_RUN.clearance) {
        c = far; // as far over as it can be sent; drawn without a wall regardless
      } else {
        const best = seek(
          (t) => withOver(carryTo(t, bracket, HOME_RUN.dragRange)),
          target, c, target + HR_REACH, far,
          HOME_RUN.clearance + 1.5, 1.5,
        );
        c = best.y >= HOME_RUN.clearance ? best : far;
      }
    }
    return played(c, 'homer', c.reached && Math.abs(c.carry - want) < 2);
  }

  const distance = p.distance;
  const hasDistance = Number.isFinite(distance) && distance > 0;

  /* A home run never takes the modes below. Every one of them can leave it
     short of the wall: `ground` rolls it there, `intercept` stops it in the
     air, and a plain carry onto a number the park's wall is beyond lands it
     in front. In June 2026 those put 71 of 1031 home runs inside the park. */
  if (p.homeRun && !p.caught) return result(homeRun());

  if (!hasDistance) {
    // Nothing to match — the natural flight is the honest answer. It still
    // meets the wall if it gets there below the top.
    const shown = p.caught ? natural : fly(nominal, 1, park);
    const samples = [...shown.samples];
    // `rollsOn` is batting practice's: a hit nobody has to match to a number still bounces.
    if (shown.wall || p.rollsOn) groundPhase(shown.pos, shown.vel, shown.hangTime, SURFACES.field, samples, park);
    return result({
      samples,
      carry: naturalCarry,
      hangTime: shown.hangTime,
      trackedTime: shown.hangTime,
      spinRpm: nominal,
      wall: shown.wall ?? null,
      mode: 'natural',
      solved: true,
    });
  }

  /* The spin bounds bracket everything. Carry rises with spin up to a peak
     (see farthest), so these two flights alone decide the mode:

       distance < zero-spin carry  the ball outflies the number even with no
                                   lift at all, so it never landed there —
                                   it was intercepted
       within the bracket          solvable: land it exactly on the number
       distance > peak carry       no backspin could carry it that far, so the
                                   number includes ground travel -- unless it
                                   is a fly ball a little thinner air reaches

     Order matters and is the opposite of what it looks like. Checking
     intercept first — "was it still airborne at `distance`?" — reads as the
     natural question, but the nominal flight overshoots most tracked
     distances, so it captured almost everything: a 428 ft home run came back
     as a catch 34 ft in the air. Carry is the common case and must be tried
     first; intercept is only for balls that beat the number with zero lift. */
  const spinMax = maxSpinFor(p.launchAngle);
  const bracket = { lo: carryAt(0), peak: farthest(spinMax) };
  const { lo, peak } = bracket;
  const flyDrags = [FLY_DRAG_MIN, HOME_RUN.dragRange[1]];

  /* A ball nobody caught whose number reaches the wall. It is not an
     intercept even if it outflies the number with no spin: nobody was out
     there to intercept it. The wall stopped it, and the carry below flies it
     into the wall. Without this a double off the Monster stopped dead in the
     air behind it. */
  const atWall = !p.caught && distance >= fenceAt - 2;

  // 1. INTERCEPT — it flew past the number, so the number is where it was
  // caught. Fly the nominal arc and stop there; that height is the catch.
  if (distance < lo.carry && !atWall) {
    const hit = crossing(natural.samples, distance);

    /* ...unless that height is out of reach. On a lofted ball this was most
       of them: across six real games, half of all fly outs and pop outs came
       back as a "catch" between 20 and 200 ft up, frozen in the sky. The model
       carries a steep ball further than a real one goes (a 102 mph pop-up at
       67 degrees still carries 123 ft at 6000 rpm against an 85 ft catch), so
       no spin brings it down on the fielder.

       What is known for sure is that it was caught, and where. So keep the
       measured launch, solve the one number that is least trustworthy for a
       ball hit nearly straight up — how hard the air pushes back — so the
       flight comes down on the fielder's spot, and end it there on the grass.

       Every lofted ball ends that way, reachable or not: a fly ball is read by
       where it comes down, and one that stops five feet up looks like it hung
       there. A low liner he could actually reach (one at the shortstop's
       chest) is still caught in the air, at that height. */
    const lofted = p.launchAngle >= LOFTED_ANGLE;
    if (p.caught && hit && (lofted || hit.y > REACH_HEIGHT)) {
      const landed = landOn(distance);
      if (landed) return result(landed);
    }

    if (hit) {
      return result({
        samples: truncate(natural.samples, hit),
        carry: naturalCarry,
        hangTime: natural.hangTime,
        spinRpm: nominal,
        mode: 'intercept',
        solved: true,
      });
    }
  }

  /** Bring a caught ball down on `target` by solving drag; null if it can't. */
  function landOn(target) {
    const flyWith = (drag) => carryAt(nominal, drag);
    const thick = flyWith(DRAG_BOUNDS[1]);
    if (thick.carry > target) return null;
    // The thin end is the natural flight, already flown: nominal spin, drag 1.
    const thin = { f: natural, rpm: nominal, drag: DRAG_BOUNDS[0], carry: naturalCarry, y: naturalCarry };
    const best = seek(flyWith, DRAG_BOUNDS[0], thin, DRAG_BOUNDS[1], thick, target, LAND_TOL);
    return {
      samples: best.f.samples,
      carry: best.carry,
      hangTime: best.f.hangTime,
      trackedTime: best.f.hangTime,
      spinRpm: nominal,
      dragScale: base.dragScale * best.drag,
      mode: 'caught',
      solved: Math.abs(best.carry - target) < 2,
    };
  }

  // 2. CARRY — land it exactly on the number by solving backspin, or, for a
  // fly ball just past the model's reach, by thinning the air (FLY_DRAG_MIN).
  let carried = null;
  if ((distance >= lo.carry || atWall) && distance <= peak.carry) {
    carried = carryTo(distance, bracket, flyDrags);
  } else if (distance > peak.carry && !p.caught && p.launchAngle >= LOFTED_ANGLE) {
    const thinner = dragFor(distance, peak.rpm, [FLY_DRAG_MIN, 1], peak);
    if (thinner.reached) carried = thinner;
  }
  if (carried) {
    const kept = keepInPark(carried, bracket, flyDrags);
    return result(played(kept, 'carry', kept.reached && !kept.kept));
  }

  /* 3. CAUGHT, BUT OUT OF REACH — the feed says a fielder caught it on the
     fly, and the fielding coordinate is further out than the measured launch
     could ever carry. A caught ball never touches the ground, so it must not
     fall through to the ground mode below.

     This is common on pop-ups and it looked absurd: real data had a 67.7 mph
     ball at 80 degrees, straight up, being rolled sixty-five feet across the
     infield to reach a coordinate it could not fly to, over twelve seconds.
     Every pop-up in a sample of three real games did some version of it.

     The launch measurements are the trustworthy half here and the fielding
     coordinate on a pop-up is the loose one, so the honest answer is to fly
     the arc that was actually measured, mark it unsolved, and let the caller
     see that the two disagree rather than paper over it with a long roll. */
  if (p.caught) {
    /* `solved` has to stay worth reading. Most of these miss by four to nine
       feet, which is coordinate noise on a ball nobody measured landing —
       flagging those as failures would bury the handful that genuinely cannot
       be reconciled, like a 26 mph bunt pop-up credited to a fielder forty
       feet away. Only a miss bigger than the greater of 10 ft and 5% counts. */
    const miss = Math.abs(naturalCarry - distance);
    return result({
      samples: natural.samples,
      carry: naturalCarry,
      hangTime: natural.hangTime,
      trackedTime: natural.hangTime,
      spinRpm: nominal,
      mode: 'caught',
      solved: miss <= Math.max(10, distance * 0.05),
    });
  }

  // 4. GROUND — it lands well short of the number, so the number includes
  // bounce and roll. Solve the rolling friction that stops it there. The
  // flight is the same for every friction tried, so it is flown once, and
  // with the wall in it: a ball that reaches the wall comes back off it.
  const grounder = fly(nominal, 1, park);
  const rollTo = (friction) => {
    const samples = [...grounder.samples];
    groundPhase(
      grounder.pos,
      grounder.vel,
      grounder.hangTime,
      { ...SURFACES.field, roll: friction },
      samples,
      park,
    );
    /* How far it got, not where it stopped. With the wall in the way a slick
       enough roll reaches it and comes back, so the resting place stops
       growing as friction falls and the bisection below loses its footing.
       The furthest point still does, and the trim below ends the path the
       first time it gets there. */
    let total = 0;
    for (const s of samples) total = Math.max(total, groundDistance(s));
    return { samples, total };
  };

  let a = 0.02; // slick, rolls a long way
  let b = 3.0; // heavy grass, stops almost at once
  let run = rollTo(a);
  if (run.total < distance) {
    // Even a near-frictionless roll cannot reach it. Take the longest we have.
    return result({
      samples: run.samples,
      carry: naturalCarry,
      hangTime: grounder.hangTime,
      spinRpm: nominal,
      rollFriction: a,
      trackedTime: undefined, // the number is where it came to rest
      wall: grounder.wall ?? null,
      mode: 'ground',
      solved: false,
    });
  }
  for (let i = 0; i < 24 && b - a > 0.005; i++) {
    const mid = (a + b) / 2;
    run = rollTo(mid);
    if (run.total > distance) a = mid;
    else b = mid;
  }
  // Trim any overshoot so it finishes exactly on the tracked spot.
  const stop = crossing(run.samples, distance);
  const samples = stop ? truncate(run.samples, stop) : run.samples;

  return result({
    samples,
    carry: naturalCarry,
    hangTime: grounder.hangTime,
    spinRpm: nominal,
    rollFriction: (a + b) / 2,
    wall: grounder.wall ?? null,
    mode: 'ground',
    solved: true,
  });
}

/** Position on a solved path at time `t`, for the renderer. */
export function sampleAt(path, t) {
  const s = path.samples;
  if (t <= s[0].t) return s[0];
  if (t >= s[s.length - 1].t) return s[s.length - 1];
  let lo = 0;
  let hi = s.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (s[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const f = (t - s[lo].t) / (s[hi].t - s[lo].t);
  return {
    t,
    x: s[lo].x + (s[hi].x - s[lo].x) * f,
    y: s[lo].y + (s[hi].y - s[lo].y) * f,
    z: s[lo].z + (s[hi].z - s[lo].z) * f,
  };
}
