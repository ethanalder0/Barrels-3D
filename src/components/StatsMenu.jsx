import { useAppState } from '../state/AppState.jsx';
import { isRoster } from '../data/playerBoard.js';
import NavMenu from './NavMenu.jsx';

/* The three pages under Stats. Player and team stats are the one ratings
   page in its two views; Projections is its own page. */
const ITEMS = [
  { id: 'players', label: 'Player stats', note: 'Every rated big leaguer, found by what he can do' },
  { id: 'teams', label: 'Team stats', note: 'Clubs ranked by Overall and every rating, and their rosters' },
  { id: 'projections', label: 'Projections', note: 'Next season, player by player and in the standings' },
];

/** Which of the three is showing, if any. */
export function statsPage(state) {
  if (state.screen === 'projections') return 'projections';
  if (state.screen !== 'players') return null;
  const view = state.playersView;
  return view?.view === 'teams' || (view && isRoster(view)) ? 'teams' : 'players';
}

/** Stats in the app bar. */
export default function StatsMenu({ current }) {
  const { state, actions } = useAppState();

  const pick = (id) => {
    if (id === 'projections') {
      actions.navigate('projections');
      return;
    }
    // Player stats leaves a club's roster for the full list; Team stats opens
    // the club leaderboard.
    const view = state.playersView;
    if (id === 'teams') actions.setPlayersView({ view: 'teams', team: null });
    else if (view.view === 'teams' || isRoster(view)) actions.setPlayersView({ view: 'players', team: null, pool: view.pool ?? 'hitters' });
    actions.navigate('players');
  };

  return <NavMenu label="Stats" items={ITEMS} page={statsPage(state)} current={current} onPick={pick} />;
}
