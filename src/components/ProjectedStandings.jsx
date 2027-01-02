import { useAppState } from '../state/AppState.jsx';
import { DIVISIONS } from '../data/playerBoard.js';
import { teamFor } from '../data/teamStyle.js';
import TeamLogo from './TeamLogo.jsx';

/* ---------------------------------------------------------------------------
   Next season's standings, from every club's 40-man roster today
   (server/team_projection.py), and for one club, every number behind its
   record: each part in runs, how far it is from the league, its weight, and
   the players and playing time it comes from.

   With `frozenOn`, the standings as projected on that Opening Day
   (server/preseason.py), with each club's record since and the pace it is on.
--------------------------------------------------------------------------- */

const PARTS = [
  { key: 'offense', label: 'Offense', note: 'projected wRC+ over expected plate appearances' },
  { key: 'fielding', label: 'Fielding & running', note: 'Defense + Legs from his ratings, over his plate appearances' },
  { key: 'starters', label: 'Starters', note: 'projected FIP- over expected innings' },
  { key: 'relievers', label: 'Relievers', note: 'projected FIP- over expected innings' },
  { key: 'replPA', label: 'Unfilled plate appearances', note: 'left to rookies, call-ups and claims', unit: 'pa' },
  { key: 'replIP', label: 'Unfilled innings', note: 'left to rookies, call-ups and claims', unit: 'ip' },
];

const signed = (v, places = 0) => {
  if (v == null) return '—';
  const n = Number(v.toFixed(places));
  return `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(places)}`;
};
const name = (abbr) => teamFor(abbr)?.fullName ?? abbr;
const dayOf = (iso) =>
  iso ? new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: 'long', day: 'numeric' }) : '';

