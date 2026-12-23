/* ---------------------------------------------------------------------------
   MLB headshots from a player id.

   The id is the only input. Nothing here stores a per-player URL, and no image
   files are checked into the repo: give it the MLBAM person id that already
   arrives on every box-score row, at-bat and leaderboard entry and it builds
   the URL.

   Two variants, because a card and a table row want different pictures:

     'cutout'  the silhouetted portrait — subject cut out, transparent
               background. This is the one that makes a player card look like a
               player card, because it composites over the club's colours.
     'spot'    the small round-cropped headshot, for an inline avatar.

   ONE TRAP, VERIFIED AGAINST THE LIVE CDN: an unknown id does not 404. Every
   variant answers 200 with MLB's own generic silhouette (7,283 bytes for the
   cutout). So an <img> onError handler CANNOT detect "this player has no
   photo" — it only ever fires for a genuine network or decode failure. That is
   why `mlbHeadshotUrl` returns null for anything that is not a plain numeric
   id: it is the one check that reliably keeps a placeholder out of the UI. The
   app's own offline stub players use ids like 'p-11', and those must fall back
   to initials rather than quietly rendering a stranger's silhouette.
--------------------------------------------------------------------------- */

const CLOUDINARY = 'https://img.mlbstatic.com/mlb-photos/image/upload';
const MIDFIELD = 'https://midfield.mlbstatic.com/v1/people';

/** MLBAM person ids are always digits. Stub and synthetic ids are not. */
export function isMlbPlayerId(playerId) {
  return typeof playerId === 'string' || typeof playerId === 'number'
    ? /^\d+$/.test(String(playerId).trim())
    : false;
}

/**
 * URL for one player's headshot, or null when the id cannot address one.
 *
 * @param {string|number} playerId  MLBAM person id
 * @param {object} [options]
 * @param {'cutout'|'spot'} [options.variant='cutout']
 * @param {number} [options.width=240]  requested pixel width
 */
export function mlbHeadshotUrl(playerId, { variant = 'cutout', width = 240 } = {}) {
  if (!isMlbPlayerId(playerId)) return null;
  const id = String(playerId).trim();

  if (variant === 'spot') {
    // Round crop, served at a handful of fixed sizes; 120 and 240 both exist.
    return `${MIDFIELD}/${id}/spots/${width > 120 ? 240 : 120}`;
  }

  // `d_...` is the on-the-fly default the CDN substitutes when a player has no
  // photo on file — that is the generic silhouette described above.
  return (
    `${CLOUDINARY}/d_people:generic:headshot:silo:current.png` +
    `/w_${Math.round(width)},q_auto:best/v1/people/${id}/headshot/silo/current`
  );
}

/**
 * `srcSet` for the same headshot at 2x, so the card stays sharp on retina.
 *
 * Returns undefined when both densities resolve to the same file. The spot
 * variant only exists at two fixed sizes, so a 40px avatar asks for the 120
 * twice over — a srcSet whose entries are identical is noise in the markup and
 * tells the browser nothing it did not already know from `src`.
 */
export function mlbHeadshotSrcSet(playerId, options = {}) {
  const width = options.width ?? 240;
  const one = mlbHeadshotUrl(playerId, { ...options, width });
  const two = mlbHeadshotUrl(playerId, { ...options, width: width * 2 });
  if (!one || !two || one === two) return undefined;
  return `${one} 1x, ${two} 2x`;
}

/* --- Is it a photo of him? -------------------------------------------------
   The CDN answers 200 with a picture that is not the player in two cases: the
   generic silhouette for someone it has no photo of, and, in the 2026-27
   lockout, one home-plate graphic for nearly every active player (MLB takes
   likenesses down while there is no agreement with the union).

   Neither is worth a list of known files, which would be out of date the day
   MLB drew a new one. The CDN sends each file's fingerprint (ETag), and lets a
   page read it. An id that is nobody gives the silhouette's; two stars giving
   the same one means a blanket graphic is up, and gives that. */
const NOBODY = '1';
const STARS = ['660271', '592450']; // Ohtani, Judge

const fingerprints = new Map(); // id -> Promise<string | null>

function fingerprint(playerId) {
  const id = String(playerId).trim();
  if (!fingerprints.has(id)) {
    const asked = fetch(mlbHeadshotUrl(id), { method: 'HEAD' })
      .then((res) => (res.ok ? res.headers.get('etag') : null))
      .catch(() => null)
      .then((tag) => {
        if (tag == null) fingerprints.delete(id); // ask again next time
        return tag;
      });
    fingerprints.set(id, asked);
  }
  return fingerprints.get(id);
}

/** Whether a photo's fingerprint is a stand-in's, given the silhouette's and the two stars'. */
export function isStandIn(tag, nobody, [a, b]) {
  if (tag == null) return false; // not known, so show what there is
  return tag === nobody || (a != null && a === b && tag === a);
}

/** Resolves false when MLB would send a stand-in for him; true if it cannot be told. */
export async function hasOwnPhoto(playerId) {
  if (!isMlbPlayerId(playerId)) return false;
  const [his, nobody, ...stars] = await Promise.all([playerId, NOBODY, ...STARS].map(fingerprint));
  return !isStandIn(his, nobody, stars);
}

/** 'Rafael Devers' → 'RD'. The fallback when there is no usable id. */
export function initialsFor(name) {
  if (!name) return '?';
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
