/* ---------------------------------------------------------------------------
   node src/state/urlState.selftest.js

   Every screen to a URL and back, the Players filters included, and the URLs
   people will actually paste.
--------------------------------------------------------------------------- */

import { INITIAL_VIEW, PRESETS, makeFilter, presetPatch } from '../data/playerBoard.js';
import { INITIAL_RUNS } from '../data/runPrevention.js';
import { INITIAL_SCORING } from '../data/runScoring.js';
import { INITIAL_PROJECTIONS, pageOf, readUrl, writeUrl } from './urlState.js';

let failures = 0;
function check(label, ok, detail = '') {
  if (!ok) failures += 1;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${label}${detail ? `   ${detail}` : ''}`);
}

const base = { screen: 'home', playerCardId: null, playersView: INITIAL_VIEW, leaderboard: null, selectedGameId: null, scoreboardDate: null };
const at = (url) => {
  const [path, query = ''] = url.split('?');
  return readUrl(path, query ? `?${query}` : '');
};
const roundTrip = (state) => {
  const url = writeUrl({ ...base, ...state });
  return { url, back: at(url) };
};
const sameView = (a, b) => JSON.stringify(a) === JSON.stringify(b);

console.log('screens');
check('home is bare', writeUrl(base) === '/');
check('home shows the splash', at('/').entered === false);
check('any other page skips it', at('/players').entered && at('/ratings').entered);
check('a card on the home page skips it too', at('/?player=123').entered && at('/?player=123').playerCardId === '123');
check('How Overall works', writeUrl({ ...base, screen: 'ratings' }) === '/ratings' && at('/ratings').screen === 'ratings');
const asked = roundTrip({ screen: 'whatif', whatIfPitcher: '695243' });
check('the Starter Converter, and who it asks about', asked.url === '/tools/starter?pitcher=695243' && asked.back.screen === 'whatif' && asked.back.whatIfPitcher === '695243', asked.url);
check('nobody picked is the bare page', writeUrl({ ...base, screen: 'whatif' }) === '/tools/starter' && at('/tools/starter').whatIfPitcher === null);
const runs = { ...INITIAL_RUNS, team: 'MIL', innings: 4, gloves: 'regulars', park: 'own' };
const nine = roundTrip({ screen: 'whatifruns', runs });
check('the Defense Builder, a club and its settings', nine.url === '/tools/defense?team=MIL&starter=4&gloves=regulars&park=own' && sameView(nine.back.runs, runs), nine.url);
check('as it opens is the bare page', writeUrl({ ...base, screen: 'whatifruns', runs: INITIAL_RUNS }) === '/tools/defense' && sameView(at('/tools/defense').runs, INITIAL_RUNS));
const mine = { ...INITIAL_RUNS, innings: 2, field: { C: '672386', CF: '691718' }, arms: ['1', '1', '2', null, null, null, null, null, '3'] };
const own = roundTrip({ screen: 'whatifruns', runs: mine });
check('a lineup of your own', sameView(own.back.runs, mine), own.url);
const moved = roundTrip({ screen: 'whatifruns', runs: { ...mine, innings: 6 } });
check('and where the slider has been moved to', moved.back.runs.innings === 6 && sameView(moved.back.runs.arms, mine.arms));
check('one that brings a pitcher back is ignored', at('/tools/defense?field=0-0-0-0-0-0-0-0&arms=1-2-1-0-0-0-0-0-0').runs.field === null);
check('and one with a man at two positions', at('/tools/defense?field=5-5-0-0-0-0-0-0&arms=0-0-0-0-0-0-0-0-0').runs.field === null);
const scoring = { ...INITIAL_SCORING, team: 'NYY', nine: 'regulars', park: 'BOS' };
const bats = roundTrip({ screen: 'whatifscoring', scoring });
check('the Lineup Builder, a club and its settings', bats.url === '/tools/lineup?team=NYY&nine=regulars&park=BOS' && sameView(bats.back.scoring, scoring), bats.url);
const batting = { ...INITIAL_SCORING, field: { SS: '677951', DH: '660271' }, order: ['DH', 'SS', 'C', '1B', '2B', '3B', 'LF', 'CF', 'RF'] };
check('nine of your own, in your order', sameView(roundTrip({ screen: 'whatifscoring', scoring: batting }).back.scoring, batting));
check('an order missing somebody is ignored', at('/tools/lineup?order=DH-DH-C-1B-2B-3B-LF-CF-RF').scoring.order === null);
const pitching = { pitcher: '669373', batter: '592450' };
const called = roundTrip({ screen: 'whatifpitching', pitching });
check('the Pitch Caller, and between whom', called.url === '/tools/pitches?pitcher=669373&batter=592450' && sameView(called.back.pitching, pitching), called.url);
check('nobody picked is the bare page there too', writeUrl({ ...base, screen: 'whatifpitching' }) === '/tools/pitches' && at('/tools/pitches?batter=x').pitching.batter === null);
// Links from when the menu was called What If, some of them shared.
[
  ['/what-if?pitcher=695243', '/tools/starter?pitcher=695243'], ['/what-if/', '/tools/starter'], ['/what-if/how', '/tools/starter/how'],
  ['/what-if/runs?team=MIL&starter=4&gloves=regulars&park=own', '/tools/defense?team=MIL&starter=4&gloves=regulars&park=own'], ['/what-if/runs/how', '/tools/defense/how'],
  ['/what-if/scoring?team=NYY&nine=regulars&park=BOS', '/tools/lineup?team=NYY&nine=regulars&park=BOS'], ['/what-if/scoring/how', '/tools/lineup/how'],
  ['/what-if/pitching?pitcher=669373&batter=592450', '/tools/pitches?pitcher=669373&batter=592450'], ['/what-if/pitching/how', '/tools/pitches/how'],
  ['/tools', '/tools/starter'],
].forEach(([old, now]) => {
  const url = writeUrl({ ...base, ...at(old) });
  check(`${old} still works`, url === now && pageOf(old) === pageOf(now), url);
});
check('Your stats', at('/daily/stats').screen === 'dailystats' && writeUrl({ ...base, screen: 'dailystats' }) === '/daily/stats');
check('Calling the pitches', at('/daily/calling').screen === 'dailycalling' && writeUrl({ ...base, screen: 'dailycalling' }) === '/daily/calling');
check('Its practice', at('/daily/practice/').screen === 'dailypractice' && writeUrl({ ...base, screen: 'dailypractice' }) === '/daily/practice');
check('Batting practice', at('/daily/batting').screen === 'dailybatting' && writeUrl({ ...base, screen: 'dailybatting' }) === '/daily/batting');
check('A real moment', at('/daily/moment').screen === 'dailymoment' && writeUrl({ ...base, screen: 'dailymoment' }) === '/daily/moment');
check('The daily at-bat', at('/daily').screen === 'daily' && writeUrl({ ...base, screen: 'daily' }) === '/daily');
check('How the pitch odds work', at('/tools/pitches/how').screen === 'whatifpitchingabout');
check('How the runs score', at('/tools/lineup/how').screen === 'whatifscoringabout');
check('How the runs work', at('/tools/defense/how').screen === 'whatifrunsabout');
check('a bad pitcher is ignored', at('/tools/starter?pitcher=miller').whatIfPitcher === null);
check('How the starter odds work', writeUrl({ ...base, screen: 'whatifabout', whatIfPitcher: '695243' }) === '/tools/starter/how' && at('/tools/starter/how').screen === 'whatifabout');
check('settings', at('/settings').screen === 'settings');
check('an unknown path is home', at('/nope').screen === 'home');
check('a trailing slash is the same page', at('/players/').screen === 'players');

console.log('games');
const live = roundTrip({ screen: 'live', selectedGameId: '822940', scoreboardDate: '2026-09-01' });
check('a game and its day', live.url === '/live?game=822940&date=2026-09-01', live.url);
check('come back the same', live.back.selectedGameId === '822940' && live.back.scoreboardDate === '2026-09-01');
check('a stub game id stays out', writeUrl({ ...base, screen: 'live', selectedGameId: 'tb-cle' }) === '/live');
check('the scoreboard keeps its day', writeUrl({ ...base, screen: 'games', scoreboardDate: '2026-09-01' }) === '/games?date=2026-09-01');
check('a bad date is ignored', at('/games?date=yesterday').scoreboardDate === undefined);
const lb = roundTrip({ screen: 'leaderboard', leaderboard: { groupId: 'hitting', categoryId: 'wrcPlus' } });
check('a leaderboard', lb.url === '/leaders?group=hitting&cat=wrcPlus' && lb.back.leaderboard.categoryId === 'wrcPlus', lb.url);

console.log('players');
check('the plain list is bare', writeUrl({ ...base, screen: 'players' }) === '/players');
const query = { ...INITIAL_VIEW, pos: 'SS', ratings: [makeFilter('range', 'min', 70), makeFilter('gamePower', 'min', 60)] };
const q = roundTrip({ screen: 'players', playersView: query });
check('the brief\'s example', q.url === '/players?pos=SS&range=70&gamePower=60', q.url);
check('reads back the same', sameView(q.back.playersView, query));
const atMost = { ...INITIAL_VIEW, ratings: [makeFilter('batToBall', 'max', 40)] };
check('"at most" reads as max', writeUrl({ ...base, screen: 'players', playersView: atMost }) === '/players?batToBall=max40');
check('and comes back as "at most"', at('/players?batToBall=max40').playersView.ratings[0].op === 'max');
const hands = { ...INITIAL_VIEW, pool: 'pitchers', throws: 'L', pt: 'regulars' };
const h = roundTrip({ screen: 'players', playersView: hands });
check('pitchers, a hand and playing time', h.url === '/players?pool=pitchers&throws=L&pt=regulars' && sameView(h.back.playersView, hands), h.url);
check('bats is ignored for pitchers', at('/players?pool=pitchers&bats=L').playersView.bats === 'Any');
check('a position is ignored for pitchers', at('/players?pool=pitchers&pos=SS').playersView.pos === 'All');
check('nonsense is ignored', sameView(at('/players?pos=QB&bats=X&pt=sometimes&range=abc').playersView, INITIAL_VIEW));
check('a rating over 100 is held at 100', at('/players?speed=150').playersView.ratings[0].pct === 100);
const sorted = { ...INITIAL_VIEW, sort: { key: 'speed', dir: -1 } };
check('a sort, best first', writeUrl({ ...base, screen: 'players', playersView: sorted }) === '/players?sort=speed');
const flipped = { ...INITIAL_VIEW, sort: { key: 'speed', dir: 1 } };
const f = roundTrip({ screen: 'players', playersView: flipped });
check('a reversed sort says so', f.url === '/players?sort=speed&dir=asc' && sameView(f.back.playersView, flipped), f.url);
check('by name is A to Z unless it says', at('/players?sort=name').playersView.sort.dir === 1);
check('thin players shown', at('/players?thin=1').playersView.includeThin === true);

console.log('presets');
PRESETS.forEach((preset) => {
  const view = { ...INITIAL_VIEW, ...presetPatch(preset) };
  const r = roundTrip({ screen: 'players', playersView: view });
  check(`${preset.name} is one word`, r.url === `/players?preset=${preset.id}` && sameView(r.back.playersView, view), r.url);
});
const junk = { ...INITIAL_VIEW, ...presetPatch(PRESETS.find((p) => p.id === 'junk')) };
check('a preset with a different sort keeps it', writeUrl({ ...base, screen: 'players', playersView: { ...junk, sort: { key: 'velocity', dir: 1 } } })
  === '/players?preset=junk&sort=velocity&dir=asc');
const junkRegulars = writeUrl({ ...base, screen: 'players', playersView: { ...junk, pt: 'regulars' } });
check('a preset plus regulars is no longer the preset', junkRegulars === '/players?pool=pitchers&role=all&velocity=max50&stuff=75&pt=regulars&sort=stuff', junkRegulars);
check('pitchers are starters unless the address says otherwise', at('/players?pool=pitchers').playersView.role === 'SP'
  && writeUrl({ ...base, screen: 'players', playersView: { ...INITIAL_VIEW, pool: 'pitchers' } }) === '/players?pool=pitchers');
const relievers = writeUrl({ ...base, screen: 'players', playersView: { ...INITIAL_VIEW, pool: 'pitchers', role: 'RP' } });
check('relievers round-trip', relievers === '/players?pool=pitchers&role=rp' && at(relievers).playersView.role === 'RP', relievers);
check('both roles round-trip', at('/players?pool=pitchers&role=all').playersView.role === 'all');
check('a junk role is starters', at('/players?pool=pitchers&role=closer').playersView.role === 'SP');
check('an unknown preset is just the list', sameView(at('/players?preset=nope').playersView, INITIAL_VIEW));

console.log('teams');
const roster = { ...INITIAL_VIEW, team: 'SEA', pool: null };
const r = roundTrip({ screen: 'players', playersView: roster });
check('a roster', r.url === '/players?team=SEA' && sameView(r.back.playersView, roster), r.url);
const clubList = { ...INITIAL_VIEW, team: 'SEA', ratings: [makeFilter('speed', 'min', 80)] };
const c = roundTrip({ screen: 'players', playersView: clubList });
check('a club plus a filter is a list, not its roster', c.url === '/players?pool=hitters&team=SEA&speed=80' && sameView(c.back.playersView, clubList), c.url);
const clubHitters = { ...INITIAL_VIEW, team: 'SEA' };
check('a club\'s hitters only, with no filter, stays a list', sameView(roundTrip({ screen: 'players', playersView: clubHitters }).back.playersView, clubHitters));
const board = { ...INITIAL_VIEW, view: 'teams', cat: 'stuff', team: 'SEA' };
const b = roundTrip({ screen: 'players', playersView: board });
check('the team leaderboard', b.url === '/teams?cat=stuff&team=SEA' && sameView(b.back.playersView, board), b.url);
check('ranked by overall is bare', writeUrl({ ...base, screen: 'players', playersView: { ...INITIAL_VIEW, view: 'teams' } }) === '/teams');
check('a lowercase team is ignored', at('/players?team=sea').playersView.team === null);
check('an old Pitching link opens Starters', at('/teams?cat=pitching').playersView.cat === 'starters');
check('relievers round-trip', roundTrip({ screen: 'players', playersView: { ...INITIAL_VIEW, view: 'teams', cat: 'relievers' } }).url === '/teams?cat=relievers');

console.log('cards and replay');
check('a card rides on any page', writeUrl({ ...base, screen: 'players', playersView: query, playerCardId: '669257' })
  === '/players?pos=SS&range=70&gamePower=60&player=669257');
check('replay options ride along', writeUrl(base, { replay: '1', speed: '8' }) === '/?replay=1&speed=8');
check('speed is the rating on the players page', at('/players?speed=90').playersView.ratings[0].key === 'speed');
check('...but the replay speed during a replay', at('/players?replay=1&speed=8').playersView.ratings.length === 0);
check('a Speed filter wins over the replay speed', writeUrl({ ...base, screen: 'players', playersView: { ...INITIAL_VIEW, ratings: [makeFilter('speed', 'min', 85)] } }, { speed: '8' }) === '/players?speed=85');
check('opening a card is a new page', pageOf('/players?player=1') !== pageOf('/players'));
check('a new club is a new page', pageOf('/players?team=SEA') !== pageOf('/players?team=NYY'));
check('moving a slider is not', pageOf('/players?range=70') === pageOf('/players?range=75'));

console.log('stat categories');
const trad = roundTrip({ screen: 'players', playersView: { ...INITIAL_VIEW, stat: 'traditional' } });
check('a stat category is in the address', trad.url === '/players?stat=traditional' && trad.back.playersView.stat === 'traditional', trad.url);
check('Overall, the default, is not', writeUrl({ ...base, screen: 'players', playersView: INITIAL_VIEW }) === '/players');
check('an unknown category is Overall', at('/players?stat=bogus').playersView.stat === 'overall');
check('a category is not read as a rating', at('/players?stat=expected').playersView.ratings.length === 0);

console.log('one play of a game');
const play = { ...base, screen: 'live', selectedGameId: '823656', scoreboardDate: '2026-09-14' };
check('a play opened from a card is in the address',
  writeUrl({ ...play, pendingPlay: { gameId: '823656', atBatId: 'ab-58' } }) === '/live?game=823656&date=2026-09-14&ab=58');
check('...and opens it again', at('/live?game=823656&date=2026-09-14&ab=58').pendingPlay?.atBatId === 'ab-58'
  && at('/live?game=823656&ab=58').pendingPlay?.gameId === '823656');
check('a play picked by hand is in the address', writeUrl({ ...play, followLatest: false, selectedAtBatId: 'ab-12' }) === '/live?game=823656&date=2026-09-14&ab=12');
check('following the game is not', writeUrl({ ...play, followLatest: true, selectedAtBatId: 'ab-12' }) === '/live?game=823656&date=2026-09-14');
check('nor are highlights', writeUrl({ ...play, followLatest: false, highlights: 2, selectedAtBatId: 'ab-12' }) === '/live?game=823656&date=2026-09-14');
check('a play needs a game', at('/live?ab=58').pendingPlay == null && at('/live?game=823656&ab=x').pendingPlay == null);
check('another play is the same page', pageOf('/live?game=1&ab=3') === pageOf('/live?game=1&ab=4'));

console.log('projections');
check('the page as it is now', writeUrl({ ...base, screen: 'projections', projectionsView: INITIAL_PROJECTIONS }) === '/projections');
check('...and back', sameView(at('/projections').projectionsView, INITIAL_PROJECTIONS) && at('/projections').screen === 'projections');
const pre = { preseason: true, season: 2027, tab: 'teams', club: 'SEA' };
const pr = roundTrip({ screen: 'projections', projectionsView: pre });
check('a season\'s Opening Day projections, one club open', pr.url === '/projections/preseason?season=2027&tab=teams&club=SEA' && sameView(pr.back.projectionsView, pre), pr.url);
check('hitters is the bare tab', writeUrl({ ...base, screen: 'projections', projectionsView: { ...pre, tab: 'hitters', club: null } }) === '/projections/preseason?season=2027');
check('a club only on the standings', writeUrl({ ...base, screen: 'projections', projectionsView: { ...pre, tab: 'pitchers' } }) === '/projections/preseason?season=2027&tab=pitchers');
check('no season: the latest', at('/projections/preseason').projectionsView.season === null && at('/projections/preseason').screen === 'projections');
check('a bad season or tab is ignored', at('/projections/preseason?season=27&tab=bats').projectionsView.season === null && at('/projections/preseason?season=27&tab=bats').projectionsView.tab === null);
check('the date override rides along', writeUrl({ ...base, screen: 'projections', projectionsView: INITIAL_PROJECTIONS }, { asOf: '2026-07-01' }) === '/projections?asOf=2026-07-01');
check('another season is a new page', pageOf('/projections/preseason?season=2026') !== pageOf('/projections/preseason?season=2027'));

console.log(failures ? `\n${failures} FAILED` : '\nAll passed.');
process.exit(failures ? 1 : 0);
