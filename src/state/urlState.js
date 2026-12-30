/* ---------------------------------------------------------------------------
   The address bar: every screen and what it is showing, as a URL anyone can
   share, and back again. Plain functions with no React or window in them, so
   they are tested on their own (urlState.selftest.js).

     /                                  home
     /live?game=822940&date=2026-09-01  a game (date: which day's scoreboard)
       ...&ab=58                        ... on one play, by its at-bat index
     /games?date=2026-09-01             the scoreboard
     /players?pos=SS&range=70           players, filtered: a rating at least 70
     /players?batToBall=max40           ... or at most 40
     /players?preset=junk               a preset, by name
     /players?team=SEA                  a club's roster
     /teams?cat=stuff                   the team leaderboard
     /leaders?group=hitting&cat=wrcPlus one league leaderboard in full
     /ratings                           How Overall works
     /projections                       projections: the coming season all winter,
                                        live standings from Opening Day
     /projections/preseason?season=2027 a season's Opening Day projections
       ...&tab=teams&club=SEA           ... on the standings, one club open
     /tools/starter?pitcher=695243            would this reliever make a good starter?
     /tools/starter/how                       ... how those chances are worked out
     /tools/defense?team=MIL&starter=4   a club's best nine innings, its ace going 4
       ...&field=0-687637-...&arms=...  ... or a lineup of your own, by player id
     /tools/defense/how                  ... how the runs are worked out
     /tools/lineup?team=NYY          a club's nine hitters, in their best order
       ...&field=0-...&order=RF-DH-...  ... or nine of your own, by player id, and
                                        the order you put them in, by position
     /tools/pitches?pitcher=669373&batter=592450
                                        an at-bat between two men, called by you
     /tools/lineup/how               ... how those runs are worked out
     /daily                          today's at-bat, a real one, the same for everyone
     /daily/stats                    your line in it so far, out of this browser
     /daily/calling                  the daily where you call the pitches instead
     /daily/practice                 ... and any number of others, for practice
     /daily/batting                  batting practice: his pitches, and you swing
     /daily/moment                   ... in a real at-bat, from the biggest there have been
     /settings
     ...&player=669257                  any of these with a player card open

   Rating values in the URL are always percentiles, whatever scale the page is
   showing, so a link means the same thing to everyone. ?replay, ?speed and
   ?gamePk are the existing replay options; they ride along unchanged, as does
   ?asOf, which runs the Projections page as of a past day on a development
   server. Speed is
   also a rating: on /players it is the rating unless a replay is running, and
   a Speed filter wins over carrying the replay speed.
--------------------------------------------------------------------------- */

import { INITIAL_VIEW, POSITIONS, PRESETS, activePreset, makeFilter, presetPatch } from '../data/playerBoard.js';
import { INITIAL_RUNS, INNINGS, POSITIONS as SPOTS, starterInnings } from '../data/runPrevention.js';
import { INITIAL_SCORING, SPOTS as NINE } from '../data/runScoring.js';

/** Whose at-bat the Pitch Caller is on, by id; null is the pair it opens with. */
export const INITIAL_PITCHING = { pitcher: null, batter: null };

export const KEPT = ['replay', 'speed', 'gamePk', 'asOf'];

const PATHS = {
  home: '/',
  live: '/live',
  games: '/games',
  players: '/players',
  ratings: '/ratings',
  projections: '/projections',
  whatif: '/tools/starter',
  whatifabout: '/tools/starter/how',
  whatifruns: '/tools/defense',
  whatifrunsabout: '/tools/defense/how',
  whatifscoring: '/tools/lineup',
  whatifscoringabout: '/tools/lineup/how',
  whatifpitching: '/tools/pitches',
  whatifpitchingabout: '/tools/pitches/how',
  daily: '/daily',
  dailystats: '/daily/stats',
  dailycalling: '/daily/calling',
  dailypractice: '/daily/practice',
  dailybatting: '/daily/batting',
  dailymoment: '/daily/moment',
  settings: '/settings',
  leaderboard: '/leaders',
};
const SCREENS = Object.fromEntries(Object.entries(PATHS).map(([screen, path]) => [path, screen]));
// Where these pages were when the menu was called What If. Links to them still
// work, and turn into the new ones as they open.
const MOVED = { '/what-if': '/tools/starter', '/what-if/runs': '/tools/defense', '/what-if/scoring': '/tools/lineup', '/what-if/pitching': '/tools/pitches' };
Object.entries(MOVED).forEach(([old, path]) => { MOVED[`${old}/how`] = `${path}/how`; });
MOVED['/tools'] = '/tools/starter';

