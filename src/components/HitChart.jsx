import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchPlayerHits } from '../data/liveClient.js';
import { FieldBackdrop, clamp, fieldLayout } from './SprayField.jsx';

/* ---------------------------------------------------------------------------
   A batter's hits for the season, as a spray chart: every single, double,
   triple and home run where it went, and each one a way into its replay.

   The hits come from Baseball Savant's Statcast search (server/player_hits.py),
   one request per player and season, and only once the back of the card is
   showing, so a card opened and closed again costs nothing.

   Pointing at the chart picks the nearest hit, not the dot under the finger:
   a season is a hundred-odd dots, some on top of each other, and a phone's
   fingertip covers several. Clicking it turns the card on its side to the
   play's replay (CardReplay.jsx). The list under the chart is the same hits for a
   keyboard, hardest hit first.
--------------------------------------------------------------------------- */

// Smaller than the game block's field, so a 480 ft home run lands on the
// chart, and cropped to the fair side of the foul lines so the field fills it.
const LAYOUT = fieldLayout({ scale: 0.355, oy: 176 });
const VIEW = { x: 40, w: 220, h: 182 };
const VIEWBOX = `${VIEW.x} 0 ${VIEW.w} ${VIEW.h}`;
// How far from a hit, in SVG units, the pointer can be and still pick it.
const PICK_RADIUS = 14;
const LIST_SIZE = 5;

const RESULTS = [
  { id: '1B', label: 'Singles' },
  { id: '2B', label: 'Doubles' },
  { id: '3B', label: 'Triples' },
  { id: 'HR', label: 'Home runs' },
];
export const NAMES = { '1B': 'Single', '2B': 'Double', '3B': 'Triple', HR: 'Home run' };

// A finger taps; a mouse clicks. Read once: a device does not change mid-visit.
const TAP = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;

