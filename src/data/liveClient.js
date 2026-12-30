/* ---------------------------------------------------------------------------
   Client for the Python backend (server/app.py).

   Two transports:
     fetchGames()/fetchSnapshot() — plain REST, used for the game list and for a
       first paint before the stream warms up
     openGameStream()             — EventSource; the backend pushes a fresh
       `snapshot` on every poll plus one `play` per new pitch / completed at-bat

   EventSource reconnects on its own, so there is no retry logic here — we just
   surface the connection state so the UI can say so.
--------------------------------------------------------------------------- */

import { prepareDaily } from './daily.js';
import { prepareLeague } from './pitchCalling.js';
import { prepareRuns } from './runPrevention.js';
import { prepareScoring } from './runScoring.js';

const API = '/api';

/* ---------------------------------------------------------------------------
   TIME ZONES
   ---------------------------------------------------------------------------
   The backend runs wherever it is hosted — on a cloud server, usually UTC — so
   nothing it says about "today" or "7:10 PM" can be trusted to mean the
   viewer's today or the viewer's 7:10. Both are decided here instead, in the
   browser, which is the only place that knows the viewer's clock:

     · every scoreboard request names a date, the viewer's local one
     · every start time is re-read from its ISO instant and formatted in the
       viewer's own zone, overwriting the backend's `startsAt`

   Doing it at the edge means every screen that prints `startsAt` is right
   without knowing any of this.
--------------------------------------------------------------------------- */

/** A local calendar day as YYYY-MM-DD. Not toISOString(), which is UTC's day. */
export function localISODay(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const START_FORMAT = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

/** The game with `startsAt` in the viewer's time zone, when the ISO allows. */
function localizeGame(game) {
  if (!game?.startsAtISO) return game;
  const at = new Date(game.startsAtISO);
  if (Number.isNaN(at.getTime())) return game;
  return { ...game, startsAt: START_FORMAT.format(at) };
}

/** The same for a snapshot, whose game sits one level down. */
export function localizeSnapshot(snap) {
  return snap?.game ? { ...snap, game: localizeGame(snap.game) } : snap;
}

async function getJSON(path, { signal } = {}) {
  const res = await fetch(`${API}${path}`, { signal, headers: { Accept: 'application/json' } });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`${res.status} ${res.statusText}${detail ? `: ${detail.slice(0, 200)}` : ''}`);
  }
  return res.json();
}

/**
 * Today's scoreboard.
 *
 * Returns the staleness flags too: when statsapi is unreachable the backend
 * serves its last good board rather than failing, and says so.
 */
export async function fetchGames({ date, signal } = {}) {
  const qs = `?date=${encodeURIComponent(date || localISODay())}`;
  const payload = await getJSON(`/games${qs}`, { signal });
  return {
    games: (payload.games ?? []).map(localizeGame),
    stale: Boolean(payload.stale),
    ageSeconds: payload.ageSeconds ?? 0,
  };
}

/**
 * Advanced-stat league leaders. Cached hard on the backend (10 min) because
 * these move once a day at most.
 *
 * `per` is names per category — the home page's boards show five, the full
 * page asks for fifty. The backend builds at the larger depth either way and
 * slices, so expanding a board costs no extra upstream work.
 */
export async function fetchLeaders({ season, per, signal } = {}) {
  const params = new URLSearchParams();
  if (season) params.set('season', season);
  if (per) params.set('per', String(per));
  const qs = params.toString();
  return getJSON(`/leaders${qs ? `?${qs}` : ''}`, { signal });
}

/**
 * The latest finished day's home runs, longest first, for the home page's
 * field; a few days' worth when one day had too few. Changes once a day.
 */
export function fetchHomeRuns(opts) {
  return getJSON('/home-runs', opts);
}

/**
 * The season's top five home run hitters and every one they hit:
 * `{ season, leaders: [{ playerId, name, team, count, homeRuns }] }`.
 */
export function fetchHomeRunLeaders(opts) {
  return getJSON('/home-runs/leaders', opts);
}

/**
 * Everyone on a roster, for player search. Asked for once per page load, on the
 * first focus of a search box -- 118 KB nobody should pay for until they search.
 */
let playerIndex = null;
export function loadPlayerIndex() {
  if (!playerIndex) {
    playerIndex = getJSON('/players')
      .then((payload) => payload.players ?? [])
      .catch((err) => {
        playerIndex = null; // a later focus may try again
        throw err;
      });
  }
  return playerIndex;
}

/** Overall and top rating for a page of search results: { id: summary | null }. */
export async function fetchPlayerSummaries(ids, { signal } = {}) {
  const payload = await getJSON(`/players/summary?ids=${ids.join(',')}`, { signal });
  return payload.summaries ?? {};
}

