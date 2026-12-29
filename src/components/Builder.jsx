import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { TEAMS } from '../data/teams.js';
import { EVERYONE, lastName, ordinal, outings, parkClub, signed } from '../data/runPrevention.js';
import { SPREAD, STAND, cameraFor, parkView, standing, wallNote } from '../data/parkView.js';
import { GENERIC, createPark, parkFor } from '../replay/field/park.js';
import TeamLogo from './TeamLogo.jsx';

/* ---------------------------------------------------------------------------
   What the two lineup builders share, the Defense Builder (RunPreventionScreen.jsx)
   and the Lineup Builder (RunScoringScreen.jsx): a ballpark seen from behind the plate, with
   a man at every spot and the scoreboard over its wall, the list to pick a man
   from, and the thirty teams.
--------------------------------------------------------------------------- */

const PICKS = 60; // players listed at once; the search finds the rest
const WIDE = 1080; // pixels: the title and the board stand in the sky (as app.css has it)
const NARROW = 760; // and under this the board is a list
const A_TURN = 12; // milliseconds of adding up before the page gets a look in

const plain = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** A board of players as `{ data, failed, load }`; `load` tries again. */
export function useBoard(fetchIt) {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const load = () => {
    setFailed(false);
    fetchIt().then(setData, () => setFailed(true));
  };
  useEffect(load, []);
  return { data, failed, load };
}

/** The page before its players are here. */
export function Waiting({ title, failed, load }) {
  return (
    <section className="park" aria-label={title} aria-busy={!failed}>
      <div className="park__head">
        <h1>{title}</h1>
        {failed && (
          <div className="whatif__failed" role="alert">
            <p>The players could not be loaded.</p>
            <button type="button" className="btn btn--ghost" onClick={load}>Try again</button>
          </div>
        )}
      </div>
      {!failed && (
        <Board what="Runs" stand={['Getting the players', '']}>
          <div className="park__arms">
            {Array.from({ length: 9 }, (_, i) => <span key={i} className="park__plate" style={{ '--from': i + 1, '--length': 1 }} />)}
          </div>
        </Board>
      )}
      <View park={ORDINARY} spots={[]} />
    </section>
  );
}

/** Which spot is being picked, `at`, closing on Escape and handing the focus back. */
export function useSpot() {
  const [at, setAt] = useState(null);
  const opener = useRef(null);
  const open = (where) => {
    opener.current = document.activeElement;
    setAt(at === where ? null : where);
  };
  const close = () => {
    setAt(null);
    opener.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (at === null) return undefined;
    const onKey = (e) => e.key === 'Escape' && close();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [at]);
  return { at, open, close, reset: () => setAt(null) };
}

/* --- the controls ----------------------------------------------------------- */

export function ClubOptions({ data }) {
  return Object.keys(data.teams)
    .sort((a, b) => TEAMS[a].name.localeCompare(TEAMS[b].name))
    .map((abbr) => <option key={abbr} value={abbr}>{TEAMS[abbr].name}</option>);
}

export function ParkSelect({ data, value, onChange }) {
  return (
    <label>
      Park
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">Neutral</option>
        <option value="own">Their own</option>
        <ClubOptions data={data} />
      </select>
    </label>
  );
}

export function Switch({ label, value, options, onChange }) {
  return (
    <div>
      {label}
      <div className="segmented" role="group" aria-label={label}>
        {options.map(([id, text]) => (
          <button key={text} type="button" aria-pressed={value === id} onClick={() => onChange(id)}>{text}</button>
        ))}
      </div>
    </div>
  );
}

export function StartFrom({ data, shown, onPick }) {
  return (
    <label>
      Start from
      <select value={shown.custom ? '' : shown.team} onChange={(e) => e.target.value && onPick(e.target.value)}>
        <option value="" disabled={!shown.custom}>My own team</option>
        <option value={EVERYONE}>Best of everyone</option>
        <ClubOptions data={data} />
      </select>
    </label>
  );
}

/* --- the answer -------------------------------------------------------------- */

/**
 * How the total stands, as [place, gap]. `beats(a, b)`: total a is clearly better
 * than b. `there`: the park changes what an average team would do. `empty` is
 * what to say of a lineup with nobody in it.
 */
