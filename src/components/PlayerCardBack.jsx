import { useMemo } from 'react';
import { IconClose } from './Icons.jsx';
import PlayerSearch from './PlayerSearch.jsx';
import RatingsWheel, { GROUP_STYLES, groupStyle, valueOf } from './RatingsWheel.jsx';
import SprayField from './SprayField.jsx';
import HitChart from './HitChart.jsx';
import StrikeoutChart from './StrikeoutChart.jsx';
import SideSwitch from './SideSwitch.jsx';
import { twoWayWar } from '../data/twoWay.js';
import { isPitcherRow, playerLine, positionLabel } from '../data/playerSearch.js';

/* ---------------------------------------------------------------------------
   The back of the card: the bio, and every number that did not earn a slot on
   the face.

   Nothing here is computed in the browser. Season Statcast comes from
   server/statcast.py, the sabermetric line from statsapi, and the batted-ball
   block from this game's own tracked contact. A missing value renders as a
   dash — no default, no estimate, no carry-over from a different sample.

   Sections the design allows for but this app has no data behind — splits,
   career by year, contract and service time, a scouting note — are simply not
   rendered. An invented scouting note is still an invention.
--------------------------------------------------------------------------- */

/* Baseball convention: .227, not 0.227. */
function rate(v) {
  if (v == null) return '—';
  const text = Number(v).toFixed(3);
  return text.startsWith('0.') ? text.slice(1) : text;
}

function pct(v, digits = 1) {
  return v == null ? '—' : `${Number(v).toFixed(digits)}%`;
}

function dec(v, digits = 2) {
  return v == null ? '—' : Number(v).toFixed(digits);
}

/* Run values are meaningful in both directions, so the sign is the point: +6
   and -6 are opposite seasons and "6" would hide which one. */
function signed(v) {
  if (v == null) return '—';
  const n = Number(v);
  return n > 0 ? `+${n}` : String(n);
}

