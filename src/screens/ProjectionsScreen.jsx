import { useEffect, useMemo, useState } from 'react';
import { useAppState } from '../state/AppState.jsx';
import { useLiveData } from '../state/LiveDataProvider.jsx';
import { clubLabel } from '../data/playerSearch.js';
import { loadForecastBoard, loadPreseason, refreshForecastBoard } from '../data/liveClient.js';
import Bouncebacks from '../components/Bouncebacks.jsx';
import LiveStandings from '../components/LiveStandings.jsx';
import PlayerHeadshot from '../components/PlayerHeadshot.jsx';
import ProjectedStandings from '../components/ProjectedStandings.jsx';
import TeamLogo from '../components/TeamLogo.jsx';

/* ---------------------------------------------------------------------------
   Projections. The page has two lives a year (server/season_phase.py):

     All winter   the coming season for everyone on a roster, in one sortable
                  table, and every club's record from them (Standings,
                  ProjectedStandings.jsx). Rebuilt hourly as rosters change.
     From Opening Day   live standings with each club's odds (LiveStandings.jsx),
                  updated as games end. The projections stop changing that
                  day, and stay a click away: /projections/preseason shows them
                  as they stood, beside what everyone has done since.

   The numbers are the ones on each card's Projection section (server/
   forecast.py and forecast_pitching.py), gathered by server/forecast_board.py.
   Both rank by WAR: hitters with wRC+ and PA beside it, pitchers with FIP- and innings.
   Bouncebacks (Bouncebacks.jsx, server/bouncebacks.py) lists who the
   projection expects to be clearly better than last season; winter only.
   Ranges are the cards' own: the middle 80% of how past projections landed.
--------------------------------------------------------------------------- */

const PAGE = 50;
const LIVE_REFRESH_MS = 120000;

const COLUMNS = {
  hitters: [
    { key: 'age', label: 'Age', title: 'Age on 30 June of the projected season' },
    { key: 'war', label: 'WAR', title: 'Projected wins above replacement', head: true, decimal: true },
    { key: 'warBand', label: 'Likely WAR', title: 'Middle 80% of past projections', range: true, decimal: true },
    { key: 'wrcPlus', label: 'wRC+', title: 'Projected wRC+: 100 is league average' },
    { key: 'band', label: 'Likely wRC+', title: 'Middle 80% over a full season', range: true },
    { key: 'pa', label: 'PA', title: 'Projected plate appearances for a healthy season' },
  ],
  pitchers: [
    { key: 'age', label: 'Age', title: 'Age on 30 June of the projected season' },
    { key: 'war', label: 'WAR', title: 'Projected wins above replacement', head: true, decimal: true },
    { key: 'warBand', label: 'Likely WAR', title: 'Middle 80% of past projections', range: true, decimal: true },
    { key: 'fipMinus', label: 'FIP-', title: 'Projected FIP-: 100 is average, lower is better' },
    { key: 'band', label: 'Likely FIP-', title: 'Middle 80% over his projected innings', range: true },
    { key: 'ip', label: 'IP', title: 'Projected innings' },
  ],
};

// On a frozen season, what each player has done since, beside the projection.
const ACTUAL_COLUMNS = {
  hitters: [
    { key: 'actualWar', label: 'WAR so far', title: 'His WAR so far this season', decimal: true, actual: true },
    { key: 'actualWrc', label: 'wRC+ so far', title: 'His wRC+ so far this season', actual: true },
    { key: 'actualPA', label: 'PA so far', title: 'Plate appearances so far', actual: true },
  ],
  pitchers: [
    { key: 'actualWar', label: 'WAR so far', title: 'His WAR so far this season', decimal: true, actual: true },
    { key: 'actualFip', label: 'FIP- so far', title: 'His FIP- so far this season', actual: true },
    { key: 'actualIP', label: 'IP so far', title: 'Innings so far this season', decimal: true, actual: true },
  ],
};

// Lower is better for these, so they sort ascending first.
const ASCENDING = new Set(['fipMinus', 'actualFip', 'age', 'name']);

/* The hitters' position filter. The few MLB lists only as "OF" or "IF" are in
   their group but under no one position; a two-way player hits as the DH. */
const POSITIONS = [
  ['C', 'Catcher'],
  ['1B', 'First base'],
  ['2B', 'Second base'],
  ['3B', 'Third base'],
  ['SS', 'Shortstop'],
  ['LF', 'Left field'],
  ['CF', 'Center field'],
  ['RF', 'Right field'],
  ['DH', 'Designated hitter'],
];
const POSITION_GROUPS = [
  ['infield', 'All infielders', ['1B', '2B', '3B', 'SS', 'IF']],
  ['outfield', 'All outfielders', ['LF', 'CF', 'RF', 'OF']],
];

