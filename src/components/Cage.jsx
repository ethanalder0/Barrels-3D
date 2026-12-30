import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PITCH_NAMES, replayOf } from '../data/pitchCalling.js';
import { FAIR, HARD, LEAD, TOUCH, adviceOf, countAfter, endAfter, swingAt } from '../data/batting.js';
import { wakeSound } from '../audio/crack.js';
import { useReplayEngine } from '../hooks/useReplayEngine.js';
import { useLens } from './PlateMarks.jsx';

/* ---------------------------------------------------------------------------
   Hitting, as batting practice and the real moments both have it: put the circle on
   the ball and swing as it gets there. What the swing does is all in
   data/batting.js, and none of it is luck.

     useCage       the pitches, one after another, and what was done with each
     CagePicture   the 3D view, the circle over it and the presses that swing
     Readout       the board: how hard, what angle, and why

   The pitch is put in the air as one nobody swings at (atPlate, in
   replay/engine.js) and the ball is sent on its way when the swing comes.

   With a mouse the circle goes where the pointer does and a press swings. With a
   finger there is no circle to move: a tap swings right where it lands, and the
   circle shows there once it has. The arrow keys and Space work too.
--------------------------------------------------------------------------- */

const LOOK = { take: 1100, miss: 1500, foul: 1400, fair: 1500 }; // milliseconds to see how a pitch ended, before he gets set again
const REST = 2200; // and that he then stands there before the next wind-up, which is 1.6 seconds more
const FIRST = 1000; // the same before the first one
const GIVE_UP = 170; // milliseconds after the plate that a swing still counts, as a late one
const SKIP = 700; // and after a ball is hit that a press means "seen it"
const NUDGE = 0.08; // feet, for an arrow key
const MIDDLE = { x: 0, y: 2.5 };
const REACH = [3.5, 7]; // feet to either side and up that the circle can go: past any pitch he throws
const ROLL = 2.4; // seconds a ground ball is watched, at most

const clamp = (v, low, high) => Math.min(high, Math.max(low, v));
const zoomFor = () => (window.innerWidth <= 760 ? 1.9 : 1.35);

/**
 * `men` is { matchup, hitter }, `names` what replayOf() wants and `speed` percent of
 * real. `draw(count, n)` is the nth pitch he throws, from 1, as nextPitch() has it.
 *
 * Pitches keep coming until stop(). With `onEnd` it is one at-bat instead: they stop
 * when it is over, and onEnd({ end, swing }) hears how, `end` being endAfter()'s and
 * `swing` the one that put it in play.
 *
 * `onThrow(n)` hears of each pitch as he starts to throw it, and `onPitch(what, swing)`
 * how it went the moment nothing can change it, which is before it shows. `from` is
 * { count, n } of an at-bat already under way.
 */
