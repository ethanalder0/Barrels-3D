import { useEffect } from 'react';
import { useAppState } from '../state/AppState.jsx';
import report from '../data/pitchCallingReport.json';
import { IconChevron } from '../components/Icons.jsx';

/* ---------------------------------------------------------------------------
   How the odds are worked out in the Pitch Caller. Every figure comes from
   pitchCallingReport.json (ml/pitch_export.py), so a refit needs no edits here.
--------------------------------------------------------------------------- */

const { season, atbats, choices, plans, minThrown, minSeen } = report;
const RESULTS = [['K', 'Strikeout'], ['BB', 'Walk'], ['HBP', 'Hit by pitch'], ['out', 'Out in play'], ['1B', 'Single'], ['XB', 'Double or triple'], ['HR', 'Home run']];
const pct = (v) => `${(v * 100).toFixed(1)}%`;
const count = (n) => n.toLocaleString('en-US');

export default function PitchCallingAboutScreen() {
  const { actions } = useAppState();
  // Reached from the foot of the page it explains.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  return (
    <div className="about">
      <div className="page-head">
        <div>
          <button type="button" className="btn btn--ghost btn--sm backlink" onClick={() => actions.navigate('whatifpitching')}>
            <span className="backlink__icon" aria-hidden="true">
              <IconChevron size={13} dir="left" />
            </span>
            Pitch Caller
          </button>
          <h1 className="about__title">How the pitch odds work</h1>
          <p className="page-head__deck">What decides each pitch, where the suggestions come from, and how well they hold up.</p>
        </div>
      </div>

      <section className="about__section">
        <h2 className="about__h2">One pitch</h2>
        <p className="about__text">
          A pitch is a short chain of questions. Does he swing? If not, is it called a strike, or does it hit him? If so, does he
          miss it, is it fair, and is it an out, a hit or a home run? Each has its own odds, from every major league pitch since{' '}
          {season - 3}, for that kind of pitch, in that spot, on that count.
        </p>
        <p className="about__text">
          Then come the two men. A hitter who chases low, or swings through breaking balls, moves the odds his way, and so does a
          pitcher whose slider gets more misses than most. Each man’s own record against lefties and righties counts too, most of
          all for switch hitters, whose two swings can be far apart. All of it is pulled toward average by how little such things
          tend to repeat.
          How a hitter has done against this very pitcher is left out: most pairs have met for a handful of pitches.
        </p>
        <p className="about__text">
          Throwing a pitch draws one result from its odds. When it is put in play, the ball you see is one he really hit that ended
          the same way, or another hitter’s if he has too few.
        </p>
      </section>

      <section className="about__section">
        <h2 className="about__h2">Aiming</h2>
        <p className="about__text">
          Nobody hits his target every time. The ring on the plate is where half of this pitcher’s pitches land, going by how
          widely he scatters each one on a given count. Some of that scatter is really him aiming somewhere else, so he probably
          hits his spots a little more often than this.
        </p>
      </section>

      <section className="about__section">
        <h2 className="about__h2">The suggestion</h2>
        <p className="about__text">
          It is worked out backwards. First the best pitch with the count full, then the best one before that, and so on down to
          the first, each knowing what comes after. “Best” means the fewest runs.
        </p>
        <p className="about__text">
          It also stays close to what the pitcher really throws. A pitch he hardly uses, or a spot he never goes to, has to be
          clearly better before it is suggested, and one he has just thrown several times is marked down. So now and then another
          pitch will read as slightly better than the suggestion. The odds do like it more, but he throws it there too rarely for us to lean on that.
        </p>
        <p className="about__text">
          The figure under each pitch is how many more or fewer runs it would cost, on average, if you threw it now and followed
          the plan from there. The differences are small, and one under 0.005 runs is marked “About even.” By these same odds, over {plans.n} pairs, following the plan took strikeouts from{' '}
          {pct(plans.usual.K)} to {pct(plans.plan.K)} and walks from {pct(plans.usual.BB)} to {pct(plans.plan.BB)}, and it helped in{' '}
          {Math.round(plans.better * 100)} of every 100.
        </p>
      </section>

      <section className="about__section">
        <h2 className="about__h2">How well it does</h2>
        <p className="about__text">
          We fitted the odds on pitches up to June {season}, then asked how {count(atbats.n)} at-bats from July on would end, given
          only who was pitching and who was hitting.
        </p>
        <div className="about__tablewrap about__tablewrap--tiers">
          <table className="about__table about__table--tiers">
            <thead>
              <tr>
                <th>Result</th>
                <th className="about__num">Expected</th>
                <th className="about__num">Happened</th>
              </tr>
            </thead>
            <tbody>
              {RESULTS.map(([key, name]) => (
                <tr key={key}>
                  <td>{name}</td>
                  <td className="about__num">{pct(atbats.ends[key].said)}</td>
                  <td className="about__num">{pct(atbats.ends[key].was)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="about__text">
          Walks come out about a point high. The advice held up too: over {count(choices.pitches)} pitches from the same months, for
          every run the odds said a choice of pitch would save, it saved {choices.type.slope.toFixed(2)}, give or take{' '}
          {choices.type.se.toFixed(2)}.
        </p>
      </section>

      <section className="about__section">
        <h2 className="about__h2">What it leaves out</h2>
        <p className="about__text">
          The hitter does not catch on. Throw him the same pitch in the same spot all day and a real one would start looking for
          it, which these odds cannot see. Who is on base, the score, the park and a tired arm are not in it either. The park you
          see is the pitcher’s own, and only for show.
        </p>
        <p className="about__text">
          A pitcher needs {minThrown} pitches in the last three seasons to be on the list, and a hitter has to have seen {minSeen}.
        </p>
      </section>
    </div>
  );
}
