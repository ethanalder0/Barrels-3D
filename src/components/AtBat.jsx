import { useMemo, useState } from 'react';
import { useAppState } from '../state/AppState.jsx';
import { loadPitchMan } from '../data/liveClient.js';
import { createMatchup } from '../data/pitchCalling.js';
import { SPEED, hitterOf, nextPitch } from '../data/batting.js';
import { battingOf, dayOf, dieFor, inningOf, occasionOf, outcomeOf, pct, realOf, spotOf, verdictOf } from '../data/moment.js';
import { teamFor } from '../data/teamStyle.js';
import { parkFor } from '../replay/field/park.js';
import { CagePicture, HowTo, Readout, useCage } from './Cage.jsx';
import Bases from './Bases.jsx';

/* ---------------------------------------------------------------------------
   A real at-bat, and you have it instead of him: the daily (DailyScreen.jsx) and the
   page that goes through them all (MomentScreen.jsx). The swing is batting
   practice's (Cage.jsx), what it did to the game is in data/moment.js, and what
   really happened waits until yours is over.
--------------------------------------------------------------------------- */

/** The two men of a moment, as the hitting wants them. `board` is loadBatting()'s. */
export async function momentMen(board, moment) {
  const [p, b] = await Promise.all([loadPitchMan('pitcher', moment.pitcher.id), loadPitchMan('batter', moment.batter.id)]);
  return { id: moment.id, matchup: createMatchup(board.league, p, b), hitter: hitterOf(b, board.skills.batters[b.id]?.[1]) };
}

/** The nth pitch of a moment at that count, the same for everyone. */
export const pitchAt = (men, moment, count, n, go = 0) => nextPitch(men.matchup, count, { random: dieFor(moment, n, go) });

export function MomentHead({ moment, title }) {
  return (
    <header className="mo__head">
      <h1>{moment ? occasionOf(moment) : title}</h1>
      {moment && <p>{dayOf(moment)}, {moment.venue}</p>}
    </header>
  );
}

/**
 * The at-bat, and what came of it. `men` is momentMen()'s, `go` which lot of pitches.
 * `onOver(outcome)` hears once it has been seen to end. `children(outcome)` goes under
 * the result. Until he steps in, `first` starts off how to swing and `before` goes under
 * who is who.
 *
 * The daily keeps its place: `from`, `onThrow` and `onPitch` are useCage()'s, `had` is
 * { outcome, swing } for one that is over already, `swing` null if it was had elsewhere, and `mayStart()` can still say no.
 */
export function AtBat({ moment, go = 0, men, table, onOver, from, had, onThrow, onPitch, mayStart, first, before, children }) {
  const { state: { settings } } = useAppState();
  const { pitcher, batter } = moment;
  const [outcome, setOutcome] = useState(() => (had?.outcome ?? null));
  const [begun, setBegun] = useState(Boolean(had));

  const park = useMemo(() => parkFor(moment.venue, moment.home), [moment]);
  const names = useMemo(() => ({
    id: `moment-${moment.id}-${go}`, homeTeam: moment.home, awayTeam: moment.away, half: moment.bottom ? 'bottom' : 'top', pitcher: pitcher.name, batter: batter.name,
    pitcherId: pitcher.id, batterId: batter.id, pitcherNumber: pitcher.number, batterNumber: batter.number,
  }), [moment, go, pitcher, batter]);
  const cage = useCage({
    men, names, park, night: moment.night && settings.nightGames === 'night', table, speed: SPEED, settings,
    draw: (count, n) => pitchAt(men, moment, count, n, go),
    onEnd: (how) => {
      const what = outcomeOf(moment, how);
      setOutcome(what);
      onOver?.(what);
    },
    from, onThrow, onPitch,
  });
  const { on, taken, shown } = cage;
  const swing = cage.swing ?? (had && had.swing);
  const board = begun && (!had || swing) && <Readout swing={swing} shown={shown} taken={taken} on={on} />;

  const stepIn = () => {
    if (mayStart && !mayStart()) return;
    setBegun(true);
    cage.start();
  };

  return (
    <div className="bp__cage">
      <CagePicture cage={cage}>
        {!begun && (
          <>
            <HowTo first={first} />
            <button type="button" className="daily__throw" onClick={stepIn}>{from?.n ? 'Step back in' : 'Step in'}</button>
          </>
        )}
      </CagePicture>
      <div className="bp__side">
        {outcome ? <Result moment={moment} outcome={outcome}>{children(outcome)}</Result> : board}
        <Spot moment={moment} />
        {!begun && (
          <div className="mo__you">
            <p>
              You are <b>{batter.name}</b>, facing <b>{pitcher.name}</b>. The {teamFor(battingOf(moment))?.name} have a {pct(moment.chance)} chance of winning.
            </p>
            {before}
          </div>
        )}
        {outcome && board}
      </div>
    </div>
  );
}

/** The scoreboard as he comes up. */
function Spot({ moment }) {
  const line = (club, runs) => (
    <tr data-up={club === battingOf(moment) ? '' : undefined}>
      <th scope="row">{teamFor(club)?.name}</th>
      <td>{runs}</td>
    </tr>
  );
  const [away, home] = moment.bottom ? [moment.them, moment.us] : [moment.us, moment.them];
  return (
    <section className="mo__spot" aria-label="The situation">
      <table><tbody>{line(moment.away, away)}{line(moment.home, home)}</tbody></table>
      <div>
        <Bases bases={moment.bases} />
        <p><b>{inningOf(moment)}</b>{spotOf(moment)}</p>
      </div>
    </section>
  );
}

function Result({ moment, outcome, children }) {
  const rows = [['Before the at-bat', moment.chance], ['After yours', outcome.chance], ['After the real one', moment.real.chance]];
  return (
    <section className="mo__result" role="status">
      <h2 data-big={outcome.big ? '' : undefined}>{outcome.title}</h2>
      <p>{outcome.story}</p>
      <h3>{verdictOf(moment, outcome)}</h3>
      <p>{realOf(moment)}</p>
      <dl className="mo__bars" aria-label={`Chance the ${teamFor(battingOf(moment))?.name} win`}>
        {rows.map(([name, p], i) => (
          <div key={name} data-yours={i === 1 ? '' : undefined}>
            <dt>{name}</dt>
            <dd><i style={{ width: `${p * 100}%` }} /></dd>
            <dd>{pct(p)}</dd>
          </div>
        ))}
      </dl>
      <small>Chance the {teamFor(battingOf(moment))?.name} win</small>
      {children}
    </section>
  );
}
