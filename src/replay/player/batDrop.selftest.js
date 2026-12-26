/* ---------------------------------------------------------------------------
   Offline check of batDrop.js: npm run selftest:batdrop

   The two drops are the ones the clips really make: where the bat is, how fast
   it is going and how it is turning when the hand opens, read off player.glb.
   A few more leave the hand in ways those two do not, to keep the solver
   honest if a clip or its release is ever changed.
--------------------------------------------------------------------------- */

import * as THREE from 'three';
import { DROP, poseAt, solveDrop } from './batDrop.js';

let failures = 0;
function check(label, ok, detail = '') {
  if (!ok) failures++;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${label}${detail ? `   ${detail}` : ''}`);
}

const IN = 0.0254;
const length = 34 * IN;
const knobRadius = 0.95 * IN;
const barrelRadius = 1.25 * IN;
const UP = new THREE.Vector3(0, 1, 0);
const vec = (a) => new THREE.Vector3(...a);

/** `balance` is where the balance point is; the solver wants the knob. */
function drop({ balance, axis, velocity, turn = [0, 0, 0] }) {
  const a = vec(axis).normalize();
  return solveDrop({
    knob: vec(balance).addScaledVector(a, -DROP.balance * length),
    quaternion: new THREE.Quaternion().setFromUnitVectors(UP, a),
    velocity: vec(velocity),
    angularVelocity: vec(turn),
    length, knobRadius, barrelRadius,
  });
}

const cases = {
  'batter_hit': { balance: [0.6, 0.92, -0.16], axis: [0.89, 0.25, -0.39], velocity: [0, -1.6, -2.6], turn: [0, -0.6, 0] },
  'batter_homerun': { balance: [-0.19, 0.45, -0.59], axis: [0.28, -0.07, -0.96], velocity: [0.7, 0.1, 0.2], turn: [0.6, -0.6, 0] },
  'down on the knob, leaning': { balance: [0, 1, 0], axis: [0.15, 1, 0], velocity: [0, 0, 0] },
  'down on the barrel, leaning': { balance: [0, 1, 0], axis: [0.15, -1, 0], velocity: [0, 0, 0] },
  'flat, no turn': { balance: [0, 1, 0], axis: [1, 0, 0], velocity: [0, 0, 0] },
  'flung end over end': { balance: [0, 1.2, 0], axis: [1, 0.3, 0], velocity: [2, 2, -3], turn: [0, 2, 14] },
};

for (const [name, start] of Object.entries(cases)) {
  console.log(`\n${name}`);
  const d = drop(start);
  const seconds = (d.poses.length - 1) * d.step;

  let lowest = Infinity;
  let jump = 0;
  const ends = d.poses.map(({ position, quaternion }) => {
    const axis = UP.clone().applyQuaternion(quaternion);
    const rim = Math.sqrt(Math.max(0, 1 - axis.y * axis.y));
    const barrel = position.clone().addScaledVector(axis, length);
    lowest = Math.min(lowest, position.y - knobRadius * rim, barrel.y - barrelRadius * rim);
    return { knob: position, barrel, axis };
  });
  for (let i = 1; i < ends.length; i++) {
    jump = Math.max(jump, ends[i].knob.distanceTo(ends[i - 1].knob), ends[i].barrel.distanceTo(ends[i - 1].barrel));
  }
  const end = ends.at(-1);
  const flat = Math.abs(end.knob.y - knobRadius) < 0.003 && Math.abs(end.barrel.y - barrelRadius) < 0.003;

  check('it comes to rest', seconds < DROP.maxSeconds - 0.05, `${seconds.toFixed(2)} s`);
  check('lying flat on the dirt', flat, `knob ${end.knob.y.toFixed(3)} m, barrel ${end.barrel.y.toFixed(3)} m`);
  check('never through the ground', lowest > -0.005, `${(lowest * 1000).toFixed(1)} mm`);
  check('no jumps', jump < 0.12, `${(jump * 100).toFixed(1)} cm in one sample`);
  if (name.startsWith('batter_')) check('stays by the plate', end.knob.distanceTo(ends[0].knob) < 4, `${end.knob.distanceTo(ends[0].knob).toFixed(2)} m from the hand`);
}

console.log('\nlooking a pose up');
{
  const d = drop(cases.batter_hit);
  const o = new THREE.Object3D();
  poseAt(d, 0, o);
  check('at release it is where the hand had it', o.position.distanceTo(d.poses[0].position) < 1e-9);
  poseAt(d, 0.3, o);
  const first = o.position.clone();
  poseAt(d, 60, o);
  check('long after, it is where it came to rest', o.position.distanceTo(d.poses.at(-1).position) < 1e-9);
  poseAt(d, 0.3, o);
  check('the same instant gives the same pose after a scrub', o.position.distanceTo(first) < 1e-12);
}

console.log(failures ? `\n${failures} failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
