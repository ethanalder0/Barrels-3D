import { sampleAt, solveTrajectory } from '../replay/ball/trajectory.js';
import { foulBack } from '../replay/ball/foul.js';

/* ---------------------------------------------------------------------------
   HITTING — what a swing does to a pitch.
   ---------------------------------------------------------------------------
   There is no luck in here. A swing is two things, where the circle was and when
   the button went down, and the same two always send the ball to the same place:

     how far the circle was from the ball   how hard it is hit
     over it or under it                    the launch angle
     early or late                          the direction, and a little off how hard

   What the ball then is comes from the park's wall, if it gets that far, and
   otherwise from what that ball most often is in a real game (public/data/
   batted.json, from ml/batted_grid.py): 0 an out, else how many bases.

   The hitter is in it twice: how hard his best swing is, from the hardest balls he
   has really hit, and how big his circle is, from his contact rating.

   Feet and degrees are the engine's: x to the first base side, y up, z toward the
   backstop, a direction of 0 to dead center and plus toward right.
--------------------------------------------------------------------------- */

export const LEVEL = 12; // degrees a ball met dead center leaves at: a line drive, and a hit for anyone
export const TILT = 58; // and how many more at the bottom edge of the circle, or fewer at the top
export const FAIR = 50; // milliseconds early or late that put it on a foul line
export const TOUCH = 110; // and that miss it altogether
export const HARD = 95; // mph, a hard-hit ball as Statcast counts them, and where the crack of the bat starts
export const SPEED = 65; // percent of real that a pitch comes in at, unless told otherwise
export const LEAD = 0.1; // seconds of the pitch's own time from the swing to the bat getting there
const OFF_CENTER = 0.5; // of how hard, lost at the edge of the circle
const OFF_TIME = 0.12; // and lost at a foul line
const BACK = 62; // degrees over which it only goes back
const REACH = [0.4, 0.52]; // feet, the circle of the worst contact hitter and the best
const GROUND = { out: [1.5, 135], hit: [2.3, 235] }; // feet a ground ball goes: so many for each mph, up to the man who picks it up
const LINER = 95; // feet in the air that make a low one a line drive

const PLATE = 17 / 24; // half of it, in feet
const BALL = 1.45 / 12;
const clamp = (v, low, high) => Math.min(high, Math.max(low, v));

/** What a hitter brings: `contact` is his rating, 0 to 100. */
export function hitterOf(batter, contact = 50) {
  const hard = Object.values(batter.balls).flat().map(([mph]) => mph).sort((a, b) => b - a).slice(0, 5);
  return {
    top: hard.length ? hard.reduce((a, b) => a + b, 0) / hard.length : 105,
    reach: REACH[0] + (REACH[1] - REACH[0]) * (contact / 100),
  };
}

/**
 * How the bat met it. `aim` is the middle of the circle and `ball` where the pitch
 * crossed, both { x, y } on the front of the plate; `late` is milliseconds, minus
 * for early. Returns { what: 'miss' | 'foul' | 'fair', off, over, late } and, when
 * he touched it, { mph, angle, spray, back }.
 */
export function meet({ top, reach }, bats, { aim, ball, late }) {
  const over = (ball.y - aim.y) / reach; // plus with the ball over the middle of the bat
  const off = Math.hypot(ball.x - aim.x, ball.y - aim.y) / reach;
  const swing = { off, over, across: (ball.x - aim.x) / reach, late };
  if (off > 1 + BALL / reach || Math.abs(late) > TOUCH) return { ...swing, what: 'miss' };
  const t = late / FAIR;
  const angle = LEVEL + TILT * over;
  const past = clamp((Math.abs(late) - FAIR) / (TOUCH - FAIR), 0, 1);
  const spray = (bats === 'R' ? 1 : -1) * Math.sign(late) * (45 * Math.min(1, Math.abs(t)) + 40 * past);
  const back = angle >= BACK || off > 1; // the edge of the circle only gets a piece of it
  return {
    ...swing, angle, spray, back, what: back || Math.abs(late) > FAIR ? 'foul' : 'fair',
    mph: top * (1 - OFF_CENTER * off * off) * (1 - OFF_TIME * Math.min(t * t, 4)),
  };
}

/** How many bases that ball usually is when it stays in the park, 0 for an out. */
export function basesOf(table, bats, { mph, angle, spray }) {
  const at = (axis, v) => clamp(Math.round((v - axis.from) / axis.step), 0, axis.n - 1);
  const pull = bats === 'R' ? -spray : spray;
  const i = (at(table.velo, mph) * table.angle.n + at(table.angle, angle)) * table.pull.n + at(table.pull, pull);
  return Number(table.bases[bats][i]);
}

const HIT = ['', 'Single', 'Double', 'Triple'];
/** What an out in the air is called. */
export const outOf = (angle) => (angle < 25 ? 'Lineout' : angle < 50 ? 'Flyout' : 'Pop out');

/**
 * The ball in the air: { flight, result, bases, feet }. `flight` is a solved
 * path for the engine from `from` (feet), and `bases` is 0 for an out and 4 for a homer.
 */
