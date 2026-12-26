/* ---------------------------------------------------------------------------
   THE BAT DROP — where the bat goes once he lets go of it.
   ---------------------------------------------------------------------------
   The bat hangs from the bottom hand (bat.js), and in two of the swing clips
   that hand opens too: he has hit it and he is off to first. From that instant
   the bat is nobody's, so it leaves with the speed and the turn the hand gave
   it, falls, knocks about on the dirt and lies still.

   SOLVED ONCE, THEN LOOKED UP. The players are seeked on the play's clock, not
   advanced (see syncPlayers in engine.js), so that slow motion and scrubbing
   cannot drift. A bat falling by its own dt would. The whole fall depends only
   on the clip, so it is solved when the player is built and stored as a track
   of poses against time; every frame after that is a lookup.

   IN THE MODEL'S OWN SPACE: metres, y up, feet at y = 0, before the player is
   placed or mirrored. Once it is loose the bat hangs off a node on the ground
   that is mirrored with the player, so a left-hander's drop is mirrored too.

   The bat here is a rigid rod with a round end at the knob and another at the
   barrel, which are the only places a bat on flat ground can touch it. Spin
   about its own length is left out: nothing on a plain bat shows it.
--------------------------------------------------------------------------- */

import * as THREE from 'three';

/* ---------------------------------------------------------------------------
   TUNABLES
--------------------------------------------------------------------------- */
export const DROP = {
  /** m/s², because the model is in metres. */
  gravity: 9.81,

  /** How much of the speed into the dirt comes back out. Dirt is dead. */
  bounce: 0.4,

  /** Friction against the dirt. Higher stops the slide sooner. */
  friction: 0.55,

  /** Balance point, as a fraction of the length up from the knob. */
  balance: 0.66,

  /** Radius of gyration about that point, as a fraction of the length. */
  gyration: 0.27,

  /** Slower than this into the ground, m/s, and it does not bounce at all. */
  deadSpeed: 0.25,

  /** Give up waiting for it to settle after this long, seconds. */
  maxSeconds: 4,
};

const STEP = 1 / 960;       // solver step, seconds
const STEPS_PER_SAMPLE = 8; // so the stored track is 120 Hz
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Solve one drop.
 *
 *   knob              where the knob end is at release
 *   quaternion        the bat's orientation; its length lies along its own +Y
 *   velocity          of the balance point, m/s
 *   angularVelocity   rad/s
 *   length, knobRadius, barrelRadius   metres
 *
 * Returns { step, poses: [{ position, quaternion }] }, `position` being the
 * knob end — which is the bat mesh's own origin. The last pose is it at rest.
 */
export function solveDrop({
  knob, quaternion, velocity, angularVelocity, length, knobRadius, barrelRadius,
}) {
  const toKnob = -DROP.balance * length;
  const toBarrel = (1 - DROP.balance) * length;
  const inertia = (DROP.gyration * length) ** 2; // per unit mass, like every impulse below

  const q = quaternion.clone().normalize();
  const axis = UP.clone().applyQuaternion(q);
  const c = knob.clone().addScaledVector(axis, -toKnob);
  const v = velocity.clone();
  const w = angularVelocity.clone();
  w.addScaledVector(axis, -w.dot(axis)); // no spin about its own length

  const ends = [
    { along: toKnob, radius: knobRadius },
    { along: toBarrel, radius: barrelRadius },
  ];

  const r = new THREE.Vector3();
  const down = new THREE.Vector3();
  const at = new THREE.Vector3();
  const slide = new THREE.Vector3();
  const arm = new THREE.Vector3();
  const turn = new THREE.Vector3();
  const spin = new THREE.Quaternion();

  /** From the balance point to the lowest point of one end's rim. */
  const reach = (end) => {
    down.copy(axis).multiplyScalar(axis.y).sub(UP);
    if (down.lengthSq() > 1e-10) down.normalize();
    return r.copy(axis).multiplyScalar(end.along).addScaledVector(down, end.radius);
  };
  /** How readily the bat gives at `r` when pushed along `n`. */
  const give = (n) => {
    arm.crossVectors(r, n);
    arm.addScaledVector(axis, -arm.dot(axis));
    return 1 + arm.lengthSq() / inertia;
  };
  const push = (n, j) => {
    v.addScaledVector(n, j);
    arm.crossVectors(r, n);
    arm.addScaledVector(axis, -arm.dot(axis));
    w.addScaledVector(arm, j / inertia);
  };
  const rotate = (by) => {
    const angle = by.length();
    if (angle < 1e-12) return;
    q.premultiply(spin.setFromAxisAngle(turn.copy(by).divideScalar(angle), angle)).normalize();
    axis.copy(UP).applyQuaternion(q);
  };

  const poses = [];
  const store = () => poses.push({
    position: c.clone().addScaledVector(axis, toKnob),
    quaternion: q.clone(),
  });
  store();

  const spun = new THREE.Vector3();
  let still = 0;
  const steps = Math.round(DROP.maxSeconds / STEP);
  for (let i = 1; i <= steps; i++) {
    v.y -= DROP.gravity * STEP;
    c.addScaledVector(v, STEP);
    rotate(spun.copy(w).multiplyScalar(STEP));

    let touching = 0;
    for (const end of ends) {
      reach(end);
      const depth = -(c.y + r.y);
      if (depth < -5e-4) continue;
      touching++;

      at.crossVectors(w, r).add(v);
      let normal = 0;
      if (at.y < 0) {
        const back = -at.y > DROP.deadSpeed ? DROP.bounce : 0;
        normal = (-at.y * (1 + back)) / give(UP);
        push(UP, normal);
      }

      // Friction can stop the slide but never reverse it.
      at.crossVectors(w, r).add(v);
      slide.set(at.x, 0, at.z);
      const speed = slide.length();
      if (speed > 1e-6 && normal > 0) {
        slide.divideScalar(-speed);
        push(slide, Math.min(DROP.friction * normal, speed / give(slide)));
      }

      // Whatever sank in this step comes back out, by the same leverage.
      if (depth > 0) {
        const lift = depth / give(UP);
        spun.crossVectors(r, UP);
        spun.addScaledVector(axis, -spun.dot(axis)).multiplyScalar(lift / inertia);
        c.y += lift;
        rotate(spun);
      }
    }
    w.addScaledVector(axis, -w.dot(axis));

    if (i % STEPS_PER_SAMPLE === 0) store();
    still = touching === 2 && v.length() < 0.03 && w.length() < 0.06 ? still + 1 : 0;
    if (still > 48) break;
  }
  store();

  return { step: STEP * STEPS_PER_SAMPLE, poses };
}

/** Put `object` where the drop has it, `seconds` after he let go. */
export function poseAt(drop, seconds, object) {
  const last = drop.poses.length - 1;
  const f = Math.max(0, Math.min(last, seconds / drop.step));
  const i = Math.min(last - 1, Math.floor(f));
  const a = drop.poses[i];
  const b = drop.poses[i + 1];
  object.position.lerpVectors(a.position, b.position, f - i);
  object.quaternion.slerpQuaternions(a.quaternion, b.quaternion, f - i);
}
