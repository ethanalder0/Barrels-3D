import { createContext, useContext, useEffect, useMemo, useReducer } from 'react';
import { INITIAL_PITCHING, INITIAL_PROJECTIONS, KEPT, pageOf, readUrl, writeUrl } from './urlState.js';
import { markWelcomed, wasWelcomed } from '../data/welcome.js';
import { atBats, defaultGameId } from '../data/stubs.js';
import { localISODay, readReplayOptions } from '../data/liveClient.js';
import { readFavorites, toggleFavorite, writeFavorites } from '../data/favorites.js';
import { INITIAL_VIEW } from '../data/playerBoard.js';
import { INITIAL_RUNS } from '../data/runPrevention.js';
import { INITIAL_SCORING } from '../data/runScoring.js';
import { countPage } from '../data/visits.js';

/* ---------------------------------------------------------------------------
   One store for everything that crosses a screen boundary: which screen is up,
   whether we're past the splash, the selected game / at-bat / player, and
   settings.

   The replay engine only ever needs to read `selectedAtBatId` (and the at-bat
   object it resolves to). ReplayViewport re-broadcasts that as a DOM event so
   the engine never has to import React.
--------------------------------------------------------------------------- */

/* Where the address bar says to start. A shared link (anything but the bare
   home page) opens straight on what it names, past the splash, and so does
   any visit after a browser's first (data/welcome.js). */
const fromAddress = typeof window === 'undefined' ? {} : readUrl(window.location.pathname, window.location.search);

const initialState = {
  screen: fromAddress.screen ?? 'home', // 'home' | 'live' | 'games' | 'players' | 'ratings' | 'projections' | 'settings' | 'leaderboard'
  entered: fromAddress.entered || wasWelcomed(), // past the splash; nothing is fetched until then
  selectedGameId: fromAddress.selectedGameId ?? defaultGameId,
  selectedAtBatId: atBats[0].id,
  /* One pitch of the selected at-bat to replay instead of the whole thing, by
     its number; null for the at-bat as it ended. Set by the game leaders,
     whose fastest pitch or swing is often not the one that ended the at-bat.
     Any other pick clears it. */
  selectedPitch: null,
  /* Counts plays picked by hand. Picking the play already on screen changes
     nothing else, so this is what tells the replay to start it over. */
  picks: 0,
  /* A play to open once its game has loaded: { gameId, atBatId }. Set by an
     address naming one (?ab=), and cleared when it is selected or turns out not
     to be in the game. One picked in the app also has `scroll`: the live page
     brings the replay into view when it starts. */
  pendingPlay: fromAddress.pendingPlay ?? null,
  /* Which day's scoreboard the games screen is showing. null means today, so
     the common case needs no date in state and the app opens on today without
     having to know what today is. Seeded from ?date= so the URL still works. */
  scoreboardDate: fromAddress.scoreboardDate ?? readReplayOptions().date,
  // While true the newest at-bat is selected automatically as the game moves on.
  // Picking one by hand turns it off; the at-bat panel offers it back.
  followLatest: !fromAddress.pendingPlay,
  /* Highlights: every play of the game in order, from the first pitch to now.
     A number while they are running — which run this is, so the replay can
     tell a play it is showing again from the same one already on screen —
     and null otherwise. Anything else that picks a play, or Follow live,
     stops them. See ReplayViewport. */
  highlights: null,
  highlightRuns: 0,
  playerCardId: fromAddress.playerCardId ?? null, // non-null → player modal is open
  playerCardSide: null, // the side a two-way player's card opens on
  // Which leaderboard the full-page view is showing, as { groupId, categoryId }.
  // Set by expanding one of the home page's top-five boards.
  leaderboard: fromAddress.leaderboard ?? null,
  // What the Players page is showing, kept here so a trip to a live game does
  // not lose the filters. See data/playerBoard.js.
  playersView: fromAddress.playersView ?? INITIAL_VIEW,
  // What the home page's field shows ('day' or 'leaders'; null until chosen)
  // and whose home runs. Kept here so that coming back from a replay finds it.
  homeField: { view: null, playerId: null },
  // What the Projections page shows: the page as it is now, or a season's
  // Opening Day projections ({ preseason, season, tab, club }). See urlState.js.
  projectionsView: fromAddress.projectionsView ?? INITIAL_PROJECTIONS,
  // Who the Starter Converter is asking about, by id; null is the best chance there is.
  whatIfPitcher: fromAddress.whatIfPitcher ?? null,
  // The run prevention page's team and settings. See data/runPrevention.js.
  runs: fromAddress.runs ?? INITIAL_RUNS,
  scoring: fromAddress.scoring ?? INITIAL_SCORING,
  // Whose at-bat the Pitch Caller is on: { pitcher, batter }, by id.
  pitching: fromAddress.pitching ?? INITIAL_PITCHING,
  /* Favourite clubs, as feed abbreviations, most recently picked last. Seeded
     from localStorage so the app opens already following them — the only state
     here that outlives the tab. See data/favorites.js. */
  favorites: readFavorites(),
  settings: {
    units: 'imperial', // 'imperial' | 'metric'
    replayQuality: 'high', // 'low' | 'medium' | 'high'
    replayCamera: 'catcher', // 'catcher' (behind the plate) | 'centerfield' (broadcast)
    replayZoom: 1, // the chosen shot: 0.6 (wide) to 2 (tight), 1 is stock
    nightGames: 'auto', // 'auto' (as MLB schedules the game) | 'day' | 'night'
    showBallTrail: false, // the ball's flight path, drawn over the replay; off by default
    showStrikeZone: true, // the zone and the pitch's crossing mark
    sound: true, // contact sounds; no longer a setting, always on
    reduceMotion: 'system', // 'system' | 'always'
    theme: 'light', // 'light' | 'dark' — ships off, see App.jsx
    showAdvancedMetrics: true,
  },
};

