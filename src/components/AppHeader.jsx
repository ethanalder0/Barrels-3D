import { useAppState } from '../state/AppState.jsx';
import { useLiveData } from '../state/LiveDataProvider.jsx';
import { connectionLabel } from '../state/connectionLabel.js';
import GameMenu from './GameMenu.jsx';
import NavMenu from './NavMenu.jsx';
import PlayerSearch from './PlayerSearch.jsx';
import StatsMenu from './StatsMenu.jsx';

const NAV = [
  { id: 'home', label: 'Home' },
  { id: 'live', label: 'Live' },
  { id: 'games', label: 'Games' },
  { id: 'stats', label: 'Stats' }, // Player stats, Team stats, Projections
  { id: 'whatif', label: 'Tools' },
  { id: 'daily', label: 'Daily' },
  { id: 'settings', label: 'Settings' },
];

// Screens reached from another screen rather than from the nav. They keep
// their parent's tab lit, so the header still says where you are instead of
// going blank on a page that has no tab of its own.
const NAV_PARENT = { leaderboard: 'home', players: 'stats', ratings: 'stats', projections: 'stats', whatifabout: 'whatif', whatifruns: 'whatif', whatifrunsabout: 'whatif', whatifscoring: 'whatif', whatifscoringabout: 'whatif', whatifpitching: 'whatif', whatifpitchingabout: 'whatif', dailystats: 'daily', dailycalling: 'daily', dailypractice: 'daily', dailybatting: 'daily', dailymoment: 'daily' };

// What is under Tools. Each has a page of its own on how it works.
const TOOLS = [
  { id: 'whatif', label: 'Starter Converter', note: 'Would he make a good starter?' },
  { id: 'whatifruns', label: 'Defense Builder', note: 'Pick the fielders and pitchers who allow the fewest runs' },
  { id: 'whatifscoring', label: 'Lineup Builder', note: 'Pick nine hitters, and the order that scores the most' },
  { id: 'whatifpitching', label: 'Pitch Caller', note: 'Pick a pitcher and a hitter, and throw it in 3D' },
];
const TOOL_PAGE = { whatifabout: 'whatif', whatifrunsabout: 'whatifruns', whatifscoringabout: 'whatifscoring', whatifpitchingabout: 'whatifpitching' };

/* Feed tone → chip variant. Live is the green fill; anything still waiting on
   the feed gets the amber dot; settled states (final, pre-game) are a plain
   outline. */
const CHIP = {
  live: 'chip chip--live chip--dot',
  wait: 'chip chip--wait',
  warn: 'chip chip--wait',
  muted: 'chip',
};

export default function AppHeader() {
  const { state, actions } = useAppState();
  const { mode, connection, replay, noGames } = useLiveData();
  const status = connectionLabel({ mode, connection, replay, noGames, today: !state.scoreboardDate });
  const currentNav = NAV_PARENT[state.screen] ?? state.screen;

  return (
    <header className="appbar">
      <div className="appbar__inner">
        <button type="button" className="wordmark" onClick={() => actions.navigate('home')}>
          Barrels 3D
        </button>

        <nav className="appbar__nav" aria-label="Primary">
          {NAV.map((item) => item.id === 'stats' ? (
            <StatsMenu key={item.id} current={currentNav === item.id} />
          ) : item.id === 'whatif' ? (
            <NavMenu
              key={item.id}
              label={item.label}
              items={TOOLS}
              page={TOOL_PAGE[state.screen] ?? state.screen}
              current={currentNav === item.id}
              onPick={actions.navigate}
            />
          ) : (
            <button
              key={item.id}
              type="button"
              className="navlink"
              aria-current={currentNav === item.id ? 'page' : undefined}
              onClick={() => actions.navigate(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="appbar__spacer" />

        {/* Search, feed status and game picker sit together on the right:
            the tabs say where you are, the right side is what you can do. */}
        <PlayerSearch
          variant="header"
          suggestions
          onPick={actions.openPlayer}
          onJump={actions.selectGame}
        />

        {/* Feed state, not game state — this is the answer to "is it actually
            streaming?", which matters as soon as there is a backend. */}
        <span className={`appbar__status ${CHIP[status.tone] ?? CHIP.muted}`}>{status.text}</span>

        <GameMenu />
      </div>
    </header>
  );
}
