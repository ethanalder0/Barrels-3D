import { useEffect, useMemo, useRef, useState } from 'react';
import { useAppState } from '../state/AppState.jsx';
import { loadStarterOdds } from '../data/liveClient.js';
import { TIERS, hundredTries, inHundred, warText, whoLine } from '../data/starterOdds.js';
import report from '../data/starterOddsReport.json';
import { teamFor } from '../data/teamStyle.js';
import PlayerSearch from '../components/PlayerSearch.jsx';
import TeamLogo from '../components/TeamLogo.jsx';

/* ---------------------------------------------------------------------------
   What If. One question so far: would this reliever make a good starter?

   Pick a reliever, from the search or the list of the best chances, and 100
   baseballs show how 100 tries would go: great, good, decent, or short of it.
   Below are the most similar relievers who were really tried, and how rarely
   it works. The chances come from server/starter_odds.py.
--------------------------------------------------------------------------- */

const SHORT_LIST = 8; // rows before "See all"

export default function WhatIfScreen() {
  const { state, actions } = useAppState();
  const [odds, setOdds] = useState(null);
  const [failed, setFailed] = useState(false);
  const [all, setAll] = useState(false);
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
    // On a phone the list is below the answer, so go back up to it.
    const box = resultRef.current?.getBoundingClientRect();
    if (box && box.top < 0) resultRef.current.scrollIntoView({ block: 'start' });
  };

  return (
    <div className="whatif">
      <section className="hrfield whatif__top" aria-label="Would he make a good starter?">
        <div className="hrfield__head">
          <h1>Would he make a good starter?</h1>
          <p>Pick a reliever to see his chances if a club tried him as a starter{odds && ` in ${odds.season}`}.</p>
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

        <div className="whatif__result" ref={resultRef} aria-busy={!pitchers && !failed}>
          {picked && (
            <Answer pitcher={picked} odds={odds} onOpen={() => actions.openPlayer(picked.id)} />
          )}
          {!pitchers && !failed && <div className="skeleton whatif__wait" />}
          {failed && (
            <div className="whatif__failed" role="alert">
              <p>The chances could not be loaded.</p>
              <button type="button" className="btn btn--ghost" onClick={load}>Try again</button>
            </div>
          )}
        </div>

        <div className="hrfield__list whatif__list">
          {pitchers && (
            <>
              <div className="whatif__scroll" data-all={all || undefined}>
                <div className="hrlist__head" aria-hidden="true">
                  <span>Best chances</span>
                  <span>Decent</span>
                  <span>Good</span>
                  <span>Great</span>
                </div>
                <ol className="hrlist" aria-label="Relievers, best chances first">
                  {(all ? pitchers : pitchers.slice(0, SHORT_LIST)).map((p) => (
                    <Row key={p.id} pitcher={p} lit={p === picked} onPick={pick} />
                  ))}
                </ol>
              </div>
              <button type="button" className="board__more" aria-expanded={all} onClick={() => setAll(!all)}>
                {all ? `See the best ${SHORT_LIST}` : `See all ${pitchers.length}`}
              </button>
            </>
          )}
          {!pitchers && !failed && <div className="skeleton whatif__wait whatif__wait--list" />}
        </div>
      </section>

      <div className="whatif__more">
        {picked && <Similar tries={picked.similar} />}
        <section>
          <div className="sectionhead">
            <h2>Most can’t do it</h2>
          </div>
          <p>
            Since {report.since}, clubs have really tried {report.tries.n} relievers as starters, counting the ones who
            never got out of the minors. {report.tries.decent} of them had a decent season, {report.tries.good} a good
            one and {report.tries.great} a great one.
          </p>
          <p>
            The best guide is strikeouts. The same pitcher strikes out about {Math.round(report.kLost)} fewer of every 100
            batters when he starts.
          </p>
          <button type="button" className="board__more" onClick={() => actions.navigate('whatifabout')}>
            How this works
          </button>
        </section>
      </div>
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
        aria-label={`${pitcher.name}, ${TIERS.map((t) => `${t.label.toLowerCase()} ${inHundred(pitcher.chances[t.id])}%`).reverse().join(', ')}`}
        onClick={() => onPick(pitcher.id)}
      >
        {pitcher.team ? <TeamLogo abbr={pitcher.team} size={24} surface={lit ? 'dark' : undefined} /> : <span />}
        <span className="hrlist__name">{pitcher.name}</span>
        <b>{inHundred(pitcher.chances.decent)}%</b>
        <span>{inHundred(pitcher.chances.good)}%</span>
        <span>{inHundred(pitcher.chances.great)}%</span>
      </button>
    </li>
  );
}

function Answer({ pitcher, odds, onOpen }) {
  const { chances } = pitcher;
  const { typical } = odds;
  return (
    <>
      <div className="whatif__who">
        {pitcher.team && <TeamLogo abbr={pitcher.team} size={44} />}
        <div>
          <h2 aria-live="polite">
            <button type="button" title="Open his player card" onClick={onOpen}>{pitcher.name}</button>
          </h2>
          <p>{whoLine(pitcher, teamFor(pitcher.team)?.name, odds.season, odds.clubsKnown)}</p>
        </div>
      </div>
      <div className="whatif__answer">
        <Hundred chances={chances} />
        <div className="whatif__words">
          <p className="whatif__lead">
            Try it 100 times and he has at least a decent season in <strong>{inHundred(chances.decent)}</strong> of them.
          </p>
          <ul className="whatif__tiers">
            {TIERS.map((t) => (
              <li key={t.id}>
                <i data-tier={t.id} aria-hidden="true" />
                <span>
                  <b>{t.label}</b>
                  <small>{t.war}+ WAR, a top-{t.top} starter</small>
                </span>
                <strong>{inHundred(chances[t.id])}</strong>
              </li>
            ))}
          </ul>
          <p className="whatif__typical">
            The typical reliever: {inHundred(typical.decent)} decent, {inHundred(typical.good)} good,{' '}
            {inHundred(typical.great)} great.
          </p>
        </div>
      </div>
    </>
  );
}

/* A hundred baseballs, ten to a row. The numbers beside it say the same. */
function Hundred({ chances }) {
  return (
    <svg className="whatif__balls" viewBox="0 0 400 400" aria-hidden="true">
      {hundredTries(chances).map((tier, i) => (
        <g key={i} data-tier={tier} transform={`translate(${(i % 10) * 40 + 20} ${Math.floor(i / 10) * 40 + 20})`}>
          <circle r="16.5" />
          <path d="M-9.8-12.9Q-3 0-9.8 12.9M9.8-12.9Q3 0 9.8 12.9" />
        </g>
      ))}
    </svg>
  );
}

function Similar({ tries }) {
  return (
    <section>
      <div className="sectionhead">
        <h2>Most like him</h2>
        <span className="sectionhead__note">Relievers who really tried it</span>
      </div>
      <table>
        <thead>
          <tr>
            <th scope="col">Pitcher</th>
            <th scope="col">Year</th>
            <th scope="col">Starts</th>
            <th scope="col">WAR</th>
          </tr>
        </thead>
        <tbody>
          {tries.map((t) => (
            <tr key={`${t.id}-${t.season}`}>
              <td>{t.name}</td>
              <td>{t.season}</td>
              <td>{t.starts}</td>
              <td>{warText(t.war)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
