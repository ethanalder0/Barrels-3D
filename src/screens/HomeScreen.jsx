import { useEffect, useState } from 'react';
import { useAppState } from '../state/AppState.jsx';
import { useLiveData } from '../state/LiveDataProvider.jsx';
import { fetchLeaders } from '../data/liveClient.js';
import { favoritesFirst, isFavoriteGame } from '../data/favorites.js';
import { loserOf, statusLine } from '../data/gameStatus.js';
import HomeRunField from '../components/HomeRunField.jsx';
import PlayerName from '../components/PlayerName.jsx';
import TeamLogo from '../components/TeamLogo.jsx';

/* ---------------------------------------------------------------------------
   Landing screen.

     · where the latest home runs landed, each a way into its replay
       (HomeRunField.jsx)
     · the day's games, favourite clubs first
     · league leaders

   The leaderboards below are deliberately sabermetric (WAR, wRC+, wOBA, FIP,
   ERA-) rather than the usual batting-average-and-RBI set; see
   server/leaders.py for where they come from and why the sort has to be done
   ourselves.
--------------------------------------------------------------------------- */

/* How many games the ticker shows before deferring to the full schedule: one
   row of six on a wide window. */
const TICKER_LIMIT = 6;

export default function HomeScreen() {
  const { state, actions } = useAppState();
  const { games: board, gamesReady, mode, error } = useLiveData();
  const games = gamesReady ? board : []; // not another day's while today's loads

  const live = games.filter((g) => g.status === 'live');

  /* Followed clubs first, then whatever else is live, then the rest of the
     day. One ordered list rather than a section each: three sections would
     leave the page half empty in the morning, when nothing is live yet. */
  const ticker = favoritesFirst(
    [...live, ...games.filter((g) => g.status !== 'live')],
    state.favorites,
  ).slice(0, TICKER_LIMIT);

  return (
    <div className="home">
      <HomeRunField liveGames={live.length} />

      {mode === 'demo' && (
        <p className="notice">
          Showing placeholder data. The live backend isn’t reachable
          {error ? ` (${error})` : ''}. Run <code>python server/app.py</code> for real games
          and league leaders.
        </p>
      )}

      {ticker.length > 0 && (
        <div className="ticker" aria-label="Today’s games">
          {ticker.map((game) => (
            <TickerGame
              key={game.id}
              game={game}
              favorite={isFavoriteGame(game, state.favorites)}
              onSelect={() => actions.selectGame(game.id)}
            />
          ))}
        </div>
      )}

      <Leaders demo={mode === 'demo'} />
    </div>
  );
}

/* --- Today's games ------------------------------------------------------- */

function TickerGame({ game, favorite, onSelect }) {
  const [status, detail] = statusLine(game);
  const loser = loserOf(game);

  return (
    <button
      type="button"
      className="ticker__game"
      data-live={game.status === 'live' || undefined}
      onClick={onSelect}
      title={`${game.away.name} at ${game.home.name}`}
    >
      <span className="ticker__status">
        <span>
          {favorite && (
            <span className="ticker__fav" aria-label="One of your teams">
              ★{' '}
            </span>
          )}
          {status}
        </span>
        <span>{detail}</span>
      </span>
      {['away', 'home'].map((side) => (
        <span className="ticker__team" key={side} data-lost={loser === side || undefined}>
          <TeamLogo abbr={game[side].abbr} size={18} />
          <span className="ticker__abbr">{game[side].abbr}</span>
          <span className="ticker__runs u-num">
            {game.status === 'scheduled' ? '' : (game[side].runs ?? '–')}
          </span>
        </span>
      ))}
    </button>
  );
}

/* --- League leaders ------------------------------------------------------ */

function Leaders({ demo }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (demo) return undefined;
    const controller = new AbortController();
    let cancelled = false;
    fetchLeaders({ signal: controller.signal })
      .then((payload) => {
        if (!cancelled) setData(payload);
      })
      .catch((err) => {
        if (!cancelled && err.name !== 'AbortError') setError(err.message);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [demo]);

  return (
    <section className="leaders" aria-label="League leaders">
      <div className="leaders__head">
        <h2>League leaders</h2>
        <p className="leaders__deck">
          {data
            ? `${data.season} season, qualified players only`
            : 'Qualified players only'}
          {data?.stale && <span className="stale-note"> · cached, live feed unreachable</span>}
        </p>
      </div>

      {demo && <p className="leaders__empty">League leaders need the live backend.</p>}
      {!demo && error && <p className="notice">Couldn’t load leaders: <code>{error}</code></p>}
      {!demo && !error && !data && <LeaderSkeleton />}

      {data && (
        <div className="leaders__grid">
          {data.groups.map((group) => [
            <h3 className="leaders__group" key={`${group.id}-label`}>
              {group.label}
            </h3>,
            ...group.categories.map((cat) => (
              <LeaderBoard key={`${group.id}-${cat.id}`} groupId={group.id} category={cat} />
            )),
          ])}
        </div>
      )}
    </section>
  );
}

function LeaderBoard({ groupId, category }) {
  const { actions } = useAppState();

  return (
    <article className="board">
      <header className="board__head">
        <h4 className="board__stat">{category.label}</h4>
        <p className="board__desc">{category.description}</p>
      </header>
      <ol className="board__list">
        {category.leaders.map((row, i) => (
          <li className="board__row" key={`${row.rank}-${row.playerId}`}>
            <span className="board__rank u-num">{row.rank}</span>
            <TeamLogo abbr={row.teamAbbr} size={i ? 26 : 44} />
            <PlayerName
              playerId={row.playerId}
              name={row.name}
              side={groupId}
              className="board__name"
              title={row.teamName ? `${row.name}, ${row.teamName}` : row.name}
            />
            <span className="board__value u-num">{row.display}</span>
          </li>
        ))}
      </ol>

      {/* Five names is a landing page; fifty is somewhere to explore. The full
          board is a page rather than an expand-in-place, because at fifty rows
          three of these side by side stop being scannable. */}
      <button
        type="button"
        className="board__more"
        onClick={() => actions.openLeaderboard(groupId, category.id)}
      >
        See top 50
      </button>
    </article>
  );
}

function LeaderSkeleton() {
  return (
    <div className="leaders__grid" aria-busy="true">
      {[0, 1, 2].map((i) => (
        <div className="board" key={i}>
          <div className="skeleton" style={{ height: 30, width: '40%', margin: '14px 0' }} />
          {[0, 1, 2, 3, 4].map((r) => (
            <div className="skeleton" key={r} style={{ height: 18, margin: '16px 0' }} />
          ))}
        </div>
      ))}
    </div>
  );
}
