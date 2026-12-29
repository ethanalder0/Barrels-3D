import { useEffect } from 'react';
import { useAppState } from '../state/AppState.jsx';
import report from '../data/runPreventionReport.json';
import { POSITIONS, signed } from '../data/runPrevention.js';
import { IconChevron } from '../components/Icons.jsx';

/* ---------------------------------------------------------------------------
   How the runs are worked out on the run prevention page. Every fitted figure
   comes from runPreventionReport.json (scripts/build_run_prevention.py), so a
   refit needs no edits here.
--------------------------------------------------------------------------- */

const { tiring, tests, glove, park } = report;
const percent = (share) => `${Math.round(100 * share)}%`;
const correlation = (r2) => Math.sqrt(r2).toFixed(2);
const usual = Math.round(tiring.middle);
const kept = (seasons) => percent(seasons / (seasons + park.seasons));

export default function RunPreventionAboutScreen() {
  const { actions } = useAppState();
  // Reached from the foot of the page it explains.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  return (
    <div className="about">
      <div className="page-head">
        <div>
          <button type="button" className="btn btn--ghost btn--sm backlink" onClick={() => actions.navigate('whatifruns')}>
            <span className="backlink__icon" aria-hidden="true">
              <IconChevron size={13} dir="left" />
            </span>
            Defense Builder
          </button>
          <h1 className="about__title">How the runs add up</h1>
          <p className="page-head__deck">What each pitcher and each glove is worth, and what a long outing costs.</p>
        </div>
      </div>

      <section className="about__section">
        <h2 className="about__h2">What the number means</h2>
        <p className="about__text">
          It is the runs this team would allow, on average, over nine innings against an average lineup next season. One
          game could go any way. This is what a great many of them would average out to. A spot left empty is filled by an
          average player.
        </p>
      </section>

      <section className="about__section">
        <h2 className="about__h2">The pitchers</h2>
        <p className="about__text">
          Each pitcher’s runs come from his projected FIP- for next season, the same one as on his card. It is built on
          strikeouts, walks and home runs, so it leaves out the fielders behind him. Using ERA would count the defense
          twice.
        </p>
        <ol className="about__steps">
          <li>
            <b>Staying in.</b> A pitcher gives up about {tiring.perInning.toFixed(2)} more runs per nine innings with each
            inning he has been out there. A starter’s number is right for around his {usual === 3 ? 'third' : 'fourth'}{' '}
            inning: he is better than it before then and worse after.
          </li>
          <li>
            <b>Coming in from the bullpen.</b> The same pitcher allows about {tiring.relief.toFixed(2)} fewer runs per nine
            innings in relief than as a starter. Relievers’ numbers already have this in them, and a closer asked for six
            innings loses it. It is counted in full for {report.short} innings and gone by {report.long}. Those two are a
            judgment, since too few relievers stay in that long to measure.
          </li>
          <li>
            <b>Leaving.</b> A pitcher who comes out cannot come back.
          </li>
        </ol>
        <p className="about__text">
          Both figures were measured on {tests.tiring.plateAppearances.toLocaleString('en-US')} plate appearances from{' '}
          {tests.tiring.seasons.join(' to ')}, each compared with how that pitcher and that hitter usually do. That keeps good
          pitchers, who stay in longer, from making long outings look easy.
        </p>
      </section>

      <section className="about__section">
        <h2 className="about__h2">The starter’s innings</h2>
        <p className="about__text">
          The slider changes the team on the field and all thirty in the list. When the starter leaves early, his club’s
          best unused relievers cover one inning each, the best of them last. A one-inning start needs eight, so it mostly
          measures the bullpen. A nine-inning start is all ace.
        </p>
        <p className="about__text">
          The starter’s innings always count at his usual rate. If he were out after four because he was being hit hard, the
          real total would be higher, but the innings after him show what the bullpen would do.
        </p>
      </section>

      <section className="about__section">
        <h2 className="about__h2">The gloves</h2>
        <p className="about__text">
          Each fielder’s runs come from Statcast’s fielding run value over his last three seasons, the latest counting most.
          They are shown as runs saved over a full season at that position, against the average player there, and pulled
          toward average when he has played little. He is only offered where he has played at least {report.minInnings}{' '}
          innings in three years.
        </p>
        <p className="about__text">
          Playing one position also says something about the ones around it, so a shortstop’s work counts at second base.
          It is adjusted for how hard each is, since the same fielder looks better where the usual competition is weaker.
          From players who have played more than one, that is worth this much:
        </p>
        <div className="about__tablewrap about__tablewrap--tiers">
          <table className="about__table about__table--tiers">
            <thead>
              <tr>
                <th>Position</th>
                <th className="about__num">Runs a season</th>
              </tr>
            </thead>
            <tbody>
              {['1B', '3B', '2B', 'SS', 'LF', 'RF', 'CF'].map((pos) => (
                <tr key={pos}>
                  <td>{POSITIONS[pos]}</td>
                  <td className="about__num">{signed(glove.ease[pos], 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="about__text">
          Compare the infield with the infield and the outfield with the outfield. Defense is hard to predict. Against what
          really happened the next season, from 2021 on, these ratings had a correlation of {correlation(tests.glove.C.r2)} for
          catchers, {correlation(tests.glove.OF.r2)} for outfielders and {correlation(tests.glove.IF.r2)} for infielders,
          where 1 is perfect and 0 is no better than calling everyone average.
        </p>
      </section>

      <section className="about__section">
        <h2 className="about__h2">The park and the teams</h2>
        <p className="about__text">
          The park starts out neutral, so teams are judged on their players. The field still takes the shape of the team’s
          own park, but it changes nothing until you pick it. Then it multiplies the runs by how much more or less both
          teams score there than on the road. Some of that gap is luck, so with {report.parkSeasons} seasons to
          go on, {kept(report.parkSeasons)} of it is kept.
        </p>
        <p className="about__text">
          A team’s players are the ones under contract to it now and not in the minors. The ace is its best projected
          starter. Best gloves is whichever eight save the most runs, whether or not the club would play them there, and
          regulars are whoever played each position most last season. When a club is
          moving someone, as with Fernando Tatis Jr. to shortstop for 2027, both use his new position.
        </p>
      </section>

      <section className="about__section">
        <h2 className="about__h2">What it leaves out</h2>
        <p className="about__text">
          Fielders are worth the same behind every pitcher, though a ground-ball pitcher really leans more on his infield
          and a strikeout pitcher needs less help from anyone. Matchups, rest, injuries and how a catcher works with a certain
          pitcher are not in it either. Nobody has ever played these nine innings, so the total can’t be checked against a
          real result. Only the parts can.
        </p>
      </section>
    </div>
  );
}
