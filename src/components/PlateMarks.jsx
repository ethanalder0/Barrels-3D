import { useEffect, useRef, useState } from 'react';
import { PITCH_NAMES, across, inZone, offGround, placeOf } from '../data/pitchCalling.js';

const PLATE_FRONT = -17 / 12; // where the front of the plate is, along the engine's z
const STEP = 0.05; // of the plate and the zone, for an arrow key
const clamp = (v, low, high) => Math.min(high, Math.max(low, v));

/* The target and the pitches so far, drawn over a replay from behind the plate:
   the Pitch Caller's and the daily at-bat's. Styled as .pcall__marks. */

/** Where the camera puts a point on the front of the plate: { w, h, to(x, y), from(px, py) }, feet to pixels and back. */
function lensOf(m, w, h) {
  const row = (i) => [m[i], m[i + 4], m[i + 8] * PLATE_FRONT + m[i + 12]];
  const [rx, ry, rw] = [row(0), row(1), row(3)];
  const dot = (r, x, y) => r[0] * x + r[1] * y + r[2];
  return {
    w, h,
    to: (x, y) => {
      const d = dot(rw, x, y);
      return [((dot(rx, x, y) / d + 1) / 2) * w, ((1 - dot(ry, x, y) / d) / 2) * h];
    },
    from: (px, py) => {
      const [u, v] = [(px / w) * 2 - 1, 1 - (py / h) * 2];
      const [a, b] = [rx.map((c, i) => c - u * rw[i]), ry.map((c, i) => c - v * rw[i])];
      const det = a[0] * b[1] - a[1] * b[0];
      return [(a[1] * b[2] - a[2] * b[1]) / det, (a[2] * b[0] - a[0] * b[2]) / det];
    },
  };
}

/** The same with no camera: the plate flat on, for a browser that cannot draw the rest. */
const flatLens = (w, h) => {
  const k = h / 5.6;
  return { w, h, flat: true, to: (x, y) => [w / 2 + x * k, h / 2 - (y - 2.6) * k], from: (px, py) => [(px - w / 2) / k, 2.6 - (py - h / 2) / k] };
};

/** lensOf() for the engine's camera, kept up as it moves. */
export function useLens(engineRef, status, mountRef, on) {
  const [lens, setLens] = useState(null);
  useEffect(() => {
    if (!on || status === 'off') return undefined;
    let frame = 0;
    let was = '';
    const look = () => {
      frame = requestAnimationFrame(look);
      const { clientWidth: w, clientHeight: h } = mountRef.current;
      const camera = engineRef.current?.camera;
      const m = camera?.projectionMatrix.clone().multiply(camera.matrixWorldInverse).elements;
      const is = [w, h, ...(m ?? [])].map((v) => v.toFixed(4)).join();
      if (is === was || !w) return;
      was = is;
      setLens(m ? lensOf(m, w, h) : flatLens(w, h));
    };
    look();
    return () => cancelAnimationFrame(frame);
  }, [engineRef, status, mountRef, on]);
  return on ? lens : null;
}

/**
 * `call` is { type, target }, or null for no target; `thrown` the pitches so far.
 * Without `onMove` the target is there to be looked at, not dragged.
 */
export default function PlateMarks({ engineRef, status, mountRef, matchup, league, on, call, thrown, onMove }) {
  const lens = useLens(engineRef, status, mountRef, on);
  const held = useRef(null);
  if (!lens || !matchup) return null;

  const spot = ({ x, z }) => lens.to(across(matchup, x), offGround(matchup, z));
  const [low, high] = matchup.batter.zone;
  const feet = lens.to(0.5, low)[0] - lens.to(-0.5, low)[0]; // pixels to a foot
  const r = clamp(feet * 0.12, 9, 17);
  const { target, type } = call ?? {};
  const [cx, cy] = target ? spot(target) : [];
  const ring = call && matchup.ring(type);

  const moveTo = (px, py) => {
    const [x, y] = lens.from(px, py);
    onMove({
      x: clamp(across(matchup, x), league.x[0], league.x[league.nx - 1]),
      z: clamp(inZone(matchup, y), league.z[0], league.z[league.nz - 1]),
    });
  };
  const inside = (e) => {
    const box = mountRef.current.getBoundingClientRect();
    return [e.clientX - box.left, e.clientY - box.top];
  };
  const onKeyDown = (e) => {
    const [dx, dz] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key] ?? [];
    if (dx === undefined) return;
    e.preventDefault();
    onMove({
      x: clamp(target.x + across(matchup, dx) * STEP, league.x[0], league.x[league.nx - 1]),
      z: clamp(target.z + dz * STEP, league.z[0], league.z[league.nz - 1]),
    });
  };
  const zone = lens.flat && [lens.to(-0.708, high), lens.to(0.708, low)];

  return (
    <>
      <svg
        className="pcall__marks" viewBox={`0 0 ${lens.w} ${lens.h}`} aria-hidden="true" data-aim={call && onMove ? '' : undefined}
        onClick={(e) => call && onMove && moveTo(...inside(e))}
      >
        {zone && <rect className="pcall__flatzone" x={zone[0][0]} y={zone[0][1]} width={zone[1][0] - zone[0][0]} height={zone[1][1] - zone[0][1]} />}
        {thrown.map((p, i) => {
          const [x, y] = spot(p.at);
          return (
            <g key={p.id} data-pitch={p.code}>
              <circle cx={x} cy={y} r={r} />
              <text x={x} y={y + r * 0.36} style={{ fontSize: r * 1.05 }}>{i + 1}</text>
            </g>
          );
        })}
        {call && (
          <>
            <ellipse className="pcall__ring" cx={cx} cy={cy} rx={ring[0] * feet} ry={ring[1] * (high - low) * feet} />
            <path className="pcall__cross" d={`M${cx - r} ${cy}h${2 * r}M${cx} ${cy - r}v${2 * r}`} />
          </>
        )}
      </svg>
      {call && onMove && (
        <button
          type="button" className="pcall__target" style={{ left: cx, top: cy }}
          aria-label={`Target: ${PITCH_NAMES[matchup.types[type]]} ${placeOf(target)}. Arrow keys move it.`}
          onKeyDown={onKeyDown}
          onPointerDown={(e) => {
            const [x, y] = inside(e);
            held.current = [cx - x, cy - y];
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!held.current) return;
            const [x, y] = inside(e);
            moveTo(x + held.current[0], y + held.current[1]);
          }}
          onPointerUp={() => { held.current = null; }}
          onPointerCancel={() => { held.current = null; }}
        />
      )}
    </>
  );
}
