import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAppState } from '../state/AppState.jsx';
import { loadCallingDay, loadPitchMan } from '../data/liveClient.js';
import { PITCH_NAMES, across, countOf, createMatchup, offGround, replayOf } from '../data/pitchCalling.js';
import {
  ACROSS, UP, averageOf, createDay, finished, gameOf, hintOf, inningOf, letterOf, markOf, onOf, outsOf, readDaily, replay, scoreOf, shareOf, squareOf, storyOf,
  targetOf, titleOf, writeDaily,
} from '../data/daily.js';
import { lastName } from '../data/runPrevention.js';
import { teamFor } from '../data/teamStyle.js';
import { useReplayEngine } from '../hooks/useReplayEngine.js';
import { useLeft } from '../hooks/useLeft.js';
import { prefersReducedMotion } from '../hooks/useDialog.js';
import { parkFor } from '../replay/field/park.js';
import Bases from '../components/Bases.jsx';
import PlateMarks from '../components/PlateMarks.jsx';

/* ---------------------------------------------------------------------------
   The daily where you call the pitches (/daily/calling): one pitcher, one hitter, a
   close game, once a day and the same for everyone. It was the daily before the real
   moments (DailyScreen.jsx) were, and nothing on the live site leads to it. Tap a square to aim, throw it, and each pitch writes a line
   on the scorecard with a grade as it lands; the 3D view is the picture beside it.

   What is kept is the calls (data/daily.js). The at-bat is thrown again from them
   whenever the page opens, so closing it does not get a pitch back.
--------------------------------------------------------------------------- */

const LOOK_AGAIN = 1100; // milliseconds a pitch that settles nothing is left up for
const SEEN = { ground_ball: 1600, line_drive: 900 }; // and a ball in play is watched this long after it comes down
const LINES = 4; // pitches on the card while there is another to call; the rest fold away
const SAID = { ball: 'Ball', called: 'Called strike', whiff: 'Swing and miss', foul: 'Foul', hbp: 'Hit by pitch' };

const pct = (p) => `${Math.round(p * 100)}%`;
const aPct = (p) => `${/^(8|11%|18%)/.test(pct(p)) ? 'an' : 'a'} ${pct(p)}`;
const often = (p) => (p >= 0.015 ? pct(p) : p >= 0.005 ? '1%' : 'less than 1%');
const dashed = (count) => count.replace('-', '–');
const clubOf = (p) => p.team ?? p.club;
const nameOf = (p) => teamFor(clubOf(p))?.name ?? clubOf(p);
const zoomFor = () => (window.innerWidth <= 760 ? 1.15 : 1);

export default function CallingDayScreen() {
  const [today, setToday] = useState(null); // { ...loadCallingDay(), men }
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    let here = true;
    loadCallingDay()
      .then(async (day) => {
        const [pitcher, batter] = await Promise.all([loadPitchMan('pitcher', day.pitcher.id), loadPitchMan('batter', day.batter.id)]);
        if (here) setToday({ ...day, men: { pitcher, batter } });
      })
      .catch(() => here && setFailed(true));
    return () => { here = false; };
  }, []);
  useEffect(() => load(), [load]);

  if (failed) {
    return (
      <div className="daily daily--failed" role="alert">
        <h1>Today’s at-bat</h1>
        <p>It could not be loaded.</p>
        <button type="button" className="btn btn--ghost" onClick={load}>Try again</button>
      </div>
    );
  }
  if (!today) {
    return (
      <div className="daily" data-at="open" aria-busy="true">
        <div className="daily__pic" />
        <div className="daily__card">
          <h1>Today’s at-bat</h1>
          <p className="daily__lead">Getting today’s two men.</p>
        </div>
      </div>
    );
  }
  return <AtBat today={today} onOver={load} />;
}

const opening = (today, practice) => {
  const kept = practice ? { date: today.date, calls: [] } : readDaily(today.date, today.atBat.luck);
  return { today, kept, started: kept.calls.length > 0 || Boolean(practice?.begun), pick: {}, flying: null, struck: false, unfold: false };
};

/**
 * One at-bat, from its first pitch to how it went. `today` is loadCallingDay()'s with
 * `men`, what each of them does. `practice` (DailyPracticeScreen.jsx) is for one that
 * is not the day's, and so is not kept: { begun, onDone(pitches, day), onNext, onSame }.
 */
