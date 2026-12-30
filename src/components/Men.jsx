import { useEffect, useRef, useState } from 'react';
import { teamFor } from '../data/teamStyle.js';
import PlayerSearch from './PlayerSearch.jsx';
import TeamLogo from './TeamLogo.jsx';

/**
 * A pitcher and a hitter, each with a search to change him: the Pitch Caller and
 * the daily at-bat's practice. `board` is loadPitchCalling()'s; `onPick` gets both
 * ids, { pitcher, batter }, whichever of them changed.
 */
export default function Men({ board, pitcher, batter, onPick }) {
  const line = (p, does) => {
    if (!p) return null;
    const club = p.team ? `${teamFor(p.team)?.name ?? p.team}${p.minors ? ' minors' : ''}` : board.clubsKnown ? 'Free agent' : teamFor(p.club)?.name;
    return <><span>{club}, </span>{does}</>;
  };
  const side = (hand) => (hand === 'L' ? 'left' : 'right');
  const bats = batter && (batter.bats[pitcher.throws] ?? Object.values(batter.bats)[0]);
  return (
    <div className="pcall__men">
      <Man
        who="pitcher" man={pitcher} line={pitcher && line(pitcher, `throws ${side(pitcher.throws)}`)} players={board?.pitchers}
        onPick={(id) => onPick({ pitcher: id, batter: batter.id })}
      />
      <Man
        who="hitter" man={batter} line={batter && line(batter, `bats ${side(bats)}`)} players={board?.batters}
        onPick={(id) => onPick({ pitcher: pitcher.id, batter: id })}
      />
    </div>
  );
}

/** One of the two men, and the search that changes him. */
function Man({ who, man, line, players, onPick }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const close = () => {
    setOpen(false);
    ref.current?.querySelector('.pcall__man')?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (open) ref.current?.querySelector('input')?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => !ref.current?.contains(e.target) && setOpen(false);
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  return (
    <div className="pcall__who" ref={ref} onKeyDown={(e) => e.key === 'Escape' && open && close()}>
      <button type="button" className="pcall__man" aria-expanded={open} disabled={!man} onClick={() => setOpen(!open)}>
        {man && <TeamLogo abbr={man.team ?? man.club} size={34} />}
        <span>
          <b>{man?.name ?? `Getting the ${who}s`}</b>
          <small>{line}</small>
        </span>
        <em>Change</em>
      </button>
      {open && (
        <div className="pcall__find">
          <PlayerSearch
            variant="page" label={`Search ${who}s`} placeholder={`Search ${who}s`} players={players}
            none={`No ${who} by that name with enough pitches to go on.`}
            onPick={(id) => { close(); onPick(id); }}
          />
        </div>
      )}
    </div>
  );
}