export function useCage({ men: { matchup, hitter }, names, park, night, table, speed, settings, draw, onEnd, onThrow, onPitch, from }) {
  const mountRef = useRef(null);
  const look = useRef(null);
  look.current ??= { ...settings, replayCamera: 'catcher', replayZoom: zoomFor(), showBallTrail: false, showStrikeZone: true };
  const { engineRef, status } = useReplayEngine(mountRef, { settings: look.current, keys: false, barrel: HARD });

  const [on, setOn] = useState(false); // pitches are coming
  const [swing, setSwing] = useState(null); // the last one, as swingAt() has it, with its pitch
  const [shown, setShown] = useState(true); // and whether how it ended has been seen
  const [pressed, setPressed] = useState(false); // he has swung at this one
  const [taken, setTaken] = useState(null); // the last pitch, when he let it go
  const [count, setCount] = useState(from?.count ?? { balls: 0, strikes: 0 });

  const aim = useRef({ ...MIDDLE });
  const live = useRef(null); // the pitch in the air: { id, pitch, swing, over }
  const timers = useRef([]);
  const now = useRef({});
  now.current = { on, speed, count, draw, onEnd, onThrow, onPitch };

  const later = (ms, then) => timers.current.push(setTimeout(then, ms));
  const quiet = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  };
  useEffect(() => () => quiet(), []);

  useEffect(() => {
    if (status !== 'ready') return;
    const engine = engineRef.current;
    engine.setPark(park);
    engine.setNight(night);
    engine.setFollowLive(true);
    engine.stage(replayOf(matchup, names));
  }, [status, engineRef, park, matchup, names, night]);

  const n = useRef(from?.n ?? 0);
  const throwOne = useCallback(() => {
    quiet();
    const engine = engineRef.current;
    if (!engine || !now.current.on) return;
    n.current += 1;
    now.current.onThrow?.(n.current);
    const pitch = now.current.draw(now.current.count, n.current);
    const id = `${names.id}:${n.current}`;
    live.current = { id, pitch, swing: null, over: false };
    setSwing(null);
    setTaken(null);
    setPressed(false);
    setShown(false);
    engine.setTrail(false); // it would draw the pitch's path before it is thrown
    engine.setFollowLive(false);
    engine.load({
      ...replayOf(matchup, names, { ...pitch, id, what: pitch.strike ? 'called' : 'ball' }), id, pitchRate: now.current.speed / 100, atPlate: { lead: LEAD },
    });
    engine.setFollowLive(true);
  }, [engineRef, matchup, names]);

  /** The pitch is done with: what it did to the count, and the next one on its way. */
  const settle = useCallback((what, wait) => {
    const it = live.current;
    if (!it || it.over) return;
    it.over = true;
    setShown(true);
    const end = now.current.onEnd ? endAfter(now.current.count, what) : null;
    if (end) {
      now.current.on = false;
      setOn(false);
      later(wait, () => now.current.onEnd({ end, swing: end === 'play' ? it.swing : null }));
      return;
    }
    setCount((c) => countAfter(c, what));
    later(wait, () => {
      engineRef.current?.settle(); // back on the rubber, and the hitter back in his stance
      later(REST, throwOne);
    });
  }, [engineRef, throwOne]);

  // Taken, once it is too late to swing; and a ball in play is over when it comes down.
  useEffect(() => {
    if (status !== 'ready') return undefined;
    return engineRef.current.onMoment((moment) => {
      const it = live.current;
      if (!it || it.over || moment.id !== it.id || !moment.busy) return;
      if (!it.swing && moment.pitch && !it.crossed) {
        it.crossed = true;
        later(GIVE_UP, () => {
          if (it.swing || it.over) return;
          setTaken(it.pitch);
          now.current.onPitch?.(it.pitch.strike ? 'called' : 'ball', null);
          settle(it.pitch.strike ? 'called' : 'ball', LOOK.take);
        });
      }
      if (it.swing?.what === 'fair' && !it.down && moment.contact && moment.landed) {
        it.down = true;
        const { grounded, duration } = it.swing.flight; // a ground ball lands at once, and is over when somebody has it
        if (grounded) later(Math.min(duration, ROLL) * 1000, () => settle('fair', LOOK.fair - 400));
        else settle('fair', LOOK.fair);
      }
    });
  }, [status, engineRef, settle]);

  const swingNow = useCallback((stamp) => {
    const it = live.current;
    const engine = engineRef.current;
    if (!it || !engine || it.swing || it.over) return false;
    const pressed = engine.clockAt(stamp);
    const { path } = engine.status();
    if (pressed == null || !path?.atPlate || pressed < path.releaseTime) return false; // not thrown yet
    const done = { ...swingAt({ table, park, matchup, hitter, path, rate: path.pitchRate, aim: { ...aim.current }, pressed }), pitch: it.pitch, n: n.current };
    const { crossing } = path.pitch;
    Object.assign(done, { aim: { ...aim.current }, ball: { x: crossing.x, y: crossing.y } });
    it.swing = done;
    it.pressedAt = performance.now();
    setPressed(true);
    now.current.onPitch?.(done.what, done);
    engine.swing({ pressed, at: done.at, flight: done.flight ?? null, foul: done.what === 'foul' });
    engine.setTrail(done.what === 'fair' && settings.showBallTrail === true);
    // Nothing is said until the bat has got there, or the pitch has gone by.
    const wait = ((Math.max(done.at, done.what === 'miss' ? path.crossingTime : 0) - pressed) / path.pitchRate) * 1000;
    later(Math.max(0, wait), () => {
      setSwing(done);
      if (done.what !== 'fair') settle(done.what, LOOK[done.what]);
    });
    return true;
  }, [engineRef, matchup, hitter, table, park, settle, settings.showBallTrail]);

  /** A press that is not a swing: enough of watching a ball in play. He still takes his time over the next. */
  const skip = useCallback(() => {
    const it = live.current;
    if (it?.swing?.what === 'fair' && !it.over && performance.now() - it.pressedAt > SKIP) settle('fair', 0);
  }, [settle]);

  const start = () => {
    wakeSound();
    now.current.on = true;
    setOn(true);
    // On a small screen the picture goes to the top, so the board under it is in sight while he hits.
    if (window.innerWidth <= 760) mountRef.current?.parentElement.scrollIntoView({ block: 'start' });
    later(FIRST, throwOne);
  };
  const stop = () => {
    now.current.on = false;
    setOn(false);
    quiet();
    live.current = null;
    setShown(true);
    engineRef.current?.settle();
  };

  const nudge = useRef(null); // the circle's own way to redraw itself
  useEffect(() => {
    if (!on) return undefined;
    const press = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest?.('input, textarea, button, select')) return;
      const [dx, dy] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key] ?? [];
      if (dx !== undefined) nudge.current?.(aim.current.x + dx * NUDGE, aim.current.y + dy * NUDGE);
      else if (e.code === 'Space' && !e.repeat) swingNow(e.timeStamp) || skip();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, [on, swingNow, skip]);

  return { mountRef, engineRef, status, reach: hitter.reach, aim, nudge, on, pressed, swing, shown, taken, count, start, stop, swingNow, skip };
}

