import { useEffect, useMemo, useState } from 'react';
import { useAppState } from '../state/AppState.jsx';
import { loadPastDays } from '../data/liveClient.js';
import { USUAL_WOBA, beatIt, codeOf, daysFrom, rate, signed, statsOf, streaks } from '../data/dailyStats.js';
import { occasionOf } from '../data/moment.js';
import { joined, readDays, writeDays } from '../data/today.js';
import { lastName } from '../data/runPrevention.js';
import { send } from '../data/send.js';
import RaceChart from '../components/RaceChart.jsx';

/* ---------------------------------------------------------------------------
   Your line in the daily (/daily/stats), out of the days this browser has kept, and the
   code that takes them to another one. What it adds up to is in data/dailyStats.js.
   Who each day was comes from the server; the page does without if it cannot.
--------------------------------------------------------------------------- */

const LOG = 15;
const FEW = 30; // at-bats, under which the rates have not settled
const RESULT = { K: 'Strikeout', BB: 'Walk', '1B': 'Single', '2B': 'Double', HR: 'Home run', GO: 'Groundout', DP: 'Double play', FO: 'Out in the air', SF: 'Sacrifice fly' };
const HITS = ['1B', '2B', 'HR'];

const dayName = (date, year = false) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC', ...(year && { year: 'numeric' }) });
const today = () => new Date(Date.now() - 4 * 36e5).toISOString().slice(0, 10); // the site's day, as server/daily.py has it
const points = (v) => `${signed(v * 100, 0)}%`;
const percent = (v) => (v == null ? '–' : `${Math.round(v * 100)}%`);

export default function DailyStatsScreen() {
  const { actions } = useAppState();
  const [days, setDays] = useState(() => readDays());
  const [who, setWho] = useState({});
  useEffect(() => {
    let here = true;
    loadPastDays().then((past) => here && setWho(past), () => {});
    return () => { here = false; };
  }, []);

  const stats = useMemo(() => statsOf(days), [days]);
  const add = (more) => {
    // Read again first: the daily may have been played in another tab since.
    const { days: next, added } = joined(readDays(), more);
    if (added && !writeDays(next)) return null;
    setDays(next);
    return added;
  };
  const play = <button type="button" className="daily__link" onClick={() => actions.navigate('daily')}>Today’s at-bat</button>;

  return (
    <div className="mine">
      <header className="mine__head">
        <h1>Your daily stats</h1>
        <p>{play}</p>
      </header>
      {stats.pa === 0 ? (
        <p className="mine__none">Nothing yet. Your line starts with your first at-bat, and there is a new one every day.</p>
      ) : (
        <>
          <Race stats={stats} />
          <Line stats={stats} days={days} who={who} />
          <Log list={stats.list} who={who} />
        </>
      )}
      <Move days={days} onAdd={add} />
    </div>
  );
}

function Race({ stats: { pa, added, theirs, race } }) {
  return (
    <section className="mine__race" aria-label="Wins added">
      <h2><strong data-up={added > 0 ? '' : undefined}>{signed(added)}</strong> wins added</h2>
      <p>
        The real {pa === 1 ? 'hitter' : 'hitters'} came to {signed(theirs)} in the same {pa === 1 ? 'at-bat' : `${pa} at-bats`}. Every at-bat adds or takes away what it did to the club’s
        chance of winning, so going from 40% to 100% is +0.60.
      </p>
      {pa > 1 && <RaceChart race={race} dayName={dayName} />}
    </section>
  );
}

/** The scoreboard: his line, the way the back of a card has it. */
function Line({ stats: s, days, who }) {
  const { now, best } = streaks(days, today());
  const as = (d) => (who[d.date] ? `as ${who[d.date].batter}` : dayName(d.date));
  const small = [
    ['Plate appearances', s.pa], ['At-bats', s.ab], ['Hits', s.hits], ['Doubles', s.doubles], ['Home runs', s.hr], ['Runs batted in', s.rbi], ['Walks', s.bb], ['Strikeouts', s.k],
    ['Walk-offs', s.walkOffs], ['Swings that missed', percent(s.missed)], ['Hit 95 mph or harder', percent(s.hardHit)],
    ['Came through', `${s.came} of ${s.pa}`], ['Beat history', `${s.beat} of ${s.pa}`], ['Days in a row', now], ['Most in a row', best],
  ];
  return (
    <section className="mine__line" aria-label="Your line">
      <dl className="mine__rates">
        <div><dt>wOBA</dt><dd>{rate(s.woba)}</dd></div>
        <div><dt>Average</dt><dd>{rate(s.avg)}</dd></div>
        <div><dt>On-base</dt><dd>{rate(s.obp)}</dd></div>
        <div><dt>Slugging</dt><dd>{rate(s.slg)}</dd></div>
      </dl>
      <p>
        A major leaguer’s wOBA is usually about {rate(USUAL_WOBA)}.{s.pa < FEW && ` Yours will jump around until you have ${FEW} at-bats or so.`}
      </p>
      {s.hardest && (
        <dl className="mine__best">
          <div><dt>Hardest hit</dt><dd>{s.hardest.mph.toFixed(1)} mph<small>{as(s.hardest)}</small></dd></div>
          {s.longest && <div><dt>Longest homer</dt><dd>{s.longest.feet} ft<small>{as(s.longest)}</small></dd></div>}
        </dl>
      )}
      <dl className="mine__rest">{small.map(([name, v]) => <div key={name}><dt>{name}</dt><dd>{v}</dd></div>)}</dl>
    </section>
  );
}

