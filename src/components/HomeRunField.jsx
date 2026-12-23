import { useCallback, useEffect, useState } from 'react';
import { useAppState } from '../state/AppState.jsx';
import { fetchHomeRunLeaders, fetchHomeRuns } from '../data/liveClient.js';
import { FIELD, VIEW, dayName, daySpan, landedHeadline, landing } from '../data/homeField.js';
import { HOME_CIRCLE_RADIUS, MOUND_CENTER_Z, MOUND_RADIUS } from '../replay/field/spec.js';
import HomeRunReplay from './HomeRunReplay.jsx';
import TeamLogo from './TeamLogo.jsx';

/* ---------------------------------------------------------------------------
   The top of the home page: where home runs landed, on a field seen from
   overhead, with a list beside it. A switch picks whose:

     Latest day          every one from the last day of games, longest first
     Home run leaders    every one this season by one of the top five hitters

   It opens on the latest day, unless that was over a week ago; then it is the
   winter, and it opens on the leaders.

   One home run at a time is picked out on the field and named: the longest,
   until a row or a ball is pointed at. Choosing either plays it over the page
   (HomeRunReplay.jsx).

   It says what the site is when there is nothing to draw: if the home runs
   cannot be had, the field is empty and the headline is about the site.
--------------------------------------------------------------------------- */

const STALE_DAYS = 7; // longer than the All-Star break, or any gap in October
const SHORT_LIST = 8; // rows before "See all"

/** What a fetch gave: undefined while it is out, null if it failed. */
function useFetched(fetcher) {
  const [data, setData] = useState(undefined);
  useEffect(() => {
    const controller = new AbortController();
    fetcher({ signal: controller.signal })
      .then(setData)
      .catch((err) => {
        if (err.name !== 'AbortError') setData(null);
      });
    return () => controller.abort();
  }, [fetcher]);
  return data;
}

const isOld = (iso) => Date.now() - new Date(`${iso}T12:00:00`) > STALE_DAYS * 86400000;
const keyOf = (hr) => `${hr.gamePk}-${hr.atBat}`;
const feet = (hr) => (hr?.hit?.totalDistance ? `${Math.round(hr.hit.totalDistance)} ft` : '–');
const speed = (hr) => (hr.hit?.launchSpeed ? `${hr.hit.launchSpeed.toFixed(1)} mph` : '–');