/** The 3D view with the circle over it. `children` go along the bottom while no pitches are coming. */
export function CagePicture({ cage, children }) {
  const { mountRef, engineRef, status, reach, aim, nudge, on, pressed, swing, count, swingNow, skip } = cage;
  return (
    <div className="bp__pic">
      <div className="bp__mount" ref={mountRef} />
      {status === 'ready' && (
        <Circle
          engineRef={engineRef} status={status} mountRef={mountRef} aim={aim} reach={reach} on={on} pressed={pressed} nudge={nudge}
          was={swing && swing.what !== 'fair' ? swing : null} away={swing?.what === 'fair'} onSwing={swingNow} onSkip={skip}
        />
      )}
      {status === 'failed' && <p className="daily__flat">This browser could not start the 3D view, which hitting needs.</p>}
      {on && <p className="bp__count" aria-label={`Count: ${count.balls} and ${count.strikes}`}>{count.balls}–{count.strikes}</p>}
      {!on && status === 'ready' && children && <div className="bp__start">{children}</div>}
    </div>
  );
}

/** How to swing, with a mouse and with a finger. `first` is a sentence to go before it. */
export function HowTo({ first }) {
  return (
    <>
      <p className="bp__how" data-for="mouse">{first} Move the circle onto the ball and click to swing. Let it go by to take the pitch.</p>
      <p className="bp__how" data-for="touch">{first} Tap the spot where you want to swing, as the ball gets there. Don’t tap to take the pitch.</p>
    </>
  );
}

