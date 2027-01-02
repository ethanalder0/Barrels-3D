/** Hitting or Pitching, on a two-way player's card (data/twoWay.js). */
export default function SideSwitch({ pitching, onSide, className = '' }) {
  return (
    <div className={`scaletoggle sideswitch ${className}`.trim()} role="group" aria-label="Side of the ball">
      <button type="button" aria-pressed={!pitching} onClick={() => onSide?.('hitting')}>
        Hitting
      </button>
      <button type="button" aria-pressed={pitching} onClick={() => onSide?.('pitching')}>
        Pitching
      </button>
    </div>
  );
}
