import { useEffect, useMemo, useRef, useState } from 'react';
import { useAppState } from '../state/AppState.jsx';
import { loadPitchCalling, loadPitchMan } from '../data/liveClient.js';
import {
  FIRST_PITCH, PITCH_NAMES, across, battedBall, countOf, createMatchup, endOf, inZone, lines, offGround, placeOf, planFrom, replayOf,
} from '../data/pitchCalling.js';
import { lastName } from '../data/runPrevention.js';
import { teamFor } from '../data/teamStyle.js';
import { useReplayEngine } from '../hooks/useReplayEngine.js';
import { prefersReducedMotion } from '../hooks/useDialog.js';
import { parkFor } from '../replay/field/park.js';
import { useBoard } from '../components/Builder.jsx';
import PlayerSearch from '../components/PlayerSearch.jsx';
import TeamLogo from '../components/TeamLogo.jsx';
import { IconClose } from '../components/Icons.jsx';

/* ---------------------------------------------------------------------------
   The Pitch Caller: a pitcher and a hitter, and every pitch
   of the at-bat yours to call from behind the plate.

   Between pitches the target is on the plate and the odds of how it all ends are
   on the board; both move as the target does. Throw it, and the result is drawn
   from those odds and played by the replay engine (a pitch at a time, each one an
   at-bat to the engine). The next suggestion comes once the ball has got there.

   "Every count" opens the whole plan. A pitch chosen there is kept for that count,
   in this at-bat and the ones after; one chosen on the plate is for that pitch.

   The arithmetic is all data/pitchCalling.js.
--------------------------------------------------------------------------- */

const OPENS_WITH = { pitcher: '669373', batter: '592450' }; // Skubal and Judge
const PLATE_FRONT = -17 / 12; // where the front of the plate is, along the engine's z
const LOOK_AGAIN = 1100; // milliseconds a pitch that settles nothing is left up for
const SEEN = { ground_ball: 1600, line_drive: 900 }; // and a ball in play is watched this long after it comes down, before it is called
const EVEN = 0.005; // runs: closer than this is closer than the odds can tell
const STEP = 0.05; // of the plate and the zone, for an arrow key

const SAID = { ball: 'Ball', called: 'Called strike', whiff: 'Swing and miss', foul: 'Foul', hbp: 'Hit by pitch' };
const pct = (p) => `${(p * 100).toFixed(p > 0 && p < 0.01 ? 1 : 0)}%`;
const often = (p) => (p >= 0.02 ? `${pct(p)} of the time` : `one time in ${Math.max(2, Math.round(1 / Math.max(p, 1e-4))).toLocaleString('en-US')}`);
const dashed = (count) => count.replace('-', '–');
const same = (a, b) => a.type === b.type && Math.abs(a.target.x - b.target.x) < 1e-6 && Math.abs(a.target.z - b.target.z) < 1e-6;
const clamp = (v, low, high) => Math.min(high, Math.max(low, v));

