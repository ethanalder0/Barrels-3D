import { useEffect, useId, useRef, useState } from 'react';
import { useAppState } from '../state/AppState.jsx';
import { isRoster } from '../data/playerBoard.js';
import { IconChevron } from './Icons.jsx';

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

const HOVER_CLOSE_MS = 160;

/**
 * Stats in the app bar: a menu that opens on hover with a mouse, and on a tap
 * or a key otherwise. Hovering only opens it -- focus stays where it was, so
 * passing over it on the way to search does nothing -- while a click or a key
 * puts focus on the page you are on, so the arrows start from there.
 */
export default function StatsMenu({ current }) {
  const { state, actions } = useAppState();
  const [open, setOpen] = useState(null); // null | 'hover' | 'press'
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const listRef = useRef(null);
  const closeTimer = useRef(null);
  const menuId = useId();
  const page = statsPage(state);

  const cancelClose = () => clearTimeout(closeTimer.current);
  useEffect(() => cancelClose, []);

  // Close on a click anywhere else, or on Escape (focus back to Stats).
  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (e) => {
      if (!rootRef.current?.contains(e.target)) setOpen(null);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setOpen(null);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    if (open !== 'press') return;
    const items = [...(listRef.current?.querySelectorAll('[role="menuitem"]') ?? [])];
    (items.find((el) => el.dataset.current === 'true') ?? items[0])?.focus();
  }, [open]);

  const onEnter = (e) => {
    if (e.pointerType !== 'mouse') return;
    cancelClose();
    setOpen((o) => o ?? 'hover');
  };
  const onLeave = (e) => {
    if (e.pointerType !== 'mouse') return;
    cancelClose();
    closeTimer.current = setTimeout(() => setOpen((o) => (o === 'hover' ? null : o)), HOVER_CLOSE_MS);
  };

  // A click on a menu that hovering opened keeps it open rather than shutting
  // it under the pointer; otherwise a click toggles.
  const onPress = () => setOpen((o) => (o === 'hover' ? 'hover' : o ? null : 'press'));

  const onMenuKey = (e) => {
    const items = [...listRef.current.querySelectorAll('[role="menuitem"]')];
    const i = items.indexOf(document.activeElement);
    const go = (n) => {
      e.preventDefault();
      items[(n + items.length) % items.length]?.focus();
    };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(items.length - 1);
    else if (e.key === 'Tab') setOpen(null);
  };

  const pick = (id) => {
    setOpen(null);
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

  return (
    <div className="navmenu" ref={rootRef} onPointerEnter={onEnter} onPointerLeave={onLeave}>
      <button
        ref={buttonRef}
        type="button"
        className="navlink navmenu__button"
        aria-current={current ? 'page' : undefined}
        aria-haspopup="menu"
        aria-expanded={Boolean(open)}
        aria-controls={menuId}
        onClick={onPress}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            setOpen('press');
          }
        }}
      >
        Stats
        <span className="navmenu__chev" data-open={Boolean(open)} aria-hidden="true">
          <IconChevron dir="down" size={12} />
        </span>
      </button>

      {open && (
        <div className="navmenu__pop" id={menuId} role="menu" aria-label="Stats" ref={listRef} onKeyDown={onMenuKey}>
          {ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              className="navmenu__item"
              data-current={page === item.id}
              aria-current={page === item.id ? 'page' : undefined}
              onClick={() => pick(item.id)}
            >
              <span className="navmenu__label">{item.label}</span>
              <span className="navmenu__note">{item.note}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
