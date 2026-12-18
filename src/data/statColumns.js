/* ---------------------------------------------------------------------------
   The Player stats page's stat categories: the back of the card, as columns.
   Values come from server/stat_sheet.py, keyed as there. Overall (the ratings)
   stays the page's default; these are the other ways to look at the same
   players, with the same filters.
--------------------------------------------------------------------------- */

export const STAT_CATEGORIES = {
  hitters: [
    ['overall', 'Overall'],
    ['traditional', 'Traditional'],
    ['expected', 'Expected & batted ball'],
    ['defense', 'Speed & defense'],
  ],
  pitchers: [
    ['overall', 'Overall'],
    ['traditional', 'Traditional'],
    ['expected', 'Expected & discipline'],
  ],
};

const OPS_NOTE = 'on the OPS scale: reads like OPS, but each event counts for the runs it is worth';

/* fmt: how to print it (formatStat). low: lower is better, so it sorts
   ascending first. count: a counting stat (HR, WAR, runs saved); the rest are
   rates, where a one-PA 1.000 would otherwise lead the list, so sorting by one
   ranks players with a real sample first (rateFloor). Each category's first
   `sort` column is its default order. */
const HITTERS = {
  traditional: [
    { key: 'war', label: 'WAR', title: 'Wins above replacement (FanGraphs scale)', fmt: 'dec1', count: true, sort: true },
    { key: 'g', label: 'G', title: 'Games', fmt: 'int', count: true },
    { key: 'pa', label: 'PA', title: 'Plate appearances', fmt: 'int', count: true },
    { key: 'avg', label: 'AVG', title: 'Batting average', fmt: 'rate' },
    { key: 'obp', label: 'OBP', title: 'On-base percentage', fmt: 'rate' },
    { key: 'slg', label: 'SLG', title: 'Slugging percentage', fmt: 'rate' },
    { key: 'ops', label: 'OPS', title: 'On-base plus slugging', fmt: 'rate' },
    { key: 'hr', label: 'HR', title: 'Home runs', fmt: 'int', count: true },
    { key: 'rbi', label: 'RBI', title: 'Runs batted in', fmt: 'int', count: true },
    { key: 'sb', label: 'SB', title: 'Stolen bases', fmt: 'int', count: true },
  ],
  expected: [
    { key: 'xops', label: 'xOPS', title: `xwOBA ${OPS_NOTE}`, fmt: 'rate', sort: true },
    { key: 'woba', label: 'wOBA', title: 'Weighted on-base average', fmt: 'rate' },
    { key: 'wops', label: 'wOPS', title: `wOBA ${OPS_NOTE}`, fmt: 'rate' },
    { key: 'xwoba', label: 'xwOBA', title: 'Expected wOBA, from the quality of his contact, strikeouts and walks', fmt: 'rate' },
    { key: 'wrcPlus', label: 'wRC+', title: 'Runs created against the league, park-adjusted: 100 is average', fmt: 'int' },
    { key: 'xba', label: 'xBA', title: 'Expected batting average', fmt: 'rate' },
    { key: 'xslg', label: 'xSLG', title: 'Expected slugging', fmt: 'rate' },
    { key: 'iso', label: 'ISO', title: 'Isolated power: SLG minus AVG', fmt: 'rate' },
    { key: 'xiso', label: 'xISO', title: 'Expected isolated power', fmt: 'rate' },
    { key: 'barrelPct', label: 'Barrel%', title: 'Barrels per batted ball', fmt: 'pct' },
    { key: 'hardHitPct', label: 'Hard hit', title: 'Batted balls at 95 mph or harder', fmt: 'pct' },
    { key: 'exitVelo', label: 'Exit velo', title: 'Average exit velocity', fmt: 'mph' },
    { key: 'launchAngle', label: 'Launch', title: 'Average launch angle', fmt: 'deg' },
    { key: 'sweetSpotPct', label: 'Sweet spot', title: 'Batted balls launched 8° to 32°', fmt: 'pct' },
    { key: 'kPct', label: 'K%', title: 'Strikeout rate', fmt: 'pct', low: true },
    { key: 'bbPct', label: 'BB%', title: 'Walk rate', fmt: 'pct' },
  ],
  defense: [
    { key: 'runsPrevented', label: 'Runs saved', title: 'Fielding runs prevented (Statcast)', fmt: 'signed', count: true, sort: true },
    { key: 'oaa', label: 'OAA', title: 'Outs above average', fmt: 'signed', count: true },
    { key: 'catchRuns', label: 'Catching', title: "A catcher's framing, blocking and throwing, in runs", fmt: 'signed1', count: true },
    { key: 'sprintSpeed', label: 'Sprint', title: 'Sprint speed, his fastest runs', fmt: 'fps' },
    { key: 'hpTo1b', label: 'Home→1B', title: 'Home to first, seconds', fmt: 'sec', low: true },
  ],
  // A catcher's glove in its parts, when the list is catchers only.
  catchers: [
    { key: 'catchRuns', label: 'Catching', title: 'Framing + blocking + throwing, in runs', fmt: 'signed1', count: true, sort: true },
    { key: 'framingRuns', label: 'Framing', title: 'Framing runs', fmt: 'signed1', count: true },
    { key: 'blockingRuns', label: 'Blocking', title: 'Blocking runs', fmt: 'signed1', count: true },
    { key: 'throwingRuns', label: 'Throwing', title: 'Throwing runs', fmt: 'signed1', count: true },
    { key: 'sprintSpeed', label: 'Sprint', title: 'Sprint speed, his fastest runs', fmt: 'fps' },
    { key: 'hpTo1b', label: 'Home→1B', title: 'Home to first, seconds', fmt: 'sec', low: true },
  ],
};