function debut(iso) {
  if (!iso) return '—';
  const date = new Date(`${iso}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export default function PlayerCardBack({
  player,
  units,
  scale = 'pct',
  onScale,
  onSide,
  compare = null,
  comparingWith = null,
  onCompare,
  onFlip,
  onClose,
  personId,
  showing = false,
  onPlayHit,
}) {
  const ratings = player.ratings?.version === 2 ? player.ratings : null;
  const metric = units === 'metric';
  const speed = (v) =>
    v == null ? '—' : metric ? `${(v * 1.60934).toFixed(1)}` : `${Number(v).toFixed(1)}`;
  const feetPerSec = (v) =>
    v == null ? '—' : metric ? `${(v * 0.3048).toFixed(1)}` : `${Number(v).toFixed(1)}`;
  const distance = (v) => (v == null ? '—' : metric ? `${Math.round(v * 0.3048)}` : `${v}`);
  const speedUnit = metric ? 'km/h' : 'mph';

  const sc = player.statcast ?? null;
  const saber = player.sabermetrics ?? null;
  const season = player.season ?? {};
  const pitching = player.seasonPitching ?? {};
  const tonight = player.gamePitching ?? null;
  const batted = player.batted ?? {};
  const seasonOnly = player.scope === 'season';

  const number =
    player.number && player.number !== '—' ? String(player.number).replace(/^#/, '') : null;
  const pos = positionLabel(player.posAbbr || player.pos, ratings?.overall?.role);

  return (
    <div className="pcard__back">
      <div className="pcard__backinner">
        <header className="pcard__backhead">
          <div className="pcard__ovr pcard__ovr--sm" data-empty={valueOf(ratings?.overall, scale) == null}>
            <span className="pcard__ovrval">{valueOf(ratings?.overall, scale) ?? '—'}</span>
          </div>

          <div className="pcard__backid">
            <h3 className="pcard__backname">{player.name}</h3>
            <p className="pcard__backsub">{playerLine({ team: player.team, pos, number })}</p>
          </div>

          <button
            type="button"
            className="pcard__close pcard__close--head"
            onClick={onClose}
            aria-label="Close player card"
          >
            <IconClose size={12} />
          </button>
        </header>

        <div className="pcard__body bk">
          {player.bothSides && <TwoWaySection player={player} onSide={onSide} />}

          <RatingsSection
            ratings={ratings}
            note={player.ratingsNote}
            season={player.ratingsSeason}
            scale={scale}
            onScale={onScale}
            compare={compare}
          />

          {player.forecast && <ForecastSection forecast={player.forecast} />}

          {ratings && (
            <SimilarSection
              player={player}
              similar={ratings.similar ?? []}
              scale={scale}
              comparingWith={comparingWith}
              onCompare={onCompare}
            />
          )}

          <Section label="Player">
            {/* Paired down the columns rather than across: physique on the
                left, handedness and position on the right. */}
            <dl className="biogrid">
              <Bio k="Height" v={player.height} />
              <Bio k="Bats" v={player.bats} />
              <Bio k="Weight" v={player.weight} />
              <Bio k="Throws" v={player.throws} />
              <Bio k="Age" v={player.age} />
              <Bio k="Pos" v={pos} />
              <Bio k="Born" v={player.birthplace} wide />
              <Bio k="Debut" v={debut(player.mlbDebut)} wide />
            </dl>
          </Section>

          {player.isPitcher ? (
            <>
              {/* His own line in the game on screen, once he has pitched in it. */}
              {!seasonOnly && tonight && (
                <Section label="Pitching this game">
                  <Tiles
                    cells={[
                      [tonight.ip, 'IP'],
                      [tonight.h, 'H'],
                      [tonight.r, 'R'],
                      [tonight.er, 'ER'],
                      [tonight.bb, 'BB'],
                      [tonight.k, 'K'],
                      [tonight.pitches, 'Pitches'],
                      [tonight.strikes, 'Strikes'],
                    ]}
                  />
                </Section>
              )}

              <Section label="Season pitching">
                <Tiles
                  cells={[
                    [pitching.era, 'ERA'],
                    [pitching.record, 'W-L'],
                    [pitching.ip, 'IP'],
                    [pitching.k, 'K'],
                    [pitching.bb, 'BB'],
                    [pitching.whip, 'WHIP'],
                    [pitching.sv, 'SV'],
                    [dec(saber?.war, 1), 'WAR'],
                  ]}
                />
              </Section>

              <Section
                label="Expected & plate discipline"
                note={sc ? null : player.ratingsNote}
              >
                {sc && (
                  <Tiles
                    cells={[
                      [dec(sc.xera), 'xERA'],
                      /* FIP comes from the qualified-pitcher board, so a
                         reliever having none is normal rather than an error. */
                      [dec(saber?.fip), 'FIP'],
                      [dec(saber?.xfip), 'xFIP'],
                      [saber?.eraMinus == null ? '—' : Math.round(saber.eraMinus), 'ERA-'],
                      /* FIP- from his skills alone, the number his Overall is built on. */
                      [ratings?.value?.fipMinus, 'Skill FIP-'],
                      [pct(sc.kPct), 'K%'],
                      [pct(sc.bbPct), 'BB%'],
                      [pct(sc.whiffPct), 'Whiff%'],
                      [pct(sc.edgePct), 'Edge%'],
                      [rate(sc.xwoba), 'xwOBA'],
                      [pct(sc.hardHitPct), 'Hard hit'],
                      [speed(sc.fastballVelo), 'FB velo', speedUnit],
                    ]}
                  />
                )}
              </Section>

              <Section
                label="Pitch arsenal"
                note={player.arsenal?.length ? null : 'No tracked arsenal for this season.'}
              >
                {player.arsenal?.length > 0 && (
                  <div className="arsenal">
                    <div className="arsenal__head">
                      <span>Pitch</span>
                      <span>Usage</span>
                      <span>Velo</span>
                      <span>Whiff</span>
                      <span>xwOBA</span>
                    </div>
                    {player.arsenal.map((p) => (
                      <div className="arsenal__row" key={p.code}>
                        <div className="arsenal__name">
                          <span>{p.name}</span>
                          <span className="arsenal__bar">
                            <span style={{ width: `${Math.min(100, p.usagePct ?? 0)}%` }} />
                          </span>
                        </div>
                        <span>{pct(p.usagePct, 0)}</span>
                        <span>{speed(p.velo)}</span>
                        <span>{pct(p.whiffPct, 0)}</span>
                        <span>{rate(p.xwoba)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </Section>

              {player.ratingsSeason && personId && onPlayHit && (
                <Section label={`${player.ratingsSeason} strikeouts`}>
                  <StrikeoutChart
                    personId={personId}
                    season={player.ratingsSeason}
                    active={showing}
                    units={units}
                    onPlay={onPlayHit}
                  />
                </Section>
              )}
            </>
          ) : (
            <>
              <Section label="Season hitting">
                <Tiles
                  cells={[
                    [season.avg, 'AVG'],
                    [season.obp, 'OBP'],
                    [season.slg, 'SLG'],
                    [season.ops, 'OPS'],
                    [season.hr, 'HR'],
                    [season.rbi, 'RBI'],
                    [season.sb, 'SB'],
                    [dec(saber?.war, 1), 'WAR'],
                  ]}
                />
              </Section>

              <Section
                label="Expected & batted ball"
                note={sc ? null : player.ratingsNote}
              >
                {sc && (
                  <Tiles
                    cells={[
                      [rate(sc.woba), 'wOBA', null, 'Weighted on-base average: each way of reaching base weighted by the runs it is worth'],
                      [rate(sc.wops), 'wOPS', null, opsNote('wOBA', sc.lgOps)],
                      [rate(sc.xwoba), 'xwOBA', null, 'Expected wOBA, from the quality of his contact (exit velocity and launch angle), strikeouts and walks'],
                      [rate(sc.xops), 'xOPS', null, opsNote('xwOBA', sc.lgOps)],
                      [rate(sc.xba), 'xBA'],
                      [rate(sc.xslg), 'xSLG'],
                      [rate(sc.iso), 'ISO'],
                      [rate(sc.xiso), 'xISO'],
                      [pct(sc.barrelPct), 'Barrel%'],
                      [pct(sc.hardHitPct), 'Hard hit'],
                      [speed(sc.exitVelo), 'Exit velo', speedUnit],
                      [sc.launchAngle == null ? '—' : `${sc.launchAngle.toFixed(1)}°`, 'Launch'],
                      [pct(sc.kPct), 'K%'],
                      [pct(sc.bbPct), 'BB%'],
                      [pct(sc.sweetSpotPct), 'Sweet spot'],
                      [saber?.wRcPlus == null ? '—' : Math.round(saber.wRcPlus), 'wRC+'],
                    ]}
                  />
                )}
              </Section>

              {player.ratingsSeason && personId && onPlayHit && (
                <Section label={`${player.ratingsSeason} hits`}>
                  <HitChart
                    personId={personId}
                    season={player.ratingsSeason}
                    active={showing}
                    units={units}
                    onPlay={onPlayHit}
                  />
                </Section>
              )}

              {(player.running || player.fielding || player.catching) && (
                <Section
                  label="Speed & defence"
                  /* A catcher's glove is three separate skills that add up to
                     one run value, so it gets the breakdown rather than an OAA
                     row it has no entry on. */
                  note={
                    player.catching
                      ? `Run value is framing + blocking + throwing, over ${
                          player.catching.pitches ?? '—'
                        } pitches caught.`
                      : null
                  }
                >
                  {/* Four tiles either way. What used to make it six — a
                      catcher's pitch count, a fielder's Bolts, and a Position
                      the bio already states — was exactly what left a half-empty
                      second row, and the least worth a tile. */}
                  <Tiles
                    cells={
                      player.catching
                        ? [
                            [signed(player.catching.runValue), 'Run value'],
                            [signed(player.catching.framingRuns), 'Framing'],
                            [signed(player.catching.blockingRuns), 'Blocking'],
                            [signed(player.catching.throwingRuns), 'Throwing'],
                          ]
                        : [
                            [
                              feetPerSec(player.running?.sprintSpeed),
                              'Sprint',
                              metric ? 'm/s' : 'ft/s',
                            ],
                            [
                              player.running?.hpTo1b == null ? '—' : `${player.running.hpTo1b}`,
                              'Home to 1B',
                              'sec',
                            ],
                            [signed(player.fielding?.oaa), 'OAA'],
                            [signed(player.fielding?.runsPrevented), 'Runs saved'],
                          ]
                    }
                  />
                </Section>
              )}

              {/* Aggregated from THIS game's tracked contact — the feed carries
                  no season Statcast totals per game, so the label says so
                  rather than implying a season figure. A card opened from the
                  leaderboards has no game behind it, so both blocks drop out. */}
              {!seasonOnly && (
                <Section label="Batted balls this game">
                  <Tiles
                    cells={[
                      [batted.battedBalls ?? 0, 'Tracked'],
                      [speed(batted.avgExitVelo), 'Exit velo', speedUnit],
                      [batted.hardHitPct == null ? '—' : `${batted.hardHitPct}%`, 'Hard hit'],
                      [distance(batted.maxDistance), 'Max dist', metric ? 'm' : 'ft'],
                    ]}
                  />
                  <div className="spray__field">
                    <SprayField hits={player.spray ?? []} />
                    {(player.spray ?? []).length === 0 && (
                      <p className="spray__note">No tracked batted balls yet</p>
                    )}
                  </div>
                </Section>
              )}
            </>
          )}
        </div>

        <footer className="pcard__backfoot">
          <span className="pcard__updated">
            {player.ratingsSeason ? `${player.ratingsSeason} season` : 'Season data'}
          </span>
          <button type="button" className="pcard__flip pcard__flip--back" onClick={onFlip}>
            Show the front
          </button>
        </footer>
      </div>
    </div>
  );
}

/* A two-way player's switch, and the one number that takes both sides: his WAR.
   It reads the same on either side, so the card never passes off half of what
   he is worth as all of it. */
function TwoWaySection({ player, onSide }) {
  const rows = twoWayWar(player.bothSides);
  return (
    <section className="pcard__section">
      <SideSwitch pitching={player.isPitcher} onSide={onSide} className="sideswitch--back" />
      {rows.length > 0 && (
        <div className="valuestrip valuestrip--pitcher" aria-label="WAR from hitting, pitching and both">
          {rows.map((r) => [
            ['Hitting', r.hitting],
            ['Pitching', r.pitching],
            ['Total', r.total],
          ].map(([label, value]) => (
            <div key={`${r.season}-${label}`} className="valuestrip__part">
              <span className="valuestrip__label">{label}</span>
              <span className="valuestrip__runs">{value.toFixed(1)}</span>
              <span className="valuestrip__note">{r.projected ? `Projected ${r.season} WAR` : `${r.season} WAR`}</span>
            </div>
          )))}
        </div>
      )}
    </section>
  );
}

/* The ratings, in full: the wheel, then every attribute as a row with its band,
   then what the numbers are measured against. The wheel is for the shape of a
   player; the rows are for the exact numbers and for screen readers. */
/* Where a hitter's overall comes from: his bat, his defence and his legs in runs
   over a full season against an average hitter. These three, added, are his
   overall, at 1.4 runs a point from 50. The bat is two things -- xwOBA, and the direction of his
   batted balls, which xwOBA does not see -- so it shows both. Defence is two things -- how well he fields his position,
   and the standard credit for the position itself -- so it shows both. */
const runs = (n) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(1)}`;

function ValueStrip({ value }) {
  const parts = [
    {
      key: 'bat',
      label: 'Bat',
      runs: value.bat,
      // xwOBA, then where he hits it: pulled fly balls beat their xwOBA,
      // pulled grounders fall short of theirs.
      note:
        value.direction == null
          ? 'from xwOBA'
          : `xwOBA ${runs(value.bat - value.direction)}, direction ${runs(value.direction)}`,
    },
    {
      key: 'defense',
      label: 'Defense',
      runs: value.defense,
      note: `glove ${runs(value.fielding)}, position ${runs(value.position)}`,
    },
    { key: 'legs', label: 'Legs', runs: value.legs, note: 'speed, baserunning' },
  ];
  return (
    <div className="valuestrip" aria-label="Overall, in runs per full season">
      {parts.map((p) => (
        <div key={p.key} className="valuestrip__part" data-sign={p.runs >= 0 ? 'up' : 'down'}>
          <span className="valuestrip__label">{p.label}</span>
          <span className="valuestrip__runs">{runs(p.runs)}</span>
          <span className="valuestrip__note">{p.note}</span>
        </div>
      ))}
      <p className="valuestrip__foot">
        Runs per full season against an average hitter. Overall adds them up, with the bat counted 1.1 times.
      </p>
    </div>
  );
}

/* Next season's wRC+ from server/forecast.py: his bat over the last three
   seasons and his career, and his age. The range is the middle 80% of where a
   full season would land, so a wide one is honest, not broken: one season of
   wRC+ swings about 17 points on luck alone. A season already played shows
   what he actually did beside it. */
function ForecastSection({ forecast }) {
  if (forecast.kind === 'pitcher') return <PitcherForecastSection forecast={forecast} />;
  if (forecast.wrcPlus == null) {
    return <Section label={`${forecast.season} projection`} note={forecast.note}>{null}</Section>;
  }
  if (forecast.war != null) return <HitterWarForecastSection forecast={forecast} />;
  const [lo, hi] = forecast.band;
  const actual = forecast.actual;
  return (
    <Section label={`${forecast.season} projection`}>
      <div
        className="valuestrip valuestrip--forecast"
        data-parts={actual ? 3 : 2}
        aria-label={`Projected ${forecast.season} wRC+`}>
        <div className="valuestrip__part" data-sign={forecast.wrcPlus >= 100 ? 'up' : 'down'}>
          <span className="valuestrip__label">wRC+</span>
          <span className="valuestrip__runs">{forecast.wrcPlus}</span>
          <span className="valuestrip__note">100 is league average</span>
        </div>
        <div className="valuestrip__part">
          <span className="valuestrip__label">Likely range</span>
          <span className="valuestrip__runs valuestrip__runs--range">
            {lo}–{hi}
          </span>
          <span className="valuestrip__note">{forecast.bandLevel}% of full seasons</span>
        </div>
        {actual && (
          <div className="valuestrip__part" data-sign={actual.wrcPlus >= 100 ? 'up' : 'down'}>
            <span className="valuestrip__label">Actual</span>
            <span className="valuestrip__runs">{actual.wrcPlus}</span>
            <span className="valuestrip__note">in {actual.pa} PA</span>
          </div>
        )}
        <p className="valuestrip__foot">
          From his bat over the last three seasons and his career, and his age ({forecast.age} in{' '}
          {forecast.season}). No park factor: wRC+ already adjusts for it.
        </p>
      </div>
    </Section>
  );
}

const WAR_PART_LABELS = [
  ['batting', 'Batting'],
  ['fielding', 'Fielding'],
  ['baserunning', 'Running'],
  ['positional', 'Position'],
  ['replacement', 'Replacement'],
];

/* wRC+, plate appearances and WAR (server/forecast_war.py), the pitchers'
   layout. WAR is added up from its parts in runs, so the parts are shown with
   the runs a win costs: the sum is checkable on the card. */
function HitterWarForecastSection({ forecast }) {
  const label = `${forecast.season} projection`;
  const actual = forecast.actual;
  const [lo, hi] = forecast.band;
  const [warLo, warHi] = forecast.warBand;
  const war = (v) => (v == null ? '—' : v.toFixed(1));
  const parts = forecast.warParts;
  const total = parts ? Object.values(parts).reduce((a, b) => a + b, 0) : null;
  return (
    <Section label={label}>
      <div
        className="valuestrip valuestrip--forecast valuestrip--pitcher"
        aria-label={`Projected ${forecast.season} wRC+, plate appearances and WAR`}>
        <div className="valuestrip__part" data-sign={forecast.wrcPlus >= 100 ? 'up' : 'down'}>
          <span className="valuestrip__label">wRC+</span>
          <span className="valuestrip__runs">{forecast.wrcPlus}</span>
          <span className="valuestrip__note">
            likely {lo}–{hi}, 100 is average
          </span>
        </div>
        <div className="valuestrip__part">
          <span className="valuestrip__label">PA</span>
          <span className="valuestrip__runs">{forecast.pa}</span>
          <span className="valuestrip__note">a healthy season</span>
        </div>
        <div className="valuestrip__part">
          <span className="valuestrip__label">WAR</span>
          <span className="valuestrip__runs">{war(forecast.war)}</span>
          <span className="valuestrip__note">
            likely {war(warLo)} to {war(warHi)}
          </span>
        </div>
        {actual && (
          <>
            <div className="valuestrip__part" data-sign={actual.wrcPlus >= 100 ? 'up' : 'down'}>
              <span className="valuestrip__label">Actual wRC+</span>
              <span className="valuestrip__runs">{actual.wrcPlus}</span>
            </div>
            <div className="valuestrip__part">
              <span className="valuestrip__label">Actual PA</span>
              <span className="valuestrip__runs">{actual.pa}</span>
            </div>
            <div className="valuestrip__part">
              <span className="valuestrip__label">Actual WAR</span>
              <span className="valuestrip__runs">{war(actual.war)}</span>
            </div>
          </>
        )}
        {parts && (
          <p className="valuestrip__parts" aria-label="Projected WAR in runs">
            {WAR_PART_LABELS.map(([key, name]) => (
              <span key={key} className="valuestrip__runpart">
                {name}
                {key === 'positional' && forecast.movingTo ? ` (${forecast.movingTo})` : ''}{' '}
                <b>{signed(Math.round(parts[key]))}</b>
              </span>
            ))}
            <span className="valuestrip__runpart">
              = <b>{Math.round(total)}</b> runs ÷ {forecast.runsPerWin} a win
            </span>
          </p>
        )}
        <p className="valuestrip__foot">
          wRC+ from his bat over the last three seasons and his career, and his age ({forecast.age} in{' '}
          {forecast.season}); PA from his last three seasons; fielding and running from Statcast; the
          position from where he played last. Ranges hold {forecast.bandLevel}% of past projections.
        </p>
      </div>
    </Section>
  );
}

/* FIP-, innings and WAR, with the season's actual line beneath once it has
   been played. FIP- reads like ERA-: lower is better, 100 is average. */
function PitcherForecastSection({ forecast }) {
  const label = `${forecast.season} projection`;
  if (forecast.fipMinus == null) {
    return <Section label={label} note={forecast.note}>{null}</Section>;
  }
  const actual = forecast.actual;
  const [lo, hi] = forecast.band;
  const [warLo, warHi] = forecast.warBand;
  const war = (v) => (v == null ? '—' : v.toFixed(1));
  return (
    <Section label={label}>
      <div
        className="valuestrip valuestrip--forecast valuestrip--pitcher"
        aria-label={`Projected ${forecast.season} FIP-, innings and WAR`}>
        <div className="valuestrip__part" data-sign={forecast.fipMinus <= 100 ? 'up' : 'down'}>
          <span className="valuestrip__label">FIP-</span>
          <span className="valuestrip__runs">{forecast.fipMinus}</span>
          <span className="valuestrip__note">
            likely {lo}–{hi}, lower is better
          </span>
        </div>
        <div className="valuestrip__part">
          <span className="valuestrip__label">Innings</span>
          <span className="valuestrip__runs">{forecast.ip}</span>
          <span className="valuestrip__note">
            {forecast.role === 'starter'
              ? 'as a starter'
              : forecast.leverage != null
                ? `in relief, leverage ${forecast.leverage.toFixed(1)}`
                : 'in relief'}
          </span>
        </div>
        <div className="valuestrip__part">
          <span className="valuestrip__label">WAR</span>
          <span className="valuestrip__runs">{war(forecast.war)}</span>
          <span className="valuestrip__note">
            likely {war(warLo)} to {war(warHi)}
          </span>
        </div>
        {actual && (
          <>
            <div
              className="valuestrip__part"
              data-sign={actual.fipMinus == null || actual.fipMinus <= 100 ? 'up' : 'down'}>
              <span className="valuestrip__label">Actual FIP-</span>
              <span className="valuestrip__runs">{actual.fipMinus ?? '—'}</span>
            </div>
            <div className="valuestrip__part">
              <span className="valuestrip__label">Actual innings</span>
              <span className="valuestrip__runs">{actual.ip}</span>
            </div>
            <div className="valuestrip__part">
              <span className="valuestrip__label">Actual WAR</span>
              <span className="valuestrip__runs">{war(actual.war)}</span>
            </div>
          </>
        )}
        <p className="valuestrip__foot">
          FIP- from his strikeouts, walks, grounders, barrels, zone contact and Stuff over the last
          three seasons, and his age ({forecast.age} in {forecast.season}); innings from his last three
          seasons; WAR from both
          {forecast.role === 'starter'
            ? '. '
            : ', with relief innings weighted by how late and close they come (leverage; 1 is average). '}
          Ranges hold {forecast.bandLevel}% of past projections.
        </p>
      </div>
    </Section>
  );
}

function RatingsSection({ ratings, note, season, scale, onScale, compare }) {
  if (!ratings) {
    return (
      <Section label="Ratings" note={note || 'Ratings are unavailable for this player.'}>
        {null}
      </Section>
    );
  }

  const unit = ratings.kind === 'pitcher' ? 'pitchers' : 'hitters';
  const pool = ratings.overall?.pool;
  const priors = ratings.priorSeasons ?? [];
  const grade = scale === 'grade';
  // Rows grouped the way the wheel is, in the wheel's order.
  const groups = [...new Set(ratings.attributes.map((a) => a.group))].map((g) => ({
    key: g,
    rows: ratings.attributes.filter((a) => a.group === g),
  }));
  const multi = groups.length > 1;

  return (
    <section className="pcard__section">
      <div className="pcard__rule pcard__rule--tools">
        <span>Ratings</span>
        <div className="scaletoggle" role="group" aria-label="Rating scale">
          <button type="button" aria-pressed={!grade} onClick={() => onScale?.('pct')}>
            Percentile
          </button>
          <button type="button" aria-pressed={grade} onClick={() => onScale?.('grade')}>
            20–80
          </button>
        </div>
      </div>

      {ratings.tags?.length > 0 && (
        <ul className="ratingtags" aria-label="Profile">
          {ratings.tags.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      )}

      <div className="wheelwrap">
        <RatingsWheel ratings={ratings} scale={scale} compare={compare?.ratings ?? null} />
      </div>

      <div className="wheellegend" aria-hidden="true">
        {multi &&
          groups.map((g) => (
            <span key={g.key}>
              <i style={{ background: groupStyle(g.key).fill }} />
              {groupStyle(g.key).name}
            </span>
          ))}
        <span>
          <i className="wheellegend__avg" />
          League avg
        </span>
        <span>
          <i style={{ background: GROUP_STYLES.hitting.band }} />
          Likely range
        </span>
        {compare && (
          <span>
            <i className="wheellegend__vs" />
            {compare.name}
          </span>
        )}
      </div>

      {ratings.value && ratings.kind !== 'pitcher' && <ValueStrip value={ratings.value} />}

      <div className="ratinggroups">
        {groups.map((g) => (
          <div key={g.key}>
            {multi && (
              <h4 className="ratinggroup">
                <i style={{ background: groupStyle(g.key).fill }} />
                {groupStyle(g.key).name}
              </h4>
            )}
            <ul className="ratingrows">
              {g.rows.map((a) => (
                <RatingRow key={a.key} a={a} scale={scale} />
              ))}
            </ul>
          </div>
        ))}
      </div>

      <p className="pcard__note">
        {ratings.kind === 'pitcher'
          ? `Overall: 50 is the average ${ratings.overall?.role === 'SP' ? 'starter' : 'reliever'}, each 10 about 13 points of FIP-.`
          : 'Overall: 50 is the average hitter, each 10 about 14 runs over a full season.'}{' '}
        {grade
          ? 'Ratings are 20–80 scouting grades: 50 is MLB average, each 10 is one standard deviation.'
          : `Ratings are percentiles against ${pool ?? 'the'} MLB ${unit}${season ? ` in ${season}` : ''}.`}{' '}
        Adjusted for sample size
        {priors.length ? ` using ${priors.join(' and ')}` : ''}; the range is where his true
        talent likely sits (80%).
      </p>
    </section>
  );
}

/* The five players whose ratings are closest to his. Strictly the numbers --
   see Model.similar in server/ratings.py for what "closest" means -- and each
   one says why: what the two share, and where they differ most. Picking one
   opens his card alongside this one (PlayerCard.jsx). */
function SimilarSection({ player, similar, scale, comparingWith, onCompare }) {
  const grade = scale === 'grade';
  /* Anyone can be compared, not just the five. Same side of the ball only: a
     hitter and a pitcher share no ratings, so the wheels would have nothing to
     outline. Search knows a two-way player by his hitting, so he is found there. */
  const pitcher = Boolean(player.isPitcher);
  const accept = useMemo(
    () => (row) => isPitcherRow(row) === pitcher && String(row.id) !== String(player.id),
    [pitcher, player.id],
  );
  return (
    <section className="pcard__section">
      <div className="pcard__rule">
        <span>Similar players</span>
      </div>
      <PlayerSearch
        variant="card"
        label={`Compare with any ${pitcher ? 'pitcher' : 'hitter'}`}
        placeholder={`Compare with any ${pitcher ? 'pitcher' : 'hitter'}`}
        accept={accept}
        scale={scale}
        onPick={onCompare}
      />
      <ul className="similar">
        {similar.map((s) => {
          const d = s.differs;
          const mine = grade ? d.mine?.grade : d.mine?.pct;
          const theirs = grade ? d.theirs?.grade : d.theirs?.pct;
          const active = String(comparingWith) === String(s.id);
          return (
            <li key={s.id}>
              <button
                type="button"
                className="similar__row"
                aria-pressed={active}
                onClick={() => onCompare?.(String(s.id))}
                title={`${s.similarity}% similar, compared on ${s.compared} ratings`}
              >
                <span className="similar__score">
                  {s.similarity}
                  <small>%</small>
                </span>
                <span className="similar__who">
                  <span className="similar__name">{s.name ?? 'Unknown'}</span>
                  <span className="similar__meta">
                    {[s.position ?? (s.role === 'DH' ? 'DH' : null), `overall ${valueOf(s.overall, scale) ?? '—'}`]
                      .filter(Boolean)
                      .join(', ')}
                  </span>
                  <span className="similar__why">
                    Alike: {s.alike.map((a) => a.label).join(', ')}
                  </span>
                  {mine != null && theirs != null && (
                    <span className="similar__why">
                      Differs: {d.label} {mine} vs {theirs}
                    </span>
                  )}
                </span>
                <span className="similar__go" aria-hidden="true">
                  {active ? '✓' : ''}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="pcard__note">
        Closest ratings, compared in standard deviations with each skill counted once.
        Fielding counts only between players in the same role.
      </p>
    </section>
  );
}

/* One attribute: label, a 0-100 track with the band and the rating on it, the
   number, the range. The track always runs on the percentile scale, so its
   length means the same thing whichever number is printed beside it; the
   tick at its middle is league average, the wheel's solid ring. */
function RatingRow({ a, scale }) {
  const grade = scale === 'grade';
  const v = valueOf(a, scale);
  const g = groupStyle(a.group);
  const title = `${a.question}${a.basis ? ` ${a.basis}.` : ''}`;

  if (v == null) {
    return (
      <li className="ratingrow ratingrow--empty" title={title}>
        <span className="ratingrow__label">{a.label}</span>
        <span className="ratingrow__hidden">{a.hidden || 'Not rated'}</span>
      </li>
    );
  }

  const lo = grade ? a.gradeLo : a.lo;
  const hi = grade ? a.gradeHi : a.hi;
  return (
    <li className="ratingrow" title={title}>
      <span className="ratingrow__label">{a.label}</span>
      <span className="ratingrow__bar" aria-hidden="true">
        <span
          className="ratingrow__band"
          style={{ left: `${a.lo}%`, width: `${Math.max(1, a.hi - a.lo)}%`, background: g.band }}
        />
        <span className="ratingrow__avg" />
        <span className="ratingrow__dot" style={{ left: `${a.pct}%`, background: g.fill }} />
      </span>
      <span className="ratingrow__val">{v}</span>
      <span className="ratingrow__range">{`${lo}–${hi}`}</span>
    </li>
  );
}

function Section({ label, note, children }) {
  return (
    <section className="pcard__section">
      <div className="pcard__rule">
        <span>{label}</span>
      </div>
      {children}
      {note && <p className="pcard__note">{note}</p>}
    </section>
  );
}

function Bio({ k, v, wide }) {
  return (
    <div className={wide ? 'biogrid__cell biogrid__cell--wide' : 'biogrid__cell'}>
      <dt>{k}</dt>
      <dd>{v || '—'}</dd>
    </div>
  );
}

/** Four across, value over label over an optional unit.
 *
 * The third line is where units live. A card has no room to write "89.2 mph"
 * at 19px, and a label of "EV MPH" reads as one garbled word — hanging the
 * unit under the label keeps the number big and the meaning intact. */
/* wOPS and xOPS (server/statcast.py ops_scale): wOBA put on the OPS scale,
   so it reads like OPS but weights each event by the runs it is worth. */
const opsNote = (from, lgOps) =>
  `${from} on the OPS scale: reads like OPS${lgOps ? ` (league average ${rate(lgOps)})` : ''}, ` +
  `but a walk, single, double and homer each count for the runs they are worth, and on-base counts ` +
  `more than slugging, as it should`;

function Tiles({ cells }) {
  return (
    <div className="tiles">
      {cells.map(([value, label, unit, title]) => (
        <div className="tiles__cell" key={label} title={title ?? undefined}>
          <span className="tiles__val">{value ?? '—'}</span>
          <span className="tiles__label">{label}</span>
          {unit && <span className="tiles__unit">{unit}</span>}
        </div>
      ))}
    </div>
  );
}