export function standingOf({ result, shown, teams, there, beats, empty }) {
  if (empty) return ['An average team', empty];
  const gap = result.total - result.average;
  const better = teams.filter((t) => t.team !== (shown.custom ? null : shown.team) && beats(t.total, result.total)).length;
  const place = !shown.custom && shown.team !== EVERYONE
    ? `${ordinal(better + 1)} of 30 teams`
    : better === 0 ? 'Better than any team'
      : better === 30 ? 'Every team is better' : `${better} team${better === 1 ? ' is' : 's are'} better`;
  return [place, `${Math.abs(gap).toFixed(2)} ${gap > 0 ? 'more' : 'fewer'} than an average team${there ? ' there' : ''}`];
}

/** The scoreboard: nine of something, then the total. `what` it counts, and how that stands on a phone. */
export function Board({ what, total, stand, children }) {
  return (
    <div className="park__board">
      <div className="park__nine">{children}</div>
      <div className="park__total" aria-live="polite">
        <p><b>{stand[0]}</b> {stand[1]}</p>
        <span>{what}</span>
        <output>{total?.toFixed(2) ?? '0.00'}</output>
      </div>
    </div>
  );
}

/* --- the thirty teams --------------------------------------------------------- */

/* Who pitches, in order, each across the innings he goes. */
function Arms({ arms, byId }) {
  return (
    <span className="thirty__arms">
      {outings(arms).map(({ id, from, length }) => {
        const name = byId.get(id)?.name;
        return (
          <span key={from} title={name} data-long={length > 1 || undefined} style={{ gridColumn: `${from + 1} / span ${length}` }}>
            <small>{length > 1 ? `${from + 1}\u2013${from + length}` : from + 1}</small> {name ? lastName(name) : 'Average'}
          </span>
        );
      })}
    </span>
  );
}

/**
 * The thirty, best first: `rows` are `{ team, total }` with `lead`, its best man,
 * or `arms`, who pitches each inning, which `byId` has the names of.
 */
export function TeamList({ title, rows, byId, lit, onPick, switches, foot }) {
  const [all, setAll] = useState(false); // a phone starts with ten
  return (
    <section className="thirty" data-arms={Boolean(byId) || undefined}>
      <div className="thirty__head">
        <h2>{title}</h2>
        <div className="rp__switches">{switches}</div>
      </div>
      {byId && (
        <div className="thirty__cols" aria-hidden="true">
          <span className="thirty__arms">{Array.from({ length: 9 }, (_, i) => <span key={i}>{i + 1}</span>)}</span>
          <span>Runs</span>
        </div>
      )}
      <ol data-all={all || undefined}>
        {rows.map((t, i) => (
          <li key={t.team}>
            <button type="button" aria-pressed={t.team === lit} onClick={() => onPick(t.team)}>
              <span>{i + 1}</span>
              <TeamLogo abbr={t.team} size={24} surface={t.team === lit ? 'dark' : undefined} />
              <span><b>{TEAMS[t.team].name}</b> {t.lead && <small>{lastName(t.lead)}</small>}</span>
              {byId && <Arms arms={t.arms} byId={byId} />}
              <strong>{t.total.toFixed(2)}</strong>
            </button>
          </li>
        ))}
      </ol>
      <button type="button" className="board__more" aria-expanded={all} onClick={() => setAll(!all)}>
        {all ? 'See the best 10' : 'See all 30'}
      </button>
      <p className="thirty__foot">{foot}</p>
    </section>
  );
}

/* --- picking somebody ------------------------------------------------------- */

/* What each of `players` would make the total, by id. The batting order is worked
   out afresh for every man, too slow for all of them at once, so they come in from
   the top of the list. `totalWith` changes when the lineup does. */
function useTotals(players, totalWith) {
  const known = useMemo(() => new Map(), [totalWith]);
  const [, show] = useState(0);
  const ids = players.map((p) => p.id).join();
  useEffect(() => {
    const todo = players.filter((p) => !known.has(p.id));
    let timer;
    const work = () => {
      const until = performance.now() + A_TURN;
      while (todo.length && performance.now() < until) {
        const { id } = todo.shift();
        known.set(id, totalWith(id));
      }
      show((n) => n + 1);
      if (todo.length) timer = setTimeout(work, 0);
    };
    if (todo.length) work();
    return () => clearTimeout(timer);
  }, [known, ids]);
  return known;
}