/**
 * Every player's ratings and every club's numbers, for the Players page. About
 * 60 KB gzipped, asked for once per page load, on the first visit to the page.
 *
 * Rating the whole league takes the server a while after a restart. Until it is
 * done it answers `{ building: true }` and this keeps asking.
 */
const BOARD_POLL_MS = 3000;
const BOARD_POLLS = 60;
let playerBoard = null;

async function pollBoard(path, what) {
  for (let i = 0; i < BOARD_POLLS; i += 1) {
    const payload = await getJSON(path);
    if (!payload.building) return payload;
    await new Promise((resolve) => setTimeout(resolve, BOARD_POLL_MS));
  }
  throw new Error(`the ${what} are taking too long`);
}

const pollPlayerBoard = () => pollBoard('/players/ratings', 'ratings');

export function loadPlayerBoard() {
  if (!playerBoard) {
    playerBoard = pollPlayerBoard().catch((err) => {
      playerBoard = null; // a later visit may try again
      throw err;
    });
  }
  return playerBoard;
}

/**
 * Every player's card-back stats for a season (server/stat_sheet.py), for the
 * Player stats page's stat categories: `{ season, hitters: {id: {...}},
 * pitchers: {id: {...}} }`. Built in the background, so it may answer
 * `{ building: true }` first; fetched only when a category is opened.
 */
const statSheets = new Map();

export function loadPlayerStats(season) {
  if (!statSheets.has(season)) {
    statSheets.set(
      season,
      pollBoard(`/players/stats?season=${season}`, 'stats').catch((err) => {
        statSheets.delete(season);
        throw err;
      }),
    );
  }
  return statSheets.get(season);
}

/* ?asOf=YYYY-MM-DD in the address runs the Projections page as of that day.
   Only a development server honours it (server/app.py); it rides along in the
   address as you move around (urlState.js KEPT). */
function withAsOf(path) {
  const asOf = new URLSearchParams(window.location.search).get('asOf');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf ?? '')) return path;
  return `${path}${path.includes('?') ? '&' : '?'}asOf=${asOf}`;
}

/**
 * The Projections page. All winter, the coming season for everyone on a
 * roster, `{ mode: 'upcoming', season, target, hitters, pitchers, standings }`;
 * from Opening Day, live standings and odds, `{ mode: 'live', clubs, ... }`.
 * Built in the background like the ratings, so it may answer
 * `{ building: true }` first.
 */
let forecastBoard = null;

export function loadForecastBoard() {
  if (!forecastBoard) {
    forecastBoard = pollBoard(withAsOf('/projections'), 'projections').catch((err) => {
      forecastBoard = null;
      throw err;
    });
  }
  return forecastBoard;
}

/** The same page fetched again, for the live standings as games end. */
export async function refreshForecastBoard() {
  const payload = await pollBoard(withAsOf('/projections'), 'projections');
  forecastBoard = Promise.resolve(payload);
  return payload;
}

/**
 * A season's projections as they stood on its Opening Day, with what each
 * player and club has done since. `season` null means the latest there is.
 */
const preseasonBoards = new Map();

export function loadPreseason(season) {
  const key = season ?? 'latest';
  if (!preseasonBoards.has(key)) {
    const qs = season ? `?season=${encodeURIComponent(season)}` : '';
    preseasonBoards.set(
      key,
      pollBoard(withAsOf(`/projections/preseason${qs}`), 'preseason projections').catch((err) => {
        preseasonBoards.delete(key);
        throw err;
      }),
    );
  }
  return preseasonBoards.get(key);
}

/**
 * The Starter Converter: `{ season, typical, clubsKnown, pitchers, tries }`, every reliever's
 * chances as a starter that season, best first. Each is `{ id, name, team,
 * minors, age, fipMinus, ip, chances: {decent, good, great}, similar }`.
 */
let starterOdds = null;

export function loadStarterOdds() {
  if (!starterOdds) {
    starterOdds = pollBoard(withAsOf('/what-if/starters'), 'chances').catch((err) => {
      starterOdds = null;
      throw err;
    });
  }
  return starterOdds;
}

/** The run prevention page's players and clubs. See data/runPrevention.js. */
let runPrevention = null;

export function loadRunPrevention() {
  if (!runPrevention) {
    runPrevention = pollBoard(withAsOf('/what-if/runs'), 'players').then(prepareRuns).catch((err) => {
      runPrevention = null;
      throw err;
    });
  }
  return runPrevention;
}

/** The run scoring page's hitters and clubs. See data/runScoring.js. */
let runScoring = null;

export function loadRunScoring() {
  if (!runScoring) {
    runScoring = pollBoard(withAsOf('/what-if/scoring'), 'players').then(prepareScoring).catch((err) => {
      runScoring = null;
      throw err;
    });
  }
  return runScoring;
}

