import { useAppState } from '../state/AppState.jsx';
import { positionLabel } from '../data/playerSearch.js';
import { formatStat, unitOf } from '../data/statColumns.js';
import TeamLogo from './TeamLogo.jsx';

/**
 * The same players as the ratings table, by one stat category from the back of
 * their cards (statColumns.js). The player column stays put while the numbers
 * scroll sideways, on a phone as on a desktop: unlike the ratings table, this
 * one does not fold to a wheel, because the numbers are the point.
 */
export default function StatsTable({ rows, sheet, columns, sort, onSort }) {
  const { state, actions } = useAppState();
  const metric = state.settings?.units === 'metric';

  const Header = ({ sortKey, label, title, unit, who = false }) => {
    const sorted = sort.key === sortKey;
    return (
      <th
        scope="col"
        className={`stable__th${who ? ' stable__who' : ''}`}
        data-sorted={sorted}
        aria-sort={sorted ? (sort.dir < 0 ? 'descending' : 'ascending') : 'none'}>
        <button type="button" title={title} onClick={() => onSort(sortKey)}>
          <span>
            {label}
            {sorted && (
              <span className="ptable__arrow" aria-hidden="true">
                {sort.dir < 0 ? ' ▼' : ' ▲'}
              </span>
            )}
          </span>
          {unit && <span className="stable__unit">{unit}</span>}
        </button>
      </th>
    );
  };

  return (
    <div className="stable-wrap">
      <table className="stable">
        <thead>
          <tr>
            <Header sortKey="name" label="Player" title="Player name" who />
            {columns.map((col) => (
              <Header
                key={col.key}
                sortKey={col.key}
                label={col.label}
                title={col.title}
                unit={unitOf(col.fmt, metric)}
              />
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((player) => {
            const stats = sheet[player.id] ?? {};
            return (
              <tr key={player.id} className="stable__row" onClick={() => actions.openPlayer(player.id, player.isPitcher ? 'pitching' : 'hitting')}>
                <th scope="row" className="stable__who">
                  <button type="button" className="ptable__name">
                    {player.name}
                  </button>
                  <span className="ptable__meta">
                    {player.team && <TeamLogo abbr={player.team} size={14} />}
                    {[player.team, positionLabel(player.pos, player.role)].filter(Boolean).join(' · ')}
                  </span>
                </th>
                {columns.map((col) => (
                  <td key={col.key} className="stable__cell" data-sorted={sort.key === col.key}>
                    {formatStat(stats[col.key], col.fmt, metric)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