function Log({ list, who }) {
  const [all, setAll] = useState(false);
  const rows = [...list].reverse();
  return (
    <section className="mine__log" aria-label="Every at-bat">
      <h2>Every at-bat</h2>
      <table>
        <thead>
          <tr><th scope="col">Day</th><th scope="col">You were</th><th scope="col">Result</th><th scope="col">Yours</th><th scope="col">Real</th></tr>
        </thead>
        <tbody>
          {(all ? rows : rows.slice(0, LOG)).map((d) => {
            const game = who[d.date];
            return (
              <tr key={d.date}>
                <td>{dayName(d.date)}</td>
                <td>{game ? <>{game.batter}<small>{occasionOf(game)}, against {lastName(game.pitcher)}</small></> : '–'}</td>
                <td data-hit={HITS.includes(d.end) ? '' : undefined}>{RESULT[d.end]}{d.mph != null && <small>{Math.round(d.mph)} mph</small>}</td>
                <td data-best={beatIt(d) > 0 ? '' : undefined}>{points(d.after - d.before)}</td>
                <td>{points(d.real - d.before)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mine__key">The last two are what your at-bat and the real one did to the club’s chance of winning.</p>
      {!all && rows.length > LOG && <button type="button" className="daily__link" onClick={() => setAll(true)}>Show all {rows.length}</button>}
    </section>
  );
}

/** The backup code: out of this browser, and into it. */
function Move({ days, onAdd }) {
  const many = Object.keys(days).length;
  const code = useMemo(() => (many ? codeOf(days) : ''), [days, many]);
  const [sent, setSent] = useState(null);
  const [shown, setShown] = useState(false); // the code itself, when it could not be copied
  const [text, setText] = useState('');
  const [said, setSaid] = useState(null); // { ok, words } about the one that was pasted

  const give = async () => {
    const how = await send(code);
    setShown(!how);
    setSent(how === 'copied' ? 'Copied. Paste it here on your other device, or somewhere safe.' : how ? null : 'Could not copy it. Select it below instead.');
  };
  const take = (e) => {
    e.preventDefault();
    try {
      const there = daysFrom(text);
      const added = onAdd(there);
      const all = Object.keys(there).length;
      if (added === null) throw new Error('This browser would not save them. It may be in private mode or out of room.');
      setSaid({ ok: true, words: added ? `Added ${added} ${added === 1 ? 'day' : 'days'}.${added < all ? ` The other ${all - added} were here already.` : ''}` : 'Every day in that code was here already.' });
      setText('');
      setSent(null);
    } catch (err) {
      setSaid({ ok: false, words: err.message });
    }
  };

  return (
    <section className="mine__move" aria-label="Move your stats">
      <h2>Move your stats</h2>
      <p>
        There are no accounts, so your stats are only in this browser, and clearing its data erases them. A backup code has everything in it. Paste it
        on another device to carry on there, or keep it somewhere safe.
      </p>
      {many > 0 && (
        <div className="mine__out">
          <button type="button" className="daily__throw" onClick={give}>Copy backup code</button>
          {sent && <p role="status">{sent}</p>}
          {shown && <textarea readOnly rows="4" aria-label="Your backup code" value={code} onFocus={(e) => e.target.select()} />}
        </div>
      )}
      <form className="mine__in" onSubmit={take}>
        <label htmlFor="mine-code">Have a code from another device?</label>
        <textarea
          id="mine-code" rows="3" value={text} placeholder="Paste it here" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck="false"
          onChange={(e) => { setText(e.target.value); setSaid(null); }}
        />
        <button type="submit" className="btn btn--ghost" disabled={!text.trim()}>Add these stats</button>
        {said && <p role={said.ok ? 'status' : 'alert'} data-bad={said.ok ? undefined : ''}>{said.words}</p>}
      </form>
    </section>
  );
}
