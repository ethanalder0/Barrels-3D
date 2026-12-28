import { useCallback, useMemo, useRef } from 'react';
import { useAppState } from '../state/AppState.jsx';
import { loadRunPrevention } from '../data/liveClient.js';
import {
  EVERYONE, INITIAL_RUNS, INNINGS, POSITIONS, blankLineup, fieldersFor, lastName, lineupOf, ordinal, outings, parkFactor,
  pitchersFor, ranking, score, signed, starterInnings, takes, withPitcher, withoutPitcher,
} from '../data/runPrevention.js';
import {
  Ballpark, Board, ParkSelect, Picker, StartFrom, Switch, TeamList, Waiting, standingOf, useBoard, useSpot,
} from '../components/Builder.jsx';

/* ---------------------------------------------------------------------------
   How few runs would they allow? Put a glove at every position and an arm in
   every inning, and it says. Below, the thirty teams at their best.

   The arithmetic is data/runPrevention.js. This keeps only what is open: `at`
   is the spot being picked, a position or an inning's number, or null.
--------------------------------------------------------------------------- */

const QUESTION = 'How few runs would they allow?';

const beats = (a, b) => a < b - 0.004;
const isInning = (at) => typeof at === 'number';
const inningsText = (n) => `${n} inning${n === 1 ? '' : 's'}`;

export default function RunPreventionScreen() {
  const { state, actions } = useAppState();
  const { data, failed, load } = useBoard(loadRunPrevention);

  if (!data) return <Waiting title={QUESTION} failed={failed} load={load} />;
  return <Builder data={data} view={state.runs ?? INITIAL_RUNS} setView={actions.setRuns} onHow={() => actions.navigate('whatifrunsabout')} />;
}

function Builder({ data, view, setView, onHow }) {
  const { at, open, close, reset } = useSpot();
  const top = useRef(null);
  const { innings, gloves, park } = view;
  const teams = useMemo(() => ranking(data, { innings, gloves, park }), [data, innings, gloves, park]);
  const shown = useMemo(() => {
    // An address can name a club that is not one.
    const real = view.team === EVERYONE || data.teams[view.team];
    return lineupOf(data, real ? view : { ...view, team: null }, teams[0].team);
  }, [data, view, teams]);
  const factor = parkFactor(data, view.park, shown.team);
  const result = useMemo(() => score(data, shown.field, shown.arms, factor), [data, shown, factor]);

  // A setting can change who is best, but not who is on the field.
  const set = (patch) => setView({ team: shown.team, ...patch });
  const loadTeam = (team) => {
    reset();
    setView({ team, field: null, arms: null });
  };
  // The lineup with `id` in the open spot; null leaves it to an average man.
  const putting = useCallback((id) => {
    if (isInning(at)) {
      const arms = id ? withPitcher(shown.arms, at, id, innings) : withoutPitcher(shown.arms, at);
      return { field: shown.field, arms };
    }
    const { [at]: _, ...rest } = shown.field;
    return { field: id ? { ...rest, [at]: id } : rest, arms: shown.arms };
  }, [at, shown, innings]);
  const totalWith = useCallback((id) => {
    const { field, arms } = putting(id);
    return score(data, field, arms, factor).total;
  }, [data, putting, factor]);
  const choose = (id) => {
    const next = putting(id);
    set({ ...next, innings: starterInnings(next.arms) || innings });
    close();
  };

  const stand = standingOf({
    result, shown, teams, beats, there: factor !== 1,
    empty: !Object.keys(shown.field).length && !shown.arms.some(Boolean) && 'Fill a spot and watch it move',
  });

  return (
    <>
      <Ballpark
        title={QUESTION} top={top} data={data} park={view.park} team={shown.team} stand={stand}
        spots={spotsOf(data, shown, at, open)} mixed={shown.custom || shown.team === EVERYONE}
        parts={[['Starter', result.starter], ['Bullpen', result.bullpen], ['Defense', result.defense]]}
        under="Under each fielder: the runs he saves in a season."
        tools={(
          <>
            <StartFrom data={data} shown={shown} onPick={loadTeam} />
            <ParkSelect data={data} value={view.park} onChange={(to) => set({ park: to })} />
            <button type="button" className="board__more" onClick={() => { reset(); setView(blankLineup()); }}>Clear</button>
          </>
        )}
        board={(
          <Board what="Runs" total={result.total} stand={stand}>
            <Innings data={data} arms={shown.arms} result={result} at={at} onOpen={open} innings={innings} onInnings={(n) => set({ innings: n })} />
          </Board>
        )}
      >
        {at !== null && (
          <Men key={at} data={data} at={at} shown={shown} innings={innings} total={result.total} totalWith={totalWith} onPick={choose} onClose={close} />
        )}
      </Ballpark>

      <Teams
        data={data} view={view} teams={teams} lit={shown.custom ? null : shown.team} setView={set} onHow={onHow}
        onPick={(team) => {
          loadTeam(team);
          top.current?.scrollIntoView({ block: 'start' });
        }}
      />
    </>
  );
}

/* --- picking somebody ------------------------------------------------------- */

