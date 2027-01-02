/* ---------------------------------------------------------------------------
   A two-way player's card has two sides, hitting and pitching.

   The server sends his hitting where any hitter's would be, and his pitching
   beside it in `pitching` (server/app.py _pitching_side): ratings, season
   Statcast, arsenal, WAR and projection. sideView() gives the card one side in
   the shape of an ordinary hitter's or pitcher's, so nothing that draws it has
   to know there are two.
--------------------------------------------------------------------------- */

/** Both sides have something on them, so the card offers the switch. */
export const hasTwoSides = (player) => Boolean(player?.twoWay && (player.pitching || player.gamePitching));

/** The side showing: the one asked for, or the one he is playing. Starting a
    game he does not bat in makes him a pitcher there. */
export const sideOf = (player, asked) => asked ?? (player?.isPitcher ? 'pitching' : 'hitting');

const NO_PITCHING = {
  ratings: null,
  statcast: null,
  arsenal: null,
  sabermetrics: null,
  forecast: null,
  running: null,
  fielding: null,
  catching: null,
};

/** His card as a hitter's or a pitcher's. Anyone else's is returned as it is. */
export function sideView(player, asked) {
  if (!player?.twoWay) return player;
  if (sideOf(player, asked) === 'hitting') return { ...player, isPitcher: false };
  return { ...player, ...NO_PITCHING, ...player.pitching, isPitcher: true };
}

/** His WAR on each side and together, this season and projected. Each total is
    the sum of the two rounded numbers beside it, so it adds up on the card. */
export function twoWayWar(player) {
  const row = (season, projected, hitting, pitching) => {
    if (season == null || hitting == null || pitching == null) return null;
    const [h, p] = [hitting, pitching].map((v) => Math.round(v * 10) / 10);
    return { season, projected, hitting: h, pitching: p, total: Math.round((h + p) * 10) / 10 };
  };
  if (!player?.twoWay || !player.pitching) return [];
  const { sabermetrics: bat, forecast: batNext, pitching: arm } = player;
  return [
    row(player.ratingsSeason, false, bat?.war, arm.sabermetrics?.war),
    row(batNext?.season, true, batNext?.war, arm.forecast?.war),
  ].filter(Boolean);
}
