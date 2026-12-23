import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useAppState } from '../state/AppState.jsx';
import { useLiveData } from '../state/LiveDataProvider.jsx';
import Scorebug from '../components/Scorebug.jsx';
import ReplayViewport, { forReplay, isNightGame, scrollReplayIntoView } from '../components/ReplayViewport.jsx';
// Parked with the strip below while it is decided whether to keep it.
// import BattedBallStrip from '../components/BattedBallStrip.jsx';
import BoxScore from '../components/BoxScore.jsx';
import ActionReplay from '../components/ActionReplay.jsx';
import GameLeaders from '../components/GameLeaders.jsx';
import TeamCompare from '../components/TeamCompare.jsx';
import { isGameOver } from '../replay/interlude.js';
import { atBatAtPitch } from '../replay/follow.js';

/**
 * The main screen: the score band across the top, then a two-by-two grid. The
 * replay beside the play picker and game leaders; the box score beside the
 * team comparison. Sharing rows is what keeps the box score and the team
 * comparison heads on one line whatever the window width: the replay grows
 * with the window and the rail does not, so separate columns only lined up at
 * one size. The viewport keeps its own fixed aspect ratio, so mounting the
 * engine cannot reflow anything.
 */
export default function LiveGameScreen() {
  const { state, actions } = useAppState();
  const { atBats, ready, mode, error, game, noGames, players } = useLiveData();
  const selected = atBats.find((a) => a.id === state.selectedAtBatId) ?? atBats[0] ?? null;

  /* One pitch of it, when a game leader picked one (its fastest pitch, its
     hardest swing): the at-bat cut off at that pitch, under its own id so the
     replay treats it as a play of its own rather than the at-bat again. */
  const shown = useMemo(() => {
    const n = state.selectedPitch;
    const pitches = selected?.pitches ?? [];
    const index = n == null ? -1 : pitches.findIndex((p) => p.number === n);
    if (index < 0 || index === pitches.length - 1) return selected;
    return { ...atBatAtPitch(selected, index), id: `${selected.id}#${n}` };
  }, [selected, state.selectedPitch]);

  // Dressed for the replay: both clubs, and the numbers on both backs.
  const atBat = useMemo(() => forReplay(shown, game, players), [shown, game, players]);

  /* A play opened from another page: once its game is in and it is selected,
     bring the replay into view. Not before, as the page above it fills in. */
  const arriving = useRef(false);
  useEffect(() => {
    if (state.pendingPlay) arriving.current = !!state.pendingPlay.scroll;
    else if (arriving.current) {
      arriving.current = false;
      scrollReplayIntoView();
    }
  }, [state.pendingPlay]);

  /* Highlights pick each next play themselves. After the newest one, a game
     still going goes back to following live; a finished one stays on its
     last play. */
  const { selectAtBat, setFollowLatest, stopHighlights } = actions;
  const gameOn = game?.status === 'live' && !isGameOver(game);
  const onHighlightNext = useCallback(
    (id) => {
      if (id) selectAtBat(id, { highlight: true });
      else if (gameOn) setFollowLatest(true);
      else stopHighlights();
    },
    [selectAtBat, setFollowLatest, stopHighlights, gameOn],
  );

  const nightSetting = state.settings.nightGames;
  const night = nightSetting === 'night' || (nightSetting === 'auto' && isNightGame(game));

  return (
    <div className="live">
      {mode === 'demo' && (
        <p className="notice">
          Showing placeholder data. The live backend isn't reachable
          {error ? ` (${error})` : ''}. Run <code>python server/app.py</code> for real games.
        </p>
      )}
      {!ready && mode !== 'demo' && (noGames ? (
        <p className="notice">
          No games {state.scoreboardDate ? 'that day' : 'today'}.{' '}
          <button type="button" className="linkish live__togames" onClick={() => actions.navigate('games')}>
            Find an earlier game
          </button>{' '}
          to watch its replays.
        </p>
      ) : (
        <p className="notice">Connecting to the live feed…</p>
      ))}

      {!noGames && <Scorebug />}

      <div className="live__body">
        {/* The numbers sit flush under the stage, so the two read as one. */}
        <div className="live__replay">
          <ReplayViewport
            atBat={atBat}
            quality={state.settings.replayQuality}
            camera={state.settings.replayCamera}
            zoom={state.settings.replayZoom}
            night={night}
            trail={state.settings.showBallTrail}
            zone={state.settings.showStrikeZone}
            units={state.settings.units}
            sound={state.settings.sound}
            venue={game?.venue}
            homeTeam={game?.home?.abbr}
            followLatest={state.followLatest}
            onFollowLatest={() => actions.setFollowLatest(true)}
            highlights={state.highlights}
            onHighlightNext={onHighlightNext}
            pick={state.picks}
          />
          {/* Batted-ball strip (exit velo, launch angle, distance, barrel).
              Commented out, not deleted: the HUD already shows the same
              numbers, so it reads as redundant, but it may come back. To
              restore it, uncomment this and the import above.
          {state.settings.showAdvancedMetrics && (
            <BattedBallStrip atBat={selected} metric={state.settings.units === 'metric'} />
          )}
          */}
        </div>

        <div className="live__rail">
          <ActionReplay />
          <GameLeaders />
        </div>

        <div className="live__box">
          <BoxScore />
        </div>

        <div className="live__compare">
          <TeamCompare />
        </div>
      </div>
    </div>
  );
}
