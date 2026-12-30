import { teamFor } from './teamStyle.js';
import { lastName } from './runPrevention.js';

/* ---------------------------------------------------------------------------
   THE REAL MOMENTS: an at-bat that happened, to hit in yourself. No React.
   ---------------------------------------------------------------------------
   ml/moments.py finds them and works out what each way it can end is worth, so all
   there is here is which of those a swing was, and how to say it:

     dieFor      the pitcher's draws, the same for everyone who swings the same
     endOf       which of the moment's `ends` it was
     outcomeOf   what that leaves: the runners, the score, the chance of winning
     realOf      what really happened, in a sentence
     verdictOf   the two against each other

   There is no luck in how it ends either. Two outs come on a ground ball hit hard
   enough, and a man scores from third on a fly ball hit far enough, each at the
   point where that is what usually happens (printed by ml/moments.py).
--------------------------------------------------------------------------- */

export const TWO = 85; // mph a ground ball has to be hit for a double play
export const DEEP = 250; // feet a fly ball has to go to bring a man in from third
const SAME = 0.02; // of a win: closer than this and it came to the same thing

const ORDINAL = ['', '1st', '2nd', '3rd'];
const ordinal = (n) => ORDINAL[n] ?? `${n}${n > 20 && n % 10 < 4 && n % 10 ? ORDINAL[n % 10].slice(1) : 'th'}`;
const NUMBER = ['no', 'one', 'two', 'three', 'four'];
const ON = [
  'nobody on', 'a runner on first', 'a runner on second', 'runners on first and second', 'a runner on third', 'runners on first and third',
  'runners on second and third', 'the bases loaded',
];
const capital = (words) => words.replace(/^./, (c) => c.toUpperCase());
const lower = (words) => words.replace(/^./, (c) => c.toLowerCase());
const nameOf = (abbr) => teamFor(abbr)?.name ?? abbr;

