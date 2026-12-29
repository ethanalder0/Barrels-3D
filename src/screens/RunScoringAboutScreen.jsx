import { useEffect } from 'react';
import { useAppState } from '../state/AppState.jsx';
import report from '../data/runScoringReport.json';
import { signed } from '../data/runPrevention.js';
import { IconChevron } from '../components/Icons.jsx';

/* ---------------------------------------------------------------------------
   How the runs are worked out on the run scoring page. Every fitted figure
   comes from runScoringReport.json (scripts/build_run_scoring.py), so a refit
   needs no edits here.
--------------------------------------------------------------------------- */

const { tests, value, minInnings } = report;
const RESULTS = [
  ['homeRun', 'Home run'], ['triple', 'Triple'], ['double', 'Double'], ['single', 'Single'], ['walk', 'Walk or hit by pitch'],
  ['out', 'Out'], ['strikeout', 'Strikeout'],
];
const correlation = (r2) => Math.sqrt(r2).toFixed(2);

export default function RunScoringAboutScreen() {
  const { actions } = useAppState();
  // Reached from the foot of the page it explains.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  return (
    <div className="about">
      <div className="page-head">
        <div>
          <button type="button" className="btn btn--ghost btn--sm backlink" onClick={() => actions.navigate('whatifscoring')}>
            <span className="backlink__icon" aria-hidden="true">
              <IconChevron size={13} dir="left" />
            </span>
            Lineup Builder
          </button>
          <h1 className="about__title">How the runs score</h1>
          <p className="page-head__deck">What each hitter brings, and what the order does with it.</p>
        </div>
      </div>

      <section className="about__section">
        <h2 className="about__h2">What the number means</h2>
        <p className="about__text">
          It is the runs these nine would score, on average, over nine innings against average pitching next season. One game
          could go any way. This is what a great many of them would average out to. A spot left empty is filled by an average
          hitter.
        </p>
      </section>

      <section className="about__section">
        <h2 className="about__h2">Playing it out</h2>
        <p className="about__text">
          There are 24 ways an inning can stand: none, one or two out, and any mix of men on base. From{' '}
          {tests.plateAppearances.toLocaleString('en-US')} plate appearances from {tests.seasons.join(' to ')}, we know where a
          walk, a single or a strikeout led from each of them and how many scored. Steals, double plays, errors and wild
          pitches are in there at the league’s usual rates.
        </p>
        <p className="about__text">
          The page follows your order through nine innings that way, working with the odds instead of rolling dice, so the
          same nine always score the same. On average over those seasons, each result was worth this many runs:
        </p>
        <div className="about__tablewrap about__tablewrap--tiers">
          <table className="about__table about__table--tiers">
            <thead>
              <tr>
                <th>Result</th>
                <th className="about__num">Runs</th>
              </tr>
            </thead>
            <tbody>
              {RESULTS.map(([key, name]) => (
                <tr key={key}>
                  <td>{name}</td>
                  <td className="about__num">{signed(value[key])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="about__section">
        <h2 className="about__h2">The hitters</h2>
        <ol className="about__steps">
          <li>
            <b>How good he is.</b> His projected wRC+ for next season, the same one as on his card.
          </li>
          <li>
            <b>What kind of hitter he is.</b> His walks, strikeouts and hits of each kind over three seasons, the latest
            counting most. Each is pulled toward average by how little it tends to repeat. From one season to the next,
            strikeouts had a correlation of {correlation(tests.mix.r2.strikeout)}, home runs{' '}
            {correlation(tests.mix.r2.homeRun)} and doubles only {correlation(tests.mix.r2.double)}, where 1 is perfect. The
            mix is then adjusted until it is worth his wRC+.
          </li>
          <li>
            <b>How he runs.</b> His projected baserunning runs, added on top because wRC+ leaves them out.
          </li>
        </ol>
      </section>

      <section className="about__section">
        <h2 className="about__h2">The order</h2>
        <p className="about__text">
          Unless you move somebody, the nine bat in the order that scores the most. The page finds it by trading spots until
          no trade helps. The first spot bats about {report.check.pa[0].toFixed(1)} times a game and the last about{' '}
          {report.check.pa[8].toFixed(1)}, so good hitters belong near the top. It matters less than most people think: who the
          nine are counts for far more than how they line up.
        </p>
      </section>

      <section className="about__section">
        <h2 className="about__h2">The park and the teams</h2>
        <p className="about__text">
          The park starts out neutral, though the field is drawn as the team’s own. Pick a real one and it multiplies the runs by how much more or less both teams score there than on
          the road, the same as in the Defense Builder. The runs come from that multiplier, not from the
          walls: a left-handed pull hitter gets no extra credit for a short porch.
        </p>
        <p className="about__text">
          A team’s players are the ones under contract to it now and not in the minors. Best bats is the nine that hit best,
          with everyone somewhere he has played at least {minInnings} innings in three years, whether or not the club would
          put him there. When a club is moving someone, as with Fernando Tatis Jr. to shortstop for 2027, both
          use his new position. Regulars are whoever played each position most last season, and the best-used hitter left over as
          the designated hitter.
        </p>
      </section>

      <section className="about__section">
        <h2 className="about__h2">How well it does</h2>
        <p className="about__text">
          The innings themselves hold up. Given what each spot in the order really did, for {tests.arithmetic.n} team seasons,
          they came within {tests.arithmetic.rmse.toFixed(2)} runs a game of what the team scored, with a correlation of{' '}
          {tests.arithmetic.r.toFixed(2)}.
        </p>
        <p className="about__text">
          Seeing the future is harder. Going only on what was known the winter before, and on who ended up starting, the
          correlation was {tests.projected.r.toFixed(2)}, and the typical miss {tests.projected.rmse.toFixed(1)} runs a game.
          Real lineups also scored about {Math.abs(tests.projected.bias).toFixed(1)} runs fewer than expected, so read the
          totals as a little high and trust the comparisons more.
        </p>
      </section>

      <section className="about__section">
        <h2 className="about__h2">What it leaves out</h2>
        <p className="about__text">
          Gloves do not count here, so the best bats can be a poor defense: that is what the Defense Builder is for. Lefties and
          righties, the pitcher on the mound, injuries, days off and pinch hitters are not in it either.
        </p>
      </section>
    </div>
  );
}
