import { useEffect, useState } from 'react';

/**
 * A player's plays for one season, for a chart on the back of the card: one
 * request per player and season, made when `active` first turns true, so a
 * card opened and closed again costs nothing.
 *
 * @param load  (personId, season, { signal }) => Promise of the plays. It is
 *              read when a request starts, so it must not change per player.
 * @returns {{ status: 'idle'|'loading'|'ready'|'error', plays?: object[], error?: string }}
 */
export function useSeasonPlays(load, personId, season, active) {
  const [entry, setEntry] = useState({ key: null, status: 'idle' });
  const key = personId && season ? `${personId}:${season}` : null;
  const current = entry.key === key ? entry : { key, status: 'idle' };

  useEffect(() => {
    if (!active || !key || current.status !== 'idle') return undefined;
    const controller = new AbortController();
    setEntry({ key, status: 'loading' });
    load(personId, season, { signal: controller.signal })
      .then((plays) => setEntry({ key, status: 'ready', plays }))
      .catch((err) => {
        if (err.name === 'AbortError') setEntry({ key, status: 'idle' });
        else setEntry({ key, status: 'error', error: err.message });
      });
    return () => controller.abort();
    // `current.status` is read, not watched: a finished load must not refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, key]);

  return current;
}