/** The path as it is written now: no slash at the end, and moved pages where they went. */
const pathOf = (pathname) => {
  const path = (pathname || '/').replace(/\/+$/, '') || '/';
  return MOVED[path] ?? path;
};
const PRESEASON_PATH = '/projections/preseason';
const SEASON = /^\d{4}$/;
const TABS = ['hitters', 'pitchers', 'teams'];

/** What the Projections page shows: the current page, or a season's Opening Day projections. */
export const INITIAL_PROJECTIONS = { preseason: false, season: null, tab: null, club: null };

// Everything else in a /players query is a rating.
const RESERVED = new Set([
  ...KEPT, 'date', 'game', 'player', 'pool', 'pos', 'team', 'bats', 'throws', 'sort', 'dir', 'thin', 'pt', 'role',
  'preset', 'cat', 'group', 'stat', 'ab',
]);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
// The players list's stat categories other than Overall (statColumns.js).
const STATS = ['traditional', 'expected', 'defense'];
const TEAM = /^[A-Z]{2,3}$/;
const ID = /^\d{1,9}$/;
const AT_BAT = /^\d{1,3}$/;
const AT_BAT_ID = /^ab-(\d{1,3})$/;
const RATING = /^(max)?(\d{1,3})$/;
const SORT = /^[A-Za-z]{2,24}$/;

// The pitchers' list's role in the address; starters, the default, need none.
const ROLE_PARAM = { rp: 'RP', all: 'all' };
const naturalDir = (key) => (key === 'name' ? 1 : -1);

/* --- reading -------------------------------------------------------------- */

function readPlayersView(params, teamsView) {
  const team = TEAM.test(params.get('team') ?? '') ? params.get('team') : null;

  if (teamsView) {
    // Pitching was one team number until it split into Starters and Relievers.
    const cat = params.get('cat') === 'pitching' ? 'starters' : params.get('cat') || 'overall';
    return { ...INITIAL_VIEW, view: 'teams', cat, team };
  }

  const preset = PRESETS.find((p) => p.id === params.get('preset'));
  const view = preset ? { ...INITIAL_VIEW, ...presetPatch(preset) } : { ...INITIAL_VIEW };

  if (!preset) {
    view.pool = params.get('pool') === 'pitchers' ? 'pitchers' : 'hitters';
    if (POSITIONS.includes(params.get('pos')) && view.pool === 'hitters') view.pos = params.get('pos');
    if (['L', 'R', 'S'].includes(params.get('bats')) && view.pool === 'hitters') view.bats = params.get('bats');
    if (['L', 'R'].includes(params.get('throws'))) view.throws = params.get('throws');
    if (view.pool === 'pitchers') view.role = ROLE_PARAM[params.get('role')] ?? 'SP';
    view.team = team;
    const ratings = [];
    const replaying = params.has('replay');
    params.forEach((value, key) => {
      if (RESERVED.has(key) && !(key === 'speed' && !replaying)) return;
      const m = RATING.exec(value);
      if (m && SORT.test(key)) ratings.push(makeFilter(key, m[1] ? 'max' : 'min', Math.min(100, Number(m[2]))));
    });
    view.ratings = ratings;
    // A club and nothing else is its roster, which lists hitters and pitchers.
    const plain = !ratings.length && view.pos === 'All' && view.bats === 'Any' && view.throws === 'Any';
    if (team && plain && !params.has('pool')) view.pool = null;
  }

  if (['regulars', 'nonregulars'].includes(params.get('pt'))) view.pt = params.get('pt');
  if (params.get('thin') === '1') view.includeThin = true;
  if (STATS.includes(params.get('stat'))) view.stat = params.get('stat');
  const sortKey = params.get('sort');
  if (sortKey && SORT.test(sortKey)) {
    const dir = params.get('dir');
    view.sort = { key: sortKey, dir: dir === 'asc' ? 1 : dir === 'desc' ? -1 : naturalDir(sortKey) };
  }
  return view;
}

/* A lineup is player ids joined by '-', with 0 for nobody: eight positions in
   POSITIONS' order, and nine innings. Both or neither. */
const ids = (text, n) => {
  const list = (text ?? '').split('-');
  return list.length === n && list.every((id) => ID.test(id)) ? list.map((id) => (Number(id) ? id : null)) : null;
};
const joined = (list) => list.map((id) => id ?? 0).join('-');

const once = (list) => new Set(list.filter(Boolean)).size === list.filter(Boolean).length;
const parkIn = (params) => (params.get('park') === 'own' || TEAM.test(params.get('park') ?? '') ? params.get('park') : null);
const placed = (spots, list) => Object.fromEntries(spots.map((pos, i) => [pos, list[i]]).filter(([, id]) => id));

