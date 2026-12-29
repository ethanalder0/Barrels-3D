import { useEffect, useMemo, useRef, useState } from 'react';
import { useAppState } from '../state/AppState.jsx';
import { loadStarterOdds } from '../data/liveClient.js';
import { ROWS, TIERS, bandsOf, frameOf, hundredTries, inHundred, tierOf, whoLine } from '../data/starterOdds.js';
import report from '../data/starterOddsReport.json';
import { TAP } from '../data/seasonPlays.js';
import { teamFor } from '../data/teamStyle.js';
import PlayerSearch from '../components/PlayerSearch.jsx';
import TeamLogo from '../components/TeamLogo.jsx';
import TriesChart, { Ball } from '../components/TriesChart.jsx';

/* ---------------------------------------------------------------------------
   The Starter Converter: would this reliever make a good starter?

   On the left, every reliever a club has really tried as a starter, one ball
   each, in four rows by how his season went. On the right, in the same rows,
   how 100 tries would go for the reliever being asked about. Below, everyone
   who can be asked about, best chances first. The chances come from
   server/starter_odds.py.

   Everything here scrolls as one page: no half of it is pinned, and the list
   grows down the page instead of scrolling in a box.
--------------------------------------------------------------------------- */

const SHORT_LIST = 24; // names to begin with: even columns, three or two across
const MORE = 48; // and how many each "Show more" adds

