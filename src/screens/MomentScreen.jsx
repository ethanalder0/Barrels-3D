import { useCallback, useEffect, useState } from 'react';
import { useAppState } from '../state/AppState.jsx';
import { loadMoments } from '../data/liveClient.js';
import { beatOf, readMoments, writeMoments } from '../data/moment.js';
import { AtBat, MomentHead, momentMen } from '../components/AtBat.jsx';
import { useBoard } from '../components/Builder.jsx';

/* ---------------------------------------------------------------------------
   All the real moments (/daily/moment), biggest first and as often as you like, for
   trying them out. The daily (DailyScreen.jsx) hands out one a day. This one only
   works where the server gives away the lot: a development server, not the live site.
--------------------------------------------------------------------------- */

export default function MomentScreen() {
  const { actions } = useAppState();
  const { data: board, failed, load } = useBoard(loadMoments);
  const [kept, setKept] = useState(readMoments);
  const [go, setGo] = useState(0); // times he has had this one again
  const [men, setMen] = useState(null);
  const [lost, setLost] = useState(false);

  useEffect(() => writeMoments(kept), [kept]);
  const moment = board?.moments[kept.at % board.moments.length];

  const face = useCallback(() => {
    if (!moment) return undefined;
    let here = true;
    setLost(false);
    momentMen(board, moment).then((two) => here && setMen(two), () => here && setLost(true));
    return () => { here = false; };
  }, [board, moment]);
  useEffect(() => face(), [face]);

  const over = useCallback((outcome) => setKept((k) => (k.done[moment.id] === undefined ? { ...k, done: { ...k.done, [moment.id]: beatOf(moment, outcome) } } : k)), [moment]);
  const next = () => {
    setGo(0);
    setKept((k) => ({ ...k, at: (k.at + 1) % board.moments.length }));
    window.scrollTo(0, 0);
  };

  const had = Object.values(kept.done);
  const ready = men && men.id === moment?.id;
  return (
    <div className="bp mo">
      <MomentHead moment={moment} title="All the moments" />
      {(failed || lost) && (
        <div className="whatif__failed" role="alert">
          <p>The at-bat could not be loaded.</p>
          <button type="button" className="btn btn--ghost" onClick={failed ? load : face}>Try again</button>
        </div>
      )}
      {ready
        ? (
          <AtBat key={`${moment.id}-${go}`} moment={moment} go={go} men={men} table={board.table} onOver={over}>
            {() => (
              <>
                <button type="button" className="daily__throw" onClick={next}>Next moment</button>
                <button type="button" className="daily__link" onClick={() => setGo(go + 1)}>Take this at-bat again</button>
              </>
            )}
          </AtBat>
        )
        : <div className="bp__cage" aria-busy="true"><div className="bp__pic" /></div>}
      <p className="daily__next">
        {had.length > 0 && `You have beaten history in ${had.filter((v) => v > 0).length} of ${had.length}. `}
        <button type="button" className="daily__link" onClick={() => actions.navigate('dailybatting')}>Batting practice</button>{' '}
        <button type="button" className="daily__link" onClick={() => actions.navigate('daily')}>Today’s at-bat</button>
      </p>
    </div>
  );
}
