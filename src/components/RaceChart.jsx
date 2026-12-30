import { useEffect, useRef, useState } from 'react';
import { signed } from '../data/dailyStats.js';

/* ---------------------------------------------------------------------------
   Wins added, at-bat by at-bat: yours, and the real hitters' in the same ones. `race` is
   statsOf()'s. Pointing at it, or the arrow keys, reads both off for one at-bat; the
   table under it on the page has them all.

   Drawn at its real size, a unit to a pixel, so the type is the same on a phone.
--------------------------------------------------------------------------- */

const PAD = { top: 14, right: 104, bottom: 28, left: 46 };
const APART = 18; // pixels between the two names at the ends of the lines

const stepFor = (span) => [0.1, 0.25, 0.5, 1, 2, 5, 10, 25].find((s) => span / s <= 5) ?? 50;

export default function RaceChart({ race, dayName }) {
  const boxRef = useRef(null);
  const [width, setWidth] = useState(720);
  const [at, setAt] = useState(null);
  const height = width < 520 ? 230 : 300;

  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, Math.round(entry.contentRect.width))));
    observer.observe(boxRef.current);
    return () => observer.disconnect();
  }, []);

  const points = [{ you: 0, them: 0 }, ...race]; // everybody starts even
  const all = points.flatMap((p) => [p.you, p.them]);
  const step = stepFor(Math.max(...all) - Math.min(...all));
  const [low, high] = [Math.floor(Math.min(...all) / step) * step, Math.ceil(Math.max(...all) / step) * step];
  const x = (i) => PAD.left + (i / race.length) * (width - PAD.left - PAD.right);
  const y = (v) => PAD.top + ((high - v) / (high - low || 1)) * (height - PAD.top - PAD.bottom);
  const line = (who) => points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p[who]).toFixed(1)}`).join('');
  const lines = Array.from({ length: Math.round((high - low) / step) + 1 }, (_, i) => low + i * step);

  const last = points.at(-1);
  // The names go at the ends of their lines, pushed apart if those have come together.
  const middle = (y(last.you) + y(last.them)) / 2;
  const gap = Math.max(APART, Math.abs(y(last.you) - y(last.them))) / 2;
  const up = last.you >= last.them ? -1 : 1;
  const names = [['you', 'You', middle + up * gap], ['them', 'Real hitters', middle - up * gap]];

  const point = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    const i = Math.round(((e.clientX - box.left - PAD.left) / (width - PAD.left - PAD.right)) * race.length);
    setAt(Math.min(race.length, Math.max(1, i)));
  };
  const press = (e) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!by) return;
    e.preventDefault();
    setAt((now) => Math.min(race.length, Math.max(1, (now ?? race.length) + (now ? by : 0))));
  };
  const shown = at != null && at <= race.length ? points[at] : null;

  return (
    <div className="race" ref={boxRef}>
      <svg
        width={width} height={height} role="img" tabIndex={0}
        aria-label={`Wins added after ${race.length} at-bats. You: ${signed(last.you)}. The real hitters: ${signed(last.them)}.`}
        onPointerMove={point} onPointerDown={point} onPointerLeave={() => setAt(null)} onKeyDown={press} onBlur={() => setAt(null)}
      >
        {lines.map((v) => (
          <g key={v} className="race__line" data-zero={Math.abs(v) < 1e-9 ? '' : undefined}>
            <path d={`M${PAD.left} ${y(v)}H${width - PAD.right}`} />
            <text x={PAD.left - 8} y={y(v) + 4} textAnchor="end">{signed(v, step < 1 ? (step === 0.25 ? 2 : 1) : 0)}</text>
          </g>
        ))}
        <text className="race__x" x={PAD.left} y={height - 6}>First at-bat</text>
        <text className="race__x" x={width - PAD.right} y={height - 6} textAnchor="end">Latest</text>
        <path className="race__them" d={line('them')} />
        <path className="race__you" d={line('you')} />
        {names.map(([who, name, to]) => (
          <g key={who}>
            <circle className={`race__dot race__dot--${who}`} cx={x(race.length)} cy={y(last[who])} r="4" />
            <text className="race__name" data-you={who === 'you' ? '' : undefined} x={x(race.length) + 10} y={to + 5}>{name}</text>
          </g>
        ))}
        {shown && (
          <g>
            <path className="race__cross" d={`M${x(at)} ${PAD.top}V${height - PAD.bottom}`} />
            <circle className="race__dot race__dot--them" cx={x(at)} cy={y(shown.them)} r="4.5" />
            <circle className="race__dot race__dot--you" cx={x(at)} cy={y(shown.you)} r="4.5" />
          </g>
        )}
      </svg>
      {shown && (
        <p className="race__tip" style={x(at) > width / 2 ? { right: width - x(at) + 12 } : { left: x(at) + 12 }} role="status">
          <small>{dayName(shown.date)}</small>
          <span><i data-you="" /><b>{signed(shown.you)}</b> You</span>
          <span><i /><b>{signed(shown.them)}</b> Real hitters</span>
        </p>
      )}
    </div>
  );
}