function playsAt(r, position) {
  const pos = r.pos === 'TWP' ? 'DH' : r.pos;
  const group = POSITION_GROUPS.find(([id]) => id === position);
  return group ? group[2].includes(pos) : pos === position;
}

const DEFAULT_SORT = { hitters: 'war', pitchers: 'war' };

const show = (value, decimal) => (value == null ? '—' : decimal ? value.toFixed(1) : String(value));

const longDate = (iso) =>
  iso
    ? new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })
    : '';

export default function ProjectionsScreen() {
  const { state } = useAppState();
  if (state.projectionsView?.preseason) return <PreseasonScreen view={state.projectionsView} />;
  return <CurrentScreen />;
}

/** The page as it is today: the coming season, or the live standings. */
function CurrentScreen() {
  const { mode } = useLiveData();
  const { actions } = useAppState();
  const [board, setBoard] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (mode === 'demo') return undefined;
    let cancelled = false;
    loadForecastBoard()
      .then((payload) => !cancelled && setBoard(payload))
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [mode]);

  // The live standings move as games end: ask again every couple of minutes.
  const live = board?.mode === 'live';
  useEffect(() => {
    if (!live) return undefined;
    const timer = setInterval(() => {
      refreshForecastBoard()
        .then(setBoard)
        .catch(() => {}); // keep showing the last good copy
    }, LIVE_REFRESH_MS);
    return () => clearInterval(timer);
  }, [live]);

  if (live) {
    return (
      <LiveStandings
        live={board}
        onPreseason={(club) =>
          actions.setProjectionsView({
            preseason: true,
            season: board.season,
            tab: club ? 'teams' : null,
            club: club ?? null,
          })
        }
      />
    );
  }
  return <ProjectionBoard board={board} error={error} demo={mode === 'demo'} />;
}

/** A season's projections as they stood on Opening Day. */
function PreseasonScreen({ view }) {
  const { mode } = useLiveData();
  const { actions } = useAppState();
  const [board, setBoard] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (mode === 'demo') return undefined;
    let cancelled = false;
    setBoard(null);
    setError(null);
    loadPreseason(view.season)
      .then((payload) => !cancelled && setBoard(payload))
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [mode, view.season]);

  return (
    <ProjectionBoard
      board={board}
      error={error}
      demo={mode === 'demo'}
      frozen
      season={view.season}
      pool={view.tab ?? 'hitters'}
      club={view.club}
      onView={(patch) => actions.setProjectionsView({ ...view, ...patch })}
      onBack={() => actions.navigate('projections')}
    />
  );
}

/**
 * The projections, player by player and in the standings. `frozen` is a
 * season's Opening Day copy, with what has happened since; its tab and open
 * club live in the address (onView), so a link opens on them.
 */
