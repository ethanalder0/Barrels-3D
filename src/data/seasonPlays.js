/* ---------------------------------------------------------------------------
   What the card's two season charts share: a hitter's hits (HitChart.jsx) and
   a pitcher's strikeouts (StrikeoutChart.jsx), and the replay either one opens
   (CardReplay.jsx). No React.
--------------------------------------------------------------------------- */

export const NAMES = { '1B': 'Single', '2B': 'Double', '3B': 'Triple', HR: 'Home run', K: 'Strikeout' };

// A finger taps; a mouse clicks. Read once: a device does not change mid-visit.
export const TAP = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;

function shortDate(iso) {
  if (!iso) return '';
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** "Sep 14 at MIN", "Jun 2 vs BOS". */
export function where(play) {
  return [shortDate(play.date), play.opp && `${play.away ? 'at' : 'vs'} ${play.opp}`].filter(Boolean).join(' ');
}

export function speedText(mph, units) {
  if (mph == null) return null;
  return units === 'metric' ? `${(mph * 1.60934).toFixed(1)} km/h` : `${mph.toFixed(1)} mph`;
}

export function distanceText(feet, units) {
  if (feet == null) return null;
  return units === 'metric' ? `${Math.round(feet * 0.3048)} m` : `${feet} ft`;
}

/** The numbers on a play: "111.6 mph, 30°, 425 ft", or "99.0 mph 4-Seam
    Fastball, 2465 rpm, Stuff+ 142" for a strikeout. */
export function playDetail(play, units) {
  const parts =
    play.result === 'K'
      ? [
          [speedText(play.velo, units), play.pitch].filter(Boolean).join(' '),
          play.spin != null && `${play.spin} rpm`,
          play.stuff != null && `Stuff+ ${play.stuff}`,
        ]
      : [speedText(play.ev, units), play.la != null && `${Math.round(play.la)}°`, distanceText(play.dist, units)];
  return parts.filter(Boolean).join(', ');
}

/**
 * The play whose dot is nearest the pointer, within `radius` SVG units, or
 * null. Nearest rather than the dot underneath: a season is a hundred-odd
 * dots, some on top of each other, and a fingertip covers several.
 *
 * @param dots  [{ play, cx, cy }]
 */
export function nearestPlay(svg, event, dots, radius) {
  const ctm = svg?.getScreenCTM();
  if (!ctm) return null;
  const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(ctm.inverse());
  let best = null;
  let bestD = radius * radius;
  for (const d of dots) {
    const dd = (d.cx - p.x) ** 2 + (d.cy - p.y) ** 2;
    if (dd < bestD) {
      best = d.play;
      bestD = dd;
    }
  }
  return best;
}