export default function ProjectedStandings({ standings, club, onClub, frozenOn = null }) {
  if (!standings) {
    return <p className="atbats__empty">Standings are unavailable right now.</p>;
  }
  if (club && standings.clubs[club]) {
    return <ClubBreakdown standings={standings} abbr={club} frozenOn={frozenOn} onBack={() => onClub(null)} />;
  }
  const { clubs } = standings;
  const since = frozenOn && Object.values(clubs).some((c) => c.actual);
  return (
    <>
      <div className={since ? 'pstand pstand--since' : 'pstand'}>
        {DIVISIONS.map((division) => {
          const rows = division.teams
            .filter((t) => clubs[t])
            .sort((a, b) => clubs[b].winsExact - clubs[a].winsExact);
          const leader = rows[0] && clubs[rows[0]];
          return (
            <section key={division.name} className="pstand__division" aria-label={division.name}>
              <table className="pstand__table">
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
                    <th scope="col" title="Projected run differential">
                      Diff
                    </th>
                    {since && (
                      <>
                        <th scope="col" className="pstand__since" title="Its record so far">
                          Now
                        </th>
                        <th scope="col" title="Wins that record would finish with over 162 games, against the projection">
                          Pace
                        </th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((abbr) => {
                    const c = clubs[abbr];
                    const gb = leader.w - c.w;
                    return (
                      <tr key={abbr}>
                        <th scope="row" className="pstand__club">
                          <button type="button" className="pstand__name" onClick={() => onClub(abbr)}>
                            <TeamLogo abbr={abbr} size={22} />
                            <span>{name(abbr)}</span>
                          </button>
                        </th>
                        <td className="pstand__w">{c.w}</td>
                        <td>{c.l}</td>
                        <td>{gb ? gb : '—'}</td>
                        <td data-sign={c.runDiff >= 0 ? 'up' : 'down'}>{signed(c.runDiff)}</td>
                        {since && (
                          <>
                            <td className="pstand__since">{c.actual ? `${c.actual.w}–${c.actual.l}` : '—'}</td>
                            <td
                              data-sign={c.actual?.paceVsProjection >= 0 ? 'up' : 'down'}
                              title={c.actual ? `${signed(c.actual.paceVsProjection, 1)} against the projection` : ''}>
                              {c.actual?.pace != null ? Math.round(c.actual.pace) : '—'}
                            </td>
                          </>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          );
        })}
      </div>
      <StandingsFoot standings={standings} frozenOn={frozenOn} />
    </>
  );
}

function StandingsFoot({ standings, frozenOn }) {
  const fit = standings.fit;
  return (
    <p className="projections__foot">
      {frozenOn
        ? `Every club’s ${standings.target} as projected on Opening Day, ${dayOf(frozenOn)}, from its 40-man roster ` +
          'that day: each player’s projection, over the playing time he can expect, added up in runs. These no longer ' +
          'change. Now is its record so far, and Pace the wins that record would finish with over a full season.'
        : `Every club’s ${standings.target} from its 40-man roster today: each player’s projection, over the playing ` +
          'time he can expect, added up in runs. The thirty records add up to as many wins as losses. Rosters are read ' +
          'again every hour, so signings and trades move these as they happen.'}
      {fit &&
        ` Tested on ${fit.seasons[0]}–${fit.seasons[1]} from each December's rosters, a projection missed a club's ` +
          `wins by ${fit.mae.toFixed(1)} on average, and ${Math.round(fit.within10 * 100)}% landed within 10.`}{' '}
      Pick a club for the numbers behind its record.
    </p>
  );
}

function ClubBreakdown({ standings, abbr, frozenOn, onBack }) {
  const { actions } = useAppState();
  const c = standings.clubs[abbr];
  const team = teamFor(abbr);
  const { weights, runsPerWin, league, games } = standings;
  const division = DIVISIONS.find((d) => d.teams.includes(abbr));
  const place =
    division &&
    division.teams
      .filter((t) => standings.clubs[t])
      .sort((a, b) => standings.clubs[b].winsExact - standings.clubs[a].winsExact)
      .indexOf(abbr) + 1;

  // A part's own number, in its own unit, and the league's.
  const own = (p) => {
    const raw = c.raw[p.key];
    const avg = raw - c.centred[p.key];
    if (p.unit === 'pa') return [`${Math.round(raw * 688)} PA`, `${Math.round(avg * 688)} PA`];
    if (p.unit === 'ip') return [`${Math.round(raw * 9)} IP`, `${Math.round(avg * 9)} IP`];
    return [`${signed(raw)} runs`, `${signed(avg)} runs`];
  };
  const centred = (p) =>
    p.unit === 'pa'
      ? `${signed(c.centred[p.key] * 688)} PA`
      : p.unit === 'ip'
        ? `${signed(c.centred[p.key] * 9)} IP`
        : signed(c.centred[p.key], 1);
  const weight = (p) =>
    p.unit === 'pa'
      ? `${signed(weights[p.key], 1)} per 688 PA`
      : p.unit === 'ip'
        ? `${signed(weights[p.key], 2)} per 9 IP`
        : `× ${weights[p.key].toFixed(2)}`;

  return (
    <div className="pclub">
      <button type="button" className="pmast__all pclub__back" onClick={onBack}>
        <span aria-hidden="true">←</span> All clubs
      </button>
      <div className="pmast">
        <span className="pmast__bar" style={{ background: team?.primary }} />
        <div className="pmast__row">
          <TeamLogo abbr={abbr} size={64} className="pmast__logo" />
          <div className="pmast__who">
            <p className="u-kicker">
              {standings.target} projection{frozenOn ? `, Opening Day` : ''} · {division?.name}
              {place ? ` · ${place}${['st', 'nd', 'rd'][place - 1] ?? 'th'}` : ''}
            </p>
            <h2 className="pmast__name">{name(abbr)}</h2>
          </div>
          <div className="pclub__record">
            <span className="pclub__wl">
              {c.w}–{c.l}
            </span>
            <span className="pclub__sub">
              {signed(c.runDiff)} runs · {c.rs} scored, {c.ra} allowed
            </span>
            {frozenOn && c.actual && (
              <span className="pclub__sub">
                So far {c.actual.w}–{c.actual.l}, on pace for {Math.round(c.actual.pace)} (
                {signed(c.actual.paceVsProjection, 1)})
              </span>
            )}
          </div>
        </div>
      </div>

      <h3 className="psection__title">How the record is built</h3>
      <div className="ptable-wrap">
        <table className="pclub__parts">
          <thead>
            <tr>
              <th scope="col">Part</th>
              <th scope="col">{abbr}</th>
              <th scope="col">Average club</th>
              <th scope="col">Against it</th>
              <th scope="col">Weight</th>
              <th scope="col">Runs</th>
            </tr>
          </thead>
          <tbody>
            {PARTS.map((p) => {
              const [mine, avg] = own(p);
              return (
                <tr key={p.key}>
                  <th scope="row">
                    {p.label}
                    <span className="pclub__note">{p.note}</span>
                  </th>
                  <td>{mine}</td>
                  <td>{avg}</td>
                  <td>{centred(p)}</td>
                  <td>{weight(p)}</td>
                  <td className="pclub__runs" data-sign={c.runs[p.key] >= 0 ? 'up' : 'down'}>
                    {signed(c.runs[p.key], 1)}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={5}>
                Run differential
              </th>
              <td className="pclub__runs">{signed(c.runDiff)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="pscores__formula">
        {c.w} wins = {games / 2} + {signed(c.runDiff)} ÷ {runsPerWin.toFixed(1)} runs a win ({c.winsExact.toFixed(1)},
        rounded so the league’s wins equal its losses). Runs scored and allowed start from the league’s{' '}
        {Math.round(league.runsPerClub)} a club.
      </p>
      <p className="pfoot">
        Each part is set against the average club, so one club can only gain what others lose. The weights are fitted on
        past seasons: projected fielding and pitching are pulled harder toward average than offense, so a run of
        them counts for more, and relief runs count most, since they come late in close games.
      </p>

      <h3 className="psection__title">
        Playing time <span className="psection__count">{c.roster} on the 40-man roster</span>
      </h3>
      <p className="pclub__time">
        Expected plate appearances {c.pa.expected.toLocaleString()} of the league’s {c.pa.budget.toLocaleString()} a
        club{c.pa.used < c.pa.expected ? `, scaled to ${c.pa.used.toLocaleString()}` : ''}. Expected innings{' '}
        {c.ip.expected.toLocaleString()} of {c.ip.budget.toLocaleString()}
        {c.ip.used < c.ip.expected ? `, scaled to ${c.ip.used.toLocaleString()}` : ''}. Expected time counts injuries
        and lost jobs, so even a healthy roster leaves some to fill.
      </p>

      <h3 className="psection__title">
        Hitters <span className="psection__count">{c.hitters.length}</span>
      </h3>
      <div className="ptable-wrap">
        <table className="pclub__players">
          <thead>
            <tr>
              <th scope="col">Player</th>
              <th scope="col">Pos</th>
              <th scope="col">Age</th>
              <th scope="col" title="Projected wRC+: 100 is league average">
                wRC+
              </th>
              <th scope="col" title="Plate appearances he can expect, injuries in">
                PA
              </th>
              <th scope="col" title="Runs above average at the plate over those PA">
                Offense
              </th>
              <th scope="col" title="Defense + Legs, runs per full season">
                Field + legs
              </th>
              <th scope="col" title="Defense + Legs over his PA">
                Fielding
              </th>
            </tr>
          </thead>
          <tbody>
            {c.hitters.map((h) => (
              <tr key={h.id} onClick={() => actions.openPlayer(h.id, 'hitting')}>
                <th scope="row">
                  <button type="button" className="ptable__name">
                    {h.name}
                  </button>
                </th>
                <td>{h.pos}</td>
                <td>{h.age}</td>
                <td>{h.wrcPlus}</td>
                <td>{h.pa}</td>
                <td data-sign={h.offense >= 0 ? 'up' : 'down'}>{signed(h.offense, 1)}</td>
                <td>{signed(h.fielding, 1)}</td>
                <td data-sign={h.fieldingRuns >= 0 ? 'up' : 'down'}>{signed(h.fieldingRuns, 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className="psection__title">
        Pitchers <span className="psection__count">{c.pitchers.length}</span>
      </h3>
      <div className="ptable-wrap">
        <table className="pclub__players">
          <thead>
            <tr>
              <th scope="col">Player</th>
              <th scope="col">Role</th>
              <th scope="col">Age</th>
              <th scope="col" title="Projected FIP-: 100 is average, lower is better">
                FIP-
              </th>
              <th scope="col" title="Innings he can expect, injuries in">
                IP
              </th>
              <th scope="col" title="Runs saved against an average pitcher over those innings">
                Runs
              </th>
            </tr>
          </thead>
          <tbody>
            {c.pitchers.map((p) => (
              <tr key={p.id} onClick={() => actions.openPlayer(p.id, 'pitching')}>
                <th scope="row">
                  <button type="button" className="ptable__name">
                    {p.name}
                  </button>
                </th>
                <td>{p.role}</td>
                <td>{p.age}</td>
                <td>{p.fipMinus}</td>
                <td>{p.ip}</td>
                <td data-sign={p.runs >= 0 ? 'up' : 'down'}>{signed(p.runs, 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {c.unprojected.length > 0 && (
        <p className="pfoot">
          Not projected, with no big-league time in the last two seasons to go on:{' '}
          {c.unprojected.map((p) => `${p.name}${p.pos ? ` (${p.pos})` : ''}`).join(', ')}. Their time is part of the
          unfilled plate appearances and innings.
        </p>
      )}
    </div>
  );
}
