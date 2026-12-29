import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAppState } from '../state/AppState.jsx';
import { loadRunScoring } from '../data/liveClient.js';
import { EVERYONE, lastName, ordinal, parkFactor, signed } from '../data/runPrevention.js';
import {
  INITIAL_SCORING, POSITIONS, SPOTS, hittersFor, moved, nineOf, rankingNine, scoreNine, totalNine,
} from '../data/runScoring.js';
import {
  Ballpark, Board, ParkSelect, Picker, StartFrom, Switch, TeamList, Waiting, standingOf, useBoard, useSpot,
} from '../components/Builder.jsx';
import TeamLogo from '../components/TeamLogo.jsx';

/* ---------------------------------------------------------------------------
   How many runs would they score? A hitter at every position and one to bat for
   the pitcher, in any order. Below, the thirty teams at their best.

   The Defense Builder, from the other side of the ball: the two share their pieces
   (components/Builder.jsx). The arithmetic is data/runScoring.js.
--------------------------------------------------------------------------- */

const QUESTION = 'How many runs would they score?';

const beats = (a, b) => a > b + 0.004;

export default function RunScoringScreen() {
  const { state, actions } = useAppState();
  const { data, failed, load } = useBoard(loadRunScoring);
  if (!data) return <Waiting title={QUESTION} failed={failed} load={load} />;
  return <Builder data={data} view={state.scoring ?? INITIAL_SCORING} setView={actions.setScoring} onHow={() => actions.navigate('whatifscoringabout')} />;
}

