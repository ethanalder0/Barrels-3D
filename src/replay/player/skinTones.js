/* ---------------------------------------------------------------------------
   SKIN TONES — one per player, picked by hand.
   ---------------------------------------------------------------------------
   src/data/skinTones.json maps an MLBAM person id to a tone NUMBER, 1 to 10,
   lightest to deepest. It is filled in by the picker (skintones.html, dev
   server only): one headshot at a time, one keypress each.

   WHY A NUMBER AND NOT A COLOUR

   A colour that matches a headshot is not the colour that looks right on the
   model. The photo is lit by a studio flash; the model stands under stadium
   light, with this renderer's tone mapping and shading on top. Matching the
   two is a job for the 3D view, and it will take more than one go. With the
   file holding numbers, retuning tone 6 is one edit to RENDER in
   skinToneScale.js and every player picked as a 6 follows. Store hex and
   every retune is 1,600 re-picks.

   Anyone not in the file — a call-up nobody has picked yet, a stub player, a
   placeholder photo the picker skipped — keeps DEFAULT_SKIN, the neutral tone
   the model wore before any of this.
--------------------------------------------------------------------------- */

import picks from '../../data/skinTones.json';
import { DEFAULT_SKIN, REFERENCE, RENDER, TONE_COUNT } from './skinToneScale.js';

export { DEFAULT_SKIN, REFERENCE, RENDER, TONE_COUNT };

/** The tone number picked for a player, or null when nobody has picked one. */
export function toneFor(playerId) {
  if (playerId == null) return null;
  const n = picks[String(playerId).trim()];
  return Number.isInteger(n) && n >= 1 && n <= TONE_COUNT ? n : null;
}

/** The colour to paint a player's skin: their picked tone, else the default. */
export function skinFor(playerId) {
  const n = toneFor(playerId);
  return n ? RENDER[n - 1] : DEFAULT_SKIN;
}
