/* ---------------------------------------------------------------------------
   THE TURN TO FIRST — steering a mirrored batter's run the right way.
   ---------------------------------------------------------------------------
   A left-hander is a mirrored right-hander (stance.js), which is right for the
   swing and wrong for what comes after it: the clip runs to first, and mirrored
   that is a run to third. The steps themselves are fine. Only where they go is
   wrong, so the whole man is turned as he takes them.

   HE TURNS ON THE FOOT THAT IS DOWN. Spin him about his own middle and both
   feet skate across the dirt. Instead the whole turn is made while he stands on
   one foot, and about that toe, so it stays exactly where it is and only the
   free leg travels. Spreading it over more steps was tried: every change of
   foot put a sideways jolt in his hips, two or three times the sharpest thing
   in the clip itself. On one foot there is none.

   It is less of a turn than it sounds. A left-hander's swing already finishes
   facing the first base side; it is the mirrored clip that swings him back
   round toward third. The turn mostly cancels that, and he goes out more or
   less the way he was already facing.

   Solved once when the player is built, then looked up by clip time, for the
   same reason as the bat drop (batDrop.js): players are seeked, not advanced.
--------------------------------------------------------------------------- */

const RATE = 120; // samples a second
const RAMP = 0.15; // the share of the turn spent easing in, and again easing out

/** 0 to 1: a steady turn with soft ends, so no one instant is a whip round. */
export function ease(u) {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  const peak = 1 / (1 - RAMP);
  if (u < RAMP) return (peak * u * u) / (2 * RAMP);
  if (u > 1 - RAMP) return 1 - (peak * (1 - u) ** 2) / (2 * RAMP);
  return peak * (u - RAMP / 2);
}

/**
 * Solve one clip's turn.
 *
 *   turn    { from, to, degrees } — see RUN_TURN in player.js. Positive degrees
 *           turn toward first base.
 *   toeAt   (t) -> { x, z }: the planted toe, with no turn applied
 *
 * Returns { from, samples: [{ yaw, x, z }] }: a rotation about Y in radians and
 * the shift that goes with it. Before `from` there is neither.
 */
export function solveTurn(turn, toeAt) {
  const total = (-turn.degrees * Math.PI) / 180; // three's yaw runs the other way
  const steps = Math.ceil((turn.to - turn.from) * RATE);
  const samples = [{ yaw: 0, x: 0, z: 0 }];
  for (let i = 1; i <= steps; i++) {
    const t = turn.from + i / RATE;
    const toe = toeAt(t);
    const last = samples.at(-1);
    const yaw = total * ease(i / steps);
    const was = spin(toe, last.yaw);
    const now = spin(toe, yaw);
    samples.push({ yaw, x: last.x + was.x - now.x, z: last.z + was.z - now.z });
  }
  return { from: turn.from, samples };
}

/** A point on the ground turned about the origin, the way three turns it. */
function spin({ x, z }, yaw) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return { x: x * c + z * s, z: z * c - x * s };
}

/** The turn at clip time `t`; holds its last value once it is finished. */
export function turnAt(solved, t) {
  const last = solved.samples.length - 1;
  const f = Math.max(0, Math.min(last, (t - solved.from) * RATE));
  const i = Math.min(last - 1, Math.floor(f));
  const a = solved.samples[i];
  const b = solved.samples[i + 1];
  const mix = (k) => a[k] + (b[k] - a[k]) * (f - i);
  return { yaw: mix('yaw'), x: mix('x'), z: mix('z') };
}