/* Everyone for one position or one inning. */
function Men({ data, at, shown, innings, onPick, ...rest }) {
  const pitching = isInning(at);
  const rows = useMemo(() => (pitching
    ? pitchersFor(data, shown.arms, at, innings).map((r) => ({ ...r, no: r.left && 'Already out', text: r.value.toFixed(2) }))
    : fieldersFor(data, shown.field, at)
      .map((r) => ({ ...r, no: r.elsewhere && `At ${POSITIONS[r.elsewhere].toLowerCase()}`, text: signed(r.value, 0) }))),
  [data, at, pitching, shown, innings]);
  const [from, to] = pitching ? takes(shown.arms, at, null, innings) : [];
  return (
    <Picker
      {...rest} data={data} rows={rows} onPick={onPick} filled={pitching ? shown.arms[at] : shown.field[at]} beats={beats}
      title={pitching ? `${ordinal(at + 1)} inning` : POSITIONS[at]}
      label={pitching ? `Pitcher for the ${ordinal(at + 1)} inning` : POSITIONS[at]}
      unit={pitching ? 'Runs per nine' : 'Runs saved'}
      note={pitching
        ? `${to > from ? `He pitches the ${ordinal(from + 1)} through the ${ordinal(to + 1)}` : 'He pitches this inning'}. Runs per nine include tiring.`
        : 'Runs saved in a full season, against an average fielder there.'}
    />
  );
}

/* --- the field -------------------------------------------------------------- */

function spotsOf(data, shown, at, onOpen) {
  const inning = isInning(at) ? at : 0;
  const pitcher = data.byId.pitcher.get(shown.arms[inning]);
  const spots = Object.keys(POSITIONS).map((pos) => {
    const man = data.byId.fielder.get(shown.field[pos]);
    const runs = man && signed(man.at[pos] ?? 0, 0);
    return {
      pos, label: POSITIONS[pos], player: man, pressed: at === pos,
      value: runs ?? 'Average', said: `${runs} runs a season`, onClick: () => onOpen(pos),
    };
  });
  return [...spots, {
    pos: 'P', label: 'Pitcher', player: pitcher, pressed: isInning(at),
    value: `${ordinal(inning + 1)} inning`, said: `${ordinal(inning + 1)} inning`, onClick: () => onOpen(inning),
  }];
}

/* --- the innings ------------------------------------------------------------ */

const span = ({ from, length }) => (length > 1 ? `Innings ${from + 1} to ${from + length}` : `Inning ${from + 1}`);

/* The slider's track runs under the nine innings, so its handle sits where the
   starter comes out. */
function Innings({ data, arms, result, at, onOpen, innings, onInnings }) {
  const who = (i) => data.byId.pitcher.get(arms[i]);
  return (
    <>
      <div className="park__arms">
        {outings(arms).map((o) => {
          const man = who(o.from);
          return (
            <button
              key={o.from} type="button" className="park__plate" aria-pressed={at >= o.from && at < o.from + o.length && isInning(at)}
              style={{ '--from': o.from + 1, '--length': o.length }} onClick={() => onOpen(o.from)} title={man?.name}
              aria-label={`${span(o)}, ${man?.name ?? 'average pitcher'}. Change pitcher`}
            >
              <small>{o.length > 1 ? `${o.from + 1} to ${o.from + o.length}` : o.from + 1}</small>
              <b>{man ? lastName(man.name) : 'Average'}</b>
            </button>
          );
        })}
      </div>
      <div className="park__innings">
        {result.each.map((runs, i) => (
          <button
            key={i} type="button" data-at={i} aria-pressed={at === i} onClick={() => onOpen(i)}
            aria-label={`Inning ${i + 1}, ${who(i)?.name ?? 'average pitcher'}, ${runs.toFixed(2)} runs. Change pitcher`}
          >
            <small>{i + 1}</small>
            <b>{runs.toFixed(2)}</b>
          </button>
        ))}
      </div>
      <label className="park__goes" style={{ '--n': innings }}>
        <input
          type="range" min="1" max={INNINGS} step="1" value={innings} aria-label="Starter goes"
          aria-valuetext={inningsText(innings)} onChange={(e) => onInnings(Number(e.target.value))}
        />
        <span aria-hidden="true">{innings === INNINGS ? 'Goes all nine' : `Comes out after ${innings}`}</span>
      </label>
    </>
  );
}

/* --- the thirty teams -------------------------------------------------------- */

function Teams({ data, view, teams, lit, setView, onPick, onHow }) {
  return (
    <TeamList
      title="All 30 teams, fewest runs first" lit={lit} onPick={onPick} rows={teams} byId={data.byId.pitcher}
      switches={(
        <>
          <Switch label="Gloves" value={view.gloves} options={[['best', 'Best'], ['regulars', 'Regulars']]} onChange={(gloves) => setView({ gloves })} />
          <Switch label="Park" value={view.park} options={[[null, 'Neutral'], ['own', 'Their own']]} onChange={(park) => setView({ park })} />
        </>
      )}
      foot={(
        <>
          Each team’s best nine innings, with its ace going {inningsText(view.innings)}, against an average lineup in {data.season}{view.park ? '' : ', in a neutral park'}.{' '}
          <button type="button" className="board__more" onClick={onHow}>How this works</button>
        </>
      )}
    />
  );
}