export function flyIt(table, park, bats, met, from) {
  const { mph, angle, spray, what, back } = met;
  const origin = [from.x, from.y, from.z];
  const ball = { exitVelo: mph, launchAngle: angle, sprayAngle: spray, origin };
  if (back) return { flight: foulBack(origin, `${mph}`), result: 'Foul', bases: null };
  const flown = solveTrajectory(ball, park);
  if (what === 'foul') return { flight: flown, result: 'Foul', bases: null };
  const lands = flown.trackedDistance;
  const grounded = angle < 10 && lands < LINER;
  const feet = grounded ? null : Math.round(lands);
  if (flown.gone) return { flight: flown, result: 'Home run', bases: 4, feet };
  // Off the wall on the fly is two bases, whatever that ball is in most parks.
  const bases = Math.max(flown.wall ? 2 : 0, basesOf(table, bats, met));
  const result = bases ? HIT[bases] : grounded ? 'Groundout' : outOf(angle);
  if (grounded) {
    const [each, most] = GROUND[bases ? 'hit' : 'out'];
    return { flight: { ...solveTrajectory({ ...ball, distance: Math.min(most, mph * each) }, park), grounded }, result, bases, feet };
  }
  // Caught where it comes down, or bouncing on from there.
  return { flight: bases && !flown.wall ? solveTrajectory({ ...ball, rollsOn: true }, park) : flown, result, bases, feet };
}

/**
 * A swing at a pitch in the air. `path` is the engine's (replay/play.js), `pressed`
 * the moment of the swing on its clock and `rate` how fast that clock runs. Returns
 * meet()'s and flyIt()'s together, with `at`, the moment the bat gets there.
 */
export function swingAt({ table, park, matchup, hitter, path, rate, aim, pressed }) {
  const { crossing } = path.pitch;
  const behind = pressed + LEAD - path.crossingTime; // of the pitch's own time
  const met = meet(hitter, matchup.bats, { aim, ball: { x: crossing.x, y: crossing.y }, late: (behind / rate) * 1000 });
  // An early swing meets it out in front and a late one deep, by half of what the clock says: a bat only reaches so far.
  const at = Math.max(pressed + 0.03, path.crossingTime + clamp(behind / 2, -0.035, 0.012));
  if (met.what === 'miss') return { ...met, at, result: 'Swing and miss' };
  const { flight, ...hit } = flyIt(table, park, matchup.bats, met, sampleAt(path, at));
  return { ...met, at, ...hit, flight: { ...flight, exitVelo: met.mph } }; // which bat sound it gets goes by this
}

/** Whether any of the ball touched the zone. `at` is a pitch's { x, z }. */
export function isStrike(matchup, at) {
  const [low, high] = matchup.batter.zone;
  const edge = BALL / (high - low);
  return Math.abs(at.x) <= PLATE + BALL && at.z >= -edge && at.z <= 1 + edge;
}

const bell = (random) => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());

/** Which of his pitches is the fastball: the four-seamer, or the nearest he has to one. */
function fastballOf({ types, pitcher }) {
  const known = types.filter((c) => pitcher.pitches[c]);
  const code = ['FF', 'SI', 'FC'].find((c) => known.includes(c)) ?? known.sort((a, b) => pitcher.pitches[b][0] - pitcher.pitches[a][0])[0] ?? types[0];
  return types.indexOf(code);
}

/**
 * The next pitch, his own: { type, code, at, mph, strike }. `strikes` keeps drawing until it is
 * one. `middle` is his fastball down the middle, every time. One he throws so seldom
 * that there is no speed on file for it is drawn again.
 */
export function nextPitch(matchup, state, { strikes = false, middle = false, random = Math.random } = {}) {
  const { pitches } = matchup.pitcher;
  const known = matchup.types.some((c) => pitches[c]);
  const wrong = ({ type, at }) => (known && !pitches[matchup.types[type]]) || (strikes && !isStrike(matchup, at));
  let pitch = middle ? { type: fastballOf(matchup), at: { x: 0, z: 0.5 } } : matchup.tendency(state, random);
  for (let i = 0; !middle && i < 200 && wrong(pitch); i += 1) pitch = matchup.tendency(state, random);
  const code = matchup.types[pitch.type];
  const [mph, spread] = pitches[code] ?? [88, 1]; // the Pitch Caller's stand-in, for a man with none on file
  return { ...pitch, code, mph: Math.round((mph + clamp(bell(random), -2, 2) * spread) * 10) / 10, strike: isStrike(matchup, pitch.at) };
}

/** The count after a pitch, from 0-0 again once the at-bat is over. */
export function countAfter({ balls, strikes }, what) {
  const next = {
    balls: balls + (what === 'ball' ? 1 : 0),
    strikes: what === 'foul' ? Math.max(strikes, Math.min(2, strikes + 1)) : strikes + (what === 'called' || what === 'miss' ? 1 : 0),
  };
  return what === 'fair' || next.balls > 3 || next.strikes > 2 ? { balls: 0, strikes: 0 } : next;
}

/** What a pitch settles, in one at-bat: 'K', 'BB', 'play', or null when there is another to come. */
export function endAfter({ balls, strikes }, what) {
  if (what === 'fair') return 'play';
  if (what === 'ball') return balls === 3 ? 'BB' : null;
  return what !== 'foul' && strikes === 2 ? 'K' : null;
}

const near = (v, words) => words.find(([under]) => v <= under)[1];

/** What to tell him about it, in a few words: [where the circle was, when he swung]. */
export function adviceOf({ off, over, across, late }) {
  const aside = Math.abs(across) > Math.abs(over);
  const where = off <= 0.12 ? 'Dead center' : aside ? 'Off to the side' : over > 0 ? 'Under the ball' : 'Over the ball';
  const size = Math.abs(late);
  const when = size <= 8 ? 'On time' : `${near(size, [[25, 'A touch'], [FAIR, 'A little'], [TOUCH, 'Too'], [Infinity, 'Way too']])} ${late < 0 ? 'early' : 'late'}`;
  return [where, when];
}
