import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { prefersReducedMotion, useDialog } from '../hooks/useDialog.js';
import CardReplay from './CardReplay.jsx';

/* ---------------------------------------------------------------------------
   A home run's replay, over the home page: the player card's replay face with
   no card behind it. It grows out of the middle of the window to the size of a
   card on its side, and Close shrinks it away again.

     'opening'  growing; the engine waits, as it does for a turning card
     'open'     full size, the replay up
     'closing'  shrinking, then gone
--------------------------------------------------------------------------- */

/** @param hr  a home run as /api/home-runs sends it, with its `batter` */
export default function HomeRunReplay({ hr, onClosed }) {
  const [phase, setPhase] = useState(() => (prefersReducedMotion() ? 'open' : 'opening'));
  const ref = useRef(null);

  const close = useCallback(() => {
    if (prefersReducedMotion()) onClosed();
    else setPhase('closing');
  }, [onClosed]);
  useDialog(ref, true, close);

  const settle = useCallback(() => {
    if (phase === 'opening') setPhase('open');
    else if (phase === 'closing') onClosed();
  }, [phase, onClosed]);
  // In case the animation never reports its end.
  useEffect(() => {
    if (phase === 'open') return undefined;
    const timer = setTimeout(settle, 1000);
    return () => clearTimeout(timer);
  }, [phase, settle]);

  const hit = {
    game: hr.gamePk,
    ab: hr.atBat,
    date: hr.date,
    result: 'HR',
    batter: hr.batter,
    ev: hr.hit?.launchSpeed,
    la: hr.hit?.launchAngle,
    dist: hr.hit?.totalDistance,
  };

  return createPortal(
    <div className="modal" role="dialog" aria-modal="true" aria-label={`${hr.batter}’s home run`}>
      <div className="modal__scrim" onClick={close} />
      <div
        className="hrreplay"
        ref={ref}
        tabIndex={-1}
        data-phase={phase}
        onAnimationEnd={(e) => e.target === e.currentTarget && settle()}
      >
        <CardReplay hit={hit} showing={phase === 'open'} onClose={close} />
      </div>
    </div>,
    document.body,
  );
}
