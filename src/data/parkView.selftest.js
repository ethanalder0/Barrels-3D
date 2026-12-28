/* Checks the lineup builders' view from behind the plate (parkView.js).
     npm run selftest:parkview  */

import assert from 'node:assert/strict';
import { SPREAD, STAND, cameraFor, parkView, standing, wallNote } from './parkView.js';
import { GENERIC, allParks, createPark, parkFor } from '../replay/field/park.js';

const near = (a, b, by = 0.01) => Math.abs(a - b) <= by;
const shot = { width: 1360, pole: 545, wall: 380, plate: 805, back: 215 };
const see = cameraFor(shot);

// It lands what it was asked to land, where it was asked to.
assert.ok(near(see(0, 0, 0).y, 805) && near(see(0, 0, 0).x, 680), 'home plate');
assert.ok(near(see(0, 0, -400).y, 380), 'center field');
const out = 330 * Math.SQRT1_2;
assert.ok(near(see(out, 0, -out).x, 680 + 545) && near(see(-out, 0, -out).x, 680 - 545), 'the poles');

// Up is straight up, far is small, and further out is higher in the picture.
const [low, high] = [see(100, 0, -300), see(100, 37, -300)];
assert.ok(near(low.x, high.x) && near(low.y - high.y, 37 * low.scale), 'a wall stands straight up');
assert.ok(see(0, 0, -300).scale < see(0, 0, -100).scale && see(0, 0, -300).y < see(0, 0, -100).y);

// Every park, at desktop and phone size: drawn whole, inside the picture, with
// each man on the field and in front of the wall.
const phone = { width: 390, pole: 164, wall: 87, plate: 400, back: 600 };
for (const [size, height] of [[shot, 900], [phone, 460]]) {
  const eye = cameraFor(size);
  for (const park of [...allParks(), createPark(GENERIC)]) {
    const view = parkView(park, eye, { width: size.width, height });
    for (const key of ['wall', 'foul', 'fair', 'track', 'dirt', 'infield', 'chalk', 'bases']) {
      assert.ok(view[key].length > 20 && !/NaN|undefined|Infinity/.test(view[key]), `${park.name} ${key}`);
    }
    const edge = [...view.wall.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)];
    assert.ok(edge.every(([, x, y]) => x > 0 && x < size.width && y > 0 && y < height), `${park.name} fits ${size.width}`);
    assert.ok(view.posts.every((p) => p.x >= 16 && p.x <= size.width - 16 && p.y > 0), `${park.name} distances fit`);
    for (const pos of ['LF', 'CF', 'RF']) {
      const [x, z] = standing(park, STAND[pos]);
      const angle = (Math.atan2(x, -z) * 180) / Math.PI;
      assert.ok(Math.hypot(x, z) < park.fenceDistance(angle) - 40, `${park.name} ${pos} is off the wall`);
    }
  }
}

// The Green Monster towers over the same park's right field corner.
const fenway = parkFor('Fenway Park', 'BOS');
const posts = parkView(fenway, see, { width: 1360, height: 900 }).posts;
assert.deepEqual(posts.map((p) => p.feet), [310, 390, 302]);
assert.ok(posts[0].on && !posts[2].on, 'its 310 is on the wall, its 302 over it');
assert.equal(wallNote(fenway), 'The wall in left is 37 feet high.');
assert.equal(wallNote(createPark(GENERIC)), '');

// The men at the corners are in fair ground, clear of the line.
for (const pos of ['1B', '3B']) assert.ok(Math.abs(STAND[pos][0]) < -STAND[pos][1] - 30, pos);


// On a phone no man's name runs into another's: 46 pixels tall with what is over
// and under it, and two ordinary names side by side take about 62.
const small = cameraFor(phone);
const boxes = Object.entries(SPREAD).map(([pos, [x, z]]) => ({ pos, ...small(x, 0, z) }));
for (const a of boxes) for (const b of boxes) assert.ok(a === b || Math.abs(a.x - b.x) > 62 || Math.abs(a.y - b.y) >= 46, `${a.pos} and ${b.pos}`);

console.log('park view: all checks passed');