/** The circle over the picture, and the presses that move it and swing. */
function Circle({ engineRef, status, mountRef, aim, reach, on, pressed, was, away, nudge, onSwing, onSkip }) {
  const lens = useLens(engineRef, status, mountRef, true);
  const ref = useRef(null);
  const [touch, setTouch] = useState(() => window.matchMedia('(pointer: coarse)').matches); // no circle until he taps
  const feet = lens ? lens.to(0.5, 2.5)[0] - lens.to(-0.5, 2.5)[0] : 0; // pixels to a foot

  // Straight to the page rather than through React: it has to keep up with a hand.
  const draw = () => {
    if (!ref.current || !lens) return;
    const [x, y] = lens.to(aim.current.x, aim.current.y);
    ref.current.style.transform = `translate(${x}px, ${y}px)`;
  };
  const move = (x, y) => {
    aim.current = { x: clamp(x, -REACH[0], REACH[0]), y: clamp(y, 0, REACH[1]) };
    draw();
  };
  nudge.current = (x, y) => {
    setTouch(false);
    move(x, y);
  };
  useLayoutEffect(draw);
  if (!lens) return null;

  const to = (e) => {
    const box = mountRef.current.getBoundingClientRect();
    move(...lens.from(e.clientX - box.left, e.clientY - box.top));
  };
  const [ballX, ballY] = was ? lens.to(was.ball.x, was.ball.y) : [];
  const [wasX, wasY] = was ? lens.to(was.aim.x, was.aim.y) : [];
  const r = reach * feet;
  return (
    <div
      className="bp__aim" data-on={on || undefined}
      onPointerDown={(e) => {
        if (!on || e.button > 0) return;
        e.preventDefault();
        setTouch(e.pointerType === 'touch');
        to(e);
        onSwing(e.timeStamp) || onSkip();
      }}
      onPointerMove={(e) => {
        if (!on || e.pointerType === 'touch') return;
        setTouch(false);
        to(e);
      }}
    >
      <svg viewBox={`0 0 ${lens.w} ${lens.h}`} aria-hidden="true">
        {was && (
          <g className="bp__was">
            <circle cx={wasX} cy={wasY} r={r} />
            <circle className="bp__ball" cx={ballX} cy={ballY} r={Math.max(5, 0.121 * feet)} />
          </g>
        )}
        {on && !away && (!touch || (pressed && !was)) && (
          <g ref={ref} className="bp__circle" data-dim={was ? '' : undefined}>
            <circle r={r} />
            <circle r={r * 0.4} />
            <circle className="bp__dot" r="2.5" />
          </g>
        )}
      </svg>
    </div>
  );
}

const whole = (v) => Math.round(v);
export const pitchOf = ({ code, mph }) => `${whole(mph)} mph ${PITCH_NAMES[code].toLowerCase()}`;

/** The board: how hard, what angle and what came of it, and why. */
export function Readout({ swing, shown, taken, on }) {
  const hit = swing && swing.what !== 'miss' ? swing : null;
  const [where, when] = swing ? adviceOf(swing) : [];
  const title = swing ? (shown ? swing.result : swing.what === 'fair' ? 'In play' : swing.result) : taken ? (taken.strike ? 'Took a strike' : 'Took a ball') : on ? 'Here it comes' : 'Ready when you are';
  return (
    <section className="bp__board" aria-label="The last swing">
      <p className="bp__result" role="status" data-big={shown && swing?.bases === 4 ? '' : undefined}>{title}</p>
      <dl className="bp__nums">
        <div><dt>Exit velocity</dt><dd>{hit ? <>{hit.mph.toFixed(1)}<small> mph</small></> : '–'}</dd></div>
        <div><dt>Launch angle</dt><dd>{hit ? <>{whole(hit.angle)}<small>°</small></> : '–'}</dd></div>
        <div><dt>Distance</dt><dd>{hit && shown && hit.feet ? <>{hit.feet}<small> ft</small></> : '–'}</dd></div>
      </dl>
      <div className="bp__why">
        <Met swing={swing} />
        <div>
          <p>{swing ? where : 'The circle'}<small>{swing ? pitchOf(swing.pitch) : taken ? pitchOf(taken) : 'Where it met the ball'}</small></p>
          <Timing late={swing?.late} />
          <p>{swing ? when : 'Timing'}<small>{swing ? `${(Math.abs(swing.late) / 1000).toFixed(3)} seconds` : 'Early to the left, late to the right'}</small></p>
        </div>
      </div>
    </section>
  );
}

/** The circle again, close up, and where the ball was in it. */
function Met({ swing }) {
  const far = swing ? Math.min(1, 1.45 / Math.max(swing.off, 1e-6)) : 0; // one well outside stops at the edge
  return (
    <svg className="bp__met" viewBox="-50 -50 100 100" aria-hidden="true">
      <circle r="30" />
      <circle r="12" />
      {swing && <circle className="bp__ball" cx={swing.across * far * 30} cy={-swing.over * far * 30} r="7.5" />}
    </svg>
  );
}

function Timing({ late }) {
  const at = late == null ? null : 50 + (clamp(late, -TOUCH, TOUCH) / TOUCH) * 50;
  const fair = (FAIR / TOUCH) * 50;
  return (
    <div className="bp__time" aria-hidden="true">
      <i style={{ left: `${50 - fair}%`, right: `${50 - fair}%` }} />
      <b />
      {at != null && <em style={{ left: `${at}%` }} />}
    </div>
  );
}