/* Beside the spot it is for, or under it when that is on the board. */
function usePlace(box) {
  const [place, setPlace] = useState(null);
  useLayoutEffect(() => {
    const put = () => {
      const page = box.current.closest('.park');
      const board = page.querySelector('.park__board');
      const onField = page.querySelector('.park__man[aria-pressed="true"]:not([data-at="P"])');
      const spot = (onField ?? board.querySelector('[data-at][aria-pressed="true"]'))?.getBoundingClientRect();
      if (!spot) return;
      const around = page.getBoundingClientRect();
      const { offsetWidth: wide, offsetHeight: tall } = box.current;
      const keep = (value, room) => Math.min(Math.max(value, 24), room - 24);
      const [left, right, top] = [spot.left - around.left, spot.right - around.left, spot.top - around.top];
      const beside = right + 20 + wide > around.width - 24 ? left - 20 - wide : right + 20;
      setPlace({
        left: keep(onField ? beside : left, around.width - wide),
        top: keep(onField ? top - tall / 3 : board.getBoundingClientRect().bottom - around.top + 12, around.height - tall),
      });
    };
    put();
    // The field is redrawn first, and he moves with it.
    let next;
    const later = () => {
      clearTimeout(next);
      next = setTimeout(put, 60);
    };
    window.addEventListener('resize', later);
    return () => {
      clearTimeout(next);
      window.removeEventListener('resize', later);
    };
  }, []);
  return place;
}

/**
 * The list for one spot. `rows` are `{ player, text, on, no }`, best first: `on`
 * for the man in it now, `no` for why one cannot be picked. `unit` says what
 * `text` is; `totalWith(id)` what the `total` would become, and `beats` (as
 * standingOf) which of two is better.
 */
export function Picker({ data, title, label, note, unit, rows, filled, total, totalWith, beats, onPick, onClose }) {
  const [query, setQuery] = useState('');
  const search = useRef(null);
  const box = useRef(null);
  const place = usePlace(box);
  useEffect(() => {
    // Not on a phone, where the keyboard would cover the list.
    if (window.matchMedia(`(min-width: ${WIDE}px) and (hover: hover)`).matches) search.current?.focus({ preventScroll: true });
  }, []);
  const wanted = plain(query.trim());
  const found = rows.filter(({ player: { name, team } }) => plain(`${name} ${team ?? ''} ${TEAMS[team]?.name ?? ''}`).includes(wanted)).slice(0, PICKS);
  const totals = useTotals(found.filter((r) => !r.on && !r.no).map((r) => r.player), totalWith);

  return (
    <section className="rp__picker" aria-label={label} ref={box} style={place ?? undefined}>
      <div className="rp__pickhead">
        <h2>{title}</h2>
        {filled && <button type="button" className="board__more" onClick={() => onPick(null)}>Take him out</button>}
        <button type="button" className="board__more" onClick={onClose}>Close</button>
      </div>
      <p>{note}</p>
      <input ref={search} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search a player or team" aria-label="Search a player or team" autoComplete="off" />
      <div className="rp__cols" aria-hidden="true"><span>{unit}</span><span>Your total</span></div>
      <div className="rp__pick">
        {found.map(({ player, on, no, text }) => {
          const would = on ? total : totals.get(player.id);
          return (
            <button key={player.id} type="button" aria-pressed={on} disabled={Boolean(no)} onClick={() => (on ? onClose() : onPick(player.id))}>
              {player.team ? <TeamLogo abbr={player.team} size={22} surface={on ? 'dark' : undefined} /> : <span />}
              <span>{player.name} <small>{no || clubText(player, data.clubsKnown)}</small></span>
              <span>{text}</span>
              <b data-better={(!on && !no && would != null && beats(would, total)) || undefined}>{no || would == null ? '' : would.toFixed(2)}</b>
            </button>
          );
        })}
        {!found.length && <p className="rp__none">Nobody matches.</p>}
      </div>
    </section>
  );
}

function clubText({ team, minors }, known) {
  if (!team) return known ? 'Free agent' : '';
  return minors ? 'Minors' : '';
}

/* --- the ballpark ----------------------------------------------------------- */

const ORDINARY = createPark(GENERIC);

/**
 * The whole top of the page. `tools` go under the title; `board` is a Board;
 * `park` is the setting (parkClub); a neutral one still draws `team`'s own field,
 * and says its effect is left out. `spots` are `{ pos,
 * label, player, value, said, pressed, onClick }`, `pos` being one of STAND's.
 * `mixed` when they are not one club's, so each shows his own. `parts` of
 * the answer are [name, runs], and `under` says what is under each man.
 */
