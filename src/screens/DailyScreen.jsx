import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAppState } from '../state/AppState.jsx';
import { IN_THE_LAB, loadToday } from '../data/liveClient.js';
import { lastName } from '../data/runPrevention.js';
import { counted, fresh, howOf, outcomeOn, pitched, readToday, recordOf, resumed, shareOf, stateOf, throwing, writeToday } from '../data/today.js';
import { AtBat, MomentHead, momentMen, pitchAt } from '../components/AtBat.jsx';
import { send } from '../data/send.js';
import { useLeft } from '../hooks/useLeft.js';

/* ---------------------------------------------------------------------------
   The daily (/daily): a real at-bat from a big game, the same one for everyone, and
   you have it instead. One try. What is kept of it, and why closing the page does not
   get a pitch back, is in data/today.js; which moment it is comes from the server.
--------------------------------------------------------------------------- */

export default function DailyScreen() {
  const [day, setDay] = useState(null); // loadToday()'s, with `men`
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    let here = true;
    setFailed(false);
    loadToday()
      .then(async (today) => ({ ...today, men: await momentMen(today, today.moment) }))
      .then((today) => here && setDay(today), () => here && setFailed(true));
    return () => { here = false; };
  }, []);
  useEffect(() => load(), [load]);

  return (
    <div className="bp mo">
      <MomentHead moment={day?.moment} title="Today’s at-bat" />
      {failed && (
        <div className="whatif__failed" role="alert">
          <p>Today’s at-bat could not be loaded.</p>
          <button type="button" className="btn btn--ghost" onClick={load}>Try again</button>
        </div>
      )}
      {day ? <Day key={day.date} day={day} onNext={load} /> : <div className="bp__cage" aria-busy={!failed}><div className="bp__pic" /></div>}
    </div>
  );
}

function Day({ day, onNext }) {
  const { actions } = useAppState();
  const { date, moment, men } = day;
  const read = useCallback(
    () => counted(resumed(readToday(date, moment.id), (count, n) => pitchAt(men, moment, count, n).strike), moment), [date, moment, men],
  );
  const [kept, setKept] = useState(read);
  const [round, setRound] = useState(0); // up when the at-bat has to be picked up again from what is kept

  // Written down as it happens, not after the page has been drawn again. The day counts
  // as soon as nothing can change how it ends.
  const put = useCallback((change, dropped) => setKept((now) => {
    const next = counted(change(now), moment);
    writeToday(next, undefined, dropped);
    return next;
  }), [moment]);
  useEffect(() => put((now) => now), [put]); // a pitch that was left, or a day that ended as the page was closed

  // Where the at-bat is picked up. Only a new round changes it: the at-bat itself knows from there.
  const start = useMemo(() => {
    const { today, days } = kept;
    return days[date] ? { had: { outcome: outcomeOn(moment, days[date]), swing: howOf(today) && today.swing } } : { from: { count: stateOf(today.whats).count, n: today.whats.length } };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [round]);

  /** Not if another tab has had some of it since. */
  const mayStart = () => {
    const now = read();
    if (now.today.thrown === kept.today.thrown && now.today.whats.length === kept.today.whats.length && !now.days[date]) return true;
    put(() => now);
    setRound((r) => r + 1);
    return false;
  };

  const warmUp = <button type="button" className="daily__link" onClick={() => actions.navigate('dailybatting')}>batting practice</button>;
  return (
    <AtBat
      key={round} moment={moment} men={men} table={day.table} from={start.from} had={start.had} mayStart={mayStart}
      onThrow={(n) => put((now) => throwing(now, n))} onPitch={(what, swing) => put((now) => pitched(now, what, swing))}
      first={`You get one at-bat today, as ${moment.batter.name}.`}
      before={start.from?.n
        ? <p>You are partway through it. Leaving lets the pitch go by.</p>
        : <p>Everyone gets this at-bat today. Try to do better than {lastName(moment.batter.name)} did. You can warm up in {warmUp} first.{' '}
          <button type="button" className="daily__link" onClick={() => actions.navigate('dailystats')}>Your stats</button></p>}
    >
      {() => (
        <Done
          day={day} days={kept.days} onNext={onNext} warmUp={warmUp}
          onAgain={() => {
            put(({ days: { [date]: _, ...days } }) => ({ today: fresh(date, moment.id), days }), date);
            setRound((r) => r + 1);
          }}
        />
      )}
    </AtBat>
  );
}

/** Under the result: his record, something to send, and when the next one is. */
function Done({ day, days, onNext, onAgain, warmUp }) {
  const { actions } = useAppState();
  const [sent, setSent] = useState(null);
  const left = useLeft(day.endsAt);
  const { moment, number, date } = day;
  const { played, came, beat, streak } = recordOf(days, date);
  const text = shareOf({ number, moment, line: days[date], url: `${window.location.host}/daily` });

  const share = async () => {
    const how = await send(text);
    setSent(how === 'copied' ? 'Copied' : how ? null : 'Could not copy it. Select the text above instead.');
  };

  return (
    <>
      <dl className="mo__record" aria-label="Your record">
        <div><dt>Days in a row</dt><dd>{streak}</dd></div>
        <div><dt>Came through</dt><dd>{came}<small> of {played}</small></dd></div>
        <div><dt>Beat history</dt><dd>{beat}<small> of {played}</small></dd></div>
      </dl>
      <p className="mo__all"><button type="button" className="daily__link" onClick={() => actions.navigate('dailystats')}>All your stats</button></p>
      <div className="daily__share">
        <pre>{text}</pre>
        <button type="button" className="daily__throw" onClick={share}>Share result</button>
        {sent && <p role="status">{sent}</p>}
      </div>
      <p className="daily__next">
        {left ? `Next at-bat in ${left}. Until then, there is ` : <button type="button" className="daily__link" onClick={onNext}>The next at-bat is ready</button>}
        {left && <>{warmUp}.</>}
      </p>
      {IN_THE_LAB && (
        <p className="daily__next">
          For testing:{' '}
          <button type="button" className="daily__link" onClick={onAgain}>Start today over</button>{' '}
          <button type="button" className="daily__link" onClick={() => actions.navigate('dailymoment')}>All the moments</button>
        </p>
      )}
    </>
  );
}
