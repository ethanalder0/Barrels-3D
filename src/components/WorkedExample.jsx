import { Fragment } from 'react';
import { TIERS, inHundred } from '../data/starterOdds.js';

/* ---------------------------------------------------------------------------
   One reliever's chances worked out by hand, on the page that explains the
   starter odds. Every number is written by scripts/build_starter_odds.py
   (worked_example), unrounded; this only lays the sums out.
--------------------------------------------------------------------------- */

const STATS = { k: 'Strikeouts', bb: 'Walks', hr: 'Home runs', gb: 'Ground balls' };
const COUNTS = { 1: 'full', 0.5: 'half', 0.25: 'quarter' };

const minus = (text) => text.replace('-', '−');
const num = (n, places = 2) => minus(n.toFixed(places));
/** With its sign, for a line that is added on. */
const plus = (n, places = 2) => {
  const text = n.toFixed(places);
  return Number(text) > 0 ? `+${text}` : minus(Number(text) === 0 ? (0).toFixed(places) : text);
};
/** " − 2.20" or " + 0.50", inside a sum; nothing for zero. */
const then = (n, places = 2) => (Number(n.toFixed(places)) === 0 ? '' : ` ${n < 0 ? '−' : '+'} ${Math.abs(n).toFixed(places)}`);

export default function WorkedExample({ example: ex, rotation, tries }) {
  const last = ex.name.split(' ').slice(1).join(' ');
  const { innings, war, correction } = ex;
  const years = ex.years.filter((y) => y.rates);
  const logOdds = (p) => Math.log(p / (1 - p));
  return (
    <section className="about__section">
      <h2 className="about__h2">Worked by hand: {ex.name}</h2>
      <p className="about__text">
        The same four steps for one reliever, trying him as a starter in {ex.season}. FIP- is runs allowed judged by
        strikeouts, walks and home runs: 100 is average and lower is better. The sums keep every decimal and show two, so
        one worked from this page can be a hundredth or so out.
      </p>

      <h3 className="about__h3">1. How well he would pitch</h3>
      <p className="about__text">
        First his last three seasons are put together. An older season counts for less, so {last} has{' '}
        {Math.round(ex.batters)} batters to go on.
      </p>
      <table className="about__table about__table--fit">
        <thead>
          <tr>
            <th>For every 100</th>
            {years.map((y) => <th key={y.season} className="about__num">{y.season}</th>)}
            <th className="about__num">Together</th>
            <th className="about__num">League</th>
          </tr>
        </thead>
        <tbody>
          {ex.stats.map((s) => (
            <tr key={s.id}>
              <td>{STATS[s.id]}</td>
              {years.map((y) => <td key={y.season} className="about__num">{num(y.rates[s.id])}</td>)}
              <td className="about__num"><b>{num(s.him)}</b></td>
              <td className="about__num">{num(s.league)}</td>
            </tr>
          ))}
          <tr>
            <td>Batters faced</td>
            {years.map((y) => <td key={y.season} className="about__num">{y.bf}</td>)}
            <td className="about__num"><b>{Math.round(ex.batters)}</b></td>
            <td />
          </tr>
          <tr>
            <td>Counts</td>
            {years.map((y) => <td key={y.season} className="about__num">{COUNTS[y.weight]}</td>)}
            <td />
            <td />
          </tr>
        </tbody>
      </table>
      <p className="about__text">
        Strikeouts, walks and home runs are out of the batters he faced, with intentional walks left out. Ground balls are
        out of his ground outs and air outs.
      </p>
      <p className="about__text">Each of the four then becomes points of FIP-, the same way:</p>
      <p className="about__formula">
        (his rate − the league’s, adjusted for starting) × how much of the gap to believe × what a point is worth
      </p>
      <p className="about__text">
        How much to believe depends on how fast a stat settles down. His strikeouts are mostly his own, but{' '}
        {Math.round(ex.batters)} batters say little about home runs.
      </p>
      <Sum
        rows={[
          { label: 'Starting point', value: num(ex.start) },
          ...ex.stats.map((s) => ({
            label: STATS[s.id],
            working: `(${num(s.him)} − ${num(s.league)}${then(s.cost)}) × ${num(s.kept, 3)} × ${num(s.worth, 3)}`,
            value: plus(s.adds),
          })),
          { label: `Age ${ex.age}`, working: '27 is the best age', value: plus(ex.ageAdds) },
          {
            label: 'His work in relief',
            working: `${Math.round(100 * ex.reliefShare)}% of his record. Relievers who became starters did a little better than the lines above say`,
            value: plus(ex.reliefAdds),
          },
          {
            label: 'A short record',
            working: `${num(ex.thinWorth)} × ${ex.thinBatters} ÷ (${Math.round(ex.batters)} + ${ex.thinBatters})`,
            value: plus(ex.thinAdds),
          },
        ]}
        total={{ label: 'FIP- as a starter', value: num(ex.fipMinus) }}
      />

      <h3 className="about__h3">2. How many innings he would throw</h3>
      <Sum
        rows={[
          { label: 'Starting point', value: num(innings.start) },
          { label: 'His FIP-', working: `${num(ex.fipMinus)} × ${num(innings.worth, 4)}`, value: plus(innings.fipAdds) },
          ...innings.past.map((p) => ({
            label: `Innings in ${p.season}`,
            working: `${num(p.ip)} × ${num(p.worth, 4)}`,
            value: plus(p.adds),
          })),
          { label: `Age ${ex.age}`, working: 'Only counts past 30', value: plus(innings.ageAdds) },
        ]}
        total={{ label: 'Innings', value: num(innings.total) }}
      />

      <h3 className="about__h3">3. What could happen</h3>
      <p className="about__text">Innings and FIP- together make WAR:</p>
      <p className="about__formula">
        WAR = innings ÷ 9 × ({num(war.base, 4)} − {num(-war.fipMinus, 5)} × <span className="about__whole">(FIP- − 100))</span>
        <br />
        {num(innings.total)} ÷ 9 × ({num(war.base, 4)} − {num(-war.fipMinus, 5)} × ({num(ex.fipMinus)} − 100)) = <b>{num(war.expected)} WAR</b>
      </p>
      <p className="about__text">
        That is his season if everything goes as expected, and it rarely does. So he gets the surprises of{' '}
        {rotation.toLocaleString('en-US')} real seasons, one at a time, and those of starters expected to throw about as many
        innings count the most. Here are three of them:
      </p>
      <Sum
        rows={ex.replays.map((r, i) => ({
          label: ['A bad one', 'A middling one', 'One of the best'][i],
          working: (
            <Fragment>
              {num(Math.abs(r.ipMiss), 1)} {r.ipMiss < 0 ? 'fewer' : 'more'} innings than expected, and {num(Math.abs(r.fipMiss), 1)} points{' '}
              {r.fipMiss < 0 ? 'better' : 'worse'} in FIP-: {num(r.ip, 1)} innings at {num(r.fipMinus, 1)}
            </Fragment>
          ),
          value: `${num(r.war)} WAR`,
        }))}
      />
      <p className="about__text">
        Over all of them, {inHundred(ex.chances.decent.first)}% reach 1.5 WAR, {inHundred(ex.chances.good.first)}% reach 2.5
        and {inHundred(ex.chances.great.first)}% reach 4. This is the one step too long to do by hand.
      </p>

      <h3 className="about__h3">4. The correction</h3>
      <p className="about__text">
        Those chances are for someone who already has the job. The {tries} relievers who were really tried did worse, so each
        chance comes down. It is done on the log of the odds, which keeps every answer between 0 and 100%:
      </p>
      <p className="about__formula">
        log odds = ln(chance ÷ (1 − chance))
        <br />
        corrected = log odds × {num(correction.slope, 3)}{then(correction.const, 3)}
        <br />
        final chance = 1 ÷ (1 + e<sup>−corrected</sup>)
      </p>
      <div className="about__tablewrap about__sum">
        <table className="about__table">
          <thead>
            <tr>
              <th>Season</th>
              <th className="about__num">Step 3</th>
              <th className="about__num">Log odds</th>
              <th className="about__num">Corrected</th>
              <th className="about__num">Final</th>
            </tr>
          </thead>
          <tbody>
            {TIERS.slice().reverse().map((t) => {
              const { first, final } = ex.chances[t.id];
              return (
                <tr key={t.id}>
                  <td>{t.label}</td>
                  <td className="about__num">{num(100 * first, 1)}%</td>
                  <td className="about__num">{num(logOdds(first))}</td>
                  <td className="about__num">{num(logOdds(final))}</td>
                  <td className="about__num"><b>{inHundred(final)}%</b></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="about__text">
        So if his club tried him, {last} would have a {inHundred(ex.chances.decent.final)}% chance at a decent season,{' '}
        {inHundred(ex.chances.good.final)}% at a good one and {inHundred(ex.chances.great.final)}% at a great one.
      </p>
    </section>
  );
}

/** A sum down the page: each line, how it was got, and what it adds. */
function Sum({ rows, total }) {
  return (
    <table className="about__table about__sum">
      <tbody>
        {rows.map((r) => (
          <tr key={r.label}>
            <td>
              {r.label}
              {r.working && <span className="about__working">{r.working}</span>}
            </td>
            <td className="about__num">{r.value}</td>
          </tr>
        ))}
      </tbody>
      {total && (
        <tfoot>
          <tr>
            <td>{total.label}</td>
            <td className="about__num">{total.value}</td>
          </tr>
        </tfoot>
      )}
    </table>
  );
}
