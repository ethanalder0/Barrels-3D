import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { ROWS, bandsOf, placeNames, tierOf, tryText } from '../data/starterOdds.js';
import { lastName } from '../data/runPrevention.js';

/* ---------------------------------------------------------------------------
   Every reliever a club has tried as a starter, one baseball each.

   Up is how his season as a starter went, right is how good he was as a
   reliever beforehand. The line is the reliever being asked about: any season
   of his would land on it. The five tries most like his carry their names, and
   pointing at any other ball names it.

   Drawn at its real size, a unit to a pixel, so the type and the balls are the
   same on a phone as on a desk.
--------------------------------------------------------------------------- */

const NARROW = 520;
const REACH = 14; // how near the pointer has to be to a ball, in pixels

export default function TriesChart({ tries, pitcher, frame }) {
  const boxRef = useRef(null);
  const [width, setWidth] = useState(780);
  const [at, setAt] = useState(null);
  const narrow = width < NARROW;
  const height = narrow ? 500 : 600;

  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(200, Math.round(entry.contentRect.width))));
    observer.observe(boxRef.current);
    return () => observer.disconnect();
  }, []);

  const place = useMemo(() => {
    const pad = narrow ? 10 : 18;
    return {
      x: (fipMinus) => pad + ((frame.worst - fipMinus) / (frame.worst - frame.best)) * (width - 2 * pad),
      y: (war) => ((frame.hi - war) / (frame.hi - frame.lo)) * height,
    };
  }, [frame, width, height, narrow]);

  const line = place.x(pitcher.fipMinus);
  const left = line > width / 2;
  const names = placeNames(
    pitcher.similar.map((t) => ({
      key: `${t.id}-${t.season}`,
      x: place.x(t.fipMinus),
      y: place.y(t.war),
      text: `${narrow ? lastName(t.name) : t.name}, ${t.season}`,
    })),
    { width, height, line, top: narrow ? 62 : 44, letter: narrow ? 7.2 : 8 },
  );

  const point = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    const [px, py] = [e.clientX - box.left, e.clientY - box.top];
    let found = null;
    let nearest = REACH;
    for (const t of tries) {
      const away = Math.hypot(place.x(t.fipMinus) - px, place.y(t.war) - py);
      if (away < nearest) [found, nearest] = [t, away];
    }
    setAt(found);
  };

  return (
    <div className="tries" ref={boxRef}>
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={`${tries.length} relievers who became starters. ${ROWS.map((r) => `${r.label}: ${tries.filter((t) => tierOf(t.war) === r.id).length}`).join('. ')}.`}
        onPointerMove={point}
        onPointerDown={point}
        onPointerLeave={() => setAt(null)}
      >
        {bandsOf(frame).map((band) => (
          <rect key={band.id} className="tries__band" data-tier={band.id} y={band.from * height} width={width} height={(band.to - band.from) * height} />
        ))}
        <line className="tries__line" x1={line} x2={line} y2={height} />
        <Past tries={tries} place={place} radius={narrow ? 5.5 : 7} />
        {names.map((n) => (
          <g key={n.key}>
            {n.moved && <path className="tries__lead" d={`M${n.x} ${n.y}L${n.x + n.side * 22} ${n.textY}`} />}
            <text x={n.x + n.side * (n.moved ? 26 : 16)} y={n.textY + 5} textAnchor={n.side < 0 ? 'end' : 'start'}>{n.text}</text>
            <Ball x={n.x} y={n.y} radius={narrow ? 8 : 10} tier="like" />
          </g>
        ))}
        <text className="tries__flag" x={line + (left ? -10 : 10)} y="23" textAnchor={left ? 'end' : 'start'}>
          {narrow ? (
            <>
              {pitcher.name}
              <tspan x={line + (left ? -10 : 10)} dy="19">would be on this line</tspan>
            </>
          ) : `${pitcher.name} would be on this line`}
        </text>
        {at && <circle className="tries__ring" cx={place.x(at.fipMinus)} cy={place.y(at.war)} r="11" />}
      </svg>
      {at && (
        <p
          className="tries__tip"
          style={{ left: Math.min(Math.max(place.x(at.fipMinus), 125), width - 125), top: place.y(at.war) - 16 }}
        >
          {tryText(at)}
        </p>
      )}
    </div>
  );
}

/* All of them, drawn once and left alone while the pointer moves. */
const Past = memo(function Past({ tries, place, radius }) {
  return tries.map((t) => (
    <Ball key={`${t.id}-${t.season}`} x={place.x(t.fipMinus)} y={place.y(t.war)} radius={radius} tier={tierOf(t.war)} />
  ));
});

export function Ball({ x, y, radius, tier }) {
  return (
    <g className="ball" data-tier={tier} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${(radius / 16.5).toFixed(3)})`}>
      <circle r="16.5" />
      <path d="M-9.8-12.9Q-3 0-9.8 12.9M9.8-12.9Q3 0 9.8 12.9" />
    </g>
  );
}
