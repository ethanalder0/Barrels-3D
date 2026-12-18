/* ---------------------------------------------------------------------------
   The field a spray chart is drawn on, and the game block's chart.

   MLB hit coordinates live in a ~250x250 grid with home plate near
   (125.42, 203.5) and roughly 2.29 feet per unit — the long-standing community
   conversion. Savant's hc_x / hc_y are the same grid. We take that to feet,
   then to the SVG at a chosen scale. Sanity-checked against a real batted
   ball: coordX 84.05 / coordY 81.28 → 95 ft pull side, 280 ft out, which lands
   in left field and matches its 312 ft reported distance.

   Every shape is placed by the same feet-to-SVG conversion as the batted
   balls, from real dimensions: a generic park, 330 ft down the lines and 400
   to centre (a card has no park of its own to draw). It used to be a sketch
   at its own scale, with foul lines at 33 degrees instead of 45, and a ball
   down the line landed fair.
--------------------------------------------------------------------------- */

const HOME = { x: 125.42, y: 203.5 };
const FEET_PER_UNIT = 2.29;

const FIELD = {
  lines: 330, // ft to the fence down each line
  center: 400, // ft to the fence in straightaway centre
  base: 90, // base paths
  rubber: 60.5, // home to the front of the rubber
  skinRadius: 95, // infield dirt arc, around the rubber
  grassInset: 3, // infield grass is the 90 ft square inset this much
  homeCircle: 13,
  moundCircle: 9,
};

/* Fence distance: the lines' distance at 45 degrees, centre's at 0. */
const fenceAt = (deg) => FIELD.lines + (FIELD.center - FIELD.lines) * Math.cos((deg * Math.PI) / 90);
const pt = ({ x, y }) => `${x.toFixed(1)} ${y.toFixed(1)}`;

/**
 * A field drawn `scale` SVG units to the foot with home plate at (ox, oy):
 * the shapes, and `place(hit)` for a hit's { x, y } in MLB coordinates.
 */
export function fieldLayout({ scale, ox = 150, oy }) {
  /** A point `feet` out along `deg` degrees from centre field (+ toward first). */
  const field = (deg, feet) => {
    const r = (deg * Math.PI) / 180;
    return { x: ox + Math.sin(r) * feet * scale, y: oy - Math.cos(r) * feet * scale };
  };

  const left = field(-45, FIELD.lines);
  const right = field(45, FIELD.lines);
  const fence = [];
  for (let d = -45; d <= 45; d += 3) fence.push(pt(field(d, fenceAt(d))));

  /* The dirt: out along each line to where the 95 ft arc round the rubber
     crosses it, then round that arc. Solved rather than eyeballed: the arc
     meets a foul line d feet out where d^2 - 2*d*r*cos45 + r^2 = R^2. */
  const R = FIELD.skinRadius;
  const m = FIELD.rubber;
  const b = -2 * m * Math.SQRT1_2;
  const d = (-b + Math.sqrt(b * b - 4 * (m * m - R * R))) / 2;
  const arc = (R * scale).toFixed(1);

  /* Infield grass: the base square pulled in on every side. */
  const half = (FIELD.base * Math.SQRT2) / 2; // centre of the square to a corner
  const mid = field(0, half);
  const u = (half - FIELD.grassInset * Math.SQRT2) * scale;

  return {
    scale,
    home: { x: ox, y: oy },
    outfield: `M${ox} ${oy} L${fence.join(' L')} Z`,
    skin: `M${ox} ${oy} L${pt(field(-45, d))} A${arc} ${arc} 0 0 1 ${pt(field(45, d))} Z`,
    grass: `M${pt({ x: mid.x, y: mid.y + u })} L${pt({ x: mid.x + u, y: mid.y })} L${pt({ x: mid.x, y: mid.y - u })} L${pt({ x: mid.x - u, y: mid.y })} Z`,
    lines: `M${ox} ${oy} L${pt(left)} M${ox} ${oy} L${pt(right)}`,
    mound: field(0, FIELD.rubber),
    bases: [45, -45].map((deg) => field(deg, FIELD.base)).concat(field(0, FIELD.base * Math.SQRT2)),
    place: ({ x, y }) => ({
      cx: ox + (x - HOME.x) * FEET_PER_UNIT * scale,
      cy: oy - (HOME.y - y) * FEET_PER_UNIT * scale,
    }),
  };
}

/** The park under the dots. */
export function FieldBackdrop({ layout }) {
  const f = layout;
  const dirt = 'rgba(217, 164, 65, 0.16)';
  return (
    <g aria-hidden="true">
      <path d={f.outfield} fill="var(--card-stock-3)" stroke="rgba(23, 69, 111, 0.22)" strokeWidth="1.2" />
      <path d={f.skin} fill={dirt} />
      <path d={f.grass} fill="var(--card-stock-3)" />
      <circle cx={f.home.x} cy={f.home.y} r={FIELD.homeCircle * f.scale} fill={dirt} />
      <circle cx={f.mound.x} cy={f.mound.y} r={FIELD.moundCircle * f.scale} fill={dirt} />
      {f.bases.map((b, i) => (
        <rect
          key={i}
          x={b.x - 1.3}
          y={b.y - 1.3}
          width="2.6"
          height="2.6"
          transform={`rotate(45 ${b.x} ${b.y})`}
          fill="rgba(23, 69, 111, 0.35)"
        />
      ))}
      <path d={f.lines} stroke="rgba(23, 69, 111, 0.28)" strokeWidth="1" strokeDasharray="4 4" />
    </g>
  );
}

export function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

const GAME_LAYOUT = fieldLayout({ scale: 0.42, oy: 168 });

/** This game's batted balls, on the card's game block. */
export default function SprayField({ hits }) {
  return (
    <svg viewBox="0 -4 300 184" role="img" aria-label={`${hits.length} tracked batted balls`}>
      <FieldBackdrop layout={GAME_LAYOUT} />
      {hits.map((h, i) => {
        const { cx, cy } = GAME_LAYOUT.place(h);
        const hard = (h.ev ?? 0) >= 95;
        return (
          <circle
            key={i}
            cx={clamp(cx, 6, 294)}
            cy={clamp(cy, 2, 174)}
            r={hard ? 4.2 : 3.4}
            fill={hard ? 'var(--card-gold-dark)' : 'var(--card-navy)'}
            opacity={hard ? 0.95 : 0.55}
          >
            <title>{[h.traj, h.ev != null && `${h.ev} mph`].filter(Boolean).join(' · ')}</title>
          </circle>
        );
      })}
    </svg>
  );
}
