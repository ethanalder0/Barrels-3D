/* Checks the home page's overhead field (homeField.js).
     npm run selftest:homefield  */

import assert from 'node:assert/strict';
import { FIELD, VIEW, dayName, daySpan, fieldFor, landedHeadline, landing } from './homeField.js';
import { parkFor } from '../replay/field/park.js';

const hit = (totalDistance, x, y) => ({ launchSpeed: 105, launchAngle: 28, totalDistance, coordinates: { x, y } });
const inView = ({ x, y }, room = 0) => x - room >= VIEW.x && x + room <= VIEW.x + VIEW.width
  && y - room >= VIEW.y && y + room <= VIEW.y + VIEW.height;

// Real home runs: Royce Lewis to center, Kyle Schwarber's longest of 2026 to
// right, and one to left. Each lands its measured distance away, on its side.
for (const [h, where] of [[hit(427, 127.22, 26), 0], [hit(460, 254.79, 61.71), 1], [hit(380, 30, 90), -1]]) {
  const at = landing(h);
  assert.ok(Math.abs(Math.hypot(at.x, at.y) - h.totalDistance) < 1e-6, `lands ${h.totalDistance} feet away`);
  assert.ok(at.y < 0, 'in front of the plate');
  assert.ok(where ? Math.sign(at.x) === where && Math.abs(at.x) > 100 : Math.abs(at.x) < 20, 'on the right side');
  assert.ok(inView(at, 6), `${h.totalDistance} feet is in the picture`);
}
// The ends of what happens: 500 feet to center, and 450 right down either line.
for (const [d, x, y] of [[500, 125.42, 20], [450, 225.42, 103.5], [450, 25.42, 103.5]]) {
  const at = landing(hit(d, x, y));
  assert.ok(at.x > VIEW.x && at.x < VIEW.x + VIEW.width && at.y > VIEW.y - 20, `${d} feet to ${x} is in the picture`);
}

// Not fully tracked: nothing to draw, rather than a guess.
assert.equal(landing(null), null);
assert.equal(landing(hit(null, 120, 40)), null);
assert.equal(landing(hit(400, null, null)), null);
assert.equal(landing({ totalDistance: 400 }), null);
// Exit speed is not needed to know where it came down.
assert.ok(landing({ ...hit(400, 120, 40), launchSpeed: null }));

// Any park can be drawn, by its own walls: Fenway's 310 and 302, and Houston's 436.
const Y_OF = (d) => Math.min(...[...d.matchAll(/[ML]-?[\d.]+ (-?[\d.]+)/g)].map(([, y]) => +y));
const foul = (d) => { const [[, x, y]] = [...d.matchAll(/M(-?[\d.]+) (-?[\d.]+)/g)]; return Math.hypot(x, y); };
const fenway = fieldFor(parkFor('Fenway Park', 'BOS'));
assert.ok(Math.abs(foul(fenway.chalk) - 310) < 1, 'to the pole in left');
assert.ok(Math.abs(Y_OF(fieldFor(parkFor('Daikin Park', 'HOU')).outline) + 436) < 1, 'and to center');

// The field: whole, in the picture, and 330 / 400 / 330 to the fence.
const points = (d) => [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map(([, x, y]) => ({ x: +x, y: +y }));
for (const [name, d] of Object.entries(FIELD)) {
  if (name === 'trackWidth') continue;
  assert.ok(!/NaN|undefined/.test(d), name);
  assert.ok(points(d).length > 2 && points(d).every((p) => inView(p)), `${name} is in the picture`);
}
const far = (list) => Math.max(...list.map((p) => Math.hypot(p.x, p.y)));
assert.ok(Math.abs(far(points(FIELD.outline)) - 400) < 0.1);
const pole = points(FIELD.outline).reduce((a, b) => (b.x < a.x ? b : a));
assert.ok(Math.abs(Math.hypot(pole.x, pole.y) - 330) < 0.1 && Math.abs(pole.x - pole.y) < 0.2, 'the left field pole');
assert.ok(far(points(FIELD.infield)) < 127 && far(points(FIELD.dirt)) < 160);

assert.equal(landedHeadline(38), 'Where all 38 home runs landed');
assert.equal(landedHeadline(2), 'Where both home runs landed');
assert.equal(landedHeadline(1), 'Where the one home run landed');
assert.equal(landedHeadline(45, 'Kyle Schwarber'), 'Where Kyle Schwarber’s 45 home runs landed');

assert.equal(dayName('2026-04-03'), 'April\u00a03');
assert.equal(daySpan('2026-09-01', '2026-09-01'), 'September\u00a01');
assert.equal(daySpan('2026-10-15', '2026-10-27'), 'October\u00a015\u00a0to\u00a027');
assert.equal(daySpan('2026-09-28', '2026-10-02'), 'September\u00a028 to October\u00a02');

console.log('homeField: ok');
