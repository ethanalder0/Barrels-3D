import { useEffect, useState } from 'react';
import { useAppState } from '../state/AppState.jsx';
import { useLiveData } from '../state/LiveDataProvider.jsx';
import { connectionLabel } from '../state/connectionLabel.js';
import GameMenu from './GameMenu.jsx';
import PlayerSearch from './PlayerSearch.jsx';
import StatsMenu from './StatsMenu.jsx';

const NAV = [
  { id: 'home', label: 'Home' },
  { id: 'live', label: 'Live' },
  { id: 'games', label: 'Games' },
  { id: 'stats', label: 'Stats', menu: true }, // Player stats, Team stats, Projections
  { id: 'settings', label: 'Settings' },
];

// Screens reached from another screen rather than from the nav. They keep
// their parent's tab lit, so the header still says where you are instead of
// going blank on a page that has no tab of its own.
const NAV_PARENT = { leaderboard: 'home', players: 'stats', ratings: 'stats', projections: 'stats' };

/* Feed tone → chip variant. Live is the yellow fill; anything still waiting on
   the feed gets the amber dot; settled states (final, pre-game) are a plain
   outline. */
const CHIP = {
  live: 'chip chip--live chip--dot',
  wait: 'chip chip--wait',
  warn: 'chip chip--wait',
  muted: 'chip',
};

/** Whether the page is at its very top. */
function useAtTop() {
  const [atTop, setAtTop] = useState(() => window.scrollY < 8);
  useEffect(() => {
    const onScroll = () => setAtTop(window.scrollY < 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  return atTop;
}

export default function AppHeader() {
  const { state, actions } = useAppState();
  const { mode, connection, replay, noGames } = useLiveData();
  const status = connectionLabel({ mode, connection, replay, noGames, today: !state.scoreboardDate });
  const currentNav = NAV_PARENT[state.screen] ?? state.screen;

  // On Home the field runs up under the header, until the page is scrolled.
  const overField = useAtTop() && state.screen === 'home';

  return (
    <header className="appbar" data-over-field={overField || undefined}>
      <div className="appbar__inner">
        <button type="button" className="wordmark" onClick={() => actions.navigate('home')}>
          Barrels 3D
        </button>

        <nav className="appbar__nav" aria-label="Primary">
          {NAV.map((item) => item.menu ? (
            <StatsMenu key={item.id} current={currentNav === item.id} />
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
