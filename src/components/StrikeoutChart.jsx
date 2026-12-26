import { useMemo, useRef, useState } from 'react';
import { fetchPlayerStrikeouts } from '../data/liveClient.js';
import { TAP, nearestPlay, playDetail, speedText, where } from '../data/seasonPlays.js';
import { PLATE, VIEW, ZONE, placePitch } from '../data/strikeZone.js';
import { useSeasonPlays } from '../hooks/useSeasonPlays.js';

/* ---------------------------------------------------------------------------
   A pitcher's strikeouts for the season, where strike three crossed the plate:
   the counterpart of a hitter's spray chart (HitChart.jsx), and picked, filtered
   and replayed the same way.

   Colored by pitch, filled when he swung and hollow when it was called. The
   list under it is the nastiest: the highest Stuff+, which is what a pitch is
   worth from its speed and shape alone (server/stuff_model.py). Not spin rate,
   which mostly finds whoever throws a curveball.
--------------------------------------------------------------------------- */

const VIEWBOX = `0 0 ${VIEW.w} ${VIEW.h}`;
// How far from a pitch, in SVG units, the pointer can be and still pick it.
const PICK_RADIUS = 12;
const LIST_SIZE = 5;
const NO_PLAYS = [];

// Any other pitch (a knuckleball, a forkball) is drawn grey under its own name.
const COLORED = new Set(['FF', 'SI', 'FC', 'SL', 'ST', 'SV', 'CU', 'CH', 'FS']);
const colorOf = (code) => (COLORED.has(code) ? code : 'other');

const load = (personId, season, opts) =>
  fetchPlayerStrikeouts(personId, season, opts).then((payload) => payload.strikeouts ?? []);

function Zone() {
  const { x, y, w, h } = ZONE;
  const thirds = [1, 2]
    .map((i) => `M${x + (w * i) / 3} ${y}v${h}M${x} ${y + (h * i) / 3}h${w}`)
    .join('');
  return (
    <g className="kchart__zone" aria-hidden="true">
      <polygon points={PLATE} />
      <rect x={x} y={y} width={w} height={h} />
      <path d={thirds} />
    </g>
  );
}

export default function StrikeoutChart({ personId, season, active, units, onPlay }) {
  const { status, plays = NO_PLAYS, error } = useSeasonPlays(load, personId, season, active);
  const [picked, setPicked] = useState(null); // a pitch code, or null for every one
  const [hovered, setHovered] = useState(null);
  const svgRef = useRef(null);

  // His pitches, the one with the most strikeouts first.
  const pitches = useMemo(() => {
    const by = new Map();
    plays.forEach((k) => {
      const code = k.code ?? '?';
      const entry = by.get(code) ?? { code, name: k.pitch ?? 'Unknown pitch', count: 0 };
      entry.count += 1;
      by.set(code, entry);
    });
    return [...by.values()].sort((a, b) => b.count - a.count);
  }, [plays]);

  const dots = useMemo(() => plays.map((play) => ({ play, ...placePitch(play) })), [plays]);
  const visible = useMemo(
    () => (picked ? dots.filter((d) => (d.play.code ?? '?') === picked) : dots),
    [dots, picked],
  );
  const nastiest = useMemo(
    () =>
      visible
        .map((d) => d.play)
        .filter((k) => k.stuff != null)
        .sort((a, b) => b.stuff - a.stuff || (b.velo ?? 0) - (a.velo ?? 0))
        .slice(0, LIST_SIZE),
    [visible],
  );

  const choose = (code) => {
    setPicked((p) => (p === code ? null : code));
    setHovered(null);
  };
  const nearest = (event) => nearestPlay(svgRef.current, event, visible, PICK_RADIUS);

  if (status === 'error') return <p className="pcard__note">Couldn’t load this season’s strikeouts: {error}</p>;
  if (status !== 'ready') {
    return (
      <div className="hitchart hitchart--loading" aria-busy="true">
        <div className="hitchart__field">
          <svg viewBox={VIEWBOX} aria-hidden="true">
            <Zone />
          </svg>
          <p className="hitchart__overlay">Loading strikeouts…</p>
        </div>
      </div>
    );
  }
  if (!plays.length) return <p className="pcard__note">No tracked strikeouts in {season}.</p>;

  return (
    <div className="hitchart kchart">
      <div className="hitchart__filters" role="group" aria-label="Show strikeouts by pitch">
        <button type="button" aria-pressed={picked == null} onClick={() => choose(null)}>
          All <span>{plays.length}</span>
        </button>
        {pitches.map((p) => (
          <button
            key={p.code}
            type="button"
            data-pitch={colorOf(p.code)}
            aria-pressed={picked === p.code}
            aria-label={`${p.name}, ${p.count}`}
            title={p.name}
            onClick={() => choose(p.code)}
          >
            {p.code} <span>{p.count}</span>
          </button>
        ))}
      </div>

      <div className="hitchart__field">
        <svg
          ref={svgRef}
          viewBox={VIEWBOX}
          role="img"
          aria-label={`Where ${visible.length} strikeouts in ${season} crossed the plate, from the catcher’s side.`}
          data-picking={hovered ? 'true' : undefined}
          onPointerMove={(e) => setHovered(nearest(e))}
          onPointerLeave={(e) => e.pointerType === 'mouse' && setHovered(null)}
          onClick={(e) => {
            const k = nearest(e);
            if (k) onPlay(k);
          }}
        >
          <Zone />
          {visible.map(({ play, cx, cy }) => (
            <circle
              key={`${play.game}-${play.ab}`}
              className="kchart__dot"
              data-pitch={colorOf(play.code)}
              data-called={play.called || undefined}
              data-hovered={play === hovered ? 'true' : undefined}
              cx={cx}
              cy={cy}
              r={play === hovered ? 4.6 : 3.2}
            />
          ))}
        </svg>
        <p className="kchart__key" aria-hidden="true">
          <span>Swinging</span>
          <span data-called="true">Called</span>
        </p>
      </div>

      <p className="hitchart__readout" aria-live="polite">
        {hovered ? (
          <>
            <strong>{hovered.batter ?? 'Strikeout'}</strong> {where(hovered)}
            <span>{playDetail(hovered, units)}</span>
          </>
        ) : (
          <span>{TAP ? 'Tap' : 'Click'} a strikeout to watch it in 3D</span>
        )}
      </p>

      {nastiest.length > 0 && (
        <>
          <p
            className="hitchart__listhead kchart__listhead"
            title="What a pitch is worth from its speed, movement and arm angle alone. 100 is the average pitch, and about one in six beats 110."
          >
            <span>Nastiest strikeouts</span>
            <span>Stuff+</span>
          </p>
          <ol className="hitchart__list" aria-label="Nastiest strikeouts, by Stuff+">
            {nastiest.map((k) => (
              <li key={`${k.game}-${k.ab}`}>
                <button type="button" onClick={() => onPlay(k)} title={`${where(k)}: ${playDetail(k, units)}`}>
                  <span className="hitchart__badge" data-pitch={colorOf(k.code)}>{k.code}</span>
                  <span className="hitchart__when">
                    {k.batter ? [k.batter, k.opp].filter(Boolean).join(', ') : where(k)}
                  </span>
                  <span className="hitchart__dist">{speedText(k.velo, units)}</span>
                  <span className="hitchart__ev">{k.stuff}</span>
                  <span className="hitchart__play" aria-hidden="true">▶</span>
                </button>
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}
