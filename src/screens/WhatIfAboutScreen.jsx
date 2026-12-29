import { useEffect } from 'react';
import { useAppState } from '../state/AppState.jsx';
import report from '../data/starterOddsReport.json';
import { TIERS, inHundred } from '../data/starterOdds.js';
import { IconChevron } from '../components/Icons.jsx';
import WorkedExample from '../components/WorkedExample.jsx';

/* ---------------------------------------------------------------------------
   How the starter odds work: what a chance means, why most are low, how one is
   worked out, and how they did on past seasons.

   Every figure comes from starterOddsReport.json (scripts/build_starter_odds.py),
   so a rebuild for a new season needs no edits here.
--------------------------------------------------------------------------- */

const thousands = (n) => n.toLocaleString('en-US');
const share = (group, tier) => inHundred(group[tier] / group.n);

export default function WhatIfAboutScreen() {
  const { actions } = useAppState();
  const { tries, openedInRotation: opened, everyReliever: every, pastOnly, best } = report;
  // Reached from the foot of the Starter Converter.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  return (
    <div className="about">
      <div className="page-head">
        <div>
          <button type="button" className="btn btn--ghost btn--sm backlink" onClick={() => actions.navigate('whatif')}>
            <span className="backlink__icon" aria-hidden="true">
              <IconChevron size={13} dir="left" />
            </span>
            Starter Converter
          </button>
          <h1 className="about__title">How the starter odds work</h1>
          <p className="page-head__deck">What a reliever’s chances mean, where they come from and how they have done.</p>
        </div>
      </div>

      <div className="about__facts" aria-label="Relievers who were really tried, at a glance">
        <Fact value={tries.n} label="Relievers tried as starters" sub={`${report.since}–${report.through}`} />
        {TIERS.slice().reverse().map((t) => (
          <Fact key={t.id} value={`${share(tries, t.id)}%`} label={`Had a ${t.label.toLowerCase()} season`} sub={`${tries[t.id]} of ${tries.n}`} />
        ))}
      </div>

      <section className="about__section">
        <h2 className="about__h2">What a chance means</h2>
        <p className="about__text">
          It answers one question: if a club tried him as a starter next season, how often would it go well? It does not
          say whether a club should, or will. A season is measured in WAR, wins above replacement, over that one year.
        </p>
        <div className="about__tablewrap about__tablewrap--tiers">
          <table className="about__table about__table--tiers">
            <thead>
              <tr>
                <th>Season</th>
                <th className="about__num">WAR</th>
                <th className="about__num">Starters a year who get there</th>
              </tr>
            </thead>
            <tbody>
              {TIERS.map((t) => (
                <tr key={t.id}>
                  <td>{t.label}</td>
                  <td className="about__num">{t.war}+</td>
                  <td className="about__num">about {t.top}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="about__text">
          The chances overlap: every great season is also a good one, and every good one is also decent. A reliever is on
          the list if he threw at least {report.minInnings} innings last season and started almost none of his games.
        </p>
      </section>

      <section className="about__section">
        <h2 className="about__h2">Why most chances are low</h2>
        <p className="about__text">
          Because it usually fails. The tempting way to work this out is to look at relievers who opened a season in a
          rotation: {share(opened, 'decent')}% of the {opened.n} since {report.since} had a decent year. But they had already
          won the job. The ones who were stretched out and never won it are missing, and that makes starting look easy.
        </p>
        <p className="about__text">
          So these chances are learned from every reliever who was really tried: at least {report.tryStarts} true starts the
          next season, in the majors or the minors. Of those {tries.n}, only {share(tries, 'decent')}% had a decent season. Over
          every reliever since {report.since}, tried or not, the middle one gets a {inHundred(every.median[0])}% chance at
          decent and {inHundred(every.median[1])}% at good. Only {inHundred(every.good30)} in 100 get a 30% chance at good.
        </p>
      </section>

      <section className="about__section">
        <h2 className="about__h2">How a chance is worked out</h2>
        <ol className="about__steps">
          <li>
            <b>How well he would pitch.</b> His strikeouts, walks, home runs and ground balls over three seasons, the latest
            counting most. Relief numbers are marked down first, because starting is harder: the same pitchers, in the same
            season, struck out {report.kLost} fewer of every 100 batters as starters.
          </li>
          <li>
            <b>How many innings he would throw.</b> From how well he would pitch, his innings over the last three seasons and
            his age.
          </li>
          <li>
            <b>What could happen.</b> His season is played out using {thousands(report.rotation)} real ones by starters
            since {report.since}. Each did better or worse than expected, and he gets the same surprise, so injuries, lost jobs
            and breakouts are all counted as often as they really happen.
          </li>
          <li>
            <b>The correction.</b> The first three steps still treat him like someone who has the job. The last one lowers his
            chances to match what happened to the {tries.n} who were really tried.
          </li>
        </ol>
        <p className="about__text">
          Nobody is rated past what has been tried. The best any of the {tries.n} looked beforehand was {best.name} in{' '}
          {best.season}, so a reliever who looks better than that is treated as his equal.
        </p>
      </section>

      <WorkedExample example={report.example} rotation={report.rotation} tries={tries.n} />

      <section className="about__section">
        <h2 className="about__h2">How it has done</h2>
        <p className="about__text">
          Each season’s tries were predicted by a version that had not seen that season. Here they are in four equal groups,
          from the worst chances to the best, with how many really had a decent season.
        </p>
        <div className="about__tablewrap about__tablewrap--tiers">
          <table className="about__table about__table--tiers">
            <thead>
              <tr>
                <th>Relievers tried</th>
                <th className="about__num">Chance given</th>
                <th className="about__num">Really decent</th>
              </tr>
            </thead>
            <tbody>
              {['Lowest quarter', 'Second', 'Third', 'Highest quarter'].map((label, i) => (
                <tr key={label}>
                  <td>{label}</td>
                  <td className="about__num">{inHundred(report.quarters.decent[i].said)}%</td>
                  <td className="about__num">{inHundred(report.quarters.decent[i].happened)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="about__text">
          It clearly beat giving everyone the average, and also beat going by last season’s FIP- alone, though by less. A harder
          test used only the seasons before each try, from {pastOnly.since} on. It beat the average there too, but its lead
          over FIP- was too small to be sure of, and it was cautious with its favorites: it gave the best quarter{' '}
          {inHundred(pastOnly.top.said)}%, and {inHundred(pastOnly.top.happened)}% had a decent season.
        </p>
      </section>

      <section className="about__section">
        <h2 className="about__h2">What it cannot know</h2>
        <p className="about__text">
          Clubs choose who to try, and they pick relievers they already believe in. Whether a reliever nobody would try could
          do it is a guess, and the chances lean low for that reason. Only {report.noRecentStarts} of the {tries.n} had not
          started a game anywhere in three years, so a career closer is the least certain case.
        </p>
        <p className="about__text">
          Great is the roughest number, since it rests on {tries.great} seasons. Read it as likely, unlikely or very unlikely
          rather than to the point. How many pitches he throws, his Stuff rating and how he does against left- and
          right-handed hitters were all tested, and none made the chances better.
        </p>
      </section>
    </div>
  );
}

function Fact({ value, label, sub }) {
  return (
    <div className="about__fact">
      <span className="about__factvalue">{value}</span>
      <span className="about__factlabel">{label}</span>
      <span className="about__factsub">{sub}</span>
    </div>
  );
}