/* Pages whose address carries ?date= for any day but today. */
const SHOWS_A_DAY = new Set(['home', 'live', 'games']);

/** The change to another day's scoreboard, or none if it is already up. The
    selected game goes with the old day: it is not on the new board. */
function onDay(state, date) {
  return (state.scoreboardDate ?? null) === (date ?? null) ? null : { scoreboardDate: date, selectedGameId: null };
}

function reducer(state, action) {
  switch (action.type) {
    // Land on Home, not on whichever game happens to be next. The home
    // screen introduces the app and shows league-wide context; picking a
    // game is a deliberate step from there.
    case 'enter':
      return { ...state, entered: true, screen: 'home' };
    /* Opening the game screen always follows the live game. A play picked by
       hand on an earlier visit is not what someone coming back to the game
       wants to see; what is happening now is. */
    case 'navigate':
      return {
        ...state,
        // Home is about today, whatever day a replay or the Games page was on.
        ...(action.screen === 'home' ? onDay(state, null) : null),
        screen: action.screen,
        followLatest: action.screen === 'live' ? true : state.followLatest,
        highlights: null,
        pendingPlay: null,
        // The menu opens Projections on the page as it is now, not on a past season.
        projectionsView: action.screen === 'projections' ? INITIAL_PROJECTIONS : state.projectionsView,
      };
    case 'selectGame':
      return {
        ...state,
        selectedGameId: action.gameId,
        followLatest: true,
        highlights: null,
        pendingPlay: null,
        screen: 'live',
      };
    // One play of one game, maybe from another day: the same as following a
    // shared ?ab= link. The at-bat is picked once its game has loaded.
    case 'openPlay':
      return {
        ...state,
        scoreboardDate: action.date,
        selectedGameId: action.gameId,
        pendingPlay: { gameId: action.gameId, atBatId: action.atBatId, scroll: true },
        followLatest: false,
        highlights: null,
        playerCardId: null, // it may have been picked on a card
        screen: 'live',
      };
    case 'dropPendingPlay':
      return { ...state, pendingPlay: null };
    // Same, minus the navigation: used when live data replaces the stub ids and
    // we need to point at a real gamePk without yanking the user to another screen.
    case 'hydrateGame':
      return {
        ...state,
        selectedGameId: action.gameId,
        followLatest: state.pendingPlay?.gameId === action.gameId ? state.followLatest : true,
        highlights: null,
        pendingPlay: state.pendingPlay?.gameId === action.gameId ? state.pendingPlay : null,
      };
    /* Changing the day also drops the selected game: it belongs to the old
       date, and leaving it selected would leave the scorebug showing one game
       while the list shows another day's. */
    case 'setScoreboardDate':
      return { ...state, scoreboardDate: action.date, selectedGameId: null, highlights: null, pendingPlay: null };
    // A play picked by anything but the highlights themselves ends them.
    case 'selectAtBat':
      return {
        ...state,
        selectedAtBatId: action.atBatId,
        selectedPitch: action.pitch ?? null,
        picks: action.auto || action.highlight ? state.picks : state.picks + 1,
        followLatest: !!action.auto,
        pendingPlay: null,
        highlights: action.highlight ? state.highlights : null,
      };
    case 'setFollowLatest':
      return { ...state, followLatest: action.value, highlights: null };
    case 'startHighlights':
      return {
        ...state,
        selectedAtBatId: action.atBatId,
        selectedPitch: null,
        followLatest: false,
        highlights: state.highlightRuns + 1,
        highlightRuns: state.highlightRuns + 1,
      };
    case 'stopHighlights':
      return { ...state, highlights: null };
    case 'openLeaderboard':
      return {
        ...state,
        screen: 'leaderboard',
        leaderboard: { groupId: action.groupId, categoryId: action.categoryId },
      };
    /* Back or forward: show what that address names. Never back to the
       splash, which is a welcome, not a page. */
    case 'fromUrl':
      return {
        ...state,
        ...action.patch,
        scoreboardDate: state.scoreboardDate, // onDay, below, moves it
        selectedGameId: state.selectedGameId,
        entered: state.entered || action.patch.entered,
        playersView: action.patch.playersView ?? state.playersView,
        projectionsView: action.patch.projectionsView ?? state.projectionsView,
        runs: action.patch.runs ?? state.runs,
        scoring: action.patch.scoring ?? state.scoring,
        leaderboard: action.patch.leaderboard ?? state.leaderboard,
        ...onDay(state, SHOWS_A_DAY.has(action.patch.screen)
          ? action.patch.scoreboardDate ?? null // an address with no date means today
          : action.patch.scoreboardDate ?? state.scoreboardDate),
        ...(action.patch.selectedGameId ? { selectedGameId: action.patch.selectedGameId } : null),
        highlights: null,
        pendingPlay: action.patch.pendingPlay ?? null,
        followLatest: action.patch.pendingPlay ? false : state.followLatest,
      };
    case 'setHomeField':
      return { ...state, homeField: { ...state.homeField, ...action.patch } };
    case 'setPlayersView':
      return { ...state, playersView: { ...state.playersView, ...action.patch } };
    case 'setProjectionsView':
      return { ...state, screen: 'projections', projectionsView: { ...INITIAL_PROJECTIONS, ...action.view } };
    case 'setWhatIfPitcher':
      return { ...state, whatIfPitcher: action.playerId };
    case 'setRuns':
      return { ...state, runs: { ...state.runs, ...action.patch } };
    case 'setScoring':
      return { ...state, scoring: { ...state.scoring, ...action.patch } };
    case 'setPitching':
      return { ...state, pitching: { ...state.pitching, ...action.patch } };
    case 'openPlayer':
      return { ...state, playerCardId: action.playerId, playerCardSide: action.side ?? null };
    case 'closePlayer':
      return { ...state, playerCardId: null };
    case 'setSetting':
      return { ...state, settings: { ...state.settings, [action.key]: action.value } };
    case 'toggleFavorite':
      return { ...state, favorites: toggleFavorite(state.favorites, action.abbr) };
    case 'clearFavorites':
      return { ...state, favorites: [] };
    default:
      return state;
  }
}