export function AtBat({ today, onOver, practice }) {
  const { state: { settings }, actions } = useAppState();
  const mountRef = useRef(null);
  const topRef = useRef(null);
  const nowRef = useRef(null);
  const { engineRef, status } = useReplayEngine(mountRef, {
    settings,
    keys: false,
    setUp: (engine) => {
      engine.setCamera('catcher');
      engine.setZoom(zoomFor());
      engine.setStrikeZone(true);
      engine.setFollowLive(true); // so the hitter stands in between pitches
    },
  });

  const day = useMemo(() => {
    const { league, tables, skills, men, atBat } = today;
    return createDay(league, tables, createMatchup(league, men.pitcher, men.batter, gameOf(skills, men.pitcher, men.batter)), { ...atBat });
  }, [today]);
  const { matchup } = day;

  // pick is { type, cell }, as far as either has been chosen for this pitch; flying the
  // pitch in the air, on the card once it lands. A new at-bat starts them all again, and
  // the 3D view goes on from the last one.
  const [at, setAt] = useState(() => opening(today, practice));
  if (at.today !== today) setAt(opening(today, practice));
  const { kept, started, pick, flying, struck, unfold } = at;
  const put = useCallback((patch) => setAt((now) => ({ ...now, ...patch })), []);
  const flyingRef = useRef(null);
  const timer = useRef(0);

  const thrown = useMemo(() => replay(day, kept.calls), [day, kept.calls]);
  const pitches = flying ? thrown.pitches.slice(0, -1) : thrown.pitches;
  const state = flying ? flying.from : thrown.state;
  const over = thrown.over && !flying;
  const last = pitches[pitches.length - 1];

  /* --- the picture --- */

  const names = useMemo(() => ({
    id: `daily-${today.date}`, homeTeam: clubOf(today.pitcher), awayTeam: clubOf(today.batter),
    pitcher: today.pitcher.name, batter: today.batter.name, pitcherId: today.pitcher.id, batterId: today.batter.id,
    pitcherNumber: today.pitcher.number ?? null, batterNumber: today.batter.number ?? null,
  }), [today]);
  useEffect(() => {
    if (status !== 'ready') return;
    const engine = engineRef.current;
    flyingRef.current = null;
    clearTimeout(timer.current);
    engine.setPark(parkFor(null, names.homeTeam));
    engine.setNight(settings.nightGames === 'night');
    engine.stage(replayOf(matchup, names));
  }, [status, names, matchup, settings.nightGames, engineRef]);

  const counts = !practice;
  const land = useCallback((pitch) => {
    setAt((now) => ({ ...now, flying: null, pick: {}, kept: pitch.after && counts ? finished(now.kept) : now.kept }));
    if (pitch.after) {
      topRef.current?.scrollIntoView({ block: 'start', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    } else {
      timer.current = setTimeout(() => engineRef.current?.settle(), LOOK_AGAIN);
    }
  }, [engineRef, counts]);

  useEffect(() => {
    if (status !== 'ready') return undefined;
    const stop = engineRef.current.onMoment((moment) => {
      const pitch = flyingRef.current;
      if (!pitch || moment.id !== pitch.id || moment.awaiting) return;
      put({ struck: Boolean(pitch.ball) && moment.contact });
      if (!moment.landed) return;
      flyingRef.current = null;
      if (pitch.ball) timer.current = setTimeout(() => land(pitch), SEEN[pitch.ball.kind] ?? 500);
      else land(pitch);
    });
    return () => {
      stop();
      clearTimeout(timer.current);
    };
  }, [status, engineRef, land, put]);

  /** Put a pitch on the screen, straight away, even if the last one is still up. */
  const show = (pitch) => {
    clearTimeout(timer.current);
    const engine = engineRef.current;
    engine.setFollowLive(false);
    engine.load(replayOf(matchup, names, pitch));
    engine.setFollowLive(true);
  };

  useEffect(() => {
    if (counts) writeDaily(kept);
  }, [kept, counts]);

  // Practice counts it, once.
  const doneRef = useRef(practice?.onDone);
  doneRef.current = practice?.onDone;
  useEffect(() => {
    if (over) doneRef.current?.(pitches, day);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [over, day]);

  /* --- calling it --- */

  // The pitch before's, until another is chosen: only the first of the day starts with his usual one.
  const type = pick.type ?? last?.type ?? matchup.share[0].indexOf(Math.max(...matchup.share[0]));
  const cell = pick.cell ?? null;

  const throwIt = () => {
    const calls = [...kept.calls, [matchup.types[type], ...cell]];
    const thrownNow = replay(day, calls).pitches;
    const pitch = { ...thrownNow[thrownNow.length - 1], id: `${names.id}:${thrownNow.length}` };
    put({ kept: { ...kept, calls }, struck: false, unfold: false });
    if (!engineRef.current) {
      land(pitch);
      return;
    }
    flyingRef.current = pitch;
    put({ flying: pitch });
    show(pitch);
  };

  // On a phone each line pushes the squares and the button down, and under the tab bar.
  const calling = started && !over;
  useEffect(() => {
    if (calling) nowRef.current?.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }, [calling, pitches.length]);

  /* --- the page --- */

  const [club, other] = [nameOf(today.pitcher), nameOf(today.batter)];
  const spot = today.atBat;
  const score = scoreOf(spot);
  const fold = calling && !unfold ? Math.max(0, pitches.length - LINES) : 0;

  const situation = !over && (
    <div className="daily__sit">
      <Bases bases={spot.bases} />
      <p>
        <b>{inningOf(spot)}, {outsOf(spot.outs)}, {onOf(spot.bases)}</b>
        <span>{club} {score.us}, {other} {score.them}. {lastName(today.pitcher.name)} against {lastName(today.batter.name)}.</span>
      </p>
      {calling && <output aria-label="Count">{dashed(countOf(state))}</output>}
    </div>
  );

  return (
    <div className="daily" data-at={over ? 'over' : started ? 'call' : 'open'} ref={topRef}>
      <div className="daily__pic">
        {/* The engine's own. React never renders into it. */}
        <div className="pcall__mount" ref={mountRef} />
        {status === 'failed' && <p className="daily__flat">This browser could not start the 3D view, so the pitches are only marked here.</p>}
        {calling && (
          <PlateMarks
            engineRef={engineRef} status={status} mountRef={mountRef} matchup={matchup} league={today.league} on={!flying}
            call={cell && !flying ? { type, target: targetOf(cell) } : null} thrown={pitches.map((p, i) => ({ ...p, id: i }))}
          />
        )}
        {over && status === 'ready' && (
          <button type="button" className="daily__watch" onClick={() => show({ ...last, id: `${names.id}:${pitches.length}` })}>Watch it again</button>
        )}
      </div>

      <div className="daily__card">
        {!calling && <h1 role={over ? 'status' : undefined}>{over ? titleOf(last) : practice ? 'Practice at-bat' : 'Today’s at-bat'}</h1>}
        {situation}

        {!started && (
          <>
            <p className="daily__lead">You’re calling pitches for {today.pitcher.name}. Get {today.batter.name} out. {hintOf(spot)}</p>
            <Scout scout={day.scout} />
            <button type="button" className="daily__throw" onClick={() => put({ started: true })}>Start the at-bat</button>
            <Skill today={today} />
            <p className="daily__note">
              Each pitch is graded on the call, against all the others you could have made. Hitters catch on, so going back to a pitch or a
              spot costs you. {practice ? 'Practice does not count.' : 'One at-bat a day, and everyone gets the same one.'}
            </p>
          </>
        )}

        {over && (
          <p className="daily__lead">
            {storyOf(spot, last, club, other)}{' '}
            {pct(day.chance) === pct(last.after.chance)
              ? `The ${club} still have ${aPct(day.chance)} chance of winning.`
              : `The ${club} went from ${aPct(day.chance)} chance of winning to ${pct(last.after.chance)}.`}
          </p>
        )}

        {started && pitches.length > 0 && (
          <ol className="daily__lines">
            {fold > 0 && (
              <li className="daily__fold"><button type="button" onClick={() => put({ unfold: true })}>Show the first {fold === 1 ? 'pitch' : `${fold} pitches`}</button></li>
            )}
            {pitches.slice(fold).map((p, i) => <Line key={fold + i} n={fold + i + 1} pitch={p} matchup={matchup} over={over} />)}
          </ol>
        )}

        {calling && (
          <div className="daily__now" ref={nowRef}>
            <p className="daily__ask" role="status">
              {flying ? (struck ? 'In play' : `${PITCH_NAMES[flying.code]} on the way`) : cell ? `${PITCH_NAMES[matchup.types[type]]} ${squareOf(cell)}` : 'Pick a pitch, then a square'}
            </p>
            <div className="daily__ctl" data-many={matchup.types.length > 4 ? '' : undefined}>
              <Pad matchup={matchup} cell={cell} disabled={Boolean(flying)} onPick={(next) => put({ pick: { type, cell: next } })} />
              <div className="daily__pitches" role="group" aria-label="The pitch">
                {matchup.types.map((code, t) => (
                  <button key={code} type="button" data-pitch={code} aria-pressed={t === type} disabled={Boolean(flying)} onClick={() => put({ pick: { ...pick, type: t } })}>
                    <i className="daily__dot" /><b>{PITCH_NAMES[code]}</b><small>{day.scout[t].mph} mph</small>
                  </button>
                ))}
              </div>
            </div>
            <button type="button" className="daily__throw" disabled={!cell || Boolean(flying)} onClick={throwIt}>Throw it</button>
          </div>
        )}

        {over && (practice ? (
          <>
            <Graded pitches={pitches} />
            <button type="button" className="daily__throw" onClick={practice.onNext}>Next at-bat</button>
            <p className="daily__next"><button type="button" className="daily__link" onClick={practice.onSame}>The same two men again</button></p>
          </>
        ) : <Result today={today} pitches={pitches} kept={kept} onOver={onOver} actions={actions} />)}
      </div>
    </div>
  );
}

/** What each of his pitches does to this hitter, thrown in the same place. */
function Scout({ scout }) {
  return (
    <table className="daily__scout">
      <caption>His pitches, aimed low in the zone</caption>
      <thead>
        <tr><th scope="col">Pitch</th><th scope="col">Missed swings</th><th scope="col">Ground outs</th></tr>
      </thead>
      <tbody>
        {scout.map((s) => (
          <tr key={s.code} data-pitch={s.code}>
            <th scope="row"><i className="daily__dot" />{PITCH_NAMES[s.code]}<small>{s.mph} mph</small></th>
            <td>{pct(s.misses)}</td>
            <td>{pct(s.ground)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** How good they are at what this game turns on: hitting a spot, and hitting a mistake. */
function Skill({ today: { skills, pitcher, batter } }) {
  const [arm, bat] = [skills.pitchers[pitcher.id], skills.batters[batter.id]];
  if (!arm || !bat) return null;
  return (
    <p className="daily__skill">
      Out of 100, {lastName(pitcher.name)} is {arm[0]} at hitting his spots. {lastName(batter.name)} is {bat[0]} for power if he leaves one over
      the middle.
    </p>
  );
}

/** The squares to aim at, as the catcher sees them: in is on the hitter's side. */
function Pad({ matchup, cell, disabled, onPick }) {
  const columns = ACROSS.map((_, i) => i);
  const [left, right] = matchup.bats === 'R' ? ['In', 'Away'] : ['Away', 'In'];
  if (matchup.bats === 'L') columns.reverse();
  return (
    <div className="daily__pad" role="group" aria-label="Where to aim">
      <span>{left}</span>
      <div>
        {UP.map((_, j) => UP.length - 1 - j).flatMap((j) => columns.map((i) => {
          const on = cell?.[0] === i && cell[1] === j;
          return (
            <button
              key={`${i}${j}`} type="button" data-strike={i % 4 && j % 4 ? '' : undefined} aria-pressed={on} disabled={disabled}
              aria-label={squareOf([i, j]).replace(/^./, (c) => c.toUpperCase())} onClick={() => onPick([i, j])}
            >
              {on && <svg viewBox="-10 -10 20 20" aria-hidden="true"><path d="M-8 0H8M0-8V8" /></svg>}
            </button>
          );
        }))}
        <i />
      </div>
      <span>{right}</span>
    </div>
  );
}

/** One pitch on the card: where it went, what was called, what it did, and its grade. */
function Line({ n, pitch, matchup, over }) {
  const mark = markOf(pitch.beats);
  const { best } = pitch;
  return (
    <li className="daily__line" data-pitch={pitch.code}>
      <b className="daily__n">{n}</b>
      <SmallZone matchup={matchup} at={pitch.at} aim={pitch.target} />
      <span>
        <b>{PITCH_NAMES[pitch.code]} {squareOf(pitch.cell)}</b>
        <small>
          {SAID[pitch.what] ?? pitch.ball.result} on {dashed(countOf(pitch.from))}{pitch.hung && ', left over the middle'}
          {over && mark !== 'Good' && `. Better: ${PITCH_NAMES[best.code].toLowerCase()} ${squareOf(best.cell)}`}
        </small>
      </span>
      <em data-mark={mark}>{mark}</em>
    </li>
  );
}

/** Where it was aimed (the cross) and where it went. */
function SmallZone({ matchup, at, aim }) {
  const [low, high] = matchup.batter.zone;
  const h = (high - low) * 60;
  const place = (p) => [
    Math.max(-56, Math.min(56, across(matchup, p.x) * 60)), Math.max(-h - 18, Math.min(18, -(offGround(matchup, p.z) - low) * 60)),
  ];
  const [x, y] = place(at);
  const [ax, ay] = place(aim);
  return (
    <svg viewBox={`-74 ${-h - 36} 148 ${h + 72}`} aria-hidden="true">
      <rect x="-42.5" y={-h} width="85" height={h} />
      <path d={`M${ax - 11} ${ay}h22M${ax} ${ay - 11}v22`} />
      <circle cx={x} cy={y} r="17" />
    </svg>
  );
}

/* --- how it went --------------------------------------------------------------- */

function Graded({ pitches }) {
  const last = pitches[pitches.length - 1];
  const average = averageOf(pitches);
  return (
    <>
      <div className="daily__graded">
        <strong>{letterOf(average)}</strong>
        <p>
          <b>Your calls</b>
          {pitches.length > 1 ? 'On average they beat' : 'It beat'} {average}% of the other pitches you could have thrown.
        </p>
      </div>
      <p className="daily__note">That last pitch ends in {article(titleOf(last))} {often(last.after.often)} of the time.</p>
    </>
  );
}

function Result({ today, pitches, kept, onOver, actions }) {
  const [sent, setSent] = useState(null);
  const left = useLeft(today.endsAt);
  const last = pitches[pitches.length - 1];
  const letter = letterOf(averageOf(pitches));
  const text = shareOf({ date: today.date, pitches, title: titleOf(last), letter, url: `${window.location.host}/daily/calling` });

  const share = async () => {
    try {
      if (navigator.share && window.matchMedia('(pointer: coarse)').matches) {
        await navigator.share({ text });
        return;
      }
      await navigator.clipboard.writeText(text);
      setSent('Copied');
    } catch (err) {
      if (err?.name !== 'AbortError') setSent('Could not copy it. Select the text above instead.');
    }
  };

  return (
    <>
      <Graded pitches={pitches} />
      <div className="daily__share">
        <pre>{text}</pre>
        <button type="button" className="daily__throw" onClick={share}>Share result</button>
        {sent && <p role="status">{sent}</p>}
      </div>
      <p className="daily__next">
        {kept.streak > 1 && `${kept.streak} days in a row. `}
        {left ? `Next at-bat in ${left}.` : <button type="button" className="daily__link" onClick={onOver}>The next at-bat is ready</button>}
      </p>
      <p className="daily__next">
        <button
          type="button" className="daily__link"
          onClick={() => { actions.setPitching({ pitcher: today.pitcher.id, batter: today.batter.id }); actions.navigate('whatifpitching'); }}
        >
          Pitch to {lastName(today.batter.name)} again in the Pitch Caller
        </button>
      </p>
      {import.meta.env.DEV && (
        <p className="daily__next"><button type="button" className="daily__link" onClick={() => actions.navigate('dailypractice')}>Practice</button></p>
      )}
    </>
  );
}

const article = (title) => (title === 'Hit by pitch' ? 'a hit batter' : title.startsWith('Strikeout') ? 'a strikeout' : `a ${title.toLowerCase()}`);