/** A die for the nth pitch of a moment, from 1. `go` is how many times he has had it before. */
export function dieFor({ id }, n, go = 0) {
  let h = 2166136261;
  for (const c of `${id}|${n}|${go}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Which of the moment's `ends` it was: 'K', 'BB', '1B', '2B', 'HR', 'GO', 'DP', 'FO' or 'SF'. */
export function endOf({ ends }, { end, swing }) {
  if (end !== 'play') return end;
  if (swing.bases) return ['1B', '2B', '2B', 'HR'][swing.bases - 1];
  if (swing.flight.grounded) return ends.DP && swing.mph >= TWO ? 'DP' : 'GO';
  return ends.SF && (swing.feet ?? 0) >= DEEP ? 'SF' : 'FO';
}

const wins = ({ inning, bottom, us, them }, runs) => bottom && inning >= 9 && us + runs > them;
const HOMER = ['', 'Solo homer', 'Two-run homer', 'Three-run homer', 'Grand slam'];
const TITLE = { K: 'Strikeout', BB: 'Walk', '1B': 'Single', '2B': 'Double', GO: 'Groundout', DP: 'Double play', FO: 'Flyout', SF: 'Sacrifice fly' };

/** { end, title, bases, outs, runs, chance, story, big }: what it leaves, and the last three in words. */
export const outcomeOf = (moment, how) => outcomeAs(moment, endOf(moment, how), how.swing?.result);

/** The same from the end itself, one of endOf()'s. `out` is what a fly ball that was caught is called. */
export function outcomeAs(moment, key, out = 'Flyout') {
  const [bases, outs, runs, chance] = moment.ends[key];
  const won = wins(moment, runs);
  const plain = key === 'HR' ? HOMER[runs] : key === 'FO' ? out : TITLE[key];
  return {
    end: key, bases, outs, runs, chance, title: won ? `Walk-off ${lower(plain)}` : plain, story: standing(moment, { bases, outs, runs }), big: won || key === 'HR',
  };
}

/** Where that leaves the game, in a sentence or two. */
function standing(moment, { bases, outs, runs }) {
  const club = `The ${nameOf(battingOf(moment))}`;
  const [us, them] = [moment.us + runs, moment.them];
  const score = `${Math.max(us, them)}–${Math.min(us, them)}`;
  const at = us > them ? `lead ${score}` : us < them ? `trail ${score}` : `are tied ${score}`;
  if (wins(moment, runs)) return `${club} win ${score}.`;
  const scored = runs ? `${capital(NUMBER[runs])} ${runs > 1 ? 'runs score' : 'run scores'}. ` : '';
  if (outs < 3) return `${scored}${club} ${at} with ${NUMBER[outs]} out and ${ON[bases]}.`;
  return moment.inning >= 9 && us < them ? `${club} lose ${score}.` : `${scored}The inning is over. ${club} ${at}.`;
}

export const battingOf = ({ bottom, home, away }) => (bottom ? home : away);

/** What kind of game it was: "World Series, Game 1", or the two clubs. */
export function occasionOf({ stage, league, game, home, away }) {
  return stage ? `${league ? `${league} ${stage.replace('League ', '')}` : stage}, Game ${game}` : `${nameOf(away)} at ${nameOf(home)}`;
}
export const inningOf = ({ inning, bottom }) => `${bottom ? 'Bottom' : 'Top'} of the ${ordinal(inning)}`;
export const spotOf = ({ outs, bases }) => `${capital(NUMBER[outs])} out, ${ON[bases]}`;
export const dayOf = ({ date }) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** A chance of winning in whole percents. Only a game that is over is 0% or 100%. */
export const pct = (p) => (p === 0 || p === 1 ? `${p * 100}%` : `${Math.min(99, Math.max(1, Math.round(p * 100)))}%`);

const outBy = (angle) => (angle == null || angle < 10 ? 'grounded out' : angle < 25 ? 'lined out' : angle < 50 ? 'flied out' : 'popped out');
const DID = {
  single: ['singled', 'single'], double: ['doubled', 'double'], triple: ['tripled', 'triple'], sac_fly: ['hit a sacrifice fly', 'sacrifice fly'],
  strikeout: ['struck out'], strikeout_double_play: ['struck out into a double play'], field_error: ['reached on an error'],
  fielders_choice: ['reached on a fielder’s choice'], fielders_choice_out: ['hit into a fielder’s choice'], grounded_into_double_play: ['grounded into a double play'],
  double_play: ['hit into a double play'], sac_fly_double_play: ['hit into a double play'],
};

/** What really happened, and how the game came out. */
export function realOf(moment) {
  const { real, final: [away, home], bottom } = moment;
  const won = wins(moment, real.runs);
  const [did, noun] = real.event === 'home_run' ? [`hit a ${lower(HOMER[real.runs])}`, lower(HOMER[real.runs])] : DID[real.event] ?? [outBy(real.angle)];
  const hard = real.mph == null ? '' : `, ${Math.round(real.mph)} mph off the bat${real.event === 'home_run' && real.feet ? ` and ${real.feet} feet` : ''}`;
  const [us, them] = bottom ? [home, away] : [away, home];
  return `${lastName(moment.batter.name)} ${won && noun ? `hit a walk-off ${noun}` : did}${hard}. The ${nameOf(battingOf(moment))} ${us > them ? 'won' : 'lost'} ${Math.max(us, them)}–${Math.min(us, them)}.`;
}

/** 1 when yours left them better off than the real one, -1 when worse, 0 when it came to the same. */
export const beatOf = (moment, { chance }) => (Math.abs(chance - moment.real.chance) < SAME ? 0 : Math.sign(chance - moment.real.chance));
export const verdictOf = (moment, outcome) => {
  const beat = beatOf(moment, outcome);
  if (beat) return beat > 0 ? 'You beat history' : 'History did better';
  return outcome.chance > moment.chance ? 'You matched history' : 'The same as history';
};

/* --- where he is in them, kept in the browser ---------------------------------------- */

const KEPT = 'barrels:moments';

/** { at, done }: the one he is on, and how each he has had came out against history, by id. The first go is the one that counts. */
export function readMoments(store = globalThis.localStorage) {
  try {
    const { at, done } = JSON.parse(store.getItem(KEPT)) ?? {};
    return { at: Number.isInteger(at) && at >= 0 ? at : 0, done: done && typeof done === 'object' ? done : {} };
  } catch {
    return { at: 0, done: {} };
  }
}

export function writeMoments(kept, store = globalThis.localStorage) {
  try {
    store.setItem(KEPT, JSON.stringify(kept));
  } catch {
    // Private browsing, or full: it is only forgotten.
  }
}