function readRuns(params) {
  const field = ids(params.get('field'), Object.keys(SPOTS).length);
  const arms = ids(params.get('arms'), INNINGS);
  const own = field && arms && once(field)
    && arms.every((id, i) => !id || arms.indexOf(id) === i || arms[i - 1] === id); // nobody twice, nobody back
  const innings = Number(params.get('starter'));
  return {
    ...INITIAL_RUNS,
    team: TEAM.test(params.get('team') ?? '') ? params.get('team') : null,
    // A lineup's own starter says how many he goes, unless the slider has moved since.
    innings: innings >= 1 && innings <= INNINGS && Number.isInteger(innings) ? innings : (own && starterInnings(arms)) || INITIAL_RUNS.innings,
    gloves: params.get('gloves') === 'regulars' ? 'regulars' : 'best',
    park: parkIn(params),
    ...(own ? { field: placed(Object.keys(SPOTS), field), arms } : null),
  };
}

function writeRuns(runs, params) {
  if (runs.team) params.set('team', runs.team);
  if (runs.innings !== (runs.field ? starterInnings(runs.arms) : INITIAL_RUNS.innings)) params.set('starter', String(runs.innings));
  if (runs.gloves !== INITIAL_RUNS.gloves) params.set('gloves', runs.gloves);
  if (runs.park) params.set('park', runs.park);
  if (runs.field) {
    params.set('field', joined(Object.keys(SPOTS).map((pos) => runs.field[pos])));
    params.set('arms', joined(runs.arms));
  }
}

function readScoring(params) {
  const field = ids(params.get('field'), NINE.length);
  const order = params.get('order')?.split('-') ?? [];
  return {
    ...INITIAL_SCORING,
    team: TEAM.test(params.get('team') ?? '') ? params.get('team') : null,
    nine: params.get('nine') === 'regulars' ? 'regulars' : 'best',
    park: parkIn(params),
    field: field && once(field) ? placed(NINE, field) : null,
    order: order.length === NINE.length && NINE.every((pos) => order.includes(pos)) ? order : null,
  };
}

function writeScoring({ team, nine, park, field, order }, params) {
  if (team) params.set('team', team);
  if (nine !== INITIAL_SCORING.nine) params.set('nine', nine);
  if (park) params.set('park', park);
  if (field) params.set('field', joined(NINE.map((pos) => field[pos])));
  if (order) params.set('order', order.join('-'));
}

/**
 * The state a URL describes: only the parts it names. `entered` is true for
 * any address but the bare home page, so a shared link skips the splash.
 */
export function readUrl(pathname, search) {
  const params = new URLSearchParams(search);
  const path = pathOf(pathname);
  const teamsView = path === '/teams';
  const preseasonView = path === PRESEASON_PATH;
  const screen = teamsView ? 'players' : preseasonView ? 'projections' : SCREENS[path] ?? 'home';

  const out = {
    screen,
    entered: path !== '/' || params.has('player'),
    playerCardId: ID.test(params.get('player') ?? '') ? params.get('player') : null,
  };
  if (DATE.test(params.get('date') ?? '')) out.scoreboardDate = params.get('date');
  if (screen === 'players') out.playersView = readPlayersView(params, teamsView);
  if (screen === 'projections') {
    out.projectionsView = preseasonView
      ? {
          preseason: true,
          season: SEASON.test(params.get('season') ?? '') ? Number(params.get('season')) : null,
          tab: TABS.includes(params.get('tab')) ? params.get('tab') : null,
          club: TEAM.test(params.get('club') ?? '') ? params.get('club') : null,
        }
      : { ...INITIAL_PROJECTIONS };
  }
  if (screen === 'whatif') out.whatIfPitcher = ID.test(params.get('pitcher') ?? '') ? params.get('pitcher') : null;
  if (screen === 'whatifpitching') {
    const named = (key) => (ID.test(params.get(key) ?? '') ? params.get(key) : null);
    out.pitching = { pitcher: named('pitcher'), batter: named('batter') };
  }
  if (screen === 'whatifruns') out.runs = readRuns(params);
  if (screen === 'whatifscoring') out.scoring = readScoring(params);
  if (screen === 'live' && ID.test(params.get('game') ?? '')) {
    out.selectedGameId = params.get('game');
    // A play is opened once its game has loaded; see pendingPlay in AppState.
    if (AT_BAT.test(params.get('ab') ?? '')) {
      out.pendingPlay = { gameId: out.selectedGameId, atBatId: `ab-${Number(params.get('ab'))}` };
    }
  }
  if (screen === 'leaderboard' && params.get('group') && params.get('cat')) {
    out.leaderboard = { groupId: params.get('group'), categoryId: params.get('cat') };
  }
  return out;
}