const AppStateContext = createContext(null);

export function AppStateProvider({ children }) {
  const [state, dispatch] = useReducer(reducer, initialState);

  /* Persisted here rather than in the reducer, which has to stay pure — and in
     one effect rather than in each action, so no future way of changing the
     list can forget to save it. */
  useEffect(() => {
    writeFavorites(state.favorites);
  }, [state.favorites]);

  /* The address bar follows the app. A new page -- another screen, club,
     preset or player card -- is a new history entry, so Back returns to it;
     moving a slider just updates the one you are on. */
  const kept = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return Object.fromEntries(KEPT.filter((k) => params.has(k)).map((k) => [k, params.get(k)]));
  }, []);
  useEffect(() => {
    if (!state.entered) return;
    const url = writeUrl(state, kept);
    const here = window.location.pathname + window.location.search;
    if (url === here) return;
    if (pageOf(url) !== pageOf(here)) window.history.pushState(null, '', url);
    else window.history.replaceState(null, '', url);
  }, [state.entered, state.screen, state.playersView, state.projectionsView, state.whatIfPitcher, state.runs, state.scoring, state.pitching, state.playerCardId, state.leaderboard,
    state.selectedGameId, state.scoreboardDate, state.selectedAtBatId, state.followLatest, state.highlights,
    state.pendingPlay, kept]);

  const [path] = writeUrl(state).split('?');
  useEffect(() => countPage(path), [path]);

  // Once in, by the splash or a shared link, this browser has had its welcome.
  useEffect(() => {
    if (state.entered) markWelcomed();
  }, [state.entered]);

  useEffect(() => {
    const onPop = () => dispatch({ type: 'fromUrl', patch: readUrl(window.location.pathname, window.location.search) });
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const value = useMemo(() => {
    const actions = {
      enter: () => dispatch({ type: 'enter' }),
      navigate: (screen) => dispatch({ type: 'navigate', screen }),
      // Today's date is null everywhere else. Naming it here would look like a
      // change of day, and a change of day throws away the game that is loaded.
      openPlay: ({ gameId, date, atBatId }) =>
        dispatch({ type: 'openPlay', gameId, date: date === localISODay() ? null : date, atBatId }),
      selectGame: (gameId) => dispatch({ type: 'selectGame', gameId }),
      dropPendingPlay: () => dispatch({ type: 'dropPendingPlay' }),
      setScoreboardDate: (date) => dispatch({ type: 'setScoreboardDate', date }),
      hydrateGame: (gameId) => dispatch({ type: 'hydrateGame', gameId }),
      selectAtBat: (atBatId, { auto = false, highlight = false, pitch = null } = {}) =>
        dispatch({ type: 'selectAtBat', atBatId, auto, highlight, pitch }),
      setFollowLatest: (value) => dispatch({ type: 'setFollowLatest', value }),
      startHighlights: (atBatId) => dispatch({ type: 'startHighlights', atBatId }),
      stopHighlights: () => dispatch({ type: 'stopHighlights' }),
      openLeaderboard: (groupId, categoryId) =>
        dispatch({ type: 'openLeaderboard', groupId, categoryId }),
      setHomeField: (patch) => dispatch({ type: 'setHomeField', patch }),
      setPlayersView: (patch) => dispatch({ type: 'setPlayersView', patch }),
      setProjectionsView: (view) => dispatch({ type: 'setProjectionsView', view }),
      setWhatIfPitcher: (playerId) => dispatch({ type: 'setWhatIfPitcher', playerId }),
      setRuns: (patch) => dispatch({ type: 'setRuns', patch }),
      setScoring: (patch) => dispatch({ type: 'setScoring', patch }),
      setPitching: (patch) => dispatch({ type: 'setPitching', patch }),
      // side: 'hitting' | 'pitching', for a two-way player picked from a list of one.
      openPlayer: (playerId, side) => dispatch({ type: 'openPlayer', playerId, side }),
      closePlayer: () => dispatch({ type: 'closePlayer' }),
      setSetting: (key, value) => dispatch({ type: 'setSetting', key, value }),
      toggleFavorite: (abbr) => dispatch({ type: 'toggleFavorite', abbr }),
      clearFavorites: () => dispatch({ type: 'clearFavorites' }),
    };
    return { state, actions };
  }, [state]);

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}

export function useAppState() {
  const ctx = useContext(AppStateContext);
  if (!ctx) throw new Error('useAppState must be used inside <AppStateProvider>');
  return ctx;
}