export default function PitchCallingScreen() {
  const { state: { pitching }, actions } = useAppState();
  const { data, failed, load } = useBoard(loadPitchCalling);
  const [men, setMen] = useState({});
  const [lost, setLost] = useState(false);
  const [again, setAgain] = useState(0);

  const row = (kind) => {
    const list = data?.[`${kind}s`];
    return list && (list.find((p) => p.id === pitching[kind]) ?? list.find((p) => p.id === OPENS_WITH[kind]) ?? list[0]);
  };
  const [pitcher, batter] = [row('pitcher'), row('batter')];

  useEffect(() => {
    if (!pitcher || !batter) return undefined;
    let here = true;
    setLost(false);
    Promise.all([loadPitchMan('pitcher', pitcher.id), loadPitchMan('batter', batter.id)])
      .then(([p, b]) => here && setMen({ pitcher: p, batter: b }), () => here && setLost(true));
    return () => { here = false; };
  }, [pitcher, batter, again]);

  const ready = men.pitcher && men.pitcher.id === pitcher?.id && men.batter.id === batter?.id;
  const matchup = useMemo(() => (ready ? createMatchup(data.league, men.pitcher, men.batter) : null), [ready, men, data]);

  const line = (p, does) => {
    if (!p) return null;
    const club = p.team ? `${teamFor(p.team)?.name ?? p.team}${p.minors ? ' minors' : ''}` : data.clubsKnown ? 'Free agent' : teamFor(p.club)?.name;
    return <><span>{club}, </span>{does}</>;
  };
  const side = (hand) => (hand === 'L' ? 'left' : 'right');
  const bats = batter && (batter.bats[pitcher.throws] ?? Object.values(batter.bats)[0]);

  return (
    <div className="pcall">
      <header className="pcall__head">
        <h1>How would you pitch to him?</h1>
        <div className="pcall__men">
          <Man
            who="pitcher" man={pitcher} line={pitcher && line(pitcher, `throws ${side(pitcher.throws)}`)} players={data?.pitchers}
            onPick={(id) => actions.setPitching({ pitcher: id, batter: batter.id })}
          />
          <Man
            who="hitter" man={batter} line={batter && line(batter, `bats ${side(bats)}`)} players={data?.batters}
            onPick={(id) => actions.setPitching({ pitcher: pitcher.id, batter: id })}
          />
        </div>
      </header>
      {failed || lost ? (
        <div className="whatif__failed pcall__failed" role="alert">
          <p>The players could not be loaded.</p>
          <button type="button" className="btn btn--ghost" onClick={failed ? load : () => setAgain(again + 1)}>Try again</button>
        </div>
      ) : (
        <Stage league={data?.league} matchup={matchup} pitcher={pitcher} batter={batter} />
      )}
      <p className="pcall__foot">
        Every result is drawn from its odds, so the same calls can end another way next time.
        {batter && ` A ball in play is one ${lastName(batter.name)} really hit.`}{' '}
        <button type="button" className="board__more" onClick={() => actions.navigate('whatifpitchingabout')}>How the odds work</button>
      </p>
    </div>
  );
}

