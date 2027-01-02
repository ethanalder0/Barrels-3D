import { useState } from 'react';
import { useAppState } from '../state/AppState.jsx';
import { clubLabel } from '../data/playerSearch.js';
import PlayerHeadshot from './PlayerHeadshot.jsx';
import TeamLogo from './TeamLogo.jsx';

/* ---------------------------------------------------------------------------
   Projected bouncebacks (server/bouncebacks.py): players whose projection is
   clearly better than last season, hitters on wRC+ and pitchers on FIP-, each
   with the seasons before and the reasons the projection disagrees with last
   season. A tab of the Projections page, all winter.
--------------------------------------------------------------------------- */

const GROUPS = [
  ['hitters', 'Hitters'],
  ['starters', 'Starters'],
  ['relievers', 'Relievers'],
];

const WHY = {
  hurt: ['Injured', 'An injured-list stint last season'],
  track: ['Track record', 'At least this good in one of the two seasons before'],
  unlucky: ['Unlucky', 'His expected wOBA, from the quality of his contact, beat his actual wOBA by .020 or more'],
  stuff: ['Stuff', 'His pitches rated well above average on Stuff, even as the results were not'],
};

// How the same rules did on past seasons (server/bouncebacks.py).
const RECORD = {
  hitters: 'In past seasons, two in three hitters picked this way improved; on average from 88 to 101 wRC+, short of the 110 projected.',
  starters: 'In past seasons, nearly nine in ten starters picked this way improved; on average from 111 to 96 FIP-.',
  relievers: 'In past seasons, about four in five relievers picked this way improved; on average from 119 to 95 FIP-.',
};

const RULE = {
  hitters: 'Hitters with 250+ PA last season, projected for at least a league-average wRC+ (100) and 15 or more above last season.',
  starters: 'Starters with 60+ innings last season, projected for at least a league-average FIP- (100) and 12 or more better than last season.',
  relievers: 'Relievers with 30+ innings last season, projected for at least a league-average FIP- (100) and 15 or more better than last season.',
};

export default function Bouncebacks({ data }) {
  const { actions } = useAppState();
  const [group, setGroup] = useState('hitters');
  const rows = data?.[group] ?? [];
  const hitting = group === 'hitters';
  const stat = hitting ? 'wRC+' : 'FIP-';
  const amount = (b) => (hitting ? `${b.pa} PA` : `${b.ip} IP`);

  return (
    <>
      <div className="projections__filters">
        <div className="segmented" role="group" aria-label="Hitters, starters or relievers">
          {GROUPS.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={group === id} onClick={() => setGroup(id)}>
              {label}
            </button>
          ))}
        </div>
        <span className="projections__count">
          {rows.length} {group}
        </span>
      </div>

      {rows.length === 0 ? (
        <p className="atbats__empty">No {group} make the list this winter.</p>
      ) : (
        <div className="ptable-wrap">
          <table className="ptable projections__table bounce__table" data-narrow="true">
            <thead>
              <tr>
                <th scope="col" className="ptable__th projections__rank">
                  <span className="projections__thlabel">#</span>
                </th>
                <th scope="col" className="ptable__th ptable__th--who">
                  <span className="projections__thlabel bounce__thwho">Player</span>
                </th>
                <th scope="col" className="ptable__th">
                  <span className="projections__thlabel" title={`His ${stat} last season`}>
                    {data.season} {stat}
                  </span>
                </th>
                <th scope="col" className="ptable__th">
                  <span className="projections__thlabel" title={`His projected ${stat}`}>
                    {data.target} projected
                  </span>
                </th>
                <th scope="col" className="ptable__th">
                  <span className="projections__thlabel" title={hitting ? 'Projected wRC+ above last season' : 'Projected FIP- below last season'}>
                    Better by
                  </span>
                </th>
                <th scope="col" className="ptable__th">
                  <span className="projections__thlabel" title={`His ${stat} in the two seasons before`}>
                    Before
                  </span>
                </th>
                <th scope="col" className="ptable__th">
                  <span className="projections__thlabel" title="What points to a better season">
                    Why
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id} className="ptable__row" onClick={() => actions.openPlayer(r.id, hitting ? 'hitting' : 'pitching')}>
                  <td className="projections__rank">{i + 1}</td>
                  <td className="ptable__who">
                    <PlayerHeadshot playerId={r.id} name={r.name} teamAbbr={r.team} size={36} variant="spot" />
                    <span className="ptable__id">
                      <button type="button" className="ptable__name">
                        {r.name}
                      </button>
                      <span className="ptable__meta">
                        {r.team && <TeamLogo abbr={r.team} size={14} />}
                        {[clubLabel(r), hitting ? r.pos : null, r.age && `age ${r.age}`]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                      <span className="ptable__keyline">
                        {data.season}: {r.last.value} in {amount(r.last)}
                        {r.why.length > 0 && ` · ${r.why.map((w) => WHY[w]?.[0] ?? w).join(', ')}`}
                      </span>
                    </span>
                  </td>
                  <td className="ptable__score bounce__last">
                    {r.last.value}
                    <small>{amount(r.last)}</small>
                  </td>
                  <td className="ptable__ovr">{r.projected}</td>
                  <td className="ptable__score bounce__change">{r.change}</td>
                  <td className="ptable__score bounce__before">
                    {r.before.length
                      ? r.before.map((b) => (
                          <span key={b.season} title={`${b.season}: ${b.value} ${stat} in ${amount(b)}`}>
                            <b>{b.value}</b> ’{String(b.season).slice(2)}
                          </span>
                        ))
                      : '—'}
                  </td>
                  <td className="ptable__score bounce__why">
                    {r.why.length
                      ? r.why.map((w) => (
                          <span key={w} className="bounce__chip" title={WHY[w]?.[1]}>
                            {WHY[w]?.[0] ?? w}
                          </span>
                        ))
                      : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="projections__foot">
        {RULE[group]} {RECORD[group]} A projection reads three seasons, the quality of his{' '}
        {hitting ? 'contact' : 'pitches'} and his age, so when last season was the odd one out it says so; it is
        still his likeliest season, not a promise.
      </p>
    </>
  );
}
