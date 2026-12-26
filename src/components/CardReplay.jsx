import { useEffect, useRef, useState } from 'react';
import { useAppState } from '../state/AppState.jsx';
import { fetchSnapshot } from '../data/liveClient.js';
import { createEngine } from '../replay/engine.js';
import { parkFor } from '../replay/field/park.js';
import { contactVariantFor, playContact } from '../audio/crack.js';
import { forReplay, isNightGame } from './ReplayViewport.jsx';
import { NAMES, playDetail, where } from '../data/seasonPlays.js';
import { IconClose, IconReplay } from './Icons.jsx';

/* ---------------------------------------------------------------------------
   One play's replay, on the card itself: a hit, or a pitcher's strikeout.

   Picking one on the season's chart turns the card on its side, like a phone
   going landscape, and the play runs on this face inside the card's border
   rather than leaving for the game. One button runs it again; the other turns
   the card back upright to the stats (CardSlot in PlayerCard.jsx). The home
   page shows the same face with no card behind it (HomeRunReplay.jsx). The
   words at the top left name the play, and open its game on the live page.

   The face runs an engine of its own. The live screen's replay is wired to the
   page through a single mount (replay/index.js and the contract in
   ReplayViewport.jsx), and the card opens OVER that screen, so sharing it would
   take the game's replay away from behind the card. This one is created when
   the face comes up and disposed of with it.

   The play itself comes from the game's snapshot, the same one the live screen
   loads for a finished game: the at-bat with every pitch and the batted ball,
   and the players map that puts numbers on both backs.
--------------------------------------------------------------------------- */

/**
 * @param hit      a hit from the spray chart, or a strikeout from the zone chart:
 *                 { game, ab, result, date, opp, … }.
 *                 One with a `batter` is titled with the name; one with no
 *                 `opp` gets it from the game once that has loaded.
 * @param showing  the card is on its side and has stopped turning: the cue to start
 *                 the engine and play. Not before: building the scene holds
 *                 the page for the best part of a second, which would freeze
 *                 the card mid-turn. Behind the loading note, it goes unseen.
 * @param onClose  turn the card back to the stats, or put the replay away
 */
export default function CardReplay({ hit, showing, onClose }) {
  const { state, actions } = useAppState();
  const settings = state.settings;
  const mountRef = useRef(null);
  const engineRef = useRef(null);
  const [play, setPlay] = useState({ status: 'loading' });

  // The play: the game's snapshot, and this at-bat out of it.
  useEffect(() => {
    const controller = new AbortController();
    setPlay({ status: 'loading' });
    fetchSnapshot(hit.game, { signal: controller.signal })
      .then((snap) => {
        const atBat = snap.atBats?.find((ab) => ab.id === `ab-${hit.ab}`);
        if (!atBat) throw new Error('the game’s feed doesn’t have this play');
        setPlay({ status: 'ready', atBat: forReplay(atBat, snap.game, snap.players), game: snap.game });
      })
      .catch((err) => {
        if (err.name !== 'AbortError') setPlay({ status: 'error', error: err.message });
      });
    return () => controller.abort();
  }, [hit.game, hit.ab]);

  /* The engine, from the first time the face is up for as long as it is
     mounted. Settings are read once: nothing on the card changes them while a
     replay is up. */
  const [started, setStarted] = useState(false);
  if (showing && !started) setStarted(true);
  const [attached, setAttached] = useState(false);
  const soundRef = useRef(settings.sound !== false);
  soundRef.current = settings.sound !== false;
  const initial = useRef(settings);
  useEffect(() => {
    if (!started) return undefined;
    const look = initial.current;
    const engine = createEngine();
    engine.attach(mountRef.current);
    engine.setFollowLive(false);
    engine.setQuality(look.replayQuality);
    engine.setCamera(look.replayCamera ?? 'catcher');
    engine.setZoom(look.replayZoom ?? 1);
    engine.setTrail(look.showBallTrail !== false);
    engine.setStrikeZone(look.showStrikeZone !== false);

    // The bat crack, scheduled ahead of contact as replay/index.js does it.
    let cancel = null;
    const stopContact = engine.onContact((cue) => {
      cancel?.();
      cancel = null;
      if (!cue || !soundRef.current) return;
      cancel = playContact(contactVariantFor({ exitVelo: cue.exitVelo, isFoul: cue.isFoul }), { delay: cue.delay });
    });

    engineRef.current = engine;
    setAttached(true);
    return () => {
      stopContact?.();
      cancel?.();
      engine.detach();
      // Opening one replay after another must not pile up WebGL contexts, of
      // which a browser allows only a handful.
      engine.renderer.forceContextLoss?.();
      engineRef.current = null;
    };
  }, [started]);

  /* Play it once the card is on its side. The park goes first: it decides
     where the wall is, and load() solves the batted ball against it. */
  const ready = play.status === 'ready';
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !ready || !showing) return;
    // `started` is in the deps for the commit that creates the engine: this
    // effect runs after that one, in the same commit.
    const { atBat, game } = play;
    const nights = initial.current.nightGames;
    engine.setPark(parkFor(game?.venue, game?.home?.abbr));
    engine.setNight(nights === 'night' || (nights === 'auto' && isNightGame(game)));
    engine.load({ ...atBat, eventId: `card:${hit.game}:${hit.ab}` });
  }, [started, ready, showing, play, hit.game, hit.ab]);

  const replay = () => engineRef.current?.play();
  const atBat = play.atBat;
  const away = atBat?.half === 'top';
  const placed = hit.opp || !atBat ? hit : { ...hit, away, opp: play.game?.[away ? 'home' : 'away']?.abbr };

  const openGame = () => actions.openPlay({ gameId: String(hit.game), date: hit.date, atBatId: `ab-${hit.ab}` });

  return (
    <div className="pcard__back cardreplay">
      <div className="cardreplay__inner">
        {/* The engine's own. React never renders into it. */}
        <div className="cardreplay__mount" ref={mountRef} />

        {(play.status !== 'ready' || !attached) && (
          <p className="cardreplay__note" aria-live="polite">
            {play.status === 'error' ? `Couldn’t load this play: ${play.error}` : 'Loading the play…'}
          </p>
        )}

        <div className="cardreplay__hud">
          <div className="cardreplay__top">
            <button type="button" className="cardreplay__game" onClick={openGame} title="Open this game">
              {/* A strikeout looking is scored with the K backwards. */}
              <span className="hitchart__badge" data-result={hit.result}>
                <span className={hit.called ? 'cardreplay__looking' : undefined}>{hit.result}</span>
              </span>
              <span className="cardreplay__title">
                <span className="cardreplay__play">
                  <strong>{hit.batter ?? NAMES[hit.result]}</strong> {where(placed)}
                </span>
                {atBat && (
                  <span className="cardreplay__sub">
                    {atBat.inningLabel}, {hit.result === 'K' ? `struck out ${hit.called ? 'looking' : 'swinging'} by` : 'off'}{' '}
                    {atBat.pitcher}
                  </span>
                )}
              </span>
            </button>
          </div>

          <div className="cardreplay__bottom">
            <span className="cardreplay__detail u-num">{playDetail(hit, settings.units)}</span>
            <div className="cardreplay__buttons">
              <button type="button" className="cardreplay__btn" onClick={replay} disabled={!ready}>
                <IconReplay size={13} /> Replay
              </button>
              <button type="button" className="cardreplay__btn" onClick={onClose} aria-label="Close the replay">
                <IconClose size={11} /> Close
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