function shortDate(iso) {
  if (!iso) return '';
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** "Sep 14 at MIN", "Jun 2 vs BOS". */
export function where(hit) {
  return [shortDate(hit.date), hit.opp && `${hit.away ? 'at' : 'vs'} ${hit.opp}`].filter(Boolean).join(' ');
}

/** "111.6 mph · 30° · 425 ft", or the metric equivalents. */
export function hitDetail(hit, units) {
  const metric = units === 'metric';
  const speed = hit.ev == null ? null : metric ? `${(hit.ev * 1.60934).toFixed(1)} km/h` : `${hit.ev.toFixed(1)} mph`;
  const dist = hit.dist == null ? null : metric ? `${Math.round(hit.dist * 0.3048)} m` : `${hit.dist} ft`;
  return [speed, hit.la != null && `${Math.round(hit.la)}°`, dist].filter(Boolean).join(' · ');
}

/** One request per player and season, made when `active` first turns true. */
function useHits(personId, season, active) {
  const [entry, setEntry] = useState({ key: null, status: 'idle' });
  const key = personId && season ? `${personId}:${season}` : null;
  const current = entry.key === key ? entry : { key, status: 'idle' };

  useEffect(() => {
    if (!active || !key || current.status !== 'idle') return undefined;
    const controller = new AbortController();
    setEntry({ key, status: 'loading' });
    fetchPlayerHits(personId, season, { signal: controller.signal })
      .then((payload) => setEntry({ key, status: 'ready', hits: payload.hits ?? [] }))
      .catch((err) => {
        if (err.name === 'AbortError') setEntry({ key, status: 'idle' });
        else setEntry({ key, status: 'error', error: err.message });
      });
    return () => controller.abort();
    // `current.status` is read, not watched: a finished load must not refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, key]);

  return current;
}

export default function HitChart({ personId, season, active, units, onPlay }) {
  const { status, hits = [], error } = useHits(personId, season, active);
  const [shown, setShown] = useState(null); // a result id, or null for every hit
  const [hovered, setHovered] = useState(null);
  const svgRef = useRef(null);

  const metric = units === 'metric';
  const speed = (v) => (v == null ? null : metric ? `${(v * 1.60934).toFixed(1)} km/h` : `${v.toFixed(1)} mph`);
  const distance = (v) => (v == null ? null : metric ? `${Math.round(v * 0.3048)} m` : `${v} ft`);

  const counts = useMemo(() => {
    const c = { '1B': 0, '2B': 0, '3B': 0, HR: 0 };
    hits.forEach((h) => {
      c[h.result] += 1;
    });
    return c;
  }, [hits]);

  // Placed once per load. Singles first, so the longer hits draw on top.
  const dots = useMemo(() => {
    const order = { '1B': 0, '2B': 1, '3B': 2, HR: 3 };
    return hits
      .map((hit) => {
        const { cx, cy } = LAYOUT.place(hit);
        return { hit, cx: clamp(cx, VIEW.x + 4, VIEW.x + VIEW.w - 4), cy: clamp(cy, 4, VIEW.h - 2) };
      })
      .sort((a, b) => order[a.hit.result] - order[b.hit.result]);
  }, [hits]);

  const visible = shown ? dots.filter((d) => d.hit.result === shown) : dots;
  const hardest = useMemo(
    () =>
      visible
        .map((d) => d.hit)
        .filter((h) => h.ev != null)
        .sort((a, b) => b.ev - a.ev)
        .slice(0, LIST_SIZE),
    [visible],
  );

  /** The visible hit nearest the pointer, within reach. */
  const nearest = (event) => {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!ctm) return null;
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(ctm.inverse());
    let best = null;
    let bestD = PICK_RADIUS * PICK_RADIUS;
    for (const d of visible) {
      const dd = (d.cx - p.x) ** 2 + (d.cy - p.y) ** 2;
      if (dd < bestD) {
        best = d.hit;
        bestD = dd;
      }
    }
    return best;
  };

  if (status === 'error') return <p className="pcard__note">Couldn’t load this season’s hits: {error}</p>;
  if (status !== 'ready') {
    return (
      <div className="hitchart hitchart--loading" aria-busy="true">
        <div className="hitchart__field">
          <svg viewBox={VIEWBOX} aria-hidden="true">
            <FieldBackdrop layout={LAYOUT} />
          </svg>
          <p className="hitchart__overlay">Loading hits…</p>
        </div>
      </div>
    );
  }
  if (!hits.length) return <p className="pcard__note">No tracked hits in {season}.</p>;

  const readout = hovered ?? null;
  const detail = (h) => hitDetail(h, units);

  return (
    <div className="hitchart">
      <div className="hitchart__filters" role="group" aria-label="Show hits">
        <button type="button" aria-pressed={shown == null} onClick={() => setShown(null)}>
          All <span>{hits.length}</span>
        </button>
        {RESULTS.map((r) => (
          <button
            key={r.id}
            type="button"
            data-result={r.id}
            aria-pressed={shown === r.id}
            disabled={!counts[r.id]}
            title={r.label}
            onClick={() => setShown((s) => (s === r.id ? null : r.id))}
          >
            {r.id} <span>{counts[r.id]}</span>
          </button>
        ))}
      </div>

      <div className="hitchart__field">
        <svg
          ref={svgRef}
          viewBox={VIEWBOX}
          role="img"
          aria-label={`${visible.length} hits in ${season}. Pick one from the list below to watch it.`}
          data-picking={hovered ? 'true' : undefined}
          onPointerMove={(e) => setHovered(nearest(e))}
          onPointerLeave={(e) => e.pointerType === 'mouse' && setHovered(null)}
          onClick={(e) => {
            const hit = nearest(e);
            if (hit) onPlay(hit);
          }}
        >
          <FieldBackdrop layout={LAYOUT} />
          {visible.map(({ hit, cx, cy }) => (
            <circle
              key={`${hit.game}-${hit.ab}`}
              className="hitchart__dot"
              data-result={hit.result}
              data-hovered={hit === hovered ? 'true' : undefined}
              cx={cx}
              cy={cy}
              r={hit === hovered ? 4.6 : 3.2}
            />
          ))}
        </svg>
      </div>

      <p className="hitchart__readout" aria-live="polite">
        {readout ? (
          <>
            <strong>{NAMES[readout.result]}</strong> {where(readout)}
            <span>{detail(readout)}</span>
          </>
        ) : (
          <span>{TAP ? 'Tap' : 'Click'} a hit to watch it in 3D</span>
        )}
      </p>

      {hardest.length > 0 && <p className="hitchart__listhead">Hardest hit</p>}
      {hardest.length > 0 && (
        <ol className="hitchart__list" aria-label="Hardest hit">
          {hardest.map((h) => (
            <li key={`${h.game}-${h.ab}`}>
              <button type="button" onClick={() => onPlay(h)} title={h.des ?? undefined}>
                <span className="hitchart__badge" data-result={h.result}>{h.result}</span>
                <span className="hitchart__when">{where(h)}</span>
                <span className="hitchart__ev">{speed(h.ev)}</span>
                <span className="hitchart__dist">{distance(h.dist) ?? '—'}</span>
                <span className="hitchart__play" aria-hidden="true">▶</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