export default function WhatIfScreen() {
  const { state, actions } = useAppState();
  const [odds, setOdds] = useState(null);
  const [failed, setFailed] = useState(false);
  const [shown, setShown] = useState(SHORT_LIST);
  const resultRef = useRef(null);

  const load = () => {
    setFailed(false);
    loadStarterOdds().then(setOdds, () => setFailed(true));
  };
  useEffect(load, []);

  const pitchers = odds?.pitchers;
  const searchable = useMemo(() => pitchers?.map((p) => ({ ...p, pos: 'P' })) ?? [], [pitchers]);
  const picked = pitchers && (pitchers.find((p) => p.id === state.whatIfPitcher) ?? pitchers[0]);

  const pick = (id) => {
    actions.setWhatIfPitcher(id);
    // Down the list the answer is off the top: go back up to it.
    const box = resultRef.current?.getBoundingClientRect();
    if (box && box.top < 0) resultRef.current.scrollIntoView({ block: 'start' });
  };

  return (
    <div className="whatif">
      <div className="whatif__head">
        <h1>Would he make a good starter?</h1>
        {pitchers && (
          <PlayerSearch
            variant="page"
            label="Search relievers"
            placeholder="Search relievers"
            players={searchable}
            none={`No reliever by that name. He needs ${report.minInnings} innings and almost no starts in ${odds.season - 1}.`}
            onPick={pick}
          />
        )}
        {!pitchers && !failed && <div className="skeleton whatif__waitbox" />}
      </div>

      <div ref={resultRef} className="whatif__result" aria-busy={!pitchers && !failed}>
        {picked && <Answer pitcher={picked} odds={odds} actions={actions} />}
        {!pitchers && !failed && <div className="skeleton whatif__wait" />}
        {failed && (
          <div className="whatif__failed" role="alert">
            <p>The chances could not be loaded.</p>
            <button type="button" className="btn btn--ghost" onClick={load}>Try again</button>
          </div>
        )}
      </div>

      {pitchers && (
        <section className="whatif__list">
          <div className="sectionhead">
            <h2>Best chances</h2>
            <span className="sectionhead__note">Seasons out of 100 at least this good</span>
          </div>
          <div className="whatif__heads" aria-hidden="true">
            {[0, 1, 2].map((column) => (
              <div key={column} className="hrlist__head">
                <span />
                <span>Decent</span>
                <span>Good</span>
                <span>Great</span>
              </div>
            ))}
          </div>
          <ol className="hrlist" aria-label="Relievers, best chances first">
            {pitchers.slice(0, shown).map((p) => (
              <Row key={p.id} pitcher={p} lit={p === picked} onPick={pick} />
            ))}
          </ol>
          <div className="whatif__steps">
            {shown < pitchers.length && (
              <button type="button" className="board__more" onClick={() => setShown(shown + MORE)}>
                Show {Math.min(MORE, pitchers.length - shown)} more of {pitchers.length}
              </button>
            )}
            {shown > SHORT_LIST && (
              <button type="button" className="board__more" onClick={() => setShown(SHORT_LIST)}>Show the best {SHORT_LIST}</button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

function Row({ pitcher, lit, onPick }) {
  return (
    <li>
      <button
        type="button"
        className="hrlist__row"
        aria-pressed={lit}
        data-lit={lit || undefined}
        aria-label={`${pitcher.name}, ${TIERS.map((t) => `${t.label.toLowerCase()} ${inHundred(pitcher.chances[t.id])} in 100`).reverse().join(', ')}`}
        onClick={() => onPick(pitcher.id)}
      >
        {pitcher.team ? <TeamLogo abbr={pitcher.team} size={24} surface={lit ? 'dark' : undefined} /> : <span />}
        <span className="hrlist__name">{pitcher.name}</span>
        <b>{inHundred(pitcher.chances.decent)}</b>
        <span>{inHundred(pitcher.chances.good)}</span>
        <span>{inHundred(pitcher.chances.great)}</span>
      </button>
    </li>
  );
}

/* His hundred tries and everyone's real ones, in the same four rows. */
function Answer({ pitcher, odds, actions }) {
  const { pitchers, tries = [], typical } = odds;
  const frame = useMemo(() => frameOf(tries, pitchers), [tries, pitchers]);
  const mine = hundredTries(pitcher.chances);
  const tall = Object.fromEntries(bandsOf(frame).map((b) => [b.id, { flexGrow: b.to - b.from }]));
  return (
    <>
      <section className="whatif__fig" aria-label={`${pitcher.name} as a starter`}>
        <div className="whatif__who">
          {pitcher.team && <TeamLogo abbr={pitcher.team} size={48} />}
          <div>
            <h2 aria-live="polite">
              <button type="button" title="Open his player card" onClick={() => actions.openPlayer(pitcher.id)}>{pitcher.name}</button>
            </h2>
            <p>{whoLine(pitcher, teamFor(pitcher.team)?.name, odds.season, odds.clubsKnown)}</p>
          </div>
          <p className="whatif__lead">
            <strong>{inHundred(pitcher.chances.decent)}</strong> of 100 tries would be decent or better.
          </p>
        </div>
        <ol className="whatif__own">
          {ROWS.map((r) => {
            const count = mine.filter((tier) => tier === r.id).length;
            return (
              <li key={r.id} data-tier={r.id} style={tall[r.id]}>
                <p><strong>{count || '<1'}</strong> {r.label.toLowerCase()}</p>
                <Pile count={count} tier={r.id} />
              </li>
            );
          })}
        </ol>

        <div className="whatif__past">
          <h2>What happened to relievers who tried it</h2>
          <p>
            Each ball is one reliever made into a starter, {tries.length} of them since {report.since}. The higher the ball,
            the better he was as a starter.
          </p>
        </div>
        <ol className="whatif__bands">
          {ROWS.map((r) => (
            <li key={r.id} data-tier={r.id} style={tall[r.id]}>
              <b>{r.label}</b>
              <span>{r.note}</span>
              <span>{tries.filter((t) => tierOf(t.war) === r.id).length} of {tries.length}</span>
            </li>
          ))}
        </ol>
        <TriesChart tries={tries} pitcher={pitcher} frame={frame} />
        <p className="whatif__axis"><span>Worse</span> <b>How good he was as a reliever</b> <span>Better</span></p>
      </section>
      <p className="whatif__note">
        The five named balls are the relievers most like {pitcher.name} who tried it. {TAP ? 'Tap' : 'Point at'} any other
        ball to see who it is. The typical reliever would be decent or better {inHundred(typical.decent)} times in 100.{' '}
        <button type="button" onClick={() => actions.navigate('whatifabout')}>How this works</button>
      </p>
    </>
  );
}

const ACROSS = 12;

function Pile({ count, tier }) {
  return (
    <svg viewBox={`0 0 ${ACROSS * 36} ${Math.max(1, Math.ceil(count / ACROSS)) * 36}`} aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <Ball key={i} x={(i % ACROSS) * 36 + 18} y={Math.floor(i / ACROSS) * 36 + 18} radius={15.5} tier={tier} />
      ))}
    </svg>
  );
}