export function Ballpark({ title, tools, board, data, park: setting, team, spots, mixed, stand, parts, under, children, top }) {
  const club = parkClub(data, setting ?? 'own', team);
  const venue = club && data.teams[club].venue;
  const park = useMemo(() => (club ? parkFor(venue, club) : ORDINARY), [club, venue]);
  const known = park.key !== GENERIC.key;
  return (
    <section className="park" aria-label={title} ref={top}>
      <div className="park__head">
        <h1>{title}</h1>
        <div className="park__tools">{tools}</div>
      </div>
      {board}
      <View park={park} spots={spots} mixed={mixed} />
      <div className="park__foot">
        <div className="park__made">
          <p><b>{stand[0]}</b>{stand[1]}</p>
          <dl>{parts.map(([name, runs]) => <div key={name}><dt>{name}</dt><dd>{signed(runs)}</dd></div>)}</dl>
        </div>
        <p className="park__where">
          <b>{!club ? 'A neutral park' : venue ?? park.name}</b>
          <span>{!club ? 'Drawn as an ordinary field.' : known ? wallNote(park) : 'We have no measurements for it, so this is an ordinary field.'}</span>
          {club && !setting && <span>Its effect on runs is left out.</span>}
          <span>{under}</span>
        </p>
      </div>
      {children}
    </section>
  );
}

/* Where the plate, the wall and the poles land, by the room there is. */
function lens(width, height) {
  if (width >= WIDE) return { width, pole: Math.min(width * 0.4, height * 0.72), wall: height * 0.42, plate: height - 96, back: 215 };
  if (width >= NARROW) return { width, pole: width * 0.42, wall: height * 0.24, plate: height - 72, back: 330 };
  return { width, pole: width * 0.42, wall: height * 0.19, plate: height - 60, back: 600 };
}

/* A leg's left edge, moved off the distance posted in center field. */
const clear = (x, middle) => (x > middle - 40 && x < middle + 28 ? middle + 28 : x);

function View({ park, spots, mixed }) {
  const box = useRef(null);
  const [{ width, height, legs }, setSize] = useState({ width: 0, height: 0, legs: [] });
  useLayoutEffect(() => {
    const el = box.current;
    const measure = () => {
      const board = el.parentElement.querySelector('.park__board');
      setSize({
        width: el.clientWidth, height: el.clientHeight,
        // What the board stands on: from behind it, or from right under it.
        legs: board ? [0.22, 0.76].map((x) => ({ x: clear(board.offsetLeft + board.offsetWidth * x, el.clientWidth / 2), y: Math.max(0, board.offsetTop - el.offsetTop + 20) })) : [],
      });
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const { see, drawn } = useMemo(() => {
    if (!width) return {};
    const eye = cameraFor(lens(width, height));
    return { see: eye, drawn: parkView(park, eye, { width, height }) };
  }, [park, width, height]);
  return (
    <div className="park__view" ref={box}>
      {drawn && (
        <svg width={width} height={height} aria-hidden="true">
          {legs.map(({ x, y }) => <rect key={x} className="park__leg" x={x} y={y} width={width >= NARROW ? 14 : 8} height={see(0, 0, -190).y - y} />)}
          <path className="park__wall" d={drawn.wall} />
          <path className="park__foul" d={drawn.foul} />
          <path className="park__grass" d={drawn.fair} />
          <path className="park__dirt" d={drawn.track} />
          <path className="park__dirt" d={drawn.dirt} />
          <path className="park__grass" d={drawn.infield} />
          <path className="park__chalk" d={drawn.chalk} />
          <path className="park__bases" d={drawn.bases} />
          {drawn.posts.map(({ feet, on, x, y }, i) => <text key={i} className="park__feet" data-on={on || undefined} x={x} y={y} textAnchor="middle">{feet}</text>)}
        </svg>
      )}
      {drawn && spots.map(({ pos, label, player, value, said, pressed, onClick }) => {
        const [x, z] = standing(park, (width >= WIDE ? STAND : SPREAD)[pos]);
        const where = see(x, 0, z);
        return (
          <button
            key={pos} type="button" className="park__man" data-at={pos} aria-pressed={pressed} onClick={onClick} style={{ left: where.x, top: where.y }}
            aria-label={`${label}: ${player ? `${player.name}, ${said}` : 'nobody yet'}`}
          >
            <i>{mixed && player?.team ? <TeamLogo abbr={player.team} size={20} surface="dark" /> : pos}</i>
            <b>{player ? lastName(player.name) : 'Add'}</b>
            <small>{value}</small>
          </button>
        );
      })}
    </div>
  );
}
