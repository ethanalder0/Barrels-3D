/* Checks where the strikeout chart puts a pitch (strikeZone.js).
     npm run selftest:zone  */

import assert from 'node:assert/strict';
import { VIEW, ZONE, placePitch } from './strikeZone.js';

const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a} is not ${b}`);
const short = { top: 2.95, bottom: 1.49 };
const tall = { top: 3.6, bottom: 1.82 };

// The edges of anyone's zone are the edges of the one drawn.
for (const zone of [short, tall]) {
  near(placePitch({ px: 0, pz: zone.top, zone }).cy, ZONE.y, 'top edge');
  near(placePitch({ px: 0, pz: zone.bottom, zone }).cy, ZONE.y + ZONE.h, 'bottom edge');
  near(placePitch({ px: 0, pz: (zone.top + zone.bottom) / 2, zone }).cy, ZONE.y + ZONE.h / 2, 'middle');
}
near(placePitch({ px: -17 / 24, pz: 2, zone: tall }).cx, ZONE.x, 'left edge of the plate');
near(placePitch({ px: 17 / 24, pz: 2, zone: tall }).cx, ZONE.x + ZONE.w, 'right edge of the plate');

// The same pitch, 1.6 ft up: a strike to the short batter, low to the tall one.
assert.ok(placePitch({ px: 0, pz: 1.6, zone: short }).cy < ZONE.y + ZONE.h, 'in the short zone');
assert.ok(placePitch({ px: 0, pz: 1.6, zone: tall }).cy > ZONE.y + ZONE.h, 'under the tall zone');

// Outside, half a foot is half a foot whoever is batting.
const miss = (zone) => ZONE.y - placePitch({ px: 0, pz: zone.top + 0.5, zone }).cy;
near(miss(short), miss(tall), 'half a foot high');

// First-base side is the catcher's right.
assert.ok(placePitch({ px: 1, pz: 2, zone: tall }).cx > VIEW.w / 2, 'plus is toward first');

// In the dirt or a yard wide still lands on the chart.
for (const [px, pz] of [[2.43, -0.45], [-4, 6], [4, -3]]) {
  const { cx, cy } = placePitch({ px, pz, zone: short });
  assert.ok(cx > 0 && cx < VIEW.w && cy > 0 && cy < VIEW.h, `${px}, ${pz} is on the chart`);
}

console.log('strikeout chart: zone edges, misses and wild ones OK');
