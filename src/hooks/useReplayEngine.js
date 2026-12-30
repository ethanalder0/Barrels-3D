import { useEffect, useRef, useState } from 'react';
import { createEngine } from '../replay/engine.js';
import { contactVariantFor, playContact } from '../audio/crack.js';

/**
 * A replay engine of a page's own, for as long as `on` holds: the card's replay
 * and the Pitch Caller. The live screen's is wired up elsewhere
 * (replay/index.js), and a page that opens over it must not take it away.
 *
 * `settings` are read once, when it starts. `setUp(engine)` runs then too, for
 * whatever this page wants different; `keys` is attach()'s; `barrel` is the exit
 * velocity the crack of the bat starts at, when it is not crack.js's own.
 *
 * Returns { engineRef, status }: 'off', 'ready' or 'failed' (no WebGL).
 */
export function useReplayEngine(mountRef, { on = true, settings, setUp, keys = true, barrel }) {
  const engineRef = useRef(null);
  const [status, setStatus] = useState('off');
  const soundRef = useRef(true);
  soundRef.current = settings.sound !== false;
  const initial = useRef({ settings, setUp, keys, barrel });

  useEffect(() => {
    if (!on) return undefined;
    const { settings: look, setUp: also, keys: listen, barrel: crackAt } = initial.current;
    let engine;
    try {
      engine = createEngine();
    } catch (err) {
      console.warn('[replay] could not start:', err.message);
      setStatus('failed');
      return undefined;
    }
    engine.attach(mountRef.current, { keys: listen });
    engine.setFollowLive(false);
    engine.setQuality(look.replayQuality);
    engine.setCamera(look.replayCamera ?? 'catcher');
    engine.setZoom(look.replayZoom ?? 1);
    engine.setTrail(look.showBallTrail !== false);
    engine.setStrikeZone(look.showStrikeZone !== false);
    also?.(engine);

    // The bat crack, scheduled ahead of contact as replay/index.js does it.
    let cancel = null;
    const stopContact = engine.onContact((cue) => {
      cancel?.();
      cancel = null;
      if (!cue || !soundRef.current) return;
      cancel = playContact(contactVariantFor({ exitVelo: cue.exitVelo, isFoul: cue.isFoul, barrel: crackAt }), { delay: cue.delay });
    });

    engineRef.current = engine;
    setStatus('ready');
    return () => {
      stopContact?.();
      cancel?.();
      engine.detach();
      // Opening one replay after another must not pile up WebGL contexts, of
      // which a browser allows only a handful.
      engine.renderer.forceContextLoss?.();
      engineRef.current = null;
      setStatus('off');
    };
  }, [on, mountRef]);

  return { engineRef, status };
}