function ProjectionBoard({
  board,
  error,
  demo,
  frozen = false,
  season: pinnedSeason = null,
  pool: pinnedPool,
  club: pinnedClub,
  onView,
  onBack,
}) {
  const [ownPool, setOwnPool] = useState('hitters');
  const [ownClub, setOwnClub] = useState(null);
  const [role, setRole] = useState('all');
  const [position, setPosition] = useState('');
  const [team, setTeam] = useState('');
  const pool = frozen ? pinnedPool : ownPool;
  const club = frozen ? pinnedClub : ownClub;
  const [sort, setSort] = useState({ key: DEFAULT_SORT[pool] ?? DEFAULT_SORT.hitters, dir: -1 });
  const [shown, setShown] = useState(PAGE);

  const setClub = (next) => {
    if (frozen) onView({ tab: 'teams', club: next });
    else setOwnClub(next);
    window.scrollTo({ top: 0 });
  };

  const pickPool = (next) => {
    if (frozen) onView({ tab: next, club: null });
    else {
      setOwnPool(next);
      setOwnClub(null);
    }
    if (DEFAULT_SORT[next]) setSort({ key: DEFAULT_SORT[next], dir: -1 });
    setShown(PAGE);
  };

  const onSort = (key) => {
    setSort((s) => (s.key === key ? { key, dir: -s.dir } : { key, dir: ASCENDING.has(key) ? 1 : -1 }));
    setShown(PAGE);
  };

  const all = useMemo(() => {
    const list = pool === 'hitters' || pool === 'pitchers' ? (board?.[pool] ?? []) : [];
    if (!frozen) return list;
    return list.map((r) => ({
      ...r,
      actualWrc: r.actual?.wrcPlus ?? null,
      actualPA: r.actual?.pa ?? null,
      actualWar: r.actual?.war ?? null,
      actualFip: r.actual?.fipMinus ?? null,
      actualIP: r.actual?.ip ?? null,
    }));
  }, [board, pool, frozen]);
  const teams = useMemo(() => [...new Set(all.map((r) => r.team).filter(Boolean))].sort(), [all]);
  const rows = useMemo(() => {
    const kept = all.filter(
      (r) =>
        (!team || r.team === team) &&
        (pool === 'hitters' ? !position || playsAt(r, position) : role === 'all' || r.role === role),
    );
    const value = (r) => (sort.key === 'name' ? r.name : r[sort.key]);
    return [...kept].sort((a, b) => {
      const va = value(a);
      const vb = value(b);
      if (va == null) return 1;
      if (vb == null) return -1;
      return (va < vb ? -1 : va > vb ? 1 : 0) * sort.dir;
    });
  }, [all, team, position, role, pool, sort]);

  const columns = COLUMNS[pool] ? [...COLUMNS[pool], ...(frozen ? ACTUAL_COLUMNS[pool] : [])] : [];
  // An upcoming board projects `target` from `season`; a frozen one is `season`, from `base`.
  const target = frozen ? (board?.season ?? pinnedSeason) : board?.target;
  const from = frozen ? board?.base : board?.season;

  let deck;
  if (frozen) {
    deck = board
      ? `Every projection as it stood on Opening Day, ${longDate(board.frozenOn)}, beside what has happened since.`
      : 'Every projection as it stood on Opening Day.';
  } else if (pool === 'teams') {
    deck = `Every club’s ${target ?? 'next season'}, from its roster today.`;
  } else if (pool === 'bouncebacks') {
    deck = `Who the projections expect to be clearly better in ${target ?? 'next season'} than last season, and why.`;
  } else {
    deck = `${board ? `Every big leaguer’s ${target}, ` : 'Next season, '}projected from what he can do.`;
  }

  return (
    <div className="players projections">
      {frozen && (
        <button type="button" className="pmast__all pclub__back" onClick={onBack}>
          <span aria-hidden="true">←</span> {board?.live ? 'Live standings' : 'Projections'}
        </button>
      )}
      <div className="page-head">
        <div>
          <h1>{frozen ? `${target ?? ''} preseason projections`.trim() : 'Projections'}</h1>
          <p className="page-head__deck">{deck}</p>
        </div>
        <div className="page-head__aside players__aside">
          {board && !frozen && <span className="players__season">From the {from} season</span>}
          {board && frozen && board.seasons?.length > 1 && (
            <label className="projections__team">
              <span>Season</span>
              <select value={board.season} onChange={(e) => onView({ season: Number(e.target.value), club: null })}>
                {board.seasons.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="segmented" role="group" aria-label="Hitters, pitchers, standings or bouncebacks">
            <button type="button" aria-pressed={pool === 'hitters'} onClick={() => pickPool('hitters')}>
              Hitters
            </button>
            <button type="button" aria-pressed={pool === 'pitchers'} onClick={() => pickPool('pitchers')}>
              Pitchers
            </button>
            <button type="button" aria-pressed={pool === 'teams'} onClick={() => pickPool('teams')}>
              Standings
            </button>
            {!frozen && board?.bouncebacks && (
              <button type="button" aria-pressed={pool === 'bouncebacks'} onClick={() => pickPool('bouncebacks')}>
                Bouncebacks
              </button>
            )}
          </div>
        </div>
      </div>

      {demo && <p className="atbats__empty">Projections need the live backend.</p>}
      {!demo && error && (
        <p className="notice">
          Couldn’t load the projections: <code>{error}</code>
        </p>
      )}
      {!demo && !error && !board && (
        <p className="atbats__empty">{frozen ? 'Opening the Opening Day projections…' : 'Projecting the league…'}</p>
      )}

      {board && pool === 'teams' && (
        <ProjectedStandings
          standings={board.standings}
          club={club}
          onClub={setClub}
          frozenOn={frozen ? board.frozenOn : null}
        />
      )}

      {board && pool === 'bouncebacks' && <Bouncebacks data={board.bouncebacks} />}

      {board && pool !== 'teams' && pool !== 'bouncebacks' && (
        <>
          <div className="projections__filters">
            {pool === 'pitchers' && (
              <div className="segmented" role="group" aria-label="Role">
                {[
                  ['all', 'All'],
                  ['starter', 'Starters'],
                  ['reliever', 'Relievers'],
                ].map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={role === id}
                    onClick={() => {
                      setRole(id);
                      setShown(PAGE);
                    }}>
                    {label}
                  </button>
                ))}
              </div>
            )}
            {pool === 'hitters' && (
              <label className="projections__team">
                <span>Position</span>
                <select
                  value={position}
                  onChange={(e) => {
                    setPosition(e.target.value);
                    setShown(PAGE);
                  }}>
                  <option value="">All positions</option>
                  {[...POSITION_GROUPS, ...POSITIONS].map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="projections__team">
              <span>Team</span>
              <select
                value={team}
                onChange={(e) => {
                  setTeam(e.target.value);
                  setShown(PAGE);
                }}>
                <option value="">All teams</option>
                {teams.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <span className="projections__count">
              {rows.length} {rows.length === 1 ? pool.slice(0, -1) : pool}
            </span>
          </div>

          {rows.length > 0 ? (
            <ProjectionTable rows={rows.slice(0, shown)} columns={columns} pool={pool} sort={sort} onSort={onSort}
              clubsKnown={Boolean(board.clubsKnown)} />
          ) : (
            <p className="atbats__empty">No {pool} match these filters.</p>
          )}

          {rows.length > shown && (
            <button type="button" className="btn btn--ghost projections__more" onClick={() => setShown((n) => n + PAGE)}>
              Show {Math.min(PAGE, rows.length - shown)} more
            </button>
          )}

          <p className="projections__foot">
            {pool === 'hitters'
              ? 'wRC+ from his bat over the last three seasons and his career, and his age; PA for a healthy ' +
                'season from his last three; WAR adds his projected fielding, baserunning and position. '
              : 'FIP- from his strikeouts, walks, grounders, barrels, zone contact and Stuff over the last three ' +
                'seasons, and his age; innings from his last three seasons; WAR from both, with relief innings ' +
                'weighted by leverage, as FanGraphs weights them. '}
            Ranges hold {board.bandLevel}% of past projections. Players with no big-league{' '}
            {pool === 'hitters' ? 'plate appearances' : 'pitches'} in the last three seasons are not projected.
            {frozen &&
              ` These are the projections as they stood on Opening Day, from each club's 40-man roster that day, and ` +
                `they do not change. What each player has done is this season's, so far.`}
          </p>
        </>
      )}
    </div>
  );
}

function ProjectionTable({ rows, columns, pool, sort, onSort, clubsKnown }) {
  const { actions } = useAppState();

  const Header = ({ col }) => {
    const sorted = sort.key === col.key;
    return (
      <th
        scope="col"
        className={`ptable__th${col.key === 'name' ? ' ptable__th--who' : ''}`}
        data-sorted={sorted}
        aria-sort={sorted ? (sort.dir < 0 ? 'descending' : 'ascending') : 'none'}>
        {col.range ? (
          <span className="projections__thlabel" title={col.title}>
            {col.label}
          </span>
        ) : (
          <button type="button" title={col.title} onClick={() => onSort(col.key)}>
            <span>
              {col.label}
              {sorted && (
                <span className="ptable__arrow" aria-hidden="true">
                  {sort.dir < 0 ? ' ▼' : ' ▲'}
                </span>
              )}
            </span>
          </button>
        )}
      </th>
    );
  };

  const keyline = (r) =>
    pool === 'hitters'
      ? `Likely ${r.band[0]}–${r.band[1]} · age ${r.age}`
      : `FIP- ${r.fipMinus} · ${r.ip} IP`;

  return (
    <div className="ptable-wrap">
      <table className="ptable projections__table" data-narrow="true">
        <thead>
          <tr>
            <th scope="col" className="ptable__th projections__rank">
              <span className="projections__thlabel">#</span>
            </th>
            <Header col={{ key: 'name', label: 'Player', title: 'Player name' }} />
            {columns.map((col) => (
              <Header key={col.key} col={col} />
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id} className="ptable__row" onClick={() => actions.openPlayer(r.id, pool === 'pitchers' ? 'pitching' : 'hitting')}>
              <td className="projections__rank">{i + 1}</td>
              <td className="ptable__who">
                <PlayerHeadshot playerId={r.id} name={r.name} teamAbbr={r.team} size={36} variant="spot" />
                <span className="ptable__id">
                  <button type="button" className="ptable__name">
                    {r.name}
                  </button>
                  <span className="ptable__meta">
                    {r.team && <TeamLogo abbr={r.team} size={14} />}
                    {[clubLabel(r, clubsKnown), pool === 'pitchers' ? r.role : r.pos].filter(Boolean).join(' · ')}
                  </span>
                  <span className="ptable__keyline">{keyline(r)}</span>
                </span>
              </td>
              {columns.map((col) => {
                const v = r[col.key];
                if (col.range) {
                  return (
                    <td key={col.key} className="ptable__score projections__range">
                      {v ? `${show(v[0], col.decimal)} – ${show(v[1], col.decimal)}` : '—'}
                    </td>
                  );
                }
                return (
                  <td key={col.key} className={col.head ? 'ptable__ovr' : 'ptable__score'}>
                    {show(v, col.decimal)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
