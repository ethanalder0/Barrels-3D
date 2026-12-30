import { useCallback, useEffect, useState } from 'react';
import { useAppState } from '../state/AppState.jsx';
import { loadDailyBoard, loadPitchMan } from '../data/liveClient.js';
import { averageOf, drawSpot, letterOf } from '../data/daily.js';
import { useBoard } from '../components/Builder.jsx';
import Men from '../components/Men.jsx';
import { AtBat } from './CallingDayScreen.jsx';

/* ---------------------------------------------------------------------------
   Practice for calling the pitches (/daily/practice): the same game, one at-bat after
   another, against anyone. Nothing is kept past the page, and the day's own at-bat
   and streak are not touched.

   Two men come up at random, or are chosen, and then stay until somebody asks for
   others. Nothing on the live site leads here: the daily's link to it is only on a
   development server.
--------------------------------------------------------------------------- */

const REGULARS = 150; // how many of the best of each come up at random
const NONE = { n: 0, grade: 0, well: 0, K: 0, BB: 0, out: 0, hit: 0, HR: 0 };
const KIND = { K: 'K', BB: 'BB', HBP: 'BB', GO: 'out', AO: 'out', '1B': 'hit', XB: 'hit', HR: 'HR' };
const any = (list) => list[Math.floor(Math.random() * list.length)];
const clubOf = (p) => p.team ?? p.club;

/** Two men on different clubs, out of the best there are. */
function anybody({ pitchers, batters, skills }) {
  const best = (list, rated) => list.filter((p) => rated[p.id] && !p.minors).sort((a, b) => rated[b.id][2] - rated[a.id][2]).slice(0, REGULARS);
  const pitcher = any(best(pitchers, skills.pitchers));
  return { pitcher: pitcher.id, batter: any(best(batters, skills.batters).filter((p) => clubOf(p) !== clubOf(pitcher))).id };
}

export default function DailyPracticeScreen() {
  const { actions } = useAppState();
  const { data: board, failed, load } = useBoard(loadDailyBoard);
  const [today, setToday] = useState(null); // as loadCallingDay()'s, with `men`; `begun` skips the introductions
  const [lost, setLost] = useState(null); // who could not be fetched
  const [tally, setTally] = useState(NONE);

  const face = useCallback(({ pitcher, batter }, begun = false) => {
    setLost(null);
    Promise.all([loadPitchMan('pitcher', pitcher), loadPitchMan('batter', batter)]).then(([p, b]) => {
      const { league, tables, skills } = board;
      const atBat = drawSpot(Math.random);
      setToday({
        league, tables, skills, begun, atBat, date: `practice-${atBat.luck}`, men: { pitcher: p, batter: b },
        pitcher: board.pitchers.find((m) => m.id === pitcher), batter: board.batters.find((m) => m.id === batter),
      });
    }, () => setLost({ pitcher, batter }));
  }, [board]);
  useEffect(() => {
    if (board) face(anybody(board));
  }, [board, face]);

  const count = (pitches, day) => {
    const { how, chance } = pitches[pitches.length - 1].after;
    setTally((t) => ({
      ...t, n: t.n + 1, grade: t.grade + averageOf(pitches), well: t.well + (chance >= day.chance ? 1 : 0), [KIND[how]]: t[KIND[how]] + 1,
    }));
  };

  const same = today && { pitcher: today.pitcher.id, batter: today.batter.id };
  return (
    <div className="dprac">
      <header className="pcall__head">
        <Tally tally={tally} onClear={() => setTally(NONE)} />
        <Men board={board} pitcher={today?.pitcher} batter={today?.batter} onPick={(men) => face(men)} />
      </header>
      {(failed || lost) && (
        <div className="whatif__failed" role="alert">
          <p>The players could not be loaded.</p>
          <button type="button" className="btn btn--ghost" onClick={failed ? load : () => face(lost)}>Try again</button>
        </div>
      )}
      {today && (
        <AtBat
          today={today}
          practice={{ begun: today.begun, onDone: count, onNext: () => face(anybody(board)), onSame: () => face(same, true) }}
        />
      )}
      <p className="daily__next">
        <button type="button" className="daily__link" onClick={() => actions.navigate('dailycalling')}>Today’s at-bat</button>
      </p>
    </div>
  );
}

/** How the practice has gone so far. */
function Tally({ tally: t, onClear }) {
  if (!t.n) return <p className="dprac__tally">Play as many as you like. Nothing here counts.</p>;
  const cells = [
    ['At-bats', t.n], ['Calls', `${letterOf(Math.round(t.grade / t.n))}, ${Math.round(t.grade / t.n)}`], ['Went well', `${Math.round((100 * t.well) / t.n)}%`],
    ['Strikeouts', t.K], ['Outs in play', t.out], ['Walks', t.BB], ['Hits', t.hit], ['Homers', t.HR],
  ];
  return (
    <div className="dprac__tally">
      <dl>{cells.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      <button type="button" className="daily__link" onClick={onClear}>Start over</button>
    </div>
  );
}
