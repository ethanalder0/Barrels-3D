import { Fragment, useState } from 'react';
import { DIVISIONS } from '../data/playerBoard.js';
import { teamFor } from '../data/teamStyle.js';
import TeamLogo from './TeamLogo.jsx';

/* ---------------------------------------------------------------------------
   The season under way (server/live_standings.py): every club's record, the
   record it is headed for, and its odds of the division, the playoffs, a bye
   and the title. Each club starts from its Opening Day projection and moves
   toward what it has done as the games add up; the rest of the schedule is
   played thousands of times, and the odds are the share of those seasons.

   Opening Day's projections stay one click away (onPreseason), so anyone can
   see how far off they were.
--------------------------------------------------------------------------- */

const LEAGUES = [
  { name: 'American League', divisions: DIVISIONS.slice(0, 3) },
  { name: 'National League', divisions: DIVISIONS.slice(3) },
];

const name = (abbr) => teamFor(abbr)?.fullName ?? abbr;
const signed = (v) => (v == null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(Math.round(v))}`);
const dayOf = (iso) =>
  iso ? new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: 'long', day: 'numeric' }) : '';

/** An odds figure. Certain only when the season is over; "<1%" and ">99%" otherwise. */
function odds(p, final) {
  if (p == null) return '—';
  if (final) return p >= 0.5 ? '✓' : '—';
  if (p <= 0) return '—';
  if (p < 0.005) return '<1%';
  if (p > 0.995) return '>99%';
  return `${Math.round(p * 100)}%`;
}

const pct = (c) => (c.w + c.l ? c.w / (c.w + c.l) : 0.5);
const gamesBack = (leader, c) => (leader.w - c.w + (c.l - leader.l)) / 2;
const showGB = (gb) => (gb <= 0 ? '—' : Number.isInteger(gb) ? String(gb) : `${Math.floor(gb)}½`.replace(/^0/, ''));

export default function LiveStandings({ live, onPreseason }) {
  const [open, setOpen] = useState(null);
  const { clubs, final, bracket } = live;
  const columns = [
    { key: 'division', label: 'Div', title: 'Chance of winning the division' },
    { key: 'playoffs', label: 'Playoffs', title: `Chance of making the ${live.playoffTeams}-club field` },
    { key: 'bye', label: 'Bye', title: 'Chance of a top-two seed, skipping the Wild Card Series', narrowHide: true },
    ...(bracket ? [{ key: 'ws', label: 'Title', title: 'Chance of winning the World Series' }] : []),
  ];

  return (
    <div className="players projections lstand">
      <div className="page-head">
        <div>
          <h1>Projections</h1>
          <p className="page-head__deck">
            {final
              ? `The ${live.season} regular season is over: the final standings, and who made the field.`
              : `The ${live.season} season, live: every club’s record, where it is headed and its odds` +
                `${live.throughDate ? `, through ${dayOf(live.throughDate)}` : ''}.`}
          </p>
        </div>
        <div className="page-head__aside players__aside">
          <span className="players__season">
            {live.gamesPlayed.toLocaleString()} games played · {live.gamesRemaining.toLocaleString()} to go
          </span>
          <button type="button" className="btn btn--ghost lstand__pre" onClick={() => onPreseason(null)}>
            {live.season} preseason projections <span aria-hidden="true">→</span>
          </button>
        </div>
      </div>

      {live.prior !== 'preseason' && (
        <p className="notice">
          Opening Day’s projections could not be read, so every club starts from an even record here and leans on its
          games alone.
        </p>
      )}

      {LEAGUES.map((league) => (
        <section key={league.name} className="lstand__league" aria-label={league.name}>
          <h2 className="psection__title">{league.name}</h2>
          <div className="lstand__grid">
            {league.divisions.map((division) => {
              const rows = division.teams
                .filter((t) => clubs[t])
                .sort((a, b) => pct(clubs[b]) - pct(clubs[a]) || clubs[b].w - clubs[a].w);
              const leader = rows[0] && clubs[rows[0]];
              return (
                <table key={division.name} className="pstand__table lstand__table">
                  <thead>
                    <tr>
                      <th scope="col" className="pstand__club">
                        {division.name}
                      </th>
                      <th scope="col">W</th>
                      <th scope="col">L</th>
                      <th scope="col" title="Games behind the division leader">
                        GB
                      </th>
                      <th scope="col" className="lstand__narrow" title="Run differential so far">
                        Diff
                      </th>
                      <th scope="col" title="Wins it is headed for, on average across the simulated seasons">
                        Proj
                      </th>
                      {columns.map((col) => (
                        <th
                          key={col.key}
                          scope="col"
                          title={col.title}
                          className={col.narrowHide ? 'lstand__narrow' : undefined}>
                          {col.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((abbr) => {
                      const c = clubs[abbr];
                      const isOpen = open === abbr;
                      return (
                        <Fragment key={abbr}>
                          <tr className={isOpen ? 'lstand__row lstand__row--open' : 'lstand__row'}>
                            <th scope="row" className="pstand__club">
                              <button
                                type="button"
                                className="pstand__name"
                                aria-expanded={isOpen}
                                onClick={() => setOpen(isOpen ? null : abbr)}>
                                <TeamLogo abbr={abbr} size={22} />
                                <span>{teamFor(abbr)?.name ?? abbr}</span>
                              </button>
                            </th>
                            <td className="pstand__w">{c.w}</td>
                            <td>{c.l}</td>
                            <td>{showGB(gamesBack(leader, c))}</td>
                            <td className="lstand__narrow" data-sign={c.runDiff >= 0 ? 'up' : 'down'}>
                              {signed(c.runDiff)}
                            </td>
                            <td title={final ? undefined : `Likely ${c.projected.low}–${c.projected.high} wins`}>
                              {Math.round(c.projected.w)}
                            </td>
                            {columns.map((col) => (
                              <td
                                key={col.key}
                                className={`lstand__odds${col.narrowHide ? ' lstand__narrow' : ''}`}
                                style={{ '--p': c.odds[col.key] ?? 0 }}>
                                {odds(c.odds[col.key], final)}
                              </td>
                            ))}
                          </tr>
                          {isOpen && (
                            <tr className="lstand__detail">
                              <td colSpan={6 + columns.length}>
                                <ClubDetail abbr={abbr} c={c} live={live} onPreseason={() => onPreseason(abbr)} />
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              );
            })}
          </div>
        </section>
      ))}

      <LiveFoot live={live} />
    </div>
  );
}

function ClubDetail({ abbr, c, live, onPreseason }) {
  const { strength, projected } = c;
  const moved = strength.now - strength.preseason;
  return (
    <div className="lstand__club">
      <p>
        <strong>{name(abbr)}</strong>: {c.w}–{c.l}, {signed(c.runDiff)} runs ({c.rs} scored, {c.ra} allowed), {c.remaining}{' '}
        games left.
      </p>
      {!live.final && (
        <p>
          Headed for {Math.round(projected.w)} wins, likely between {projected.low} and {projected.high}. Opening Day had
          them as a {strength.preseason.toFixed(0)}-win club; with what they have done since, they now play like a{' '}
          {strength.now.toFixed(0)}-win club ({signed(moved)}).
        </p>
      )}
      <button type="button" className="players__how" onClick={onPreseason}>
        How Opening Day projected them
      </button>
    </div>
  );
}

function LiveFoot({ live }) {
  const brier = live.fit?.brier;
  const k = live.model?.k;
  return (
    <p className="projections__foot">
      Each club starts from its Opening Day projection and moves toward what it has done as games are played
      {k ? `: after ${k} games, the two count the same` : ''}. Its record is read mostly through run differential,
      which says more about a club than its wins do. The rest of the schedule is then played{' '}
      {live.final ? 'out' : `${live.sims.toLocaleString()} times`}, each club’s strength drawn from what is known about
      it, the home side given its edge, and ties broken on head-to-head record; the odds are the share of those seasons
      a club got there in. Updated as games end.
      {brier &&
        ` Tested on ${live.fit.seasons[0]}–${live.fit.seasons[1]} (not 2020) on the first of each month, its playoff ` +
          `odds scored ${brier['live model'].playoffs.toFixed(3)} (Brier score; lower is better), against ` +
          `${brier['projection alone'].playoffs.toFixed(3)} for the projection alone and ` +
          `${brier['standings alone'].playoffs.toFixed(3)} for the standings alone.`}{' '}
      Pick a club for more.
    </p>
  );
}