/* --- writing -------------------------------------------------------------- */

function writePlayersView(view, params) {
  if (view.view === 'teams') {
    if (view.cat && view.cat !== 'overall') params.set('cat', view.cat);
    if (view.team) params.set('team', view.team);
    return '/teams';
  }

  const preset = activePreset(view);
  let defaultSort = { key: 'ovr', dir: -1 };
  if (preset) {
    params.set('preset', preset.id);
    defaultSort = presetPatch(preset).sort;
  } else if (view.team && !view.pool) {
    params.set('team', view.team);
  } else {
    if (view.pool === 'pitchers') params.set('pool', 'pitchers');
    if (view.pool === 'pitchers' && (view.role ?? 'SP') !== 'SP') params.set('role', view.role === 'RP' ? 'rp' : 'all');
    else if (view.team) params.set('pool', 'hitters'); // a club plus filters is a list, not its roster
    if (view.pos !== 'All') params.set('pos', view.pos);
    if (view.team) params.set('team', view.team);
    if (view.bats !== 'Any') params.set('bats', view.bats);
    if (view.throws !== 'Any') params.set('throws', view.throws);
    view.ratings.forEach((f) => params.set(f.key, f.op === 'max' ? `max${f.pct}` : String(f.pct)));
  }
  if ((view.pt ?? 'all') !== 'all') params.set('pt', view.pt);
  if (view.includeThin) params.set('thin', '1');
  if (STATS.includes(view.stat)) params.set('stat', view.stat);
  if (view.sort.key !== defaultSort.key || view.sort.dir !== defaultSort.dir) {
    params.set('sort', view.sort.key);
    if (view.sort.dir !== naturalDir(view.sort.key)) params.set('dir', view.sort.dir > 0 ? 'asc' : 'desc');
  }
  return '/players';
}

/**
 * The URL for a state. `kept` is the replay options from the address the app
 * opened on, carried along so a replay session keeps replaying.
 */
export function writeUrl(state, kept = {}) {
  const params = new URLSearchParams();
  let path = PATHS[state.screen] ?? '/';

  if (state.screen === 'players') path = writePlayersView(state.playersView ?? INITIAL_VIEW, params);
  if (state.screen === 'projections' && state.projectionsView?.preseason) {
    const view = state.projectionsView;
    path = PRESEASON_PATH;
    if (view.season) params.set('season', String(view.season));
    if (view.tab && view.tab !== 'hitters') params.set('tab', view.tab);
    if (view.club && view.tab === 'teams') params.set('club', view.club);
  }
  if (state.screen === 'live' && state.selectedGameId && ID.test(String(state.selectedGameId))) {
    params.set('game', String(state.selectedGameId));
  }
  if ((state.screen === 'live' || state.screen === 'games') && state.scoreboardDate) {
    params.set('date', state.scoreboardDate);
  }
  /* A play picked by hand is part of the address, so it can be shared. One
     the app follows on its own (the live at-bat, highlights) is not. */
  if (state.screen === 'live' && params.has('game')) {
    const pending = state.pendingPlay?.gameId === String(state.selectedGameId) ? state.pendingPlay.atBatId : null;
    const picked = !state.followLatest && state.highlights == null ? state.selectedAtBatId : null;
    const m = AT_BAT_ID.exec(pending ?? picked ?? '');
    if (m) params.set('ab', m[1]);
  }
  if (state.screen === 'leaderboard' && state.leaderboard) {
    params.set('group', state.leaderboard.groupId);
    params.set('cat', state.leaderboard.categoryId);
  }
  if (state.screen === 'whatif' && state.whatIfPitcher) params.set('pitcher', String(state.whatIfPitcher));
  if (state.screen === 'whatifpitching') {
    ['pitcher', 'batter'].forEach((key) => state.pitching?.[key] && params.set(key, String(state.pitching[key])));
  }
  if (state.screen === 'whatifruns' && state.runs) writeRuns(state.runs, params);
  if (state.screen === 'whatifscoring' && state.scoring) writeScoring(state.scoring, params);
  if (state.playerCardId) params.set('player', String(state.playerCardId));
  KEPT.forEach((key) => {
    if (kept[key] != null && !params.has(key)) params.set(key, kept[key]);
  });

  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

/** The parts of a URL that make it a different page, for the back button. An old
    address and its new one are the same page, or Back would never get past it. */
export function pageOf(url) {
  const [path, query = ''] = url.split('?');
  const params = new URLSearchParams(query);
  return [pathOf(path), params.get('player') ?? '', params.get('team') ?? '', params.get('preset') ?? '',
    params.get('season') ?? '', params.get('club') ?? ''].join('|');
}
