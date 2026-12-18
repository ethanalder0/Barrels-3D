/* ---------------------------------------------------------------------------
   The skin tone picker's back end — dev-server middleware, nothing more.
   ---------------------------------------------------------------------------
   skintones.html shows every MLB player's headshot, one at a time, and you
   press the number of the tone that matches. This is the half that needs a
   server: the photos, and writing each pick to src/data/skinTones.json the
   moment it is made, so closing the tab never loses work. vite.config.js
   mounts it on the dev server only, so none of it is in a production build.

     GET  /__skintones/picks?probe=<ids>     picks so far (see learnStandIns)
     GET  /__skintones/photo/<id>            the headshot, proxied (see below)
     POST /__skintones/pick  {id, tone}      tone 1..10, or null to clear one

   THE PLAYER LIST IS NOT HERE. The page fetches it from statsapi itself
   (which allows any origin). It used to come through here, and on a dev
   server that had just started it took 14 to 42 seconds: Vite is busy
   transforming the app for the first page load, and a 1.6 MB response only
   moves when the event loop gets round to it. The same request from an idle
   server took 0.2 s. Everything left here is a few kilobytes.

   WHY THE PHOTO IS PROXIED: to recognise a photo that is not of the player.
   MLB's CDN never 404s a headshot. It answers with a stand-in instead, and
   there are (at least) two:

     - the generic silhouette, for an id with no photo on file at all;
     - during the 2026-27 lockout, a home-plate graphic in place of most
       active players' photos (MLB pulls likenesses while there is no CBA;
       some players off the 40-man rosters still have theirs).

   Neither has anything to pick a tone from, and the browser cannot read the
   bytes of a cross-origin image to tell. Here they are hashed. A real photo is
   one player's own, so a hash that comes back for two different players is a
   stand-in, whatever it looks like — which also covers any stand-in MLB
   invents next. The photo answers with `X-Placeholder: 1` and the picker
   skips that player without recording anything for him.
--------------------------------------------------------------------------- */

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { resolve } from 'node:path';

const PHOTO_WIDTH = 480;
/* Long enough for a slow CDN, short enough that a stalled connection becomes
   an error on the page instead of a spinner that never stops. */
const TIMEOUT_MS = 20_000;
const photoUrl = (id) =>
  'https://img.mlbstatic.com/mlb-photos/image/upload/d_people:generic:headshot:silo:current.png' +
  `/w_${PHOTO_WIDTH},q_auto:best/v1/people/${id}/headshot/silo/current`;

const PICKS_FILE = resolve('src/data/skinTones.json');
const TONE_COUNT = 10;

function readPicks() {
  try {
    return JSON.parse(readFileSync(PICKS_FILE, 'utf8'));
  } catch {
    return {};
  }
}

/* One player per line, sorted by id, so the file diffs cleanly. Written to a
   temp file and renamed, so a crash mid-write cannot leave half a JSON file. */
function writePicks(picks) {
  const lines = Object.entries(picks)
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([id, tone]) => `  "${id}": ${tone}`);
  const tmp = `${PICKS_FILE}.tmp`;
  writeFileSync(tmp, lines.length ? `{\n${lines.join(',\n')}\n}\n` : '{}\n');
  renameSync(tmp, PICKS_FILE);
}

/* ---- photos and stand-ins ---------------------------------------------- */

const photoCache = new Map();        // id -> { bytes, type, hash }
const idsByHash = new Map();         // hash -> Set of ids it came back for
const standIns = new Set();          // hashes known not to be a player

async function fetchPhoto(id) {
  if (photoCache.has(id)) return photoCache.get(id);
  const res = await fetch(photoUrl(id), { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`photo ${id}: ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  const hash = createHash('sha1').update(bytes).digest('hex');
  const photo = { bytes, type: res.headers.get('content-type') || 'image/png', hash };
  photoCache.set(id, photo); // only once it has fully arrived: a failure is retried
  if (!idsByHash.has(hash)) idsByHash.set(hash, new Set());
  const ids = idsByHash.get(hash);
  ids.add(id);
  if (ids.size > 1) standIns.add(hash);
  return photo;
}

/* Learn the stand-ins before the first photo is shown, or the first player
   would be offered with the lockout graphic as if it were him. Id 1 is no
   player, so it gets the generic silhouette; a few real players (the page
   sends their ids) show whether a blanket stand-in is in force right now. */
async function learnStandIns(ids) {
  const probe = ['1', ...ids];
  await Promise.allSettled(probe.map(fetchPhoto));
  const generic = photoCache.get('1');
  if (generic) standIns.add(generic.hash);
}

/* ---- the routes ----------------------------------------------------------- */

const send = (res, status, body, type = 'application/json') => {
  res.statusCode = status;
  res.setHeader('Content-Type', type);
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};

export function mountSkinToneDesk(server) {
  server.middlewares.use('/__skintones', async (req, res) => {
    const url = new URL(req.url, 'http://x');
    try {
      if (req.method === 'GET' && url.pathname === '/picks') {
        const probe = (url.searchParams.get('probe') || '')
          .split(',')
          .filter((id) => /^\d+$/.test(id))
          .slice(0, 6);
        await learnStandIns(probe);
        return send(res, 200, { picks: readPicks() });
      }

      const photo = url.pathname.match(/^\/photo\/(\d+)$/);
      if (req.method === 'GET' && photo) {
        const p = await fetchPhoto(photo[1]);
        res.setHeader('X-Placeholder', standIns.has(p.hash) ? '1' : '0');
        res.setHeader('Cache-Control', 'no-store');
        return send(res, 200, p.bytes, p.type);
      }

      if (req.method === 'POST' && url.pathname === '/pick') {
        let body = '';
        for await (const chunk of req) body += chunk;
        const { id, tone } = JSON.parse(body || '{}');
        if (!/^\d+$/.test(String(id))) return send(res, 400, { error: 'bad id' });
        if (tone !== null && !(Number.isInteger(tone) && tone >= 1 && tone <= TONE_COUNT)) {
          return send(res, 400, { error: 'bad tone' });
        }
        const picks = readPicks();
        if (tone === null) delete picks[String(id)];
        else picks[String(id)] = tone;
        writePicks(picks);
        return send(res, 200, { ok: true, count: Object.keys(picks).length });
      }

      send(res, 404, { error: 'not found' });
    } catch (e) {
      send(res, 502, { error: e.message });
    }
  });
}