/**
 * The Pitch Caller: who can be picked, `{ season, clubsKnown, pitchers, batters }`,
 * each `{ id, name, number, team, minors, club }`, with the league's odds read in
 * as `league`. See data/pitchCalling.js.
 */
let pitchCalling = null;

export function loadPitchCalling() {
  if (!pitchCalling) {
    pitchCalling = Promise.all([pollBoard(withAsOf('/what-if/pitching'), 'players'), getLeague()])
      .then(([board, league]) => ({ ...board, league }))
      .catch((err) => {
        pitchCalling = null;
        throw err;
      });
  }
  return pitchCalling;
}

/** On a development server, or a copy of the site on the home network: what is only for trying things out shows. */
export const IN_THE_LAB = Boolean(import.meta.env?.DEV) || /^(localhost$|127\.|10\.|192\.168\.)/.test(globalThis.location?.hostname ?? '');

// Another day's, in the lab: /daily?day=2027-01-09. Read before the app tidies the address, and the server has to allow it too.
const dayAsked = IN_THE_LAB ? new URLSearchParams(globalThis.location?.search).get('day') : null;
const dayPath = (path) => (dayAsked ? `${path}?day=${encodeURIComponent(dayAsked)}` : path);

/**
 * Today's at-bat: loadBatting()'s, and `{ date, number, moment, endsAt }`. Asked for
 * again once the day is over.
 */
let today = null;
export function loadToday() {
  if (today?.endsAt <= Date.now()) today = null;
  if (!today) {
    const mine = Promise.all([getJSON(dayPath('/daily')), loadBatting()])
      .then(([{ secondsLeft, ...day }, board]) => {
        mine.endsAt = Date.now() + secondsLeft * 1000;
        return { ...board, ...day, endsAt: mine.endsAt };
      })
      .catch((err) => {
        today = null;
        throw err;
      });
    today = mine;
  }
  return today;
}

/** Who and which game each day so far was, by date: `{ batter, pitcher, stage, league, game, home, away }`. */
export const loadPastDays = () => getJSON(dayPath('/daily/past')).then(({ days }) => days);

/**
 * The day's at-bat to call: `{ date, atBat, endsAt, tables, league, pitcher, batter }`, the
 * men being their rows on the Pitch Caller's list. Asked for again once the day is over.
 */
let daily = null;
let dailyBoard = null;

export function loadCallingDay() {
  if (daily?.endsAt <= Date.now()) daily = null;
  if (!daily) {
    const mine = Promise.all([getJSON(dayPath('/daily/calling')), loadDailyBoard()])
      .then(([day, { league, pitchers, batters, tables, skills }]) => {
        const club = (p) => p.team ?? p.club;
        const named = (at) => ({ atBat: at, pitcher: pitchers.find((p) => p.id === at.pitcher), batter: batters.find((p) => p.id === at.batter) });
        // Two men who have ended up on one club cannot meet, so a spare day stands in.
        const today = [day.atBat, ...day.spares].map(named).find(({ pitcher, batter }) => pitcher && batter && club(pitcher) !== club(batter));
        if (!today) throw new Error('nobody to pitch to today');
        mine.endsAt = Date.now() + day.secondsLeft * 1000;
        return { ...today, date: day.date, endsAt: mine.endsAt, league, tables, skills };
      })
      .catch((err) => {
        daily = null;
        throw err;
      });
    daily = mine;
  }
  return daily;
}

/** Everyone there is to pitch to, the league's odds, and the daily at-bat's own tables: the Pitch Caller's board and `{ tables, skills }`. */
export function loadDailyBoard() {
  dailyBoard ??= Promise.all([loadPitchCalling(), getData('daily_tables'), getData('daily_skill')])
    .then(([board, tables, skills]) => ({ ...board, tables: prepareDaily(tables), skills }))
    .catch((err) => {
      dailyBoard = null;
      throw err;
    });
  return dailyBoard;
}

/** What batting practice needs: loadDailyBoard()'s, and `table`, what each batted ball usually is. */
let batting = null;
export function loadBatting() {
  batting ??= Promise.all([loadDailyBoard(), getData('batted')])
    .then(([board, table]) => ({ ...board, table }))
    .catch((err) => {
      batting = null;
      throw err;
    });
  return batting;
}

/** What going through all the real moments needs: loadBatting()'s, and `moments`, the bank of them. In the lab only. */
let moments = null;
export function loadMoments() {
  moments ??= Promise.all([loadBatting(), getJSON('/moments')])
    .then(([board, bank]) => ({ ...board, moments: bank }))
    .catch((err) => {
      moments = null;
      throw err;
    });
  return moments;
}