const PITCHERS = {
  traditional: [
    { key: 'war', label: 'WAR', title: 'Wins above replacement (FanGraphs scale)', fmt: 'dec1', count: true, sort: true },
    { key: 'g', label: 'G', title: 'Games', fmt: 'int', count: true },
    { key: 'gs', label: 'GS', title: 'Games started', fmt: 'int', count: true },
    { key: 'w', label: 'W', title: 'Wins', fmt: 'int', count: true },
    { key: 'l', label: 'L', title: 'Losses', fmt: 'int', count: true, low: true },
    { key: 'era', label: 'ERA', title: 'Earned run average', fmt: 'dec2', low: true },
    { key: 'ip', label: 'IP', title: 'Innings pitched', fmt: 'ip', count: true },
    { key: 'k', label: 'K', title: 'Strikeouts', fmt: 'int', count: true },
    { key: 'bb', label: 'BB', title: 'Walks', fmt: 'int', count: true, low: true },
    { key: 'whip', label: 'WHIP', title: 'Walks and hits per inning', fmt: 'dec2', low: true },
    { key: 'sv', label: 'SV', title: 'Saves', fmt: 'int', count: true },
  ],
  expected: [
    { key: 'xera', label: 'xERA', title: 'Expected ERA, from the quality of contact allowed, strikeouts and walks', fmt: 'dec2', low: true, sort: true },
    { key: 'fip', label: 'FIP', title: 'Fielding-independent pitching', fmt: 'dec2', low: true },
    { key: 'xfip', label: 'xFIP', title: 'FIP with a league-average home-run rate on fly balls', fmt: 'dec2', low: true },
    { key: 'eraMinus', label: 'ERA-', title: 'ERA against the league, park-adjusted: 100 is average, lower is better', fmt: 'int', low: true },
    { key: 'kPct', label: 'K%', title: 'Strikeout rate', fmt: 'pct' },
    { key: 'bbPct', label: 'BB%', title: 'Walk rate', fmt: 'pct', low: true },
    { key: 'whiffPct', label: 'Whiff%', title: 'Swings that miss', fmt: 'pct' },
    { key: 'edgePct', label: 'Edge%', title: 'Pitches on the edges of the zone', fmt: 'pct' },
    { key: 'xwoba', label: 'xwOBA', title: 'Expected wOBA allowed', fmt: 'rate', low: true },
    { key: 'hardHitPct', label: 'Hard hit', title: 'Batted balls allowed at 95 mph or harder', fmt: 'pct', low: true },
    { key: 'fastballVelo', label: 'FB velo', title: 'Average fastball velocity', fmt: 'mph' },
  ],
};

