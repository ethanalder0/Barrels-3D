import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAppState } from '../state/AppState.jsx';
import { IN_THE_LAB, loadBatting, loadPitchMan } from '../data/liveClient.js';
import { PITCH_NAMES, createMatchup } from '../data/pitchCalling.js';
import { HARD, SPEED, hitterOf, nextPitch } from '../data/batting.js';
import { parkFor } from '../replay/field/park.js';
import { useBoard } from '../components/Builder.jsx';
import { CagePicture, HowTo, Readout, useCage } from '../components/Cage.jsx';
import Men from '../components/Men.jsx';

/* ---------------------------------------------------------------------------
   Batting practice (/daily/batting): one pitcher, his own pitches, one after
   another, and you are the hitter. The hitting itself is components/Cage.jsx, which
   the real moments (MomentScreen.jsx) share, so what is tried here is what is
   played there.

   The daily leads here, to warm up before the one at-bat that counts.
--------------------------------------------------------------------------- */

const LOG = 8;

const clubOf = (p) => p.team ?? p.club;
const NONE = { swings: 0, touched: 0, fair: 0, hard: 0, hits: 0, homers: 0, mph: 0, feet: 0, log: [] };

/** The hardest hitter there is, and a middling pitcher on another club to start him off. */
function firstTwo({ pitchers, batters, skills }) {
  const by = (list, rated, how) => list.filter((p) => rated[p.id] && !p.minors).sort((a, b) => how(rated[a.id]) - how(rated[b.id]));
  const batter = by(batters, skills.batters, ([power, , overall]) => -power - overall)[0];
  const pitcher = by(pitchers, skills.pitchers, ([command, stuff]) => Math.abs(command - 60) + Math.abs(stuff - 40)).find((p) => clubOf(p) !== clubOf(batter));
  return { pitcher: pitcher.id, batter: batter.id };
}

export default function BattingPracticeScreen() {
  const { actions } = useAppState();
  const { data: board, failed, load } = useBoard(loadBatting);
  const [men, setMen] = useState(null);
  const [lost, setLost] = useState(null); // who could not be fetched

  const face = useCallback((two) => {
    setLost(null);
    Promise.all([loadPitchMan('pitcher', two.pitcher), loadPitchMan('batter', two.batter)]).then(([p, b]) => {
      const matchup = createMatchup(board.league, p, b);
      setMen({
        matchup, hitter: hitterOf(b, board.skills.batters[b.id]?.[1]), key: `${p.id}-${b.id}`,
        pitcher: board.pitchers.find((m) => m.id === two.pitcher), batter: board.batters.find((m) => m.id === two.batter),
      });
    }, () => setLost(two));
  }, [board]);
  useEffect(() => {
    if (board) face(firstTwo(board));
  }, [board, face]);

  return (
    <div className="bp">
      <header className="pcall__head">
        <h1>Batting practice</h1>
        <Men board={board} pitcher={men?.pitcher} batter={men?.batter} onPick={face} />
      </header>
      {(failed || lost) && (
        <div className="whatif__failed" role="alert">
          <p>The players could not be loaded.</p>
          <button type="button" className="btn btn--ghost" onClick={failed ? load : () => face(lost)}>Try again</button>
        </div>
      )}
      {men ? <Cage key={men.key} men={men} table={board.table} /> : <div className="bp__cage" aria-busy="true"><div className="bp__pic" /></div>}
      <p className="daily__next">
        <button type="button" className="daily__link" onClick={() => actions.navigate('daily')}>Today’s at-bat</button>{' '}
        {IN_THE_LAB && <button type="button" className="daily__link" onClick={() => actions.navigate('dailymoment')}>All the moments</button>}
      </p>
    </div>
  );
}