export default function HomeRunField({ liveGames }) {
  const { state, actions } = useAppState();
  const [watching, setWatching] = useState(null);
  const day = useFetched(fetchHomeRuns);
  const season = useFetched(fetchHomeRunLeaders);
  const [pointedAt, setPointedAt] = useState(null);

  const hasDay = day?.homeRuns?.length > 0;
  const hasLeaders = season?.leaders?.some((l) => l.homeRuns.length > 0) ?? false;
  const asked = state.homeField.view ?? (hasDay && !isOld(day.to) ? 'day' : 'leaders');
  const waiting = day === undefined || (season === undefined && (asked === 'leaders' || !hasDay));
  let view = null;
  if (!waiting) {
    if (hasLeaders && (asked === 'leaders' || !hasDay)) view = 'leaders';
    else if (hasDay) view = 'day';
  }

  const leader = view === 'leaders'
    ? season.leaders.find((l) => l.playerId === state.homeField.playerId) ?? season.leaders[0]
    : null;
  let homeRuns = []; // longest first, from the server
  if (view === 'day') homeRuns = day.homeRuns;
  if (view === 'leaders') homeRuns = leader.homeRuns;

  const longest = homeRuns[0]?.hit?.totalDistance ? homeRuns[0] : null;
  const lit = homeRuns.find((hr) => keyOf(hr) === pointedAt) ?? longest;

  // The leaders' home runs come without a name on each.
  const watch = (hr) => setWatching({ ...hr, batter: hr.batter ?? leader?.name });
  const doneWatching = useCallback(() => setWatching(null), []);
  /** A row or a ball: pointing at it picks it out, choosing it plays it. */
  const pick = (hr) => ({
    onClick: () => watch(hr),
    onMouseEnter: () => setPointedAt(keyOf(hr)),
    onMouseLeave: () => setPointedAt(null),
  });

  return (
    <section className="hrfield" aria-label="Home runs">
      <div className="hrfield__head" aria-busy={waiting || undefined}>
        {waiting && (
          <>
            <h1 className="u-visually-hidden">Barrels 3D</h1>
            <div className="skeleton hrfield__wait" />
          </>
        )}
        {view === 'day' && (
          <>
            <h1>{landedHeadline(homeRuns.length)}</h1>
            <p>{daySpan(day.from, day.to)}, seen from above. Pick one to watch it in 3D.</p>
          </>
        )}
        {view === 'leaders' && (
          <>
            <h1 aria-live="polite">{landedHeadline(leader.count, leader.name)}</h1>
            <p>{season.season} season, seen from above. Pick one to watch it in 3D.</p>
          </>
        )}
        {!waiting && !view && (
          <>
            <h1>Every at-bat, rebuilt in three dimensions</h1>
            <p>Pick a game and watch any ball put in play from anywhere on the field.</p>
          </>
        )}
        {hasDay && hasLeaders && !waiting && (
          <div className="segmented hrfield__switch" role="group" aria-label="Whose home runs">
            {[['day', 'Latest day'], ['leaders', 'Home run leaders']].map(([id, label]) => (
              <button key={id} type="button" aria-pressed={view === id} onClick={() => actions.setHomeField({ view: id })}>
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* A new set of home runs is a new drawing, so its balls are hit afresh. */}
      <Overhead key={leader?.playerId ?? view ?? 'none'} homeRuns={homeRuns} lit={lit} byDay={view === 'leaders'} pick={pick} />

      <div className="hrfield__list">
        {waiting && <div className="skeleton hrfield__wait hrfield__wait--list" />}
        {view === 'day' && (
          <DayList homeRuns={homeRuns} lit={lit} pick={pick} onFocusRow={(hr) => setPointedAt(hr && keyOf(hr))} />
        )}
        {view === 'leaders' && (
          <LeaderList leaders={season.leaders} leader={leader}
            onPick={(playerId) => actions.setHomeField({ view: 'leaders', playerId })} />
        )}
        {!waiting && (
          <div className="hrfield__actions">
            {view === 'leaders' && longest && (
              <button type="button" className="btn btn--primary" onClick={() => watch(longest)}>
                Watch the longest
              </button>
            )}
            {(liveGames > 0 || !view) && (
              <button
                type="button"
                className={view === 'leaders' ? 'btn btn--ghost' : 'btn btn--primary'}
                onClick={() => actions.navigate(liveGames > 0 ? 'live' : 'games')}
              >
                {liveGames > 0 ? 'Watch a live game' : 'Browse games'}
              </button>
            )}
          </div>
        )}
      </div>

      {watching && <HomeRunReplay key={keyOf(watching)} hr={watching} onClosed={doneWatching} />}
    </section>
  );
}

/* --- The field ------------------------------------------------------------ */

/* Out of the accessibility tree: the list says the same, and works by keyboard. */
function Overhead({ homeRuns, lit, byDay, pick }) {
  const balls = homeRuns.map((hr) => ({ key: keyOf(hr), hr, at: landing(hr.hit) })).filter((b) => b.at);
  const top = balls.find((b) => b.hr === lit);
  const lines = balls.map(({ key, hr, at }) => (
    <path key={key} d={`M0 0L${at.x.toFixed(1)} ${at.y.toFixed(1)}`} pathLength="1" data-lit={hr === lit || undefined} />
  ));
  let anchor = 'middle'; // a name near an edge runs in from it
  if (top && Math.abs(top.at.x) > 210) anchor = top.at.x > 0 ? 'end' : 'start';

  return (
    <svg className="overhead" viewBox={`${VIEW.x} ${VIEW.y} ${VIEW.width} ${VIEW.height}`} aria-hidden="true">
      <clipPath id="overhead-fair">
        <path d={FIELD.outline} />
      </clipPath>
      {/* Each line is drawn twice: green under the field, white where it is over it. */}
      <g className="overhead__out">{lines}</g>
      <path className="overhead__grass" d={FIELD.outline} />
      <g clipPath="url(#overhead-fair)">
        <path className="overhead__track" d={FIELD.track} strokeWidth={FIELD.trackWidth} />
        <path className="overhead__dirt" d={FIELD.dirt} />
        <path className="overhead__grass" d={FIELD.infield} />
        <circle className="overhead__dirt" cy={MOUND_CENTER_Z} r={MOUND_RADIUS} />
        <circle className="overhead__dirt" r={HOME_CIRCLE_RADIUS} />
        <path className="overhead__chalk" d="M-400-400L0 0L400-400" />
        <path className="overhead__bases" d={FIELD.bases} />
        <g className="overhead__in">{lines}</g>
      </g>
      {balls.map(({ key, hr, at }) => (
        <g key={key} className="overhead__ball" data-lit={hr === lit || undefined} transform={`translate(${at.x.toFixed(1)} ${at.y.toFixed(1)})`} {...pick(hr)}>
          <circle className="overhead__reach" r="10" />
          <circle className="overhead__dot" r={hr === lit ? 6.5 : 4} />
        </g>
      ))}
      {top && (
        <text className="overhead__name" x={anchor === 'middle' ? top.at.x : top.at.x + (anchor === 'end' ? 8 : -8)} y={top.at.y - 13} textAnchor={anchor}>
          {byDay ? dayName(top.hr.date) : top.hr.batter}, {feet(top.hr)}
        </text>
      )}
    </svg>
  );
}

/* --- The lists ------------------------------------------------------------- */

function DayList({ homeRuns, lit, pick, onFocusRow }) {
  const [all, setAll] = useState(false);
  const shown = all ? homeRuns : homeRuns.slice(0, SHORT_LIST);
  return (
    <>
      <div className="hrlist__head" aria-hidden="true">
        <span>Longest first</span>
        <span>Distance</span>
        <span>Exit speed</span>
      </div>
      <ol className="hrlist" aria-label="Home runs, longest first">
        {shown.map((hr) => (
          <li key={keyOf(hr)}>
            <button
              type="button"
              className="hrlist__row"
              data-lit={hr === lit || undefined}
              title={hr.venue ? `At ${hr.venue}` : undefined}
              {...pick(hr)}
              onFocus={() => onFocusRow(hr)}
              onBlur={() => onFocusRow(null)}
            >
              <TeamLogo abbr={hr.team} size={24} surface={hr === lit ? 'dark' : undefined} />
              <span className="hrlist__name">{hr.batter}</span>
              <b>{feet(hr)}</b>
              <span>{speed(hr)}</span>
            </button>
          </li>
        ))}
      </ol>
      {homeRuns.length > SHORT_LIST && (
        <button type="button" className="board__more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? `See the longest ${SHORT_LIST}` : `See all ${homeRuns.length}`}
        </button>
      )}
    </>
  );
}

function LeaderList({ leaders, leader, onPick }) {
  return (
    <>
      <div className="hrlist__head" aria-hidden="true">
        <span>Hitter</span>
        <span>Home runs</span>
        <span>Longest</span>
      </div>
      <ol className="hrlist" aria-label="Home run leaders">
        {leaders.map((l) => (
          <li key={l.playerId}>
            <button type="button" className="hrlist__row" aria-pressed={l === leader} data-lit={l === leader || undefined} onClick={() => onPick(l.playerId)}>
              <TeamLogo abbr={l.team} size={24} surface={l === leader ? 'dark' : undefined} />
              <span className="hrlist__name">{l.name}</span>
              <b>{l.count}</b>
              <span>{feet(l.homeRuns[0])}</span>
            </button>
          </li>
        ))}
      </ol>
    </>
  );
}