/** The columns for a category, or [] for Overall (the ratings table). */
export function statColumns(pool, stat, pos) {
  if (stat === 'overall') return [];
  if (pool === 'pitchers') return PITCHERS[stat] ?? [];
  if (stat === 'defense' && pos === 'C') return HITTERS.catchers;
  return HITTERS[stat] ?? [];
}

/** A category's default order: its first column marked `sort`. */
export function defaultStatSort(columns) {
  const col = columns.find((c) => c.sort) ?? columns[0];
  return col ? { key: col.key, dir: col.low ? 1 : -1 } : null;
}

const signed = (v, digits) => {
  const text = Math.abs(v).toFixed(digits);
  if (Number(text) === 0) return text;
  return v > 0 ? `+${text}` : `−${text}`;
};

/** A stat as the card prints it. `metric` follows the Settings toggle. */
export function formatStat(value, fmt, metric = false) {
  if (value == null || Number.isNaN(value)) return '—';
  switch (fmt) {
    case 'int':
      return String(Math.round(value));
    case 'rate': {
      const text = Number(value).toFixed(3);
      return text.startsWith('0.') ? text.slice(1) : text;
    }
    case 'dec1':
      return Number(value).toFixed(1);
    case 'dec2':
      return Number(value).toFixed(2);
    case 'pct':
      return `${Number(value).toFixed(1)}%`;
    case 'signed':
      return signed(value, 0);
    case 'signed1':
      return signed(value, 1);
    case 'mph':
      return (metric ? value * 1.60934 : value).toFixed(1);
    case 'fps':
      return (metric ? value * 0.3048 : value).toFixed(1);
    case 'sec':
      return Number(value).toFixed(2);
    case 'deg':
      return `${Number(value).toFixed(1)}°`;
    case 'ip': {
      // 123.333 innings is 123 and one out: 123.1.
      const whole = Math.floor(value + 1e-9);
      return `${whole}.${Math.round((value - whole) * 3)}`;
    }
    default:
      return String(value);
  }
}

/** Column units, for the header, where the setting changes them. */
export function unitOf(fmt, metric) {
  if (fmt === 'mph') return metric ? 'km/h' : 'mph';
  if (fmt === 'fps') return metric ? 'm/s' : 'ft/s';
  return null;
}

/* The sample a rate stat needs to be ranked with the rest, per team game so
   far: 1 PA for a hitter (162 by season's end), half a batter faced for a
   pitcher (81, about 20 innings). Lighter than the page's "regular", which
   would leave out most relievers. */
export const RATE_PA_PER_GAME = 1;
export const RATE_BF_PER_GAME = 0.5;

export function rateFloor(games, pitcher) {
  return Math.round((pitcher ? RATE_BF_PER_GAME : RATE_PA_PER_GAME) * (games ?? 162));
}

/**
 * Rows sorted by one stat; a player with no value goes last either way. By a
 * rate (`col` not a count), players under `floor` playing time (player.pt, PA
 * or batters faced) come after everyone over it, each group in order.
 */
export function sortByStat(rows, sheet, sort, col = null, floor = 0) {
  const value = (p) => (sort.key === 'name' ? p.name : sheet[p.id]?.[sort.key]);
  const rated = col && !col.count && floor > 0;
  const small = (p) => (rated && (p.pt ?? 0) < floor ? 1 : 0);
  return rows.slice().sort((a, b) => {
    if (small(a) !== small(b)) return small(a) - small(b);
    const va = value(a);
    const vb = value(b);
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    return (va < vb ? -1 : va > vb ? 1 : 0) * sort.dir;
  });
}
