import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useAppState } from '../state/AppState.jsx';
import { fetchHomeRunLeaders, fetchHomeRuns } from '../data/liveClient.js';
import {
  SHOTS, bestLabels, cropped, dayBests, daySpan, flightPath, homeRunFlight, placeLabels, projector, shotSrc,
} from '../data/homeField.js';

/* ---------------------------------------------------------------------------
   The top of the home page: home runs, all on one field. A switch picks whose:

     Latest day          every one from the last day of games, with the longest,
                         hardest hit, highest and shortest in yellow and named
     Home run leaders    every one this season by one of the top five hitters,
                         with the longest in yellow

   It opens on the latest day, unless that was over a week ago; then it is the
   winter, and it opens on the leaders.

   The field is a still picture and the home runs are SVG over it, drawn from
   the feed's numbers through the picture's own camera (data/homeField.js).

   It says what the site is when there is nothing to draw: while the home runs
   load the headline waits, and if they cannot be had, the field is empty and
   the headline is about the site.

   The leaders are listed beside the field where there is room, and under the
   picture where there is not. A phone has no room for names on the field
   either, so there the day's best are listed under it too (HomeRunList).
--------------------------------------------------------------------------- */

const STALE_DAYS = 7; // longer than the All-Star break, or any gap in October

const pickShot = () => SHOTS.find((s) => s.media === 'all' || window.matchMedia(s.media).matches);

function useShot() {
  const [shot, setShot] = useState(pickShot);
  useEffect(() => {
    const queries = SHOTS.filter((s) => s.media !== 'all').map((s) => window.matchMedia(s.media));
    const onChange = () => setShot(pickShot());
    queries.forEach((q) => q.addEventListener('change', onChange));
    return () => queries.forEach((q) => q.removeEventListener('change', onChange));
  }, []);
  return shot;
}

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
const feet = (hr) => Math.round(hr.hit.totalDistance);

export default function HomeRunField({ liveGames }) {
  const { state, actions } = useAppState();
  const shot = useShot();
  const day = useFetched(fetchHomeRuns);
  const season = useFetched(fetchHomeRunLeaders);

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
  let homeRuns = null; // longest first, from the server
  if (view === 'day') homeRuns = day.homeRuns;
  if (view === 'leaders') homeRuns = leader.homeRuns;

  const flights = useMemo(
    () => (homeRuns ?? []).map((hr) => ({ key: keyOf(hr), hr, points: homeRunFlight(hr.hit) })).filter((f) => f.points),
    [homeRuns],
  );
  const bests = useMemo(() => (view === 'day' ? dayBests(flights) : []), [view, flights]);
  const labels = useMemo(() => bestLabels(bests), [bests]);
  const longest = homeRuns?.[0]?.hit?.totalDistance ? homeRuns[0] : null;
  const yellow = new Set(labels.map((l) => l.key));
  if (longest) yellow.add(keyOf(longest));

  const paths = useMemo(() => {
    const project = projector(shot);
    return flights.map((f) => ({ key: f.key, hr: f.hr, d: flightPath(f.points, project) }));
  }, [flights, shot]);

  const watch = (hr) => actions.openPlay({ gameId: String(hr.gamePk), date: hr.date, atBatId: `ab-${hr.atBat}` });
  const phone = shot.id === 'phone';
  const beside = shot.id === 'wide';
  const list = view && (
    <HomeRunList leaders={season?.leaders} leader={leader} bests={bests} onWatch={watch}
      onPick={(playerId) => actions.setHomeField({ view: 'leaders', playerId })} />
  );

  const frame = useRef(null);
  return (
    <>
      <section className="hrfield" data-anchor={shot.anchor} aria-label="Home runs" ref={frame}>
        <img className="hrfield__photo" src={shotSrc(shot, state.settings.theme === 'dark')} alt="" />
        {/* A new set of home runs is a new drawing, so its balls are hit afresh. */}
        <svg
          key={leader?.playerId ?? 'day'}
          className="hrfield__paths"
          viewBox={`0 0 ${shot.width} ${shot.height}`}
          preserveAspectRatio={`${shot.anchor} slice`}
          aria-hidden="true"
        >
          {paths.filter((p) => !yellow.has(p.key)).map((p) => <path key={p.key} d={p.d} pathLength="1" />)}
          {/* The marked ones over the rest, the longest last. */}
          {paths.filter((p) => yellow.has(p.key)).reverse().map((p) => (
            <g key={p.key} className="hrfield__marked" onClick={() => watch(p.hr)}>
              <path d={p.d} pathLength="1" data-marked />
              <path d={p.d} className="hrfield__reach" />
            </g>
          ))}
        </svg>
        {labels.length > 0 && (
          <BestLabels labels={labels} flights={flights} shot={shot} frame={frame} short={phone} onWatch={watch} />
        )}

        <div className="hrfield__text" aria-busy={waiting || undefined}>
          {hasDay && hasLeaders && (
            <div className="segmented hrfield__switch" role="group" aria-label="Whose home runs">
              {[['day', 'Latest day'], ['leaders', 'Home run leaders']].map(([id, label]) => (
                <button key={id} type="button" aria-pressed={view === id} onClick={() => actions.setHomeField({ view: id })}>
                  {label}
                </button>
              ))}
            </div>
          )}
          {waiting && <h1 className="u-visually-hidden">Barrels 3D</h1>}
          {view === 'day' && (
            <>
              <h1>Every home run from {daySpan(day.from, day.to)}, on one field</h1>
              <p>
                {homeRuns.length} in all.
                {labels.length > 1 && ' Pick a yellow one to watch it.'}
                {labels.length <= 1 && longest && ` ${longest.batter} hit the longest, ${feet(longest)} feet.`}
              </p>
            </>
          )}
          {view === 'leaders' && (
            <>
              <h1>Every home run the leaders hit</h1>
              <p aria-live="polite">
                {longest
                  ? `${leader.name}’s longest of ${season.season} went ${feet(longest)} feet${paths.some((p) => p.key === keyOf(longest)) ? ', in yellow' : ''}.`
                  : `${leader.name} has hit ${leader.count} in ${season.season}.`}
              </p>
              {beside && list}
            </>
          )}
          {!waiting && !view && (
            <>
              <h1>Every at-bat, rebuilt in three dimensions</h1>
              <p>Pick a game and watch any ball put in play from anywhere on the field.</p>
            </>
          )}
          {!waiting && (
            <div className="hrfield__actions">
              {longest && (
                <button type="button" className="btn btn--primary" onClick={() => watch(longest)}>
                  Watch the longest
                </button>
              )}
              {(liveGames > 0 || !longest) && (
                <button
                  type="button"
                  className={longest ? 'btn hrfield__second' : 'btn btn--primary'}
                  onClick={() => actions.navigate(liveGames > 0 ? 'live' : 'games')}
                >
                  {liveGames > 0 ? 'Watch a live game' : 'Browse games'}
                </button>
              )}
            </div>
          )}
        </div>
      </section>
      {(phone || (leader && !beside)) && <div className="hrfield__under">{list}</div>}
    </>
  );
}

