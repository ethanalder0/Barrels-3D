import PlayerHeadshot from './PlayerHeadshot.jsx';
import { IconClose } from './Icons.jsx';
import SideSwitch from './SideSwitch.jsx';
import { SHORT_LABELS, valueOf } from './RatingsWheel.jsx';
import { OVERALL_TIERS, overallTier, playerLine, positionLabel } from '../data/playerSearch.js';

/* Overall is measured within a role: whose average is 50. */
const ROLE_NOUN = { SP: 'starter', RP: 'reliever' };

/* Placeholders while the ratings load, so the plate does not jump. */
const HITTER_PLACEHOLDER = ['gamePower', 'batToBall', 'speed', 'range'];
const PITCHER_PLACEHOLDER = ['stuff', 'batMissing', 'command', 'contactManagement'];

/**
 * The face of the card: the portrait, the overall, and four numbers.
 *
 * Everything statistical is on the back, including the full wheel. The front's
 * job is to be readable in a glance without leaving the game, which is why the
 * ratings are four bare numerals rather than bars — at this size a number is
 * faster than a length, and it leaves the photograph the whole card. Which
 * four is the server's call (`headline`): the glove slot belongs to whatever
 * his position is rated on, or to Swing Decisions for a DH.
 */
export default function PlayerCardFront({
  player,
  nameId = 'playercard-name',
  loadingRatings,
  scale = 'pct',
  onSide,
  onFlip,
  onClose,
}) {
  const ratings = player.ratings?.version === 2 ? player.ratings : null;
  const byKey = Object.fromEntries((ratings?.attributes ?? []).map((a) => [a.key, a]));
  const headline =
    ratings?.headline ?? (player.isPitcher ? PITCHER_PLACEHOLDER : HITTER_PLACEHOLDER);
  const overall = valueOf(ratings?.overall, scale);
  const tier = overallTier(overall);
  // A pitcher reads SP or RP, the role his Overall is measured in.
  const pos = positionLabel(player.posAbbr || player.pos, ratings?.overall?.role);

  const number =
    player.number && player.number !== '—' ? String(player.number).replace(/^#/, '') : null;
  const season = player.ratingsSeason ? String(player.ratingsSeason) : null;

  return (
    <div className="pcard__front">
      <div className="pcard__photo">
        {/* His club, position and season on the diagonal, the way a stamp's
            security tint runs under the image. */}
        <WatermarkPattern words={[player.teamAbbr, pos, season]} />

        <PlayerHeadshot
          playerId={player.id}
          name={player.name}
          teamAbbr={player.teamAbbr}
          size={300}
          className="pcard__shot"
        />

        <button
          type="button"
          className="pcard__close"
          onClick={onClose}
          aria-label="Close player card"
        >
          <IconClose size={12} />
        </button>

        {/* Hover, focus or tap the number for what it means. */}
        <div
          className="pcard__ovr"
          data-empty={overall == null}
          tabIndex={tier ? 0 : undefined}
          aria-describedby={tier ? `${nameId}-ovrkey` : undefined}
          aria-label={tier ? `Overall ${overall}, ${tier.label}` : undefined}
        >
          <span className="pcard__ovrval">
            {loadingRatings && overall == null ? '·' : (overall ?? '—')}
          </span>
        </div>
        {tier && (
          <div className="pcard__ovrkey" id={`${nameId}-ovrkey`} role="tooltip">
            <p className="pcard__ovrkeyhead">
              50 is the average {ROLE_NOUN[ratings?.overall?.role] ?? (player.isPitcher ? 'pitcher' : 'hitter')}
            </p>
            <ul>
              {OVERALL_TIERS.map((t) => (
                <li key={t.range} data-here={t === tier || undefined}>
                  <span>{t.range}</span>
                  <span>{t.label}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {player.bothSides && (
          <SideSwitch pitching={player.isPitcher} onSide={onSide} className="sideswitch--front" />
        )}

        <button type="button" className="pcard__flip pcard__flip--front" onClick={onFlip}>
          Stats and bio
        </button>
      </div>

      <div className="pcard__platewrap">
        <div className="pcard__plate">
          <h3 id={nameId} className="pcard__name">
            {player.name}
          </h3>
          <p className="pcard__team">{playerLine({ team: player.team, pos, number })}</p>

          <div className="pcard__ratings">
            {headline.map((key) => {
              const a = byKey[key];
              return (
                <div
                  className="pcard__rating"
                  key={key}
                  title={a ? `${a.label}: ${a.question}` : undefined}
                >
                  <span className="pcard__ratingval">
                    {loadingRatings && !ratings ? '·' : (valueOf(a, scale) ?? '—')}
                  </span>
                  <span className="pcard__ratinglabel">{SHORT_LABELS[key] ?? key}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

/* Twelve rows of repeated text, rotated together and clipped by the photo
   panel. Offsetting every third row keeps the columns from lining up into a
   grid, which is what makes it read as a printed tint rather than a table. */
function WatermarkPattern({ words }) {
  const shown = words.filter(Boolean);
  if (!shown.length) return null;

  // En spaces: ordinary ones would close up to one.
  const line = shown.map((w) => `${w}\u2002\u2002`).join('').repeat(7);
  return (
    <div className="pcard__pattern" aria-hidden="true">
      {Array.from({ length: 12 }, (_, i) => (
        <span key={i} style={{ marginLeft: `${(i % 3) * -58}px` }}>
          {line}
        </span>
      ))}
    </div>
  );
}