function Builder({ data, view, setView, onHow }) {
  const { at, open, close, reset } = useSpot();
  const top = useRef(null);
  const { nine, park } = view;
  const teams = useMemo(() => rankingNine(data, { nine, park }), [data, nine, park]);
  // An address can name a club that is not one.
  const shown = useMemo(() => nineOf(data, data.teams[view.team] || view.team === EVERYONE ? view : { ...view, team: null }, teams[0].team), [data, view, teams]);
  const factor = parkFactor(data, park, shown.team);
  const result = useMemo(() => scoreNine(data, shown.field, shown.order, factor), [data, shown, factor]);

  // A setting can change who is best, but not who is on the field.
  const set = (patch) => setView({ team: shown.team, ...patch });
  const loadTeam = (team) => {
    reset();
    setView({ team, field: null, order: null });
  };
  const putting = useCallback((id) => {
    const { [at]: _, ...rest } = shown.field;
    return id ? { ...rest, [at]: id } : rest;
  }, [at, shown]);
  const { order } = view;
  const totalWith = useCallback((id) => totalNine(data, putting(id), order, factor), [data, putting, order, factor]);
  const choose = (id) => {
    set({ field: putting(id) });
    close();
  };
  // Nobody's order until he moves somebody, when it becomes his.
  const reorder = (to) => set({ field: shown.field, order: to });

  const mixed = shown.custom || shown.team === EVERYONE;
  const stand = standingOf({
    result, shown, teams, beats, there: factor !== 1, empty: !Object.keys(shown.field).length && 'Fill a spot and watch it move',
  });

  return (
    <>
      <Ballpark
        title={QUESTION} top={top} data={data} park={park} team={shown.team} mixed={mixed} stand={stand}
        spots={result.each.filter(({ pos }) => pos !== 'DH').map(({ pos, id, added }) => ({
          pos, label: POSITIONS[pos], player: data.byId.get(id), pressed: at === pos,
          value: id ? signed(added) : 'Average', said: `${signed(added)} runs`, onClick: () => open(pos),
        }))}
        parts={[['Hitting', result.bats], ['Baserunning', result.legs], ['Batting order', result.order]]}
        under="Under each hitter: the runs he adds a game."
        tools={(
          <>
            <StartFrom data={data} shown={shown} onPick={loadTeam} />
            <ParkSelect data={data} value={park} onChange={(to) => set({ park: to })} />
            <button type="button" className="board__more" onClick={() => { reset(); setView({ team: null, field: {}, order: null }); }}>Clear</button>
          </>
        )}
        board={(
          <Board what="Runs" total={result.total} stand={stand}>
            <Order data={data} shown={shown} result={result} at={at} mixed={mixed} onOpen={open} onOrder={reorder} onBest={() => set({ order: null })} />
          </Board>
        )}
      >
        {at !== null && (
          <Bats key={at} data={data} at={at} field={shown.field} total={result.total} totalWith={totalWith} onPick={choose} onClose={close} />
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

/* Everyone who can play there. */
function Bats({ data, at, field, ...rest }) {
  const rows = useMemo(() => hittersFor(data, field, at).map((r) => ({
    ...r, no: r.elsewhere && `At ${POSITIONS[r.elsewhere].toLowerCase()}`, text: r.player.wrcPlus,
  })), [data, field, at]);
  return (
    <Picker
      {...rest} data={data} rows={rows} filled={field[at]} beats={beats} title={POSITIONS[at]} label={POSITIONS[at]} unit="wRC+"
      note={`Projected wRC+ for ${data.season}, where 100 is an average hitter.`}
    />
  );
}

/* --- the batting order -------------------------------------------------------- */

const FAR_ENOUGH = 6; // pixels before a press is a drag

/* A spot is dragged, by its handle on a touch screen, or moved with the arrow
   keys on the handle. A press that goes nowhere opens the list for it. */
function Order({ data, shown, result, at, mixed, onOpen, onOrder, onBest }) {
  const list = useRef(null);
  const drag = useRef(null); // { pos, x, y, on }
  const latest = useRef(null);
  latest.current = { order: shown.order, onOrder };
  const [held, setHeld] = useState(null);
  const [keep, setKeep] = useState(null); // whose handle keeps the focus once he has moved

  useEffect(() => {
    if (keep) list.current?.querySelector(`[data-grip="${keep}"]`)?.focus({ preventScroll: true });
    setKeep(null);
  }, [keep, shown.order]);

  useEffect(() => {
    const move = (e) => {
      const d = drag.current;
      if (!d) return;
      if (!d.on && Math.hypot(e.clientX - d.x, e.clientY - d.y) < FAR_ENOUGH) return;
      d.on = true;
      setHeld(d.pos);
      const { order, onOrder: put } = latest.current;
      const over = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-spot]')?.dataset.spot;
      if (over && over !== d.pos) put(moved(order, order.indexOf(d.pos), order.indexOf(over)));
    };
    const drop = () => {
      const was = drag.current;
      drag.current = null;
      setHeld(null);
      // The click that ends a drag opens nothing.
      if (was?.on) {
        const stop = (e) => { e.stopPropagation(); e.preventDefault(); };
        window.addEventListener('click', stop, { capture: true, once: true });
        setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 0);
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', drop);
    window.addEventListener('pointercancel', drop);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', drop);
      window.removeEventListener('pointercancel', drop);
    };
  }, []);

  const press = (e, pos) => {
    if (e.button || (e.pointerType === 'touch' && !e.target.closest('[data-grip]'))) return;
    drag.current = { pos, x: e.clientX, y: e.clientY, on: false };
  };
  const step = (e, i) => {
    const by = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (!by) return;
    e.preventDefault();
    if (i + by < 0 || i + by > 8) return;
    setKeep(shown.order[i]);
    onOrder(moved(shown.order, i, i + by));
  };

  const some = shown.order.some((pos) => shown.field[pos]);
  return (
    <>
      <ol className="park__bats" ref={list} data-held={held ? '' : undefined}>
        {result.each.map(({ pos, id, added }, i) => {
          const man = data.byId.get(id);
          return (
            <li key={pos} data-spot={pos} data-held={held === pos || undefined} onPointerDown={(e) => press(e, pos)}>
              <button
                type="button" className="park__bat" data-at={pos} aria-pressed={at === pos} onClick={() => onOpen(pos)} title={man?.name}
                aria-label={`Batting ${ordinal(i + 1)}, ${man?.name ?? 'average hitter'}, ${POSITIONS[pos].toLowerCase()}, ${signed(added)} runs. Change hitter`}
              >
                <span className="park__plate">
                  <b>{man ? lastName(man.name) : 'Average'}</b>
                  <small>{mixed && man?.team && <TeamLogo abbr={man.team} size={14} surface={at === pos || held === pos ? 'light' : 'dark'} />}{pos}</small>
                </span>
                <small>{i + 1}</small>
                <strong>{signed(added)}</strong>
              </button>
              <button
                type="button" className="park__grip" data-grip={pos} onKeyDown={(e) => step(e, i)}
                aria-label={`Move ${man?.name ?? 'the average hitter'}, batting ${ordinal(i + 1)}. Use the arrow keys`}
              >
                <svg width="16" height="10" viewBox="0 0 16 10" aria-hidden="true"><path d="M0 1.5h16M0 5h16M0 8.5h16" stroke="currentColor" strokeWidth="1.4" /></svg>
              </button>
            </li>
          );
        })}
      </ol>
      <p className="park__tip">
        {!shown.sorted ? <button type="button" className="board__more" onClick={onBest}>Use their best order</button>
          : some ? `Their best order, ${result.swing.toFixed(2)} runs better than their worst. Drag to change it.` : 'Drag to change the order.'}
      </p>
    </>
  );
}

/* --- the thirty teams --------------------------------------------------------- */

function Teams({ data, view, teams, lit, setView, onPick, onHow }) {
  return (
    <TeamList
      title="All 30 teams, most runs first" lit={lit} onPick={onPick}
      rows={teams.map((t) => ({ team: t.team, lead: data.byId.get(t.top[0])?.name, total: t.total }))}
      switches={(
        <>
          <Switch label="Lineup" value={view.nine} options={[['best', 'Best bats'], ['regulars', 'Regulars']]} onChange={(nine) => setView({ nine })} />
          <Switch label="Park" value={view.park} options={[[null, 'Neutral'], ['own', 'Their own']]} onChange={(park) => setView({ park })} />
        </>
      )}
      foot={(
        <>
          Each team’s nine hitters in their best order, beside the best of them, against average pitching in {data.season}{view.park ? '' : ', in a neutral park'}.{' '}
          <button type="button" className="board__more" onClick={onHow}>How this works</button>
        </>
      )}
    />
  );
}