/* The leaders to pick from; or, on a phone, the day's best in words. */
function HomeRunList({ leaders, leader, bests, onPick, onWatch }) {
  if (leader) {
    return (
      <ol className="hrlist" aria-label="Home run leaders">
        {leaders.map((l) => (
          <li key={l.playerId}>
            <button type="button" aria-pressed={l === leader} onClick={() => onPick(l.playerId)}>
              <span>{l.name}</span>
              <b className="u-num">{l.count}</b>
            </button>
          </li>
        ))}
      </ol>
    );
  }
  if (!bests.length) return null;
  return (
    <ul className="hrlist hrlist--bests" aria-label="The best of them">
      {bests.map((b) => (
        <li key={b.title}>
          <button type="button" onClick={() => onWatch(b.flight.hr)}>
            <b>{b.title}</b>
            <span>{b.flight.hr.batter}</span>
            <span className="u-num">{b.value}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/* Names on the field. Each is measured, then put by the top of its own path,
   clear of the headline and of the others. `short` leaves only the title. */
function BestLabels({ labels, flights, shot, frame, short, onWatch }) {
  const refs = useRef([]);
  const [places, setPlaces] = useState([]);

  useLayoutEffect(() => {
    const el = frame.current;
    const project = projector(shot);
    let live = true;
    const place = () => {
      if (!live) return;
      const box = el.getBoundingClientRect();
      const toPixels = cropped(shot, box.width, box.height);
      const pixels = (f) => f.points.map((p) => toPixels(project(p)));
      const within = (r) => ({ x: r.left - box.left, y: r.top - box.top, w: r.width, h: r.height });
      const avoid = [...el.querySelectorAll('.hrfield__text :is(h1, p, button)')].flatMap((node) => {
        if (node.tagName === 'BUTTON') return [within(node.getBoundingClientRect())];
        const range = document.createRange(); // the lines of type, not the block they sit in
        range.selectNodeContents(node);
        return [...range.getClientRects()].map(within);
      });
      const marked = new Set(labels.map((l) => l.key));
      setPlaces(placeLabels(
        labels.map((l, i) => ({ w: refs.current[i].offsetWidth, h: refs.current[i].offsetHeight, path: pixels(l.flight) })),
        { width: box.width, height: box.height, top: parseFloat(getComputedStyle(el).getPropertyValue('--header-h')) || 0 },
        avoid,
        flights.filter((f) => !marked.has(f.key)).map(pixels),
      ));
    };
    place();
    const sizes = new ResizeObserver(place);
    sizes.observe(el);
    document.fonts.ready.then(place);
    return () => {
      live = false;
      sizes.disconnect();
    };
  }, [labels, flights, shot, frame, short]);

  return labels.map((l, i) => {
    const at = places[i];
    return (
      <button
        key={l.key}
        type="button"
        className="hrlabel"
        ref={(node) => { refs.current[i] = node; }}
        style={at ? { left: at.x, top: at.y } : { visibility: 'hidden' }}
        onClick={() => onWatch(l.flight.hr)}
      >
        <b>{l.title}</b>
        <span className={short ? 'u-visually-hidden' : undefined}>
          {l.flight.hr.batter}
          {l.values.length > 1 ? <br /> : ', '}
          {l.values.join(', ')}
        </span>
      </button>
    );
  });
}