async function getData(name) {
  const res = await fetch(`/data/${name}.json`);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.json();
}

const getLeague = async () => prepareLeague(await getData('pitch_league'));

/** One man's part of it, kept once fetched. `kind` is 'pitcher' or 'batter'. */
const pitchMen = new Map();

export function loadPitchMan(kind, id) {
  const key = `${kind}/${id}`;
  if (!pitchMen.has(key)) {
    pitchMen.set(key, getJSON(`/what-if/pitching/${key}`).catch((err) => {
      pitchMen.delete(key);
      throw err;
    }));
  }
  return pitchMen.get(key);
}

/** One player card for someone outside the current game (e.g. a league leader). */
export function fetchPlayer(personId, { season, signal } = {}) {
  const qs = season ? `?season=${encodeURIComponent(season)}` : '';
  return getJSON(`/player/${personId}${qs}`, { signal });
}

/**
 * Every hit a batter had in a season, for the card's spray chart:
 * `{ hits: [{ game, date, ab, result, x, y, ev, la, dist, opp, away, des }] }`.
 * `game` and `ab` are the game and at-bat index that replay it.
 */
export function fetchPlayerHits(personId, season, { signal } = {}) {
  return getJSON(`/player/${personId}/hits?season=${encodeURIComponent(season)}`, { signal });
}

/**
 * Every strikeout a pitcher had in a season, for the card's strike zone chart:
 * `{ strikeouts: [{ game, date, ab, result: 'K', batter, called, code, pitch,
 * px, pz, zone, velo, spin, stuff, opp, away }] }`. `stuff` is Stuff+.
 */
export function fetchPlayerStrikeouts(personId, season, { signal } = {}) {
  return getJSON(`/player/${personId}/strikeouts?season=${encodeURIComponent(season)}`, { signal });
}

export async function fetchSnapshot(gamePk, opts) {
  return localizeSnapshot(await getJSON(`/game/${gamePk}`, opts));
}

/**
 * Per-pitch bat speed and spin rate for one game, from Baseball Savant — the
 * two numbers the statsapi feed does not carry. Rows are keyed by at-bat index
 * and pitch number: `{ pitches: [{ ab, n, batSpeed, spinRate }] }`.
 */
export function fetchGameStatcast(gamePk, opts) {
  return getJSON(`/game/${gamePk}/statcast`, opts);
}

/**
 * Subscribe to one game.
 *
 * @param {number|string} gamePk
 * @param {object} handlers   { onSnapshot, onPlay, onStatus, onError }
 * @param {object} [options]  { replay: boolean, speed: number }
 * @returns {() => void}      unsubscribe
 */
export function openGameStream(gamePk, handlers = {}, options = {}) {
  const params = new URLSearchParams();
  if (options.replay) {
    params.set('replay', '1');
    if (options.speed) params.set('speed', String(options.speed));
  }
  const qs = params.toString();
  const source = new EventSource(`${API}/stream/${gamePk}${qs ? `?${qs}` : ''}`);

  const parse = (fn) => (event) => {
    if (!fn) return;
    try {
      fn(JSON.parse(event.data));
    } catch (err) {
      handlers.onError?.(err);
    }
  };

  source.addEventListener(
    'snapshot',
    parse(handlers.onSnapshot && ((snap) => handlers.onSnapshot(localizeSnapshot(snap)))),
  );
  source.addEventListener('play', parse(handlers.onPlay));
  source.addEventListener('status', parse(handlers.onStatus));

  source.onopen = () => handlers.onStatus?.({ state: 'open' });
  // EventSource fires `error` on every disconnect and then retries by itself;
  // report it as a transient state rather than a failure.
  source.onerror = () => handlers.onStatus?.({ state: 'reconnecting' });

  return () => {
    source.close();
  };
}

/**
 * URL options, all optional:
 *   ?replay=1        re-run a completed game as though it were live
 *   &speed=8         replay timecodes consumed per tick (higher = faster)
 *   &gamePk=822940   stream this game specifically, even from another date
 *   &date=2026-08-16 browse another day's scoreboard
 *
 * Only `gamePk` pins a game. The app's own `?game=` (urlState.js) is just the
 * selection a page opened on: read as a pin, it held that game for the whole
 * visit, so any game picked afterwards never loaded.
 */
export function readReplayOptions(search = window.location.search) {
  const params = new URLSearchParams(search);
  const replay = ['1', 'true', 'yes'].includes((params.get('replay') || '').toLowerCase());
  const speed = Number(params.get('speed')) || 6;
  const gamePk = params.get('gamePk') || null;
  const date = params.get('date') || null;
  return { replay, speed, gamePk, date };
}
