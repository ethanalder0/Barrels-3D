/* ---------------------------------------------------------------------------
   The ten skin tones, and the default. No picks in here — see skinTones.js.
   ---------------------------------------------------------------------------
   Kept apart from the picks file so the picker (skintones.html) can show the
   scale without importing skinTones.json: if it did, Vite would reload the
   picker page every time a pick was saved.

   TWO SETS OF COLOURS, ON PURPOSE

     REFERENCE  what the picker shows next to the photo. This is the Monk Skin
                Tone scale (Ellis Monk; Google, CC BY 4.0), a 10-step scale
                designed for exactly this: people labelling skin in photographs.
                Its light end is near-white because a flash-lit photo is.
     RENDER     what the model is painted. Same ten steps, as albedo under this
                engine's light. These are the ones to tune, in the replay lab.
--------------------------------------------------------------------------- */

export const DEFAULT_SKIN = '#b98a63';

export const REFERENCE = [
  '#f6ede4', '#f3e7db', '#f7ead0', '#eadaba', '#d7bd96',
  '#a07e56', '#825c43', '#604134', '#3a312a', '#292420',
];

export const RENDER = [
  '#ecccb5', '#e2bb9f', '#d6a985', '#c69571', '#b5815d',
  '#9c6b4a', '#82563b', '#69442f', '#523525', '#3d281d',
];

/** How many tones there are; picks run 1..TONE_COUNT. */
export const TONE_COUNT = RENDER.length;