/** One of the two men, and the search that changes him. */
function Man({ who, man, line, players, onPick }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const close = () => {
    setOpen(false);
    ref.current?.querySelector('.pcall__man')?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (open) ref.current?.querySelector('input')?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => !ref.current?.contains(e.target) && setOpen(false);
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  return (
    <div className="pcall__who" ref={ref} onKeyDown={(e) => e.key === 'Escape' && open && close()}>
      <button type="button" className="pcall__man" aria-expanded={open} disabled={!man} onClick={() => setOpen(!open)}>
        {man && <TeamLogo abbr={man.team ?? man.club} size={34} />}
        <span>
          <b>{man?.name ?? `Getting the ${who}s`}</b>
          <small>{line}</small>
        </span>
        <em>Change</em>
      </button>
      {open && (
        <div className="pcall__find">
          <PlayerSearch
            variant="page" label={`Search ${who}s`} placeholder={`Search ${who}s`} players={players}
            none={`No ${who} by that name with enough pitches to go on.`}
            onPick={(id) => { close(); onPick(id); }}
          />
        </div>
      )}
    </div>
  );
}

/* --- the at-bat ---------------------------------------------------------------- */

const fresh = (matchup, { no = 0, calls = {} } = {}) => ({
  matchup, calls, no: no + 1, state: matchup && FIRST_PITCH(matchup.types), thrown: [], choice: null, end: null,
});

function Stage({ league, matchup, pitcher, batter }) {
  const { state: { settings } } = useAppState();
  const mountRef = useRef(null);
  const { engineRef, status } = useReplayEngine(mountRef, {
    settings,
    keys: false,
    setUp: (engine) => {
      engine.setCamera('catcher');
      engine.setZoom(window.innerWidth <= 640 ? 1.5 : 1); // a target big enough for a thumb
      engine.setStrikeZone(true);
      engine.setFollowLive(true); // so the hitter stands in between pitches
    },
  });

  const [play, setPlay] = useState(() => fresh(matchup));
  const [flying, setFlying] = useState(null);
  const [struck, setStruck] = useState(false); // the pitch on its way has been put in play
  const [busy, setBusy] = useState(false);
  const [grid, setGrid] = useState(false);
  const [focus, setFocus] = useState(null); // a count being planned, in place of the one we are in
  const flyingRef = useRef(null);
  const timer = useRef(0);

  // Two other men: a new at-bat, with nothing planned.
  if (play.matchup !== matchup) {
    setPlay(fresh(matchup, { no: play.no }));
    setFlying(null);
    setFocus(null);
  }
  const { state, thrown, calls, choice, end } = play.matchup === matchup ? play : fresh(matchup);

  const names = useMemo(() => pitcher && batter && {
    id: `call-${play.no}`, homeTeam: pitcher.team ?? pitcher.club, awayTeam: batter.team ?? batter.club,
    pitcher: pitcher.name, batter: batter.name, pitcherId: pitcher.id, batterId: batter.id,
    pitcherNumber: pitcher.number ?? null, batterNumber: batter.number ?? null,
  }, [pitcher, batter, play.no]);

  // The park is the pitcher's, and the hitter is in the box from the start.
  const home = names?.homeTeam;
  useEffect(() => {
    if (status !== 'ready' || !home) return;
    engineRef.current.setPark(parkFor(null, home));
    engineRef.current.setNight(settings.nightGames === 'night');
  }, [status, home, settings.nightGames, engineRef]);
  useEffect(() => {
    if (status !== 'ready' || !matchup) return;
    clearTimeout(timer.current);
    flyingRef.current = null;
    engineRef.current.stage(replayOf(matchup, names));
    engineRef.current.settle(); // whatever the last at-bat had on screen
  }, [status, matchup, names, engineRef]);

  /* --- throwing it --- */

  const land = (pitch) => {
    setFlying(null);
    setPlay((p) => ({
      ...p, thrown: [...p.thrown, pitch], choice: null, end: pitch.end,
      state: pitch.end ? p.state : p.matchup.after(p.state, pitch.type, pitch.what),
    }));
    if (!pitch.end) timer.current = setTimeout(() => engineRef.current?.settle(), LOOK_AGAIN);
  };
  const landRef = useRef(land);
  landRef.current = land;
  useEffect(() => {
    if (status !== 'ready') return undefined;
    const stop = engineRef.current.onMoment((moment) => {
      setBusy(moment.busy);
      const pitch = flyingRef.current;
      if (!pitch || moment.id !== pitch.id || moment.awaiting) return;
      setStruck(Boolean(pitch.ball) && moment.contact);
      if (!moment.landed) return;
      flyingRef.current = null;
      if (pitch.ball) timer.current = setTimeout(() => landRef.current(pitch), SEEN[pitch.ball.kind] ?? 500);
      else landRef.current(pitch);
    });
    return () => {
      stop();
      clearTimeout(timer.current);
    };
  }, [status, engineRef]);

  const throwIt = (call) => {
    const { what, at } = matchup.deal(state, call);
    const code = matchup.types[call.type];
    const [mean, spread] = matchup.pitcher.pitches[code] ?? [88, 1];
    const ending = endOf(state, what);
    const ball = ['HR', 'XB', '1B', 'out'].includes(what) ? battedBall(league, matchup, what) : null;
    const pitch = {
      id: `${names.id}:${thrown.length + 1}`, type: call.type, code, target: call.target, at, what, end: ending, ball, from: state,
      odds: matchup.oddsOf(state, call),
      // Two draws in place of a bell curve: near enough, and never a wild one.
      mph: Math.round((mean + spread * (Math.random() + Math.random() - 1) * 1.7) * 10) / 10,
    };
    clearTimeout(timer.current);
    setFocus(null);
    const engine = engineRef.current;
    if (!engine) {
      land(pitch);
      return;
    }
    flyingRef.current = pitch;
    setFlying(pitch);
    setStruck(false);
    // Straight away, even if the last one is still on screen; following would queue it.
    engine.setFollowLive(false);
    engine.load(replayOf(matchup, names, pitch));
    engine.setFollowLive(true);
  };

  const again = (planning) => {
    setPlay(fresh(matchup, play));
    setFocus(null);
    setGrid(planning);
  };

  /* --- what is being called --- */

  const plan = useMemo(() => (matchup ? planFrom(matchup, state, calls) : {}), [matchup, state, calls]);
  const whole = useMemo(() => (matchup ? planFrom(matchup, FIRST_PITCH(matchup.types)) : {}), [matchup]);
  const usual = useMemo(() => matchup?.usual(), [matchup]);
  const now = state && countOf(state);
  const at = focus ? plan[focus].state : state;
  const count = at && countOf(at);
  const best = matchup?.suggest(at);
  const call = (!focus && choice) || calls[count] || best;
  const setCall = (next) => {
    const own = same(next, best) ? null : next;
    if (!focus) {
      // Taking the suggestion over a pitch planned for this count is a choice too.
      setPlay((p) => ({ ...p, choice: own ?? (p.calls[count] ? next : null) }));
      return;
    }
    setPlay((p) => {
      const { [focus]: _, ...others } = p.calls;
      return { ...p, calls: own ? { ...others, [focus]: own } : others };
    });
  };
  const ends = matchup && matchup.rest(at, call, calls);
  const last = thrown[thrown.length - 1];
  const aiming = Boolean(matchup) && !flying && !end && (!busy || status === 'failed');
  const over = end && !flying;
  // On the board, or over the picture where the board is under it (app.css).
  const score = (
    <p className="pcall__count">
      <output>{at ? dashed(count) : '0–0'}</output>
      <span role="status">
        {focus ? 'Planning this count'
          : flying ? (struck ? 'In play' : `${PITCH_NAMES[flying.code]} on the way`)
            : last ? `${PITCH_NAMES[last.code]}, ${SAID[last.what]?.toLowerCase()}` : 'First pitch'}
      </span>
    </p>
  );

  return (
    <section className="pcall__stage" aria-label="The at-bat" aria-busy={!matchup} data-grid={grid && !over ? '' : undefined} data-bats={matchup?.bats}>
      <div className="pcall__view">
        {!over && score}
        {/* The engine's own. React never renders into it. */}
        <div className="pcall__mount" ref={mountRef} />
        {status === 'failed' && <p className="pcall__flat">This browser could not start the 3D view, so the pitches are only marked here.</p>}
        <Marks
          engineRef={engineRef} status={status} mountRef={mountRef} matchup={matchup} league={league} on={aiming || (over && status === 'failed')}
          call={aiming ? call : null} thrown={focus ? [] : thrown} onMove={(target) => setCall({ type: call.type, target })}
        />
      </div>

      {over ? <Ended pitch={last} thrown={thrown} /> : (
        <div className="pcall__board pcall__tally">
          {score}
          <p className="pcall__cap">How {focus ? 'it ends from here' : 'this at-bat ends'}{!last && !focus && <span>usually</span>}</p>
          <dl>
            {(ends ? lines(ends) : lines({ K: 0, out: 0, '1B': 0, XB: 0, HR: 0, BB: 0, HBP: 0 })).map((l, i) => (
              <div key={l.id} data-usual={!last && !focus ? '' : undefined}>
                <dt>{l.name}</dt>
                <dd className="pcall__bar"><i data-end={l.id} style={{ width: `${l.p * 100}%` }} /></dd>
                <dd>{ends ? pct(l.p) : ''}</dd>
                {!last && !focus && <dd className="pcall__usual">{usual && pct(lines(usual)[i].p)}</dd>}
              </div>
            ))}
          </dl>
          <button type="button" className="pcall__open" aria-expanded={grid} disabled={!matchup} onClick={() => { setGrid(!grid); setFocus(null); }}>
            {grid ? 'Close every count' : 'See every count'}
          </button>
        </div>
      )}

      {grid && matchup && !over && (
        <Grid
          matchup={matchup} plan={plan} whole={whole} thrown={thrown} now={now} focus={focus} call={focus ? null : call} ends={focus ? null : ends}
          busy={Boolean(flying)} onPick={(c) => setFocus(c === now ? null : c)} onClose={() => { setGrid(false); setFocus(null); }}
          onClear={Object.keys(calls).length ? () => setPlay((p) => ({ ...p, calls: {} })) : null}
        />
      )}

      <div className="pcall__board pcall__call" data-over={over ? '' : undefined}>
        {over ? (
          <>
            <p><b>Same two men, another at-bat?</b><span>The odds are the same. The result may not be.</span></p>
            <div className="pcall__go">
              <button type="button" className="pcall__link" onClick={() => again(true)}>Change the plan</button>
              <button type="button" className="pcall__throw" onClick={() => again(false)}>Pitch to him again</button>
            </div>
          </>
        ) : (
          <>
            <Options matchup={matchup} at={at} best={best} call={call} calls={calls} disabled={Boolean(flying)} onPick={setCall} />
            <div className="pcall__go">
              <p>
                <b>{call ? `${PITCH_NAMES[matchup.types[call.type]]} ${placeOf(call.target)}` : 'Working out the odds'}</b>
                {call && (
                  <span>
                    On {dashed(count)} he throws it {pct(matchup.share[at.balls * 3 + at.strikes][call.type])} of the time.{' '}
                    {same(call, best)
                      ? 'Drag the target to move it. Half land inside the ring.'
                      : <button type="button" className="pcall__link" disabled={Boolean(flying)} onClick={() => setCall(best)}>Use the suggestion</button>}
                  </span>
                )}
              </p>
              {focus
                ? <button type="button" className="pcall__throw" onClick={() => setFocus(null)}>Done</button>
                : <button type="button" className="pcall__throw" disabled={!matchup || Boolean(flying)} onClick={() => throwIt(call)}>Throw it</button>}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

/** His pitches, each with what it costs against the suggestion. */
function Options({ matchup, at, best, call, calls, disabled, onPick }) {
  if (!matchup) return <div className="pcall__options">{[1, 2, 3, 4].map((i) => <span key={i} />)}</div>;
  const least = matchup.rest(at, best, calls).runs;
  return (
    <div className="pcall__options" role="group" aria-label="The pitch" data-many={matchup.types.length > 5 ? '' : undefined}>
      {matchup.types.map((code, type) => {
        const mine = type === call.type ? call : type === best.type ? best : { type, target: matchup.targetFor(at, type) };
        const more = matchup.rest(at, mine, calls).runs - least;
        return (
          <button key={code} type="button" data-pitch={code} aria-pressed={type === call.type} disabled={disabled} onClick={() => type !== call.type && onPick(mine)}>
            <i className="pcall__dot" />
            <b>{code === 'KN' ? <>Knuckle<span>ball</span></> : PITCH_NAMES[code]}</b>
            <small>{Math.round(matchup.pitcher.pitches[code]?.[0] ?? 88)} mph</small>
            <em>{same(mine, best) ? 'Suggested' : Math.abs(more) < EVEN ? 'About even' : <>{Math.abs(more).toFixed(3)} <span>runs</span> {more > 0 ? 'worse' : 'better'}</>}</em>
          </button>
        );
      })}
    </div>
  );
}

const WAS = { K: 'gets strike three', BB: 'is ball four', HBP: 'hits him', out: 'gets an out in play', '1B': 'is hit for a single', XB: 'goes for extra bases', HR: 'is hit for a home run' };
const chanceOf = (end, [ball, called, whiff, , hbp, out, single, extra, homer]) => ({ K: called + whiff, BB: ball, HBP: hbp, out, '1B': single, XB: extra, HR: homer })[end];

function Ended({ pitch, thrown }) {
  const { end, what, ball, code, target, odds, from } = pitch;
  const title = ball
    ? `${ball.result}${end === 'HR' ? `, ${ball.feet} feet` : ''}`
    : { K: what === 'called' ? 'Strikeout looking' : 'Strikeout swinging', BB: 'Walk', HBP: 'Hit by pitch' }[end];
  const name = PITCH_NAMES[code].toLowerCase();
  return (
    <div className="pcall__board pcall__end">
      <h2 role="status">{title}</h2>
      <p>{ball && `${Math.round(ball.mph)} mph off the bat. `}A {name} aimed {placeOf(target)} on {dashed(countOf(from))} {WAS[end]} {often(chanceOf(end, odds))}.</p>
      <ol>
        {thrown.map((p, i) => (
          <li key={p.id} data-pitch={p.code}>
            <i className="pcall__dot">{i + 1}</i>{PITCH_NAMES[p.code]}<small>{Math.round(p.mph)} mph</small><span>{SAID[p.what] ?? p.ball.result}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/* --- the target, over the picture ------------------------------------------------- */

/** Where the camera puts a point on the front of the plate: { w, h, to(x, y), from(px, py) }, feet to pixels and back. */
function lensOf(m, w, h) {
  const row = (i) => [m[i], m[i + 4], m[i + 8] * PLATE_FRONT + m[i + 12]];
  const [rx, ry, rw] = [row(0), row(1), row(3)];
  const dot = (r, x, y) => r[0] * x + r[1] * y + r[2];
  return {
    w, h,
    to: (x, y) => {
      const d = dot(rw, x, y);
      return [((dot(rx, x, y) / d + 1) / 2) * w, ((1 - dot(ry, x, y) / d) / 2) * h];
    },
    from: (px, py) => {
      const [u, v] = [(px / w) * 2 - 1, 1 - (py / h) * 2];
      const [a, b] = [rx.map((c, i) => c - u * rw[i]), ry.map((c, i) => c - v * rw[i])];
      const det = a[0] * b[1] - a[1] * b[0];
      return [(a[1] * b[2] - a[2] * b[1]) / det, (a[2] * b[0] - a[0] * b[2]) / det];
    },
  };
}

/** The same with no camera: the plate flat on, for a browser that cannot draw the rest. */
const flatLens = (w, h) => {
  const k = h / 5.6;
  return { w, h, flat: true, to: (x, y) => [w / 2 + x * k, h / 2 - (y - 2.6) * k], from: (px, py) => [(px - w / 2) / k, 2.6 - (py - h / 2) / k] };
};

function useLens(engineRef, status, mountRef, on) {
  const [lens, setLens] = useState(null);
  useEffect(() => {
    if (!on || status === 'off') return undefined;
    let frame = 0;
    let was = '';
    const look = () => {
      frame = requestAnimationFrame(look);
      const { clientWidth: w, clientHeight: h } = mountRef.current;
      const camera = engineRef.current?.camera;
      const m = camera?.projectionMatrix.clone().multiply(camera.matrixWorldInverse).elements;
      const is = [w, h, ...(m ?? [])].map((v) => v.toFixed(4)).join();
      if (is === was || !w) return;
      was = is;
      setLens(m ? lensOf(m, w, h) : flatLens(w, h));
    };
    look();
    return () => cancelAnimationFrame(frame);
  }, [engineRef, status, mountRef, on]);
  return on ? lens : null;
}

function Marks({ engineRef, status, mountRef, matchup, league, on, call, thrown, onMove }) {
  const lens = useLens(engineRef, status, mountRef, on);
  const held = useRef(null);
  if (!lens || !matchup) return null;

  const spot = ({ x, z }) => lens.to(across(matchup, x), offGround(matchup, z));
  const [low, high] = matchup.batter.zone;
  const feet = lens.to(0.5, low)[0] - lens.to(-0.5, low)[0]; // pixels to a foot
  const r = clamp(feet * 0.12, 9, 17);
  const { target, type } = call ?? {};
  const [cx, cy] = target ? spot(target) : [];
  const ring = call && matchup.ring(type);

  const moveTo = (px, py) => {
    const [x, y] = lens.from(px, py);
    onMove({
      x: clamp(across(matchup, x), league.x[0], league.x[league.nx - 1]),
      z: clamp(inZone(matchup, y), league.z[0], league.z[league.nz - 1]),
    });
  };
  const inside = (e) => {
    const box = mountRef.current.getBoundingClientRect();
    return [e.clientX - box.left, e.clientY - box.top];
  };
  const onKeyDown = (e) => {
    const [dx, dz] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key] ?? [];
    if (dx === undefined) return;
    e.preventDefault();
    onMove({
      x: clamp(target.x + across(matchup, dx) * STEP, league.x[0], league.x[league.nx - 1]),
      z: clamp(target.z + dz * STEP, league.z[0], league.z[league.nz - 1]),
    });
  };
  const zone = lens.flat && [lens.to(-0.708, high), lens.to(0.708, low)];

  return (
    <>
      <svg
        className="pcall__marks" viewBox={`0 0 ${lens.w} ${lens.h}`} aria-hidden="true" data-aim={call ? '' : undefined}
        onClick={(e) => call && moveTo(...inside(e))}
      >
        {zone && <rect className="pcall__flatzone" x={zone[0][0]} y={zone[0][1]} width={zone[1][0] - zone[0][0]} height={zone[1][1] - zone[0][1]} />}
        {thrown.map((p, i) => {
          const [x, y] = spot(p.at);
          return (
            <g key={p.id} data-pitch={p.code}>
              <circle cx={x} cy={y} r={r} />
              <text x={x} y={y + r * 0.36} style={{ fontSize: r * 1.05 }}>{i + 1}</text>
            </g>
          );
        })}
        {call && (
          <>
            <ellipse className="pcall__ring" cx={cx} cy={cy} rx={ring[0] * feet} ry={ring[1] * (high - low) * feet} />
            <path className="pcall__cross" d={`M${cx - r} ${cy}h${2 * r}M${cx} ${cy - r}v${2 * r}`} />
          </>
        )}
      </svg>
      {call && (
        <button
          type="button" className="pcall__target" style={{ left: cx, top: cy }}
          aria-label={`Target: ${PITCH_NAMES[matchup.types[type]]} ${placeOf(target)}. Arrow keys move it.`}
          onKeyDown={onKeyDown}
          onPointerDown={(e) => {
            const [x, y] = inside(e);
            held.current = [cx - x, cy - y];
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!held.current) return;
            const [x, y] = inside(e);
            moveTo(x + held.current[0], y + held.current[1]);
          }}
          onPointerUp={() => { held.current = null; }}
          onPointerCancel={() => { held.current = null; }}
        />
      )}
    </>
  );
}

/* --- every count -------------------------------------------------------------------- */

/** The zone in small, from behind the plate, with a target or a pitch in it. */
function SmallZone({ matchup, target, pitch, n }) {
  const [low, high] = matchup.batter.zone;
  const [w, h] = [141.7, (high - low) * 100];
  const at = ({ x, z }) => [clamp(across(matchup, x) * 100, -138, 138), clamp(-z * h, -h - 42, 62)];
  const [x, y] = at(target ?? pitch.at);
  return (
    <svg viewBox={`${-w / 2 - 85} ${-h - 62} ${w + 170} ${h + 144}`} aria-hidden="true">
      <rect x={-w / 2} y={-h} width={w} height={h} />
      <path d={`M${-w / 6} ${-h}v${h}M${w / 6} ${-h}v${h}M${-w / 2} ${-h / 3}h${w}M${-w / 2} ${(-2 * h) / 3}h${w}`} />
      {target ? <path className="pcall__cross" d={`M${x - 16} ${y}h32M${x} ${y - 16}v32`} /> : (
        <g data-pitch={pitch.code}><circle cx={x} cy={y} r="19" /><text x={x} y={y + 7.5}>{n}</text></g>
      )}
    </svg>
  );
}

function Grid({ matchup, plan, whole, thrown, now, focus, call, ends, busy, onPick, onClose, onClear }) {
  const ref = useRef(null);
  useEffect(() => {
    // Under the picture on a small screen, where it could open out of sight.
    const box = ref.current.getBoundingClientRect();
    if (box.bottom > window.innerHeight && box.top > window.innerHeight * 0.5) {
      ref.current.scrollIntoView({ block: 'start', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    }
  }, []);
  const been = {};
  thrown.forEach((p, i) => { been[countOf(p.from)] = { p, n: i + 1 }; });

  const cell = (count) => {
    const here = count === now;
    const past = !here && been[count];
    const { choice, ends: from, own } = plan[count] ?? whole[count];
    const mine = here && call ? call : choice;
    const k = (here && ends ? ends : from).K;
    const gone = !plan[count];
    const code = past ? past.p.code : matchup.types[mine.type];
    const shade = clamp((k - 0.1) / 0.58, 0, 1);
    return (
      <li key={count}>
        <button
          type="button" disabled={gone || busy} aria-pressed={count === (focus ?? now)} onClick={() => onPick(count)}
          data-is={past ? 'been' : gone ? 'gone' : here ? 'here' : undefined} data-dark={!gone && shade > 0.66 ? '' : undefined} style={{ '--k': shade.toFixed(2) }}
          aria-label={past
            ? `${dashed(count)}: threw a ${PITCH_NAMES[code].toLowerCase()}`
            : `${dashed(count)}: ${PITCH_NAMES[code]} ${placeOf(mine.target)}, strikeout ${pct(k)}${gone ? ', out of reach now' : ''}`}
        >
          <b>{dashed(count)}</b>
          <SmallZone matchup={matchup} target={past ? null : mine.target} pitch={past?.p} n={past?.n} />
          <span className="pcall__what" data-pitch={code}><i className="pcall__dot" />{PITCH_NAMES[code]}</span>
          <strong>{past ? '' : pct(k)}</strong>
          {own && !gone && <em>Yours</em>}
        </button>
      </li>
    );
  };

  return (
    <section className="pcall__grid" ref={ref} aria-label="Every count">
      <header>
        <h2>Every count</h2>
        {onClear && <button type="button" className="pcall__link" onClick={onClear}>Back to the suggestions</button>}
        <button type="button" className="pcall__close" aria-label="Close" onClick={onClose}><IconClose size={14} /></button>
      </header>
      <div className="pcall__balls" aria-hidden="true"><span>No balls</span><span>1 ball</span><span>2 balls</span><span>3 balls</span></div>
      <ol>{[0, 1, 2].flatMap((s) => [0, 1, 2, 3].map((b) => cell(`${b}-${s}`)))}</ol>
      <p>The number is his chance of a strikeout from there, and darker is better. Pick a count to change its pitch.</p>
    </section>
  );
}
