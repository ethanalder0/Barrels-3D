/* Checks the home page's flights and camera (homeField.js).
     npm run selftest:homefield  */

import assert from 'node:assert/strict';
import {
  SHOTS, bestLabels, cropped, dayBests, daySpan, flightPath, homeRunFlight, placeLabels, projector,
} from './homeField.js';
import { ballParamsFromAtBat } from '../replay/ball/fromAtBat.js';
import { solveTrajectory } from '../replay/ball/trajectory.js';

// Real home runs from 2026-09-01, plus the ends of the range.
const HITS = [
  [105.2, 28, 427, 130, 40], [108.2, 25, 395, 227.08, 73.98], [107.3, 22, 424, 95.45, 30.22],
  [113.1, 34, 428, 187.05, 36.53], [95, 40, 345, 40, 70], [118, 20, 440, 125, 20], [98, 24, 380, 30, 90],
].map(([launchSpeed, launchAngle, totalDistance, x, y]) => ({ launchSpeed, launchAngle, totalDistance, coordinates: { x, y } }));

const along = (p) => Math.hypot(p[0], p[2]);
const heightAt = (points, d) => {
  const i = points.findIndex((p) => along(p) >= d);
  const [a, b] = [points[i - 1], points[i]];
  return a[1] + ((b[1] - a[1]) * (d - along(a))) / (along(b) - along(a));
};

for (const hit of HITS) {
  const flight = homeRunFlight(hit);
  assert.ok(Math.abs(along(flight.at(-1)) - hit.totalDistance) < 1, `lands at ${hit.totalDistance}`);
  assert.equal(flight.at(-1)[1], 0);

  // Against the replay's own solver, wherever that one lands on the same
  // number (it carries a ball further when the wall is in the way).
  const full = solveTrajectory(ballParamsFromAtBat({ hit, result: 'Home Run' })).samples.map((s) => [s.x, s.y, s.z]);
  const down = full.findIndex((p, i) => i > 5 && p[1] <= 0.2);
  if (Math.abs(along(full[down]) - hit.totalDistance) > 3) continue;
  for (let d = 50; d < hit.totalDistance - 20; d += 50) {
    const off = Math.abs(heightAt(flight, d) - heightAt(full.slice(0, down + 1), d));
    assert.ok(off < 8, `${hit.launchSpeed} mph at ${hit.launchAngle}: ${off.toFixed(1)} ft off at ${d} ft`);
  }
}

// Not fully tracked: nothing to draw, rather than a guess.
assert.equal(homeRunFlight(null), null);
assert.equal(homeRunFlight({ ...HITS[0], totalDistance: null }), null);
assert.equal(homeRunFlight({ ...HITS[0], coordinates: { x: null, y: null } }), null);

for (const shot of SHOTS) {
  const project = projector(shot);
  const [x, y] = project(shot.at);
  assert.ok(Math.abs(x - shot.width / 2) < 1e-6 && Math.abs(y - shot.height / 2) < 1e-6, 'looks at its target');
  const [hx, hy] = project([0, 0, 0]);
  assert.ok(hx > 0 && hx < shot.width && hy > 0 && hy < shot.height, `${shot.id}: home plate is in frame`);
  assert.ok(project([0, 50, 0])[1] < hy, 'up is up');
  assert.match(flightPath([[0, 3, 0], [10, 20, -50]], project), /^M[\d.-]+ [\d.-]+L[\d.-]+ [\d.-]+$/);
}
assert.equal(SHOTS.at(-1).media, 'all');

// Cropped to a box, the picture's held corner stays in the box's corner.
for (const shot of SHOTS) {
  const toPixels = cropped(shot, 1000, 700);
  const [x, y] = toPixels([shot.anchor.startsWith('xMax') ? shot.width : 0, shot.height]);
  assert.ok(Math.abs(x - (shot.anchor.startsWith('xMax') ? 1000 : 0)) < 1e-6 && Math.abs(y - 700) < 1e-6, shot.id);
}

// The day's best. One ball can be two of them, and then has one label.
const ball = (key, launchSpeed, totalDistance, top) => ({
  key, hr: { hit: { launchSpeed, totalDistance } }, points: [[0, 3, 0], [0, top, -200], [0, 0, -totalDistance]],
});
const balls = [
  ball('far', 105.2, 427, 90), ball('hard', 111.94, 400, 80), ball('high', 98, 339, 126.4), ball('plain', 100, 380, 85),
  ball('odd', 99, 60, 70), // not a fence in the majors: a bad reading, not the shortest
];
const bests = dayBests(balls);
assert.deepEqual(bests.map((b) => [b.title, b.flight.key, b.value]), [
  ['Longest', 'far', '427 ft'], ['Hardest hit', 'hard', '111.9 mph'], ['Highest', 'high', '126 ft up'], ['Shortest', 'high', '339 ft'],
]);
assert.deepEqual(bestLabels(bests).map((l) => [l.title, l.values]), [
  ['Longest', ['427 ft']], ['Hardest hit', ['111.9 mph']], ['Highest and shortest', ['126 ft up', '339 ft']],
]);
assert.deepEqual(dayBests(balls.slice(0, 4)), []); // too few to rank

// Labels: in the box, off the headline, and off each other, wherever the balls
// go; one with nowhere to go is left out rather than put over something.
const touching = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
let seed = 7;
const random = (a, b) => { seed = (seed * 16807) % 2147483647; return a + (b - a) * (seed / 2147483647); };
let placed = 0;
for (let n = 0; n < 60; n += 1) {
  const [width, tall] = n % 2 ? [1440, 780] : [390, 700];
  const box = { width, height: tall, top: 60 };
  const headline = { x: 20, y: 80, w: width * 0.38, h: 220 };
  const labels = [0, 1, 2, 3].map(() => {
    const [x, y, reach] = [random(0, width), random(300, 450), random(40, 400)];
    return { w: width > 700 ? 170 : 90, h: width > 700 ? 40 : 19, path: Array.from({ length: 40 }, (_, i) => [x - reach + (reach * 2 * i) / 39, y + ((i - 19.5) / 19.5) ** 2 * 200]) };
  });
  const rects = placeLabels(labels, box, [headline], []).map((p, i) => p && { ...p, w: labels[i].w, h: labels[i].h });
  assert.equal(rects.length, 4);
  rects.filter(Boolean).forEach((r, i, all) => {
    placed += 1;
    assert.ok(r.x >= 0 && r.x + r.w <= width && r.y >= box.top && r.y + r.h <= tall, 'in the box');
    assert.ok(!touching(r, headline), 'off the headline');
    assert.ok(all.every((o, j) => j === i || !touching(r, o)), 'off each other');
  });
}
assert.ok(placed > 200, `${placed} of 240 labels placed`);
assert.deepEqual(placeLabels([{ w: 90, h: 20, path: [[-50, 100], [-20, 90]] }], { width: 390, height: 700, top: 60 }, [], []), [null]);

assert.equal(daySpan('2026-09-01', '2026-09-01'), 'September\u00a01');
assert.equal(daySpan('2026-10-15', '2026-10-27'), 'October\u00a015\u00a0to\u00a027');
assert.equal(daySpan('2026-09-28', '2026-10-02'), 'September\u00a028 to October\u00a02');

console.log('homeField: ok');