function Cage({ men, table }) {
  const { state: { settings } } = useAppState();
  const { matchup, pitcher, batter } = men;
  const [speed, setSpeed] = useState(SPEED);
  const [strikes, setStrikes] = useState(false); // only strikes
  const [middle, setMiddle] = useState(false); // only fastballs down the middle
  const [tally, setTally] = useState(NONE);

  const park = useMemo(() => parkFor(null, clubOf(pitcher)), [pitcher]);
  const names = useMemo(() => ({
    id: `bp-${men.key}`, homeTeam: clubOf(pitcher), awayTeam: clubOf(batter), pitcher: pitcher.name, batter: batter.name,
    pitcherId: pitcher.id, batterId: batter.id, pitcherNumber: pitcher.number ?? null, batterNumber: batter.number ?? null,
  }), [men.key, pitcher, batter]);
  const cage = useCage({
    men, names, park, night: settings.nightGames === 'night', table, speed, settings, draw: (count) => nextPitch(matchup, count, { strikes, middle }),
  });
  const { on, swing, shown, taken } = cage;

  useEffect(() => {
    if (!swing) return;
    const [touched, fair] = [swing.what !== 'miss', swing.what === 'fair'];
    setTally((t) => (t.last === swing ? t : {
      ...t, last: swing, swings: t.swings + 1, touched: t.touched + touched, fair: t.fair + fair, hard: t.hard + (fair && swing.mph > HARD),
    }));
  }, [swing]);
  // The line for it goes up with the result, so a ball in the air is not given away.
  useEffect(() => {
    if (!swing || !shown) return;
    setTally((t) => (t.log[0]?.n === swing.n ? t : {
      ...t, log: [swing, ...t.log].slice(0, LOG), hits: t.hits + (swing.bases > 0 ? 1 : 0), homers: t.homers + (swing.bases === 4 ? 1 : 0),
      mph: swing.what === 'fair' ? Math.max(t.mph, swing.mph) : t.mph, feet: Math.max(t.feet, swing.feet ?? 0),
    }));
  }, [swing, shown]);

  return (
    <div className="bp__cage">
      <CagePicture cage={cage}>
        <HowTo />
        <button type="button" className="daily__throw" onClick={cage.start}>{tally.swings ? 'Keep hitting' : 'Step in'}</button>
      </CagePicture>
      <div className="bp__side">
        <Readout swing={swing} shown={shown} taken={taken} on={on} />
        <div className="bp__set">
          <label>
            <span>Pitch speed <b>{speed}%</b> of real</span>
            <input type="range" min="40" max="100" step="5" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} />
          </label>
          <label className="bp__check">
            <input type="checkbox" checked={strikes || middle} disabled={middle} onChange={(e) => setStrikes(e.target.checked)} />
            <span>Strikes only</span>
          </label>
          <label className="bp__check">
            <input type="checkbox" checked={middle} onChange={(e) => setMiddle(e.target.checked)} />
            <span>Fastballs down the middle</span>
          </label>
          {on && <button type="button" className="daily__link" onClick={cage.stop}>Take a break</button>}
        </div>
        <Session tally={tally} onClear={() => setTally({ ...NONE, last: swing })} />
      </div>
    </div>
  );
}

const whole = (v) => Math.round(v);

/** Every swing since he stepped in. */
function Session({ tally: t, onClear }) {
  if (!t.log.length) return null;
  const of = (a, b) => (b ? `${whole((100 * a) / b)}%` : '–');
  const cells = [
    ['Swings', t.swings], ['Contact', of(t.touched, t.swings)], ['Hard hit', of(t.hard, t.fair)], ['Hits', t.hits], ['Homers', t.homers],
    ['Hardest', t.mph ? `${t.mph.toFixed(1)}` : '–'], ['Farthest', t.feet ? `${t.feet} ft` : '–'],
  ];
  return (
    <section className="bp__session" aria-label="This session">
      <dl>{cells.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      <table>
        <thead><tr><th scope="col">Pitch</th><th scope="col">Exit</th><th scope="col">Angle</th><th scope="col">Result</th></tr></thead>
        <tbody>
          {t.log.map((s) => (
            <tr key={s.n} data-hit={s.bases > 0 ? '' : undefined}>
              <td>{PITCH_NAMES[s.pitch.code]} {whole(s.pitch.mph)}</td>
              <td>{s.what === 'miss' ? '–' : whole(s.mph)}</td>
              <td>{s.what === 'miss' ? '–' : `${whole(s.angle)}°`}</td>
              <td>{s.result}{s.bases > 0 && s.feet ? `, ${s.feet} ft` : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" className="daily__link" onClick={onClear}>Start over</button>
    </section>
  );
}
