# Barrels 3D — engineering notes

The long-form design record: how each part works, why it is built the way it
is, and the traps hit along the way. For what the project is and how to run
it, see the [README](../README.md).

## Using the app

### Browsing other days

The **Games** screen has a date picker — arrows for a day either way, a date
field, and a Today button. Pick any past date and the scoreboard, the box score,
the at-bat list and the 3D replay all follow it. Going forward past today is
disabled: it could only ever show an empty board.

A finished game is fetched **once over REST** rather than streamed. The backend
stops polling a game the moment it goes Final, so a subscription would be an
open connection waiting on events that can never arrive; one snapshot carries
the whole game's at-bats, which is all the replay engine wants from a game that
is already over. An explicit `?gamePk` still streams, because that is how replay
mode re-runs a completed game as though it were live.

Changing the day clears the selected game. It belonged to the old date, and
keeping it would leave the scorebug showing one game while the list shows
another day's.

### Watching a game when nothing is live

Replay mode re-runs a completed game from its recorded GUMBO snapshots as though
it were happening now — the same pitch-by-pitch stream a live game produces:

```
http://localhost:5173/?replay=1&speed=12&gamePk=822940&date=2026-08-16
```

| param | meaning |
|-------|---------|
| `replay=1` | walk a finished game's timecodes instead of polling for the latest state |
| `speed=N` | timecodes consumed per tick — 12 replays a full game in a couple of minutes |
| `gamePk=N` | stream this game specifically, even from another date |
| `date=YYYY-MM-DD` | which day's scoreboard to browse |

## Architecture

```
browser  ──/api/stream/<gamePk>──▶  app.py  ──▶  feed_hub  ──▶  mlb_api ──▶ statsapi.mlb.com
   ▲            (SSE)                                │
   │                                                 ├─ game_state.py  → "what just happened"
   └──── snapshot / play / status events ────────────┴─ projection.py  → "what is true now"
```

One poller per game, shared by every subscriber. Each tick emits both a full
snapshot and the individual new events, because the UI needs both: panels render
state, the pitch feed renders the event stream.

### Backend (`server/`)

| file | role |
|------|------|
| `app.py` | HTTP + SSE endpoints (stdlib only) |
| `feed_hub.py` | one poll loop per game, subscriber fan-out, adaptive interval, replay mode |
| `projection.py` | GUMBO → the view models the frontend renders |
| `leaders.py` | advanced-stat league leaders (WAR, wRC+, wOBA, FIP, ERA-) |
| `statcast.py` | Baseball Savant season leaderboards (xBA, xERA, sprint speed, OAA, arsenal) |
| `ratings.py` | player-card ratings: sample-adjusted percentiles, 20–80 grades, bands |
| `mlb_api.py` | HTTP client (schedule, feed/live, timestamps) |
| `model_files.py` | reading `models/*.json`; the shared linear and LightGBM-tree evaluators |
| `game_state.py` | pitch/at-bat change detection — from the live_score prototype, unchanged |
| `selftest.py` | offline check of the extractor (no network) |
| `ratingstest.py` | offline check of the percentile engine (no network) |
| `situationtest.py` | offline check of the game state around each at-bat, for picked replays (no network) |
| `smoketest.py` | live check of the projection, the engine payload, and feed lifecycle |

`game_state.py` and `selftest.py` came from the `live_score` prototype as-is.
`mlb_api.py` gained schedule hydration and timecode support.
Everything else is new.

Polling is state-aware: 8s while a game is live, 45s before first pitch, and it
stops once a game is Final.

#### Endpoints

```
GET /api/health
GET /api/games?date=YYYY-MM-DD     scoreboard
GET /api/leaders?season=YYYY       advanced-stat league leaders
    &per=50                        names per category (default 5, max 50)
GET /api/player/<personId>         one player card: bio, season line,
                                   ability ratings, season Statcast, arsenal
GET /api/player/<personId>/hits    every hit he had in a season (?season=),
                                   each with the game and at-bat that replay it
GET /api/player/<personId>/strikeouts   every strikeout he pitched in a season,
                                   the same way, with location and Stuff+
GET /api/daily                     today's daily at-bat, spares, seconds left
GET /api/game/<gamePk>             one snapshot, no streaming
GET /api/stream/<gamePk>           SSE: snapshot / play / status
    ?replay=1&speed=6
```

SSE rather than WebSockets: data flows one way, `EventSource` reconnects on its
own, and it adds no dependency on either end.

### Frontend (`src/`)

```
main.jsx                   root + providers
App.jsx                    splash gate and screen switch
audio/
  crack.js                 contact sounds: three recorded tiers, synth fallback
hooks/
  useReducedMotion.js      the OS reduce-motion preference, live
  useDialog.js             focus, Escape and scroll lock for anything over the page
  useReplayEngine.js       a replay engine of a page's own: the card, the Pitch Caller
  useSeasonPlays.js        a card's season of hits or strikeouts, loaded when shown
state/
  AppState.jsx             UI state (screen, selection, settings, favourites)
  LiveDataProvider.jsx     the backend connection; falls back to stubs
  urlState.js              every screen as a shareable URL, and back
  connectionLabel.js       feed state → header chip
data/
  liveClient.js            REST + EventSource client
  headshots.js             player id → MLB headshot URL
  stubs.js                 offline fallback in the backend's shape
  teams.js  parks.js       generated (scripts/build_team_assets.py, build_parks.py)
  teamStyle.js             club colours as CSS custom properties
  favorites.js             followed clubs, kept in localStorage
  visits.js                visitor counts, one per page, sent to GoatCounter
  gameStatus.js            small readings of a game's state for the scoreboards
  gameLeaders.js           this game's hardest hit, fastest swing, hardest thrown
  playerBoard.js           the Players page's filtering and ranking, no React
  statColumns.js           Player stats' stat categories: columns, formats, sorting
  playerSearch.js          player search matching, no React, no network
  seasonPlays.js           what the card's two season charts and their replays share
  daily.js                 calling the day's pitches: grades, luck, replaying it (npm run selftest:daily)
  batting.js               the swing, for batting practice and the daily (npm run selftest:batting)
  moment.js                a real at-bat, what yours did to it, in words (npm run selftest:moment)
  dailyStats.js            your line in the daily and its backup code (npm run selftest:dailystats)
  today.js                 the daily's one try: what is kept, the record, sharing (npm run selftest:today)
  strikeZone.js            where the strikeout chart puts a pitch (npm run selftest:zone)
  parkView.js              a park seen from behind the plate, for the lineup builders
  ratingScale.js           percentiles or 20-80 grades, per browser
  ratingsReport.js(.json)  the How Overall works numbers (build_ratings_report.py)
screens/
  SplashScreen.jsx         splash → swing animation → into the app
  HomeScreen.jsx           landing page: home runs, today's games, league leaders
  LiveGameScreen.jsx       scorebug + viewport + box score + rail
  GameListScreen.jsx       game picker
  LeaderboardScreen.jsx    one leaderboard, fifty deep
  PlayersScreen.jsx        player and team stats: filters, table, club views
  ProjectionsScreen.jsx    next season's projections and projected standings
  RatingsAboutScreen.jsx   How Overall works
  SettingsScreen.jsx       preferences
components/
  AppHeader.jsx            app bar: nav, game switcher, search, connection
  GameMenu.jsx  StatsMenu.jsx   the app bar's game switcher and Stats menu
  Scorebug.jsx             line score, count, outs, real base runners
  ReplayViewport.jsx       ← the engine mount point and its contract
  ReplayHud.jsx            broadcast furniture drawn over the 3D stage
  ReplayInterlude.jsx      the card over the replay between plays
  ActionReplay.jsx         pick any play of the game to replay
  BattedBallStrip.jsx      the selected play's exit velo, angle, distance, barrel
  GameLeaders.jsx          this game's best, each row replays its event
  TeamCompare.jsx          team batting stats side by side
  BoxScore.jsx
  HomeRunField.jsx         the home page's overhead field and its lists
  HomeRunReplay.jsx        a home run's replay, over the home page
  PlayerCard.jsx           the flippable card, in a modal over the game
  PlayerSearch.jsx         find a player: header box, and Compare with on a card
  PlayerCardFront.jsx      portrait, overall, four headline ratings
  PlayerCardBack.jsx       ratings wheel and rows, bio, season line, Statcast, arsenal
  HitChart.jsx             a hitter's season of hits, on SprayField.jsx's field
  StrikeoutChart.jsx       a pitcher's season of strikeouts, on the strike zone
  CardReplay.jsx           either one's replay, on the card turned on its side
  RatingsWheel.jsx         the pizza-chart wheel: one slice per attribute, with bands
  MiniWheel.jsx            the same wheel at table-row size
  PlayerHeadshot.jsx       MLB headshot from a player id, with fallback
  PlayerName.jsx           any player name → their card
  CardEdges.jsx            the stamp's perforated edge and inner frame
  PlayersFilters.jsx  PlayersTable.jsx  TeamViews.jsx   the Players page
  StatsTable.jsx           Player stats by one stat category (Traditional, ...)
  ProjectedStandings.jsx   projected standings and one club's breakdown
  TriesChart.jsx           every reliever tried as a starter (the Starter Converter)
  Scatter.jsx              scatterplot with its fitted line (How Overall works)
  TeamLogo.jsx  Icons.jsx
styles/
  tokens.css               every colour, space, radius, duration
  fonts.css                self-hosted card typefaces
  base.css  splash.css  app.css
```

Two providers, deliberately separate: `AppState` is what the user is looking at,
`LiveDataProvider` is what the feed says. The backend's projection emits the same
field names as `stubs.js`, so live and placeholder data render through identical
components rather than two code paths.

## The replay engine

```
replay/
  index.js                 watches for the mount, attaches, follows app events
  engine.js                renderer, camera, loop, quality tiers
  field/
    spec.js                every field dimension, in feet — one source
    layout.js              the playing surface, painted top-down on a canvas
    field.js               ground, mound, plate, bases, walls, lighting
  strikezone.js            the zone box, the batter's fixed ABS zone
  play.js                  pitch + batted ball composed onto one clock
  follow.js                following live: which new pitches to play, and when
  interlude.js             between innings, or over? from the game's own state
  follow.selftest.js       offline check of both (npm run selftest:follow)
  player/
    bat.js                 the bat and how it sits in the bottom hand
    batDrop.js             its fall once he lets go (npm run selftest:batdrop)
    runTurn.js             steers a mirrored batter's run toward first
  pitch/
    trajectory.js          the pitch fit — release assumed, plate crossing exact
  ball/
    trajectory.js          the flight solver — drag, lift, bounce, roll
    fromAtBat.js           at-bat payload -> solver parameters
    ball.js                the ball mesh, its trail and landing marker
    fixtures.js            live-shaped at-bats, for the lab and the selftest
    selftest.js            offline check of the above (npm run selftest)
```

Loaded from `main.jsx` with a dynamic `import()`, so Three.js gets its own chunk
and never lands in the main bundle — the splash, home and leaderboard screens
have no use for it.

**Units are feet, everywhere.** Home plate's back point is the origin, `+Y` is
up, `-Z` is center field, `+X` is the first-base side. That puts a camera behind
home looking down its own `-Z` (the broadcast shot) and makes MLB's hit grid a
direct conversion. The full statement is at the top of `field/spec.js`, and no
dimension is written anywhere else.

### Why the surface is painted, not modelled

Grass, dirt, chalk and the warning track are not separate objects on a real
field — they are one graded plane with different material on top. Modelled as
overlapping coplanar meshes they bring z-fighting on every boundary, seams where
two arcs tessellate differently, and a CSG problem at the base cutouts. Painted
top-down in real feet they are just fills in the right order, and every boundary
is exact by construction:

```
beyond → grass + mow → warning track → infield skin → infield grass
       → base paths → home circle → mound circle → on-deck → chalk → noise
```

The one thing that is genuinely not flat is the mound, and that is real geometry
driven by `spec.moundHeight()`. Rule 2.01 gives the front of a mound as 1 inch
per foot starting 6 inches ahead of the rubber; extended at that grade it hits
field level at exactly 10 feet, which is precisely the front rim of the 18-foot
circle. So the front of a mound is a single 1:12 plane — not an approximation.

Two consequences of the layout worth knowing before changing it, because both
look like bugs and are not: the geometric center of the mound circle sits **9**
inches high, not 10, because the level table starts a foot behind it; and the
infield grass is the 90-foot square inset by 3 feet, with no corner at home,
because the 26-foot home circle eats it.

### Players

The batter and the pitcher are in. One character, one 65-bone `mixamorig`
skeleton, seven clips, all in `public/models/player.glb` (4.0 MB with the cloth) — built from the
Mixamo FBX files in `assets/animations/` by the Blender session saved
alongside them as `player_build.blend`. The FBX files are not in the public
repository, because Adobe's terms don't allow sharing raw Mixamo downloads.
The blend already contains everything they contributed, so you only need them
to rebuild the character from scratch.

All five exports contained the **same character**: identical 14,232-vertex body,
identical 10,514-vertex joint shells, identical rig. Only the clip differed. So
the model is taken from one of them and the other four contribute nothing but
their action, which is what turns 10.4 MB of duplicated FBX into one mesh and
six animations.

| clip | frames @30fps | measured moment |
|------|---------------|-----------------|
| `batter_idle` | 46 | — (loops) |
| `batter_hit` | 60 | contact at 1.000 s |
| `batter_homerun` | 118 | contact at 1.467 s |
| `batter_swing_miss` | 209 | contact at 1.300 s |
| `pitcher_pitch` | 119 | release at 1.633 s |
| `pitcher_idle` | 61 | — (derived, loops) |
| `batter_hit_lefty` | 40 | contact at 1.073 s (as `batter_hit`) |

**`batter_hit_lefty` is `batter_hit` stopped before the run** (`lefty_hit.fbx`,
identical to `batter_hit` through all 40 of its frames). `batter_hit` ends in the
first strides toward first base, and a left-hander is a *mirrored* right-hander —
so mirrored, those strides went up the third-base line. Left-handed hits and
every foul (nobody runs on a foul) play this one instead; the batter finishes in
his follow-through, in his own box. It was added to the blend as its own NLA
track and re-exported; the rest of the GLB came out identical — same nodes,
materials, mesh data, skin and six existing clips. The blend has a stray `Cube`
in it that is not part of the character — leave it out of the export.

**There was no pitcher idle and none was downloaded.** A pitcher at the set is
nearly motionless, and the first frame of the windup *is* the set, so the idle
is built from that pose with a 2-second breathing loop keyed over it. Deriving
it rather than fetching one guarantees the stance matches the windup's first
frame, so idle → pitch cannot pop; a downloaded idle would land in a different
stance and snap on every pitch.

#### The swing has to land on the ball

Everything on the play's clock is an absolute time — release at
`path.releaseTime`, contact at `path.contactTime` — so each clip is **pinned by
its own moment** and otherwise plays at its own rate:

```
clipTime = moment + (playhead - theInstantThatMomentIs)
```

The pitching clip is pinned at release, the swing at contact. Nothing is
stretched, because the play's clock now gives both ends room (see **The play is
longer than the ball** below). Until a swing's clip time reaches zero the batter
is in his idle stance — a hitter cannot hold the first frame of a swing for a
second and a half — and from there the swing runs at its own speed, which puts
his load in the wind-up where a hitter's load actually is.

They still slow down **together**, because the rate is a property of the clock
and not of any one of them: a pitch in slow motion is a swing in slow motion,
which is what makes the two read as one event.

Both players are driven by **seeking on absolute time**, never by advancing a
mixer, for the same reason the ball is: the pitch runs in slow motion and the
transport can be scrubbed, and anything integrating its own `dt` drifts out of
the play within a pitch.

##### Measuring contact off the bat, not the hands

The first measurement of these moments took the **peak speed of the right
hand**, which is wrong for a swing and right for a pitch. A ball is released at
the top of the hand's speed, so the pitch was fine. A bat is not: the hands peak
*after* contact — the barrel is still accelerating through the ball while they
begin to slow — so taking the hands put `batter_hit` 73 ms early, and on screen
that is the ball leaving before the bat arrives. It was visible as a lag.

With the bat as real geometry it can be measured properly. Each swing is stepped
at 240 Hz and the moment taken where the **sweet spot** — six inches in from the
end of the barrel — passes closest to the plate. Nearest in three dimensions and
nearest in plan agree to within 4 ms, which is one frame at 240 Hz:

| clip | contact | sweet spot passes | was (hand speed) |
|------|---------|-------------------|------------------|
| `batter_hit` | 1.073 s | 0.34 ft from the plate | 1.000 s |
| `batter_homerun` | 1.412 s | 0.07 ft | 1.467 s |
| `batter_swing_miss` | 1.179 s | 0.12 ft | 1.300 s |
| `pitcher_pitch` | 1.633 s | (peak hand speed = release) | 1.633 s |

Re-measure if a clip is replaced.

#### The play is longer than the ball

A pitch is 0.4 s of ball. A **play** is longer than that at both ends, and those
two ends are the difference between watching a pitcher pitch and watching a ball
appear: the wind-up and the leg kick happen before the release, and the
follow-through happens after the ball has stopped mattering.

So `t = 0` on the play's clock is the first frame of the wind-up, not the
release. `play.js` shifts the ball's samples, the crossing, contact and hang
onto that clock together — one shift, in one place, because a camera cutting on
contact while the ball flies on an unshifted clock is a whole wind-up out of
step. Both ends are knobs in `replay/tuning.js`:

| knob | default | why |
|------|---------|-----|
| `WINDUP_LEAD_IN` | 1.633 s | the pitching clip's own time from first frame to release; less starts the wind-up part-way through |
| `FINISH_TAIL` | 2 s | without it the picture freezes the instant the ball lands, halfway through a follow-through |

**The wind-up is not slowed.** Pitch slow motion exists because the break
happens in the last third of the flight and is otherwise unreadable; a leg kick
has no such problem, and at 0.7x it looks like an injury. So the clock runs at
life speed until the ball is released and the slow motion starts with the pitch.

That makes play time to wall time an integral rather than a division, which
matters in exactly one place: the crack of the bat is scheduled ahead on the
audio clock, so `wallSecondsBetween()` integrates the rate curve instead of
dividing by it. Getting that wrong would put the sound a whole wind-up early.
Measured against the running engine: 1.633 s of wind-up at life speed plus
0.399 s of pitch at 0.7x is a **2.203 s** cue, which is what the engine cues.

The ball is hidden until release. Before it, the ball would hang in mid-air at
the release point for the whole wind-up, which is worse than nothing — the
pitcher has it, and his hand is where you are looking.

#### Following live plays new pitches, once each

Following a live game used to mean "play whatever the newest at-bat is", and
that was the wrong unit. The newest at-bat is re-sent on every poll and changes
as you watch — a pitch lands, then its result fills in, then the next batter
steps in with no pitch at all. Played as a stream of at-bats, opening a live game
replayed the last play, then the middle of the current at-bat, then (from a
jammed queue and a park change that restarted the play) repeats of pitches
already shown.

Now the unit is the **pitch**, and `replay/follow.js` decides what plays:

* **Opening the viewer plays nothing.** Everything already in the feed is taken
  as a baseline. The current batter is shown standing in (`barrels:stage`) and
  the HUD card says it is waiting for the next pitch. The first thing that plays
  is the first pitch thrown after you arrived. This holds every time the viewer
  opens, and opening the game screen always turns Follow live back on.
* **Each new pitch plays exactly once**, as the at-bat cut off at that pitch —
  so pitch two of a seven-pitch at-bat shows pitch two, not how the at-bat
  ended. Re-sends of the same pitch with more detail never replay it.
* **Only once its data is all there.** A ball in play waits for the at-bat to
  close (the trap in `isAwaitingDetail`); any other pitch waits for its plate
  location. A pitch that never gets tracked is skipped as soon as a later one
  is ready, so it cannot hold up the game.
* **Pitches that land in one poll play in order**, across a change of batter.

A hand-picked play is unchanged: it plays at once. Every at-bat the engine is
handed carries an `eventId`, echoed back on its moments, so the HUD always
describes the play actually on screen.

#### The HUD does not get ahead of the picture

The feed knows how a pitch ended the moment it is in; the picture does not
until the ball has been thrown. So while following, as soon as the feed has a
pitch the picture has not shown, the HUD's score, inning, count, outs, runners
and matchup are **held** at how they stood before it. Each play moves them on
when it reaches its result on screen, and they go back to live once nothing is
playing, queued or waiting on data. A run goes on the board when it crosses,
not when the feed hears about it.

The play card waits the same way. Nothing at all is shown while a ball in play
is waiting on its detail; exit velocity and launch appear at contact, distance
and the result when it lands. The umpire's call on a ball in play reads only
"In play" until then — "In play, run(s)" is the result in disguise. Batted-ball
numbers are only ever shown for the pitch that was put in play: mid at-bat the
at-bat's hit data can belong to an earlier foul.

The rest of the page — the scorebug above the replay, the box score, the play
list — is still live and can run ahead of the replay.

**A play picked from the list shows the game as it stood then.** An old play
under a HUD reading "Final" tells you nothing, so every at-bat carries a
`situation` built by `_situations()` in `projection.py`. It holds two
snapshots of score, outs, count and runners. `before` is the moment before the
replayed (final) pitch, and `after` is once the play is over. The HUD shows
`before` while the pitch is on its way and switches to `after` when the play
reaches its result, the same rule as following live. Scrubbing back past the
landing returns to `before`. The matchup strip names that at-bat's batter and
pitcher, and on deck is whoever actually batted next for that side.

GUMBO records how each play *ended*: `result.awayScore`/`homeScore`, `count`,
`matchup.postOnFirst/Second/Third`. It says nothing direct about how a play
began. So `before` is built by carrying the previous play's end state forward
(reset to no outs and empty bases at each new half-inning), then applying any
runner movements that happened during this at-bat before its last pitch.
Those are the `runners[]` entries whose `playIndex` comes before it: a stolen
base, a wild pitch, a pickoff. Chase Meidroth's home run on 2026-09-30 came
straight after a double steal, and it shows runners on second and third, not
first and second.

Three details that each broke a first attempt:

* **A double steal lists its runners in no fixed order.** Applied one at a
  time, 1B→2B followed by 2B→3B clears the runner who just arrived. Every
  starting base in an event is cleared before any ending base is filled.
* **The feed's count after strike three is "2-3", and after ball four "4-1".**
  `after` caps it at 3 balls and 2 strikes, because a scorebug shows the out
  going up, not a third strike.
* **An automatic intentional walk has no pitch.** Nothing is replayed, so
  `before` is the at-bat's starting state rather than one with the batter
  already on first.

`server/situationtest.py` checks all of it offline. It was also checked
against three complete games: every final score matches the line score, and
each play starts exactly where the previous one ended unless something
happened during the at-bat.

#### Before the game, between innings, and when it is over

**Before the first pitch** — a scheduled game, and one that is Live in the feed
for its warm-up or a delayed start — the screen shows the two clubs and their
records ("@" where the score will go) and "First pitch at 8:00 PM", "Warming up"
or "Delayed start". A 0-0 record is left off: it is what the postseason resets
every club to, and it says nothing. It comes down when the first pitch plays,
the same way a break does. A **postponed or cancelled** game gets its own screen
rather than the "Final, 0-0" the feed files it as. With nobody named yet, the
batter's box is empty rather than holding the model's un-uniformed placeholder.

Between half innings a live game is two minutes of nothing, and a replay sitting
on an empty zone that long looks frozen. So, while following, the replay puts up
a screen over the dimmed scene in place of the HUD: the score, "Middle of the
5th", and "Waiting for the bottom of the 5th to begin" (or "…for the 6th inning
to begin" after a bottom half), with a spinning ball so it reads as a live wait.
When the game is over, a separate screen shows "Final" (or "Final/11"), the
score with the winner lit, and the R/H/E line.

What the feed does, measured from a real game and pinned down in
`replay/interlude.js` and its tests:

| moment | `inningState` | `outs` |
|--------|---------------|--------|
| third out of a top half | `Middle` — in the same update as the out | 3 |
| third out of a bottom half | `End` | 3 |
| ~2 minutes later, next batter steps in | `Top` / `Bottom` | 0 |
| the game's last out | `Middle` / `End` for ~30 s, **then** status `Final` | 3 |

The backend now passes `inningState` and `scheduledInnings` through on
`game.state`. The last row is why "over" is also worked out from the rules — top
of the 9th or later over with the home side ahead, a completed inning past the
9th that is not tied, or a walk-off — rather than waiting on the status: without
it the last out of a game said "waiting for the bottom of the 9th".

The timing rules:

* **The screen goes up only once the picture has caught up** — the pitch that
  made the third out has been played, nothing is queued or waiting on data, and
  the HUD is live again. Never over the out itself.
* **A break stays up until the next pitch actually plays**, not until the feed
  says the next half has started: the next batter's at-bat appears a minute
  before he sees a pitch. That pitch goes to an idle engine and plays the moment
  its data is complete; anything behind it queues as usual.
* Opening the viewer during a break, or on a finished game, shows the screen
  straight away. Picking a play by hand replaces it; Follow live brings it back.

#### Plays queue; they do not interrupt each other

Plays arrive on the feed's schedule and are watched on their own. A live game
polls every few seconds and a play now takes longer than that to run, so a
second pitch lands while the first is still in the air. Loading it there and
then cut the play off mid-swing, which is what made a live game look like a
slideshow of half-pitches.

So arrivals **queue**, and each play runs to its end — wind-up, pitch, swing,
follow-through, the hold on the result — before the next one starts.

Two things keep the queue honest:

* **It only queues while the app is following live.** Following, plays are
  coming off the feed by themselves. Not following, the viewer has picked a play
  out of the list and means *now*, so it replaces what is on screen and the
  queue is dropped. The app says which mode it is in with a `barrels:follow`
  event, sent before the at-bat it goes with.
* **The same play arriving twice replaces its own queue entry.** A picked play
  is re-sent as it changes, and the newer copy may carry more detail.
* **A play with nothing to show does not stall it.** An at-bat with no pitch in
  it starts, finds nothing, and hands straight on to the next one. It used to
  stop the queue dead, and the plays stranded behind it ran later, out of order.

The cap is four. If the animation ever falls behind the game by more than that,
the right thing is to skip to what is happening *now* rather than work through a
backlog of pitches that are already history — this is a live companion, and the
oldest waiting play is the one worth losing.

#### The batter leaves when his plate appearance does

A play ends, the screen holds on the result, and then it cuts back to the empty
strike zone waiting for the next pitch. If the plate appearance is over, the man
who was in the box has struck out or is standing on first — leaving him there is
the one thing that reads as a bug rather than as a replay, because the feed has
already said he is gone.

The feed says it directly, so nothing is inferred: an at-bat in progress carries
`kind: 'live'` and no outcome, and the moment it is over it carries what
happened instead. A strikeout, a walk and a double all take the batter off; the
fourth pitch of a seven-pitch at-bat leaves him standing there. The next play
puts whoever is up now back in the box.

#### Every swing swings: fouls, foul tips, swinging strikes

The swing is chosen from **the pitch being shown**, not from how the at-bat
ended (`swingOf()` in `play.js`, from the pitch's `outcome`). Keying it on the
result is what left the batter standing in his stance for every foul and every
swinging strike before strike three — mid at-bat the result is just "At bat".

| pitch | batter | ball | camera |
|-------|--------|------|--------|
| in play | contact swing (home-run swing if it left) | the tracked flight | follows it |
| foul | contact swing, no run | fouled back over the umpire | **holds on the zone** |
| foul tip, swinging strike | swing and miss | on past the plate, then gone | holds |
| ball, called strike, HBP | no swing | on past the plate, then gone | holds |

There is no catcher, so a pitch not put in play would otherwise come to rest in
mid-air where the mitt should be and hang there, spinning, through the
follow-through and the hold on the result. It vanishes there instead
(`vanishTime` in `play.js`); a foul vanishes at the backstop. The trail stays, so
the break can still be read. A ball in play stays on the field, and stops spinning
when it stops moving.

A foul has no flight in the feed worth rebuilding, so `ball/foul.js` flies a
generic one on the same physics as every other ball: 62–82 mph, 0–5° either side
of straight back, stopped at the backstop. The launch angle is **solved, not
drawn**: picture a 6 ft umpire standing straight up 4.5 ft behind the plate, and
the ball goes back 3–11 inches over his head. The variation is
seeded from the at-bat id and pitch number, so the same foul replays the same
way. Contact sounds take their foul tier (`contactVariantFor({ isFoul })`).

A foul tip is scored as a swinging strike and plays as one — the bat barely
touched it and the catcher held it.

Only a batted ball the **shown pitch** put in play is flown. Mid at-bat the
payload's `hit` is the latest event with hit data, which can be an earlier
tracked foul; before this a called strike after one replayed as a ball flying
into the outfield. A payload with no pitch outcome at all (the offline stubs)
keeps the old rule, including "a strikeout is a swinging one".

#### The bat

A bat is a solid of revolution, so it is **turned from a profile** in
`replay/player/bat.js` rather than shipped as an asset — the same reasoning that
makes the mound real geometry and the playing surface painted. The dimensions
are the description, and a lathe reproduces them exactly where a modelled bat
would be somebody's recollection of one.

Defaults are an ordinary big-league bat: 34 in long, 2.5 in barrel, 0.94 in
handle. The rulebook's ceilings are 42 in and 2.61 in and nobody swings them.
The profile, the wood colour and the grip are all constants at the top of the
file.

**It is parented to the bottom hand's bone**, so it follows the swing with no
per-frame work at all — and because it hangs inside the model, a left-hander's
mirrored scale mirrors the bat along with him for free. The bottom hand is the
one nearer the pitcher, and the one that finishes a one-handed follow-through:
in every swing clip the top hand opens and comes away first (0.1 to 0.2 s after
contact on a ball in play). The bat used to hang from the top hand, so it left
with the wrong one.

The grip was **measured, not guessed**. Both halves of it live in the bottom
hand's own local space, where they are constants rather than curves.

**Which way it points** is the *knuckle row*, not the line between the wrists.
A wrist bone sits at the base of the hand while the bat runs through the
fingers, so the wrist line is about 70 degrees off and the bat sat across the
forearms. With a fist closed round a shaft the four metacarpal heads lie along
it, and the two fists' knuckle rows come out parallel to within **1.3 degrees**
through contact on a ball in play — which is what you get when both hands hold
one straight object.

**Where it crosses the hand** is the middle of the closed fist: the centre of
the bottom hand's finger joints seen down that axis, 3.2 in out from the wrist.
The knob goes just past the bottom of that fist. Moving the bat between hands
left the contact times alone: the sweet spot at contact is within 0.5 in of
where the top hand had it in `batter_hit`, 1.3 in in `batter_homerun` and
2.6 in in `batter_swing_miss`, and its closest pass to the plate comes at the
same instant to within one 240 Hz step.

Bone space carries Mixamo's centimetres — one bone-local unit is 0.0328 ft — so
the bat is built in feet at true size and divided by the bone's own world scale,
read off the matrix rather than assumed, so rescaling the character cannot
silently resize the bat.

#### The bat drop

In `batter_hit` and `batter_homerun` the bottom hand opens too, as he leaves for
first, and the bat falls. `LETS_GO` in `player.js` holds the instant of each,
measured off the fingers: 1.465 s and 2.30 s, which is 0.4 and 0.9 s after
contact. The other clips never let go: `batter_hit_lefty` stops before that hand
opens, so a left-hander's hit and every foul finish with the bat in hand.

`replay/player/batDrop.js` solves the fall as a rigid rod with a round end at
the knob and one at the barrel. It leaves with the speed and turn the hand gave
it (the clip stepped 1/60 s before the release and at it), then gravity, bounce
and friction until it lies still, 0.5 to 0.7 s later. The knobs are in `DROP` at
the top of the file.

**It is solved once per clip, when the player is built, and looked up after
that.** Players are seeked, not advanced, so a bat falling by its own `dt` would
drift in slow motion and could not be scrubbed. The lookup takes the play's time
even past the end of the clip, because a batter holding his last frame can still
have a bat in the air. Once loose the bat is parented to a node on the
ground that is mirrored with the player, so a left-hander's drop is mirrored too; scrubbing back before
the release puts it in his hand again. `npm run selftest:batdrop` checks that
drops settle flat, stay above the ground and never jump.

#### A left-hander's home run trot

`batter_homerun` ends by jogging to first, so mirrored it jogged to third. The
steps are fine and only their direction is wrong, so `replay/player/runTurn.js`
turns the whole man 130° toward first as he takes them, for a mirrored batter
only. No keyframe is touched.

The turn is made between 2.7 and 3.6 s, while he stands on his front foot, and
about that toe, so the foot does not slide. It mostly cancels the mirrored clip
swinging him round to third: a left-hander's swing already finishes facing the
first base side. He leaves heading 47° to the first base side of straightaway
center, and first is at 45°. `RUN_TURN` in `player.js` holds the numbers;
re-measure them if the clip is replaced. The bat on the ground hangs off the
player's `ground` node, not the model, so it does not turn with him.

Left-handed hits still play `batter_hit_lefty` and stay in the box.

#### The glove

The pitcher wears a fielder's glove on the model's left hand. Unlike the bat it
**ships in `player.glb`**, as `Glove`, skinned 100% to `mixamorig:LeftHand`: a
glove is not a solid of revolution, and what decides its shape is how the hand
inside it moves, which is measured in Blender where the clips are. `player.js`
shows it on the pitcher and hides it on the batter, the same way it picks cap
or helmet. A left-handed pitcher is a mirror image of the model, so his is on
his right hand with no extra work. It takes `region_glove`, which `palette()`
gives one tanned-leather colour for every club: a glove is the player's own.

It is built by **`build_glove.py`**, a text block in `player_build.blend`; run
it to build or rebuild `Glove` in place. It works in the hand bone's own space
(centimetres, +y wrist to fingers, +z out of the palm, -x the thumb side),
where the glove is a constant shape.

* **Shape.** One closed surface lofted along a spine: straight up the palm,
  then turning 25° toward the palm past the knuckles, because a glove on a
  relaxed hand is cupped. Across the spine each of 26 stations is two half
  superellipses sharing a width — leather behind the spine, pocket in front —
  and the width follows a glove's outline: narrow at the heel, out to the tip
  of the thumb, a step back in, then up the edge of the web to the fingertips.
  Without that step the first version had the outline of a boxing glove. Three
  grooves down the back separate the four finger stalls, one more marks where
  the web joins the first finger, and a crease follows the thumb.
* **Size is the hand's swept volume, not its rest pose.** The pitcher's glove
  hand is never open: through his two clips its fingers travel up to 12 cm from
  where the T-pose has them. So every left-hand vertex is followed through
  `pitcher_idle` and `pitcher_pitch` in the hand bone's space, and each station
  is opened until all of them are inside it with 0.5 cm to spare — by up to
  1.95 cm behind the spine, 3.87 in the pocket and 1.01 in width over the
  drawn outline. Checked at full resolution afterwards: 933,480 samples (all
  5,186 hand vertices at all 180 frames), none outside. It comes out 28 cm
  long, 23 wide and 14 deep, which is a half-closed glove.
* **It fits those two clips and nothing else.** In the rest pose the straight
  fingers come through the grooves on the back. That is not a pose the pitcher
  is ever in, but a new pitcher clip with an open glove hand would need its
  name added to `CLIPS` at the top of the script and the glove rebuilt.

1,562 vertices and 114 KB. The forearm comes in through the closed heel, and at
the set position the ball hand goes into the pocket; both are meant to
intersect.

#### Moving a player: `replay/player/stance.js`

Every position and angle a player has lives in that one file, in **degrees and
feet**, with nothing else holding a copy. It is meant to be edited:

| knob | what it does |
|------|--------------|
| `BATTER.distanceFromPlate` | ft from the middle of the plate; larger = further off |
| `BATTER.depth` | fore/aft in the box; negative is toward the pitcher |
| `BATTER.facingRight` / `facingLeft` | degrees; open or close the stance |
| `PITCHER.alongRubber` | ft along the rubber from its middle |
| `PITCHER.depthOffset` | ft from the rubber; negative is toward second |
| `PITCHER.facing` | degrees |

`facing` is a rotation about Y and the models face **+Z** unrotated, which
points from centre field back toward home:

```
   0   toward home plate    (+Z)      90   toward first base  (+X)
 180   toward centre field  (-Z)     -90   toward third base  (-X)
```

So the pitcher is 0 — out at z = -60, looking in. A batter is side-on rather
than facing the pitcher, so a right-hander (third-base side, -X) is +90.

#### Left-handers are mirrored, their numbers are not

Every batting clip is a right-handed swing. Rotating one 180 degrees puts the
batter in the correct box but has him swinging **away** from the plate, because
rotation preserves handedness and a swing direction *is* handedness. So a
left-hander is drawn as a true mirror: `mirror: true` negates the model's X
scale.

The reflection is applied to the MODEL, inside the root's rotation. The
transform chain is translate x rotate x scale, and reflecting after the rotation
is the same as reflecting the finished right-hander across the plate's centre
line. Reflecting the root instead would mirror his position too and put him back
in the box he came from.

Three.js handles the rest of a negative scale on its own — it flips the winding
order at draw time and the normal matrix is an inverse transpose, so culling and
lighting stay correct.

**The number is the one thing a mirror gets wrong**, so `paintNumberPanel()`
takes a `mirrored` flag and draws the digits **backwards**; the model's own
mirror then turns them the right way round. Flipped twice is forwards. Verified
by comparing the two panels pixel for pixel: the mirrored one is an exact
horizontal flip of the normal one, 0 pixels differing.

Lefty pitchers get the same treatment from `PITCHER.mirrorLefties`. Set either
`mirrorLefties` to `false` if genuinely left-handed clips are ever supplied — the
stance then becomes a plain rotation and the number needs no pre-flip.

#### Uniforms are materials, not textures

The kit comes from `teams.js` — `primary`, `secondary` and `ink` — with home in
white, away in grey, and the club's colour on the cap, sleeves, trim and socks,
which is both accurate and the only thing that reads at the distances this
engine uses.

It is painted as **one material per region** (11 of them, assigned per face in
Blender off the bone weights that drive that face) rather than as a texture, and
that is not a stylistic choice. **This character's UV atlas is stacked.**
Measured on the exported mesh: the hand islands alone cover 92% of the atlas and
collide with every other region at 93–100%, and even the jersey and the trousers
share 42% of their texels — solo coverages sum to 181% of the available space.
Two regions sharing a texel cannot be given two colours, so a per-texel kit was
never possible here. A material needs no UVs at all, which makes the question
moot.

A first attempt did bake a per-texel region mask, and it failed twice in ways
worth recording: Blender's image save runs the buffer through colour management,
which turns an id of `1/255` into `0` (the PNG came back 100% zeros, so the mask
had to be written byte-by-byte by hand), and even once the ids survived, the
stacked atlas meant `hand` claimed 73% of the texels and painted over the torso.

**The number** is the one thing that genuinely needs a texture, and therefore the
one thing that needed usable UVs. The back-of-jersey faces get their own
projection — straight on from behind, normalised over that panel's own extent —
exported as `TEXCOORD_1` and read only by the `jersey_back` material. The panel
is the 182 faces between Spine1 and the neck; defining it by surface normal
alone put it across the small of the back, because that is where this mesh's
most strongly rearward faces are.

Numbers are **real**: the snapshot's `players` map is keyed by the same ids the
at-bat names, so `LiveGameScreen` joins them on and no request is added. A
player the map has not got yet leaves the jersey blank, which is the right
answer — a wrong number on a real player's back is worse than no number.

**The trim is a region too**, `region_trim`: a stripe down the outside of each
trouser leg, a band round each sleeve, a collar band and two lines of piping
down the placket. They are faces of `Jersey` and `Pants` that carry a different
material, so they need no UVs and no texture, and one design serves all thirty
clubs — only the colour changes. `palette()` gives it the club's `primary`,
home and away alike, the same as the cap and the belt it runs into. Against
road grey an orange or a red is close in lightness (SF 1.26:1, MIA 1.6:1, every
other club 1.67:1 or better) but nowhere near it in hue, which is how those
clubs' real road trim reads; on home white the worst is SF at 2.86:1. It is in
`CLOTH`, so it is drawn from both sides like the garment it is cut into. Adding
a region is three lines in `uniform.js` (`MATERIALS`, `CLOTH` if it is cloth,
and `palette()`); `player.js` builds its materials from whatever names the GLB
carries and needs no change.

**The sock stripes are `region_sock_stripe`**, two bands round each calf, cut
into the body's own shin. The sock is the club's `secondary`, so the stripe is
its `primary` — except where the two are too alike to show on each other.
`palette()` measures that as a straight-line distance in RGB and falls back to
white under 100: CWS (the same black twice, 0), SEA (navy on dark teal, 50) and
TOR (blue on navy, 59). The next closest pair is BOS at 178, so the threshold
has room either side. White is used on the road as well; it is the sock's
stripe, not the cloth's colour. It is not in `CLOTH` — the shin is body, drawn
from one side like the sock around it.

**The cap's bill is `region_cap_bill`**, separate from the crown's
`region_cap` so that the two can differ — and `palette()` gives them the same
`primary`. Which clubs wear a contrasting bill is a fact about each club that
`primary` and `secondary` cannot express: a `secondary` bill for all thirty
would be wrong for most of them. If `teams.js` ever carries it, that one line
is the place. `Cap` is therefore two primitives, which three.js loads as a
group of two meshes under the `Cap` node; `player.js` hides and shows the node,
so both go together.

#### The uniform is cloth, not paint

The kit used to be colour on the body segments, which read as coloured skin.
It is now real geometry over the body: `Jersey` (short sleeves, crew neck,
taken in at the waist and tucked in), `Pants` (knickers, tapered to the knee
and bloused over a cuff
band below it, high socks showing), `Belt`, and two pieces of headwear — `Cap`
and `Helmet` — all
skinned to the same 65-bone rig and exported in the same `player.glb`.
`player.js` shows the cap on the pitcher and the helmet on the batter. The
home side is white top and bottom and the road side grey (`#9fa4ab` — a
lighter grey read as white under the stadium light, so both teams looked like
the home team). The helmet's ear flap is on the model's left, which faces the pitcher for a
right-hander; a left-hander is a mirror image, so the flap follows.

How the cloth was built, in `player_build.blend`, so it can be rebuilt:

* **Shape.** Each garment is tubes lofted along bone axes (torso + two
  sleeves; pelvis + two legs). Each tube's radius at every station and angle
  is the body's own outer surface, found by raycasting inward against just
  that limb's faces, plus an ease — e.g. pants 1.6 cm at the waist, 3.3 at the
  knee, 0.9 at the cuff; jersey 0.8 where it tucks in, 2.6 through the body.
  The thigh and the torso are then **straightened** between hip and knee and
  between chest and belt, because this mannequin is hourglass-shaped and cloth
  that follows it looks sprayed on. Inner-thigh ease is capped at 1 cm so the
  legs do not web together. (The trouser leg was later taken in below the
  crotch, and the torso given a waist again — see the refit and the recut
  further down.)
* **Merge.** The tubes of a garment are joined with a voxel remesh (1.2 cm),
  Laplacian-smoothed, then Taubin-relaxed to take out voxel terracing.
* **Openings.** Waist, cuffs, hem and sleeves are cut with planes (clean
  hems); the neck is an elliptical hole with its boundary relaxed.
* **Weights.** Copied from the nearest point on the original body, then
  smoothed over the garment's own edges. The body is almost entirely rigid
  segments, so unsmoothed weights tear the cloth at every joint. The belt and
  the pants waistband are pinned to `Hips` so the belt stays level through a
  stride; cap and helmet are 100% `Head`.
* **The helmet is built by a script, `build_helmet.py`, stored as a text
  block in the blend.** Run it from Blender's Text Editor to rebuild `Helmet`
  in place. Two earlier versions failed. The first was the head grown outward,
  which came out a tall egg with a rim. The second was a superellipsoid
  (exponent 2.2) set high on the head, which read as bulbous. It had
  near-vertical walls, a pointed crown and a flat plank of a bill. The shell
  is now a true ellipsoid crown (exponent 2, so a steady curve; 11 cm up from
  172 cm) over a plan ellipse 22.4 cm wide and 28.8 cm long. The plan is
  egg-shaped (7%), so it is fuller behind than in front, like a real shell.
  Below 172 cm it drops as a barely tapering skirt to a rim. The rim is one
  smooth periodic spline in azimuth: the brow at 170.5, an arch over the ear
  on the open side, and down to 162.5 over the occiput with a small outward
  lip. On the pitcher's side it drops to the jaw at 157.5, and the flap curls
  in under the cheek. The bill is a crescent grown out of the front, 5 cm at
  the centre and tapering to nothing at ±62°. It follows the shell's plan
  curve, tilts down 20° and is cambered. The shell is 0.8 cm thick and the
  bill 0.6, both bevelled. The inside clears the head by at least 0.6 cm
  (1.4 cm to the outer surface), checked by nearest-point distance in rest
  pose; the script prints it. Both UV layers are seam-free (planar `map1`,
  constant `num_uv`), so the 6,154 vertices export as 6,154.
* **The cap is built by a script too, `build_cap.py`**, in the same local
  space and run the same way; it rebuilds `Cap` in place and can be run again.
  The cap it replaced was a smooth dome 2 cm over the head with a thick, wide
  bill, which read as a skullcap with a peak.
  * **Crown.** One sheet. Its foot is the head's own outline at the band,
    found by ray at each of 72 azimuths, plus 0.5 cm, made the same on both
    sides and smoothed. The band is a spline in azimuth: 170.8 cm across the
    front, 169.4 at the sides, 166.4 at the nape. From the foot each azimuth
    rises to the top at 183.3 cm (2.4 over the skull) on a superellipse, with
    exponent 2.8 in front and 2.2 behind — so the front panels stand up
    almost straight, the way a structured cap's do, and the back slopes. That
    difference in exponent is most of what makes it a cap and not a dome. Six
    seams, 1.2% deep, run from the band to the button; 72 columns puts one on
    each. No vertex is allowed within 0.3 cm of the skull. The foot is turned
    in to 0.08 cm off the head, with its ring marked sharp, so the cap's edge
    is an edge and nothing shows under it.
  * **Bill.** A thin solid visor, 7 cm long, 17.5 wide and 0.45 thick: a sheet
    bent like a piece of a cylinder (the sides 1.5 cm lower than the middle),
    tilted down 10°, cut to a visor outline in plan, with a rounded edge. Its
    root starts 0.2 cm inside the crown. 0.4 was tried first and put the root
    on the skull: the crown is only about 0.35 cm off the forehead.
  * **Button.** A flattened dome 1.5 cm across on top.

  1,443 vertices, from 2,444, and a mirror image of itself to the last digit.
  Nearest-point clearance from the head is 0.08 cm at the turned-in foot and
  0.19 at the bill, nothing inside; `anim_check` finds nothing inside in any
  clip either, as it should not — the cap and the skull above 160 cm are both
  on the head bone alone. The 72 sharp edges at the foot are the only splits
  on export (1,515 vertices).
* **Export with only the active scene.** The blend's second scene holds the
  stray `Cube`, and the glTF exporter includes every scene unless told not
  to. Use `use_selection` on `Player` and its children, `use_active_scene`,
  and `export_animation_mode='NLA_TRACKS'`. Re-exported that way, every other
  mesh and all seven clips come out byte-identical.
* **Give new UV layers real coordinates.** A fresh layer starts with every
  face unwrapped to its own square, which splits every vertex on export — the
  helmet went out at four times its vertex count until its UVs were set.
* **Under the clothes the body is gone.** The torso, thighs, hip, knee and
  shoulder joint shells, and the upper arm and shin where a sleeve or cuff
  covers them are deleted, so nothing pokes through in a swing. The head's
  painted cap faces are skin now that there is a real cap.
* **The number** moved to the new jersey: faces facing backward between
  x = ±13.5 cm and y = 124.5–148.5 cm take `region_jersey_back`, with the same
  `num_uv` projection as before (u right-to-left, v up, over 0.1–0.9).
* **The trouser leg was refitted, by `refit_pants.py`** (a text block in the
  blend, like the helmet's). The first loft straightened the thigh into a tube
  that kept a 9.5 cm radius from mid-thigh to below the knee, which is as wide
  as the blouse it was meant to gather into — so there was no blouse, only a
  balloon. The script scales each vertex radially about its leg bone, by the
  ratio of a target mean-radius profile to the measured one: untouched at the
  crotch (81.5 cm) and above, 9.6 → 8.4 cm above the knee, 9.3 → 8.0 at the
  knee, then back out to an 8.8 cm blouse at 44.5 cm. It moves vertices and
  changes no topology, so weights and regions survive it. No vertex is allowed
  closer than 0.4 cm to the **original** body, loaded from the pre-uniform
  blend because the body under the clothes is deleted here; 237 of the 4,791
  leg vertices hit that limit, and the excess is smoothed over the mesh so it
  does not print through as a lump.
* **The cuff is a band.** The old hem ring at 41.6 cm is pulled in to about
  half a centimetre off the sock and extruded 2.8 cm straight down, weighted
  100% to the shin, with the ring's edges marked sharp so the blouse meets the
  band on a crisp line. The band is placed by casting a ray **outward from the
  leg bone** to the calf. Casting inward from outside is the obvious way round
  and is wrong: on the inner side of the calf the ray meets the other leg
  first, and those vertices land some 20 cm from their own leg.
* **The trim is cut in by `cut_trim.py`**, also a text block. Selecting faces
  for a stripe on a voxel-remeshed garment gives a staircase, so each piece is
  a scalar field and a level instead: every edge that crosses the level is
  split there, the faces are split along the new vertices (`cut_iso`), and the
  faces on the inside take `region_trim`. A vertex within 0.8 mm of the level
  is taken to be on it, so no slivers. The splits interpolate weights and both
  UV layers; nothing splits on export beyond the new material's own boundary.
  * Trousers: |y − leg bone| < 1.5 cm on the outer half of each leg, waist to
    the bottom of the cuff band. A 3 cm stripe — wider than a real one, for the
    same reason the number is.
  * Sleeves: a 2 cm band, 1.2 to 3.2 cm in from the hem. It is set in because
    the undershirt sleeve below it is the club's primary as well, and a band
    at the hem itself just reads as a longer undershirt.
  * Collar: within 2 cm of the neck opening.
  * Placket: two lines 1.4 cm wide, centred 2.2 cm either side of the centre
    front, on forward-facing faces from the collar to the hem.
  * Socks, by `cut_sock_stripes()` in the same script, into
    `region_sock_stripe` on `Player_Surface`: two bands 2.5 cm wide and 2 cm
    apart, at 33.5–36 and 29–31.5 cm up the shin bone and perpendicular to it.
    That is the top third of the sock that shows (the cuff band ends at
    38.8 cm, the shoe's ankle shell starts at 12.4), where the calf is widest
    and a band covers the most area. 134 faces and 124 new vertices; no
    existing vertex moves, and the shin is weighted to one bone, so there is
    nothing for the clips to tear.

  All of them are symmetric about x = 0, so a mirrored left-hander is correct
  with no extra work. One trap: the meshes are in centimetres under a 0.01
  armature, so a face normal taken through `matrix_world` is 0.01 long and has
  to be normalised before it is compared with anything — the placket selected
  no faces at all until it was.
* **The jersey was recut, by `fit_jersey.py`** (a text block). Straightening
  the torso cured "sprayed on" and left a barrel: 35 cm wide and 29–31 cm deep
  all the way from belt to armpit, with sleeves that pinched in at the hem.
  Three things, all moving vertices or extruding an open edge, so the trim cuts
  and the number panel ride along untouched:
  * **Torso.** Each height gets a target half-width, front and back. x is
    scaled to the width and y is mapped from the measured front-to-back span
    onto the target one. The waist comes in to 16.6 cm half-width and 26 cm
    deep at 115–118 cm (from 17.6 and 29); the chest at 130 is 17.6 wide (from
    17.1) and 2 cm shallower, half off the front and half off the back; and a
    roll of cloth 18.1 wide is left standing over the belt at 106. It blends in
    over 103–106 cm, because below that the shirt is tucked in and has to keep
    fitting the waistband, and out over 131–136, where the armhole starts. This
    is a centimetre of waist either side, not the mannequin's own, whose
    half-width at that height is 6.5 cm.
  * **Gathers.** Nine vertical folds above the belt, `cos(9θ)` round the body,
    5 mm at 110 cm and gone by 127. Cosine is even in x, so they mirror.
  * **Sleeves.** 3.5 cm longer — the hem moves from 31 to 34.5 cm off the
    centre line and covers 69% of the upper arm, from 57%. The stretch (×1.44)
    is taken between 19.5 and 27.5 cm; the last 3.5 cm, which carries the trim
    band, is moved out whole so the band keeps its width. The hem's mean radius
    goes from 6.75 to 7.7 cm, the same as the rest of the tube, and its section
    is eased to a circle. Opening it further was tried first (8.8 cm at the
    hem) and reads as a bell on an arm 4.5–5 cm in radius. The hem is then
    turned: its ring is extruded 0.5 cm in toward the arm and 1.2 cm back up
    the sleeve, so the edge has a thickness.

  `anim_check` against the arms and hands: the count of jersey vertices inside
  an arm fell in six of the seven clips (the narrower waist is out of the way
  of an arm at the side — `pitcher_pitch` 180 → 144, `batter_swing_miss`
  268 → 252, worst frame of each). The one new contact is the longer sleeve in
  the batting stance, where 13 vertices at the front of the hem sit up to
  10 mm inside the bent arm.
* **Check a garment through the clips, not in the rest pose.**
  `anim_check.py` (a text block) poses every clip and counts garment vertices
  inside the body and body vertices outside the garment, and says where they
  are in rest space. It is what flagged **the top of the shin outside the
  trousers** at deep knee bends, by 22–28 mm in five of the seven clips: the
  shin was left in up to 50 cm, where the cloth over it is already blending
  toward the thigh while the shin itself is rigid. It is now cut off at
  45.2 cm, below which the trousers are weighted to the shin alone, and no sock
  vertex is outside the blouse or the cuff band in any clip (every second
  frame, 332 poses). What the check still reports is the calf meeting the back
  of the thigh at the deepest bends (the leg kick, the end of the swing) —
  cloth into cloth of the same colour, in the fold behind the knee, and there
  before the refit.

Cloth is one sheet with open hems, so `CLOTH` regions render double-sided — and
cast shadows from their back face only, or they shadow themselves in contour
rings. Two earlier stages are kept beside `player_build.blend` in
`assets/animations/`: `player_build_pre_uniforms.blend` and
`player_pre_uniforms.glb` (before any cloth), and
`player_build_pre_pants_refit.blend` (the cloth as first lofted — the file
the rebuild below starts from). Every step after it is a script stored in
`player_build.blend`, so the intermediate stages are not kept: each is a
4.5 MB copy of the whole file, every blend is in Git LFS, and the deploy
pulls all of LFS on every run. To redo a single step, rebuild from
`player_build_pre_pants_refit.blend` up to the step before it.

**To rebuild the refit and the trim**, open
`player_build_pre_pants_refit.blend`, append the text blocks `refit_pants.py`,
`cut_trim.py` and `anim_check.py` from `player_build.blend` (File → Append →
Text), and in the Python console:

```python
exec(bpy.data.texts['refit_pants.py'].as_string())
load_ref_body(r'<repo>\assets\animations\player_build_pre_uniforms.blend')
refit_pants(apply=True)      # apply=False is a dry run that returns the plan
trim_shin(apply=True)
exec(bpy.data.texts['cut_trim.py'].as_string())
cut_trim(apply=True)
exec(bpy.data.texts['anim_check.py'].as_string())
anim_check('Pants', body_materials={'region_sock', 'region_shoe'}, cover=(0.39, 0.46))
```

Run that way it gives `Pants` 7,833 vertices with 433 trim faces and
`Jersey` 7,842 with 692, no degenerate faces. The jersey recut goes on top of
that (append `fit_jersey.py` the same
way):

```python
exec(bpy.data.texts['fit_jersey.py'].as_string())
fit_jersey(apply=True)       # apply=False returns the plan; gathers=False leaves the folds out
```

which gives a `Jersey` of 7,952 vertices, vertex for vertex the one in
`player_build.blend`. `fit_jersey` is not safe to run twice — a
second pass lengthens the sleeves again — so run it once, in this sequence. The sock
stripes go on last, with the current `cut_trim.py`:

```python
exec(bpy.data.texts['cut_trim.py'].as_string())
cut_sock_stripes(apply=True)     # a second run finds nothing left to cut and changes nothing
```

That gives a `Player_Surface` of 10,583 vertices with 134 stripe faces — the
same points and the same faces as this file's, though not in the same order:
`cut_iso` walks a Python set of edges, so the vertices it creates are numbered
differently from run to run, and a mesh it has cut will not export
byte-identical twice. The cap is last and needs no backup to start from: run
the `build_cap.py` text block and it replaces `Cap` with the same 1,443
vertices every time. The glove is the same: run `build_glove.py` and it makes
`Glove`, or replaces it, with the same 1,562 (see The glove, above). Then save
it as `player_build.blend` and export as above — `Glove` is a child of `Player`
like the rest, so the same selection picks it up.

With all of it the GLB is 4.15 MB, from 3.95: 16 KB for the cuff bands, 101 KB
for the trim's cuts and its two extra primitives, 8 KB for the turned sleeve
hems, 20 KB for the sock stripes, 67 KB back from the cap, which is a thousand
vertices lighter than the one it replaced, and 114 KB for the glove. Every mesh
that was not touched, and all seven clips, still export byte-identical.

**Seeing a kit in the replay lab.** The built-in fixtures name no clubs, so
both players come out undyed grey. From the console:

```js
const { liveAtBats } = await import('/src/replay/ball/fixtures.js');
__replay.setFollowLive(false);
__replay.load({ ...liveAtBats[0], id: 'kit', homeTeam: 'LAD', awayTeam: 'SF',
                batterNumber: 17, pitcherNumber: 45 });
```

`half: 'top'` puts the batter in the road kit. Following has to be off: while
it is on, the engine takes a fixture that is already on screen for a repeat of
the same play and does not dress anyone.

#### Still rough

* The joint shells are the Beta character's articulation pieces. They are
  coloured to match whatever they join, so they read as part of the body rather
  than as black spheres, but hiding them leaves gaps at the elbow and knee.
* The pitcher's glove is a half-closed mitt: it has finger stalls and a thumb
  but no open pocket or lacing, and it never opens or closes. The batter has
  no batting gloves.
* The cloth is skinned, not simulated: it bends with the body but does not
  swing or wrinkle. The belt can lift off the waistband a little at the top of
  the pitcher's leg kick.
* The clips carry their root motion, including `batter_homerun`, which walks
  about 1.5 m out of the box. Fine under a camera that cuts to follow the ball,
  wrong if you ever lock on the plate.
* Only the batter and the pitcher exist. No fielders, no runners.

### Wall heights step, they never slope

A park's outfield wall height used to be interpolated between the numbers the
sheet lists — at the two foul lines and at centre — which drew a wall ramping
continuously from one to the next: 8 ft in centre easing up to 25 at the
right-field pole across the whole of right-centre. Almost no ballpark is built
that way. A real wall is a run of flat panels, and where the height changes it
changes at a seam, all at once — the Monster ends and the centre-field wall
starts, a bullpen fence begins. The step *is* the landmark, and sloping it away
invents a shape the park does not have.

So `park.js` holds height as **zones**, each a span of angle at one height, and
`heightSteps` records the angles between them:

* **Hand-authored parks** (`outlines.js`) take a zone per wall run, and a
  corner's height is the height of the run that *arrives* at it. That is how the
  outlines are written — Fenway's −7.5° corner is where the Monster ends, and its
  37 ft belongs to everything back to the pole, not to the wall beyond it.
* **Every other park** gets three zones from its three listed heights, stepping
  at the power alleys (±22.5°). Nothing in three numbers says where a seam is,
  and ±22.5 is the one choice the data itself suggests: it is where the other
  numbers are measured.
* A park of one height all the way round has **no seams at all**, and must not
  get one drawn at a power alley just because zones meet there.

The seam has to reach the *mesh*, not just the height function: the wall is a
ribbon joining consecutive boundary samples, so two samples half a degree apart
at different heights would be joined by a quad that ramps between them — a 3 ft
slope at 400 ft, which is the gradual change this is meant to remove. So the
boundary carries a **pair** of samples either side of every seam (`STEP_EPS`),
putting the whole change into one quad a couple of inches wide: Oracle Park's
17 ft step in right field comes out 1.7 in across, vertical from anywhere a
camera goes, and still real geometry rather than the degenerate zero-width quad
that sharing one sample would give.

`npm run selftest:parks` asserts all of it: that no park's height changes
anywhere but at a declared seam, that Fenway's Monster ends in one step rather
than a ramp, and that the seam is bracketed by two samples in the built
boundary.

### Rebuilding the ball

Not a replay of a recorded path — MLB gives four numbers and the flight is
reconstructed from them. A drag-free parabola is nowhere near: 108.4 mph at 27°
has a vacuum range of 635 ft against a tracked 428, so drag and lift account for
a third of the flight and a real integration is unavoidable.

**`distance` does not mean the same thing on every batted ball**, which is the
trap the whole solver is built around. It is a landing point on a home run, the
fielder's position on a lineout, and bounce-and-roll on a chopper. So the solver
decides which it is looking at from the physics, never from the label — a
mislabelled `trajectory` then cannot produce a broken replay:

| | when | what it does |
|---|---|---|
| **intercept** | the ball outflies `distance` even with zero lift | fly the natural arc, stop there — that height *is* the catch |
| **carry** | `distance` is inside the spin bracket | solve backspin so it lands exactly on the number |
| **caught** | the feed says it was caught, but the fielding coordinate is out of reach | fly the arc that was measured and report the disagreement |
| **ground** | no backspin could carry that far | fly to first contact, then solve rolling friction |

`caught` exists because of real data. Across three real games every pop-up fell
through to `ground` and was rolled across the infield to reach a fielder's
coordinate — one of them a 67.7 mph ball hit at 80 degrees, straight up, skidding
sixty-five feet over twelve seconds. A caught ball never touches the ground, so
it must never reach that branch. `solved` then only flags a miss bigger than the
greater of 10 ft and 5%, because most of these are off by four to nine feet,
which is coordinate noise on a ball nobody measured landing.

**The play does not end when the ball lands.** A `carry` ball keeps going after
touchdown — it bounces and rolls until friction stops it or it reaches the wall.
Ending the path at first contact made every fly ball stop dead on the grass,
which was the most unnatural thing the replay did. The landing point stays
exactly on the tracked number; the roll past it is simulated, because nothing in
the feed describes it, and that split is why the result carries `tracked` (what
the data pins down, and where the marker goes) separately from `rest` (where the
ball finally stops).

Two things bound the roll. Past the fence the ball is in the **seats**, where it
hits chairs and people, barely bounces and stops within a few feet — without
that a home run kept bouncing another ninety feet through the bleachers. And a
ball caught on the fly does not roll at all: `caught` is the one place an
outcome *label* is allowed to steer the reconstruction, because it is a fact the
feed states rather than a guess about physics, and without it every routine fly
out trundled thirty feet as though it had been dropped.

A 99 mph liner at 8° with distance 121 comes back as a catch 9.6 ft up at the
shortstop, and nothing told it there was a shortstop.

The solved backspin is the model's own honesty check. If the drag is wrong the
ball still lands in the right place — the solve hides the error by compensating
with lift — and the only symptom is a spin no bat produces. That is what caught
the original `Cd = 0.35`: a 428 ft home run needed just 995 rpm. At the
calibrated 0.385 it needs 1822, and 100 mph at 30° carries 393 ft.

Direction always comes from `hit.coordinates`. Magnitude is the **larger** of
`totalDistance` and the coordinate's own distance — not `totalDistance` on its
own, which is wrong on exactly the balls that never leave the ground.
`totalDistance` is a projected carry: meaningful for a fly ball, poor for a
chopper, where it comes back well short of where the ball was actually fielded.
The coordinate is not a projection — a fielder stood there and touched the ball,
so the ball reached at least that far. Preferring the stated number had ground
balls stopping dead in the middle of the infield, short of the fielder who threw
the runner out.

Sidespin is deliberately not modelled: nothing in the feed measures it, and a
hook nobody recorded would be invented data.

```bash
npm run selftest
```

Runs every stub at-bat end to end and prints mode, carry, catch height, hang
time, apex and solved spin, with the physics checks in front of it.

### Pitches

A weaker problem than the batted ball, and it matters that the difference is
stated. A batted ball comes with exit velocity, launch angle and a distance —
enough to pin a flight down. A pitch comes with two things: where it crossed the
front of the plate, and its release speed. No release point, no acceleration, no
spin; none of the nine parameters a full Trackman record carries.

So the pitch is a **fit, not a simulation**. The release point is assumed (6.4 ft
of extension, 5.8 ft high, offset toward the throwing arm) and the launch
direction is solved by shooting until the ball — flown under the same drag and
Magnus model as a batted ball — arrives exactly at the recorded plate location.
What is real is where it ends up and how long it took. What is assumed is where
it started and how it broke on the way.

Spin comes from a per-pitch-type table and is entirely invented, because the
feed has none. It is there because a curveball and a four-seamer arriving at the
same spot along identical paths look wrong, and the feed does say which is
which. It changes the *shape* of the path and nothing else: the solve adjusts
the release direction until the ball reaches the recorded location whatever the
spin does en route.

**The sign of `plate.x` is not guessed.** `server/projection.py` establishes it
empirically — 9 of 9 hit-by-pitches to right-handed batters had pX < 0, so
negative pX is the third-base side, which is this engine's `-X`. It maps
straight across with no flip, and the crossing mark in `src/replay/strikezone.js`
uses the same convention.

### A ball in play arrives twice

GUMBO sends two updates when a ball is put in play, and the first one is a trap.
Captured verbatim off the replay stream (Yandy Díaz, TB @ ATL, 2026-09-10):

| | first update | second update |
|---|---|---|
| `result` / `kind` | `"At bat"` / `live` | `"Single"` / `hit` |
| exit velo, launch angle, distance | 94, 8, 163 | 94, 8, 163 |
| `hit.coordinates` | `{ x: null, y: null }` | `{ x: 83.49, y: 119.57 }` |
| `hit.trajectory` | `null` | `"ground_ball"` |

The first update already carries everything the solver needs to build a
flight — and no landing coordinates. So it built a perfectly confident 163 ft
ground ball to **dead centre**, played it, and a second later the real update
landed and it played again, to left field where the ball actually went. Two
replays of two different plays, one of them fiction.

`isAwaitingDetail()` holds the engine back while the ball is in play and the
play is not closed out. `kind` is `"live"` for exactly as long as GUMBO has not
resolved it, and the outcome and the coordinates land together when it does, so
waiting on that is waiting for the whole truth rather than for one field. The
gate returns before `loadedKey` is touched, which is what makes the second
update register as new.

It is deliberately **not** keyed on the coordinates being absent: once a play is
complete, missing coordinates mean the ball genuinely was not tracked, and
holding out for data that will never come would mean never showing it.

Measured over one real game's stream: 143 loads without the gate, 123 with it,
and all 20 removed were balls in play being flown to dead centre. Every single
one — this was not intermittent.

### Reloading only when something changed

`engine.load()` compares a **content key** — at-bat id, result, pitch count, the
last pitch's plate location and velocity, and the batted-ball figures — and does
nothing when it matches what is already loaded.

Without it a live game replayed the same pitch on a loop. The app hands the
engine a fresh at-bat *object* on every backend poll, because the snapshot is
re-parsed JSON and nothing survives by identity, and a live game polls every
eight seconds — so the replay restarted from the top every eight seconds until
the next pitch arrived. Pitch count is in the key deliberately: during an at-bat
the id stays the same while pitches are appended, and a new pitch should replay.

One consequence worth knowing: re-selecting the at-bat you are already on will
not restart it. `play()` is the control for that.

### One clock

A pitch and a batted ball are the same ball on one timeline: it leaves the hand,
crosses the plate, and either finishes in the mitt or comes off the bat. `play.js`
splices them so the trail is continuous, the transport scrubs across contact, and
the camera has a real moment to cut on.

The clock starts before the ball does and runs on after it — `t = 0` is the
first frame of the wind-up, the ball is released at `path.releaseTime`, and the
tail leaves room for the follow-through. See **The play is longer than the
ball**.

Contact is the join, and the batted ball launches from the point the pitch
actually crossed — including its height, so a ball hit at the knees starts at
the knees. Distances are still measured from the world origin (the back point of
the plate, which is what MLB measures from), so moving the launch point does not
move the landing point the solver is aiming at.

### The strike zone

Drawn **flat**, on the plane where pX / pZ are measured — the front edge of home
plate — with MLB's 3x3 grid on it. The zone is a two-dimensional judgement: a
pitch is a strike on the strength of one crossing. Drawing it as a box invented
a depth the rule does not have and read as a floating crate from any angle off
the catcher's line.

When the pitch arrives it leaves a **temporary mark** where it actually crossed.
Temporary matters: a mark that stayed would still be sitting in the zone during
the next pitch, claiming to describe it. It holds for 1.5 s, fades over the next
1.2 s, and is cleared outright when the engine goes idle.

### Idle

The engine spends most of its life in `idle`: the strike zone, framed from the
catcher, nothing moving, waiting for the next pitch to arrive on the feed. A play
runs, holds on its result for a beat, then drops back to it — and if the plate
appearance ended, the batter comes off with the ball. A pitch that was never put
in play has no contact time, so the camera never leaves the plate — which is
right: a called strike is watched from behind the plate, not chased into the
outfield.

Going back to idle is also where the queue is drained: if a play arrived while
this one was running, it starts here instead.

### Cameras

`catcher` is the default and the only preset that is **locked**. Locked does not
mean parked: it hands the camera to a director that works the play the way a
broadcast does. It holds the catcher's view — behind the plate at a crouching
catcher's eye height, strike zone framed — through contact so you see the ball
leave the bat, then swings back to a high camera behind home and tracks the
ball, narrowing its field of view as the ball gets further out.

The zoom is a real zoom. The camera stops moving once it reaches its anchor and
changes focal length instead, which is what a camera operator does and what
keeps the shot stable; flying the camera alongside the ball looks like a video
game and destroys any sense of how far the ball actually went.

<kbd>L</kbd> cycles three camera modes: `catcher` and `centerfield` (both
driven by the director) and **free roam** (`src/replay/freeroam.js`), a fly
camera rather than an orbit — WASD/arrows move level with the ground, drag
looks (grab-the-world), Space/Shift+Space go up and down, the wheel zooms the
lens, and <kbd>B</kbd> keeps the camera turned on the ball from wherever it is
until a drag or another B. Free roam starts from wherever the director had the
camera, so switching never jumps; its input listeners only act while it is on,
so the director modes keep Space for play/pause and the page keeps its wheel.
The lab's lock checkbox is director (checked) vs free roam.

It aims at the strike zone, not down the field. Aiming at the rubber looks like
the right idea and is not: the camera sits above a zone only eight feet away, so
the two directions differ by about 12°, and framing the mound pushes the bottom
of the zone off the screen.

**Settings → Replay → Camera** picks the shot every play starts from: **Behind
the plate** (`catcher`) or **Broadcast** (`centerfield`) — the TV shot from out
past the centre-field wall, high, on a 2.6° lens, looking in over the pitcher's
shoulder at the batter. It sits a little to left-centre so the pitcher stands to
one side of the plate. Its near plane is 40 ft: through a lens that long at
440 ft, the default half-foot leaves the depth buffer too coarse to keep the
chalk off the dirt. On a ball in play the broadcast shot **cuts** to the same
high tracking camera the catcher's shot glides to, as television does — gliding
from centre field would fly the camera the length of the park.

The broadcast shot is the first camera to look back toward home. What it finds
there is the backstop wall and the plain dark ground beyond it, **and that's
deliberate**. A painted crowd once filled that space: a lower bowl of seats and
people rising behind the plate. From 440 ft through a 2.6° lens it read as
noise, not a crowd, and it cheapened the shot. The empty ground behind the
fence is cleaner, so the stands were removed. The walls carry a little light
of their own, because the backstop's field side faces away from the sun and
went black from centre field.

**Settings → Replay → Zoom** (0.6×–2×) is also a real zoom, of whichever shot is
chosen: the lens narrows or widens, the camera stays where it is.
**Day or night** is Auto by default: MLB marks every game `day` or `night`
(`dayNight`, passed through by the backend) and the park is lit to match — with
no such field, a start from 5 pm on counts as night. Day and Night force one for
every game. Night darkens the sky and fog and swaps the sun for the lights — a
key high over home plate, so shadows drop short, plus a shadowless fill from the
far side. The lights live on the field, so a new park is told again.

A change of ballpark re-solves the play on screen in place. It used to restart
it from the wind-up, so a venue that arrived after the play began showed it
twice.

Outside full screen the stage is never taller than the window can show under the
header (`max-height` on `.viewport__stage`). On a wide window it goes a little
wider than 16:9 rather than running off the bottom; the engine sizes from the
mount, so that is just more field at the sides.

The home-plate area carries a second, sharper copy of the surface —
2048 px over 64 ft, four times the base texture's 8 px per foot. From any other
camera the base is plenty; from the catcher's, the batter's-box chalk turns into
blocks without it. Its edges are alpha-faded so the join does not announce
itself, and it stops short of the mound, which samples the base texture.

### The replay lab

`field.html` runs the engine on its own, with no auth gate and no backend:

```bash
npm run dev
```

Then open `/field.html`. It has a transport with a scrub bar, the camera lock,
and a readout of what the solver decided — mode, landing point, catch height,
apex, hang time and solved spin.

**Real games.** Pick a date and a game and the lab pulls that game's at-bats
from the same backend the app uses, so an at-bat selected there is byte for byte
what the live feed would hand the engine — no fixture path, no special case.
Needs the backend up:

```bash
python server/app.py
```

Without it the picker says so and falls back to the built-in fixtures. Only
games that have been played carry tracked at-bats, so the list is filtered to
final and live ones. Markers in the at-bat list: **◆** has a batted ball, **·**
is a pitch only (a walk or a strikeout), **○** is a fixture with no coordinates.

<kbd>1</kbd>–<kbd>5</kbd> camera presets (2–5 start free roam there) ·
<kbd>space</kbd> replay · <kbd>L</kbd> next camera mode · <kbd>T</kbd> the raw painted layout texture, which is the
fastest way to check the field against a photograph since everything except the
mound is decided in that one image.

## Mounting the replay engine

Everything you need is in `src/components/ReplayViewport.jsx`; its header comment
is the authoritative version of this section.

```js
const mount = document.getElementById('replay-viewport');
mount.addEventListener('barrels:atbat', (e) => engine.load(e.detail));
engine.attach(mount);
window.BarrelsReplay.setEngineReady(true);
```

* The mount is **always empty on the React side** — React never renders children
  into it, so the engine can `appendChild` a canvas and own it outright.
* It is `position: absolute; inset: 0` inside a `16 / 9` stage with
  `overflow: hidden`. Size the renderer from a `ResizeObserver` on the mount; the
  surrounding layout never depends on the engine's size, so nothing reflows when
  it appears.
* `window.BarrelsReplay` exposes `getMount()`, `getStage()`, `getCurrentAtBat()`,
  `getStagedAtBat()`, `getCurrentPark()`, `isFollowingLive()`, `getView()` and
  `setEngineReady(bool)`.
* Selection changes arrive as bubbling DOM events on the mount: `barrels:atbat`
  (an at-bat to play, with an `eventId`), `barrels:stage` (following live: who
  is up, shown between plays and never played), `barrels:quality`
  (`'low' | 'medium' | 'high'`),
  `barrels:sound` (bool), `barrels:park` (`{ venue, home }`),
  `barrels:camera` (`'catcher' | 'centerfield'`), `barrels:zoom` (number,
  1 = stock), `barrels:night` (bool) and
  `barrels:follow` (bool). Camera, zoom and night are also readable from
  `window.BarrelsReplay.getView()`, which the engine reads on attach. So is the
  play or the stage: following, the engine stages the at-bat in progress and
  plays nothing; not following, it plays the picked at-bat.
* The engine answers with `barrels:moment` — `{ pitch, contact, landed,
  awaiting, id, busy }`: what the play on screen has revealed, its `eventId`,
  and whether anything is playing or waiting its turn.
* `barrels:follow` says whether the app is following the live game, and decides
  what an arriving at-bat means: queue it behind the play already running, or
  replace that play because the viewer picked this one by hand. It is sent
  before the at-bat it goes with — see **Plays queue**.

### What the engine receives

Real tracked data, live:

```json
{
  "id": "ab-23", "inningLabel": "T4",
  "batter": "Gunnar Henderson", "pitcher": "Freddy Peralta",
  "batSide": "L", "pitchHand": "R",
  "result": "Lineout", "kind": "out",
  "exitVelo": 87.6, "launchAngle": 25, "distance": 322,
  "hit": {
    "launchSpeed": 87.6, "launchAngle": 25, "totalDistance": 322,
    "trajectory": "line_drive", "hardness": "medium", "location": "8",
    "coordinates": { "x": 153.94, "y": 72.79 }
  },
  "pitches": [ { "type": "Four-Seam Fastball", "velo": 93,
                 "plate": { "x": 0.255, "z": 2.10, "szTop": 3.329, "szBottom": 1.68 } } ],
  "hasReplay": true
}
```

* `hit.coordinates` is MLB's landing grid: ~250×250, home plate near
  (125.4, 203.5), ≈2.29 ft per unit. `PlayerCard.jsx` converts it for the spray
  chart if you want a worked example.
* `pitch.plate` is the plate crossing in feet plus that batter's strike-zone
  bounds.
* `hasReplay` is true only when a batted ball has landing coordinates, so it is a
  safe gate for offering playback.

## Home screen

Entering the app lands on **Home**, not on whichever game is next: a scorebug
for an arbitrary game is a poor first impression. From the top
(`HomeScreen.jsx`):

* where the latest home runs landed, each one a way into its replay
* today's games, live ones first and favourite clubs ahead of those
  (`TICKER_LIMIT` caps them at six, one row on a wide window)
* the league leaders

### Where the home runs landed

A field seen from overhead with a list beside it (`HomeRunField.jsx`), and a
switch for whose home runs it shows:

* **Latest day.** Every one from the newest day whose games have all finished,
  longest first, so the picture does not change during an evening. A day with
  fewer than twelve borrows from the days before it, and the page says which
  days it covers.
* **Home run leaders.** Every one this season by the top five hitters. Picking a
  hitter in the list changes whose are on the field.

It opens on the latest day, unless that was over a week ago; then it is the
winter, and it opens on the leaders. The choice is kept in the app's state, so
coming back from a game finds the same view.

`server/home_runs.py` serves both (`/api/home-runs` and
`/api/home-runs/leaders`). The latest day comes from each game's own feed,
asked for by field: about 3 KB a game instead of 1 MB, and the same numbers the
replay uses. The leaders' come from one Statcast search, because their games
would be about two hundred feeds; the few home runs Statcast has only part of
are filled in from the feed.

Thirty parks' home runs are drawn on one field, the replay's stand-in park (330
feet down the lines, 400 to center), so a ball that cleared a near fence can
land inside this one. The hit coordinates give the direction and the measured
distance gives the length (`data/homeField.js`).

Pointing at a row or a ball names it on the field. Choosing one plays it over
the page (`HomeRunReplay.jsx`), on the player card's replay face; see
[Season hits, each one a replay](#season-hits-each-one-a-replay). The field is
left out of the accessibility tree, since the list says the same and works by
keyboard.

### Favourite teams

Settings → **Favorite teams**: all thirty clubs as logos, click to follow. This
is a question about which badge you recognise, so a dropdown of names would be
the wrong control even though it is less markup.

Favourites are **persisted** (`localStorage`, under `barrels:favorites`, in
`src/data/favorites.js`); a set of favourite teams you have to re-pick on every
reload is not a feature, it is a chore. So are the rating scale, recent player
searches and whether the splash has been seen. Everything else is
session-local by design.

* Stored as the feed's own abbreviations (`NYY`, `LAD`) — the same key `TEAMS`,
  the logos and the team colours already use, so a favourite needs no lookup
  table of its own.
* **Order is the user's.** Kept in pick order rather than sorted: for anyone
  with two or three it reads as a ranking, and the first is labelled *main*.
* Capped at `MAX_FAVORITES` (6). At the cap, picking another **drops the oldest**
  rather than refusing — refusing is the behaviour that needs explaining in the
  UI, dropping is what the person clicking a new club plainly meant.
* Every stored entry is re-checked against `TEAMS` on read. Storage outlives the
  code that wrote it, and a club that gets re-abbreviated (the A's have already
  done it once) would otherwise sit there forever matching no game.
* Reads and writes are wrapped: Safari in private mode *throws* on storage
  access rather than returning null, and an embedded frame can have it blocked.

They surface in two places: their games come first on the home page (a stable
partition, not a sort — the schedule arrives in a deliberate order and a
favourites-only comparator would scramble the rest of it), and they are starred
and lifted to the top of each section on the schedule.

### League leaders

Deliberately sabermetric. statsapi's `leagueLeaders` categories stop at OPS and
WHIP; `stats=sabermetrics` is the only place it exposes these:

| | hitting | pitching |
|---|---------|----------|
| | **WAR** wins above replacement | **WAR** |
| | **wRC+** park-adjusted offence, 100 = average | **FIP** strikeouts, walks and homers only |
| | **wOBA** weighted on-base average | **ERA-** park-adjusted, 100 = average |

Two things about that endpoint, both established by probing it rather than
assuming:

* **Its sort order cannot be trusted.** `war` and `eraMinus` come back
  descending while `fip` and `xfip` come back ascending. Taking the first rows
  of an `eraMinus` request produced a leaderboard of 131, 121, 111 — the three
  *worst* qualified pitchers, since lower is better and 100 is average.
  `leaders.py` pulls the whole pool and sorts by each stat's own polarity.
* **The pool is already qualified** — a 250-row request returns 54 pitchers, all
  135+ innings, so no two-inning reliever tops a rate board.

Values arrive as long floats (`war` 8.65609) and are formatted server-side, next
to each stat's definition: WAR to one decimal, FIP to two, wOBA as `.398`.

Cached for 10 minutes with the same stale-serving contract as the scoreboard —
these move once a day at most, and an upstream blip should not empty the page.

### Exploring a board in full

Each board carries a **See top 50** footer that opens that category as its own
page: fifty names, each with a headshot, each one click from their card.

With no `?season=`, the leaders are the last season played, as on a player
card: from New Year to Opening Day that is last year's.

`/api/leaders` takes `?per=` (default 5, clamped to 50). The board is always
*built* at fifty and sliced per request, so the home page's five and the full
page's fifty come out of one cache entry and one set of upstream calls —
expanding a board costs nothing upstream. The pitching pool is smaller than the
hitting one (statsapi qualifies ~54 pitchers against ~137 hitters), so a
pitching board can legitimately run out before fifty and the page says how many
it is showing.

The full page is a screen rather than an expand-in-place: at fifty rows, three
boards side by side stop being scannable. It is reached only from Home, so it
keeps Home's nav pill lit rather than leaving the header blank.

### Player cards from the leaderboards

Clicking a leader opens the same player card every other name in the app opens
— see [Player cards](#player-cards). Players in the current game come free with
the snapshot; anyone else is fetched from `/api/player/<id>`, so the name is
never a dead link. Those cards drop the batted-ball and spray-chart blocks,
which describe tracked contact in one specific game and have nothing behind
them here.

## Player cards

Any player name in the app opens their card: box score rows, both names on an
at-bat, the "at bat" line on the scorebug, and the league leaderboards. It is a
modal over whatever you were looking at — the feed keeps streaming behind the
scrim, nothing navigates, and closing returns focus to the name you clicked, so
you land back in the game exactly where you left it.

`PlayerName.jsx` is the single place a name becomes a card. Give it a
`playerId` and it renders the control; give it none and it degrades to plain
text, because a dead link is worse than a label.

The card has two faces. The front is deliberately thin — headshot, identity,
four ability bars, an overall — and everything statistical is on the back,
reached with one control in the footer. Both faces are always in the DOM, so
the hidden one carries `inert` and the focus trap skips it.

A card shows the last season with games in it (`season_phase.latest_played`):
the one under way, or until Opening Day the one before. Player search's ratings
go by the same, so they match the card.

### Two-way players

MLB lists one (`primaryPosition` TWP: Ohtani). His card has a Hitting /
Pitching switch. `/api/player/<id>` sends his hitting where any hitter's would
be and his pitching in `pitching` (`app._pitching_side`), and
`src/data/twoWay.js` hands the card one side in the shape of an ordinary
hitter's or pitcher's. Both sides show his WAR from each and together. His
pitching WAR is asked for by name, because the sabermetrics board lists only
qualified pitchers. A list opens his card on its own side (`openPlayer(id,
side)`), and so does a comparison. In a game he pitches and bats in, the box
score lists him as the DH, so the snapshot goes by `twoWay` rather than that
day's position to keep his pitching lines.

### The look

A perforated stamp, 388x606, navy and gold on cream — built to its own design
comp rather than to the app's own palette, and deliberately so. **The card does
not follow the theme.** It reads as a physical object laid on top of the app,
and a printed card is navy-and-gold in a dark room too, so every colour comes
from the `--card-*` tokens and there is no dark variant.

**Front.** A dark photo panel carries the cut-out portrait, with the club
abbreviation, position and season repeating on the diagonal behind it the way a
stamp's security tint runs under the image. The overall sits in a rotated
diamond; the season stacks as `20`/`26` down the right edge. Below, a navy plate
with the name and the four ability ratings as bare numerals — at this size a
number reads faster than a bar, and it leaves the photograph the whole card.

**Back.** A navy header repeats the diamond and the name, then gold-ruled
sections over cream: bio as label-and-value on one line, two pairs per row, hung
on a dotted rule like a printed form; stats as four-across tiles, filled for the
season line and outlined for the expected line so the two read as different
kinds of number. Tiles carry an optional third line for units — a card has no
room to write "89.2 mph" at 19px, and a label of "EV MPH" reads as one garbled
word.

The comp also lays out splits, career-by-year, contract and service time, and a
scouting note. **None of those are rendered**, because nothing in this app's
data flow supplies them and an invented scouting note is still an invention.
What is there — bio, season line, expected/plate-discipline, arsenal, speed and
defence, this game's batted balls — is all real.

### Typefaces

Two families, self-hosted from `public/fonts`:

| | |
|---|---|
| **Barlow Condensed** 700/800 | names, ratings, every stat value. Condensed is what lets a 32px name fit across a 388px card. |
| **Archivo** variable 100-900 | every uppercase, letter-spaced label. Holds its shape at 7.5px where most faces mush. |

Extracted from the design bundle rather than loaded from `fonts.googleapis.com`:
the rest of the app ships no external assets (see `Icons.jsx` — no icon font, no
CDN), and a card rendering in a fallback face while a third party is slow is a
card with the wrong *proportions*, not merely the wrong font. Archivo is a
variable font, so three weights cost one file. Both are split latin /
latin-ext, and the ext subset is not decoration — it carries the accents in
Díaz, Báez and Jesús. 142KB for six files.

### Two sizing traps, both hit in practice

* **`max-width: 100%` does not clamp a centred grid item.** The modal centres
  the card in an auto-sized track, the track grows to fit a 388px card, and
  `100%` then resolves to that same 388px. On a 375px phone the card sat wider
  than the screen. It is sized against the viewport instead — and against a
  third ceiling that holds the 388:606 proportions once width is binding,
  because a card that goes tall and thin stops looking like a card.
* **`backface-visibility` is not inherited.** Every element carries its own and
  the default is `visible`, so a descendant that establishes its own rendering
  context — a drop-shadowed portrait, a z-indexed badge — is composited
  separately and judged on *its* value, and paints through the back of the card
  mirrored on top of the stats. Naming them explicitly is the direct fix; the
  face pointing away is *also* taken out of painting with `visibility`, delayed
  to the midpoint of the flip so the swap happens while the card is edge-on.
  The second mechanism is what actually guarantees it, and it covers any
  filtered child added later.

**`backface-visibility` is not inherited.** Every element carries its own, and
the default is `visible`. A descendant that establishes its own rendering
context is composited separately and then judged on *its* value rather than the
face's — so the drop-shadowed portrait and the z-indexed overall badge kept
painting through the back of the card, mirrored, on top of the stats. Naming
them explicitly is the direct fix; the face facing away is *also* taken out of
painting with `visibility`, delayed to the midpoint of the flip so the swap
happens while the card is edge-on. The second mechanism is what actually
guarantees it, and it covers any filtered child added later.

### Headshots

`data/headshots.js` builds the URL from the MLBAM person id, which already
arrives on every box-score row, at-bat and leaderboard entry. No image files
are stored and no per-player URL is hardcoded. Two variants: `cutout` (the
silhouetted portrait, which is what makes the card look like a card, since it
composites over the club's colours) and `spot` (round crop, for a small inline
avatar).

**The trap, verified against the live CDN:** an unknown id does **not** 404.
Every variant answers `200` with MLB's own generic silhouette. So an `onError`
handler cannot detect "this player has no photo" — it only fires on a genuine
network failure. What actually keeps a placeholder out of the UI is the id
check: `mlbHeadshotUrl` returns `null` for anything that is not plain digits,
which is also how the offline stub players (ids like `p-11`) fall back to
initials instead of quietly rendering a stranger's silhouette.

The big cut-out loads eagerly. It is the subject of a dialog the user just
opened, and `loading="lazy"` left a shimmer where the player should be.

### Ability ratings (v2)

Every attribute on the card answers one question from at most three Statcast
inputs with published weights, and is shown two ways from one number: a
**percentile** against the major-league pool (the default) or a **20–80
scouting grade** (`50 + 10 × z`, rounded to 5). The card back draws them as a
wheel — one equal slice per attribute, pushed out by its rating — with a row
per attribute underneath carrying the exact number and its band.

| group | attribute | question | inputs (weight) |
|---|---|---|---|
| Hitting | Raw Power | How hard can he hit it? | bat speed .5, best-half exit velo .5 |
| | Game Power | How often does power turn into damage? | barrel/BBE .40, xISO .35, pulled air .25 |
| | Contact Quality | What is each ball in play worth? | xwOBAcon |
| | Contact Consistency | Does he square it up at a useful angle? | squared-up/contact .5, sweet-spot .5 |
| | Bat-to-Ball | Does he avoid swinging and missing? | zone contact .5, whiff (inv) .3, K% (inv) .2 |
| | Swing Decisions | Does he swing at the right pitches? | chase (inv) .5, BB% .3, meatball swing .2 |
| Baserunning | Speed | How fast is he? | sprint speed |
| | Baserunning | Does he create value on the bases? | baserunning run value per opportunity |
| Fielding | Range (IF, OF) | Ground covered, for his position | range runs per 1000 outs, within position |
| | Arm (IF, OF) | Strong and useful? | arm strength .5, arm runs per 1000 outs .5, within IF/OF |
| | Jump (OF) | First step on a fly ball | feet vs average in the first 3 s |
| | Framing / Blocking / Throwing (C) | | run values per 1000 pitches; pop time .5 + throwing runs .5 |
| Pitching | Velocity | How hard does he throw? | fastball velo |
| | Stuff | How good are his pitches on velocity, shape and release alone? | the Stuff model's runs per 100 pitches, usage-weighted (see below) |
| | Bat-Missing | Does he get whiffs? | whiff .5, zone contact (inv) .3, K% .2 |
| | Chase | Swings outside the zone | chase induced |
| | Command (proxy) | Does he hit his spots? | BB% (inv) .55, edge% .45 |
| | Contact Management | Is contact against him weak? | xwOBAcon (inv) .5, barrels (inv) .3, GB% .2 |
| | Arsenal Depth | How many good pitches? | effective pitches (usage entropy) × share above league for type |

Pull and fly-ball / ground-ball rates are **tags** ("Pull hitter"), not
ratings — neither end is better. Overall is the **value layer**, not the
average of the slices: a hitter's is Bat + Defense + Legs in runs over a full
season (bat counted 1.1 times), where Bat is xwOBA plus a batted-ball direction
adjustment — +1.25 wOBA points per point of pulled air above the league, −0.68
per point of pulled grounders, +0.79 per point of ground balls, fitted together
on 2023–26 (`DIRECTION_WOBA`) — because xwOBA never sees where a ball went;
a pitcher's is his FIP- from ability: the FIP- projection's weights
(`models/forecast_pitching.json`) applied to his true-talent K%, BB%,
ground-ball%, barrel%, zone contact% and Stuff against the league, plus
starter share, without the age terms. It matches the projection's own pooled
inputs at r = 0.99+ in 2023–26. It replaced a blend led by xERA (.40), which
added nothing to the projection beside these inputs and leans on contact
quality allowed, the least repeatable thing a pitcher controls.

**The pipeline**, the same for every attribute (`server/ratings.py`):

1. **Adjust for sample size.** `(n0·x0 + 0.6·n1·x1 + 0.3·n2·x2 + k·μ) / (n0 +
   0.6·n1 + 0.3·n2 + k)`: this season blended with his previous two and the
   league average, by sample. A star's slow April leans on his history; a
   rookie's on the league.
2. **k is measured, not borrowed.** Per input, the same players' numbers in
   the last two complete seasons are correlated; `k = n·(1−r)/r` at the typical
   sample n. Physical tools come out with tiny k (sprint speed ≈ 9 runs), noisy
   ones with huge k (arm runs ≈ 41,000 outs — nearly no year-to-year signal).
3. **Rank against true talent.** Each pool player contributes eight draws of
   his plausible true value; that cloud is the ladder. A player's rating is the
   median of 200 draws of his own ranked against it, the band the middle 80%.
   Ranking against the pool's *adjusted averages* instead made every band too
   wide, because shrinking squeezes those toward the middle.
4. **Re-rank composites.** Inputs are blended and the blend ranked again, so a
   player 90th in every input comes out ~90, not low 70s.
5. **Hide what we do not know.** Not shown when the band is wider than 75
   points, or when under 20% of the estimate is his own data (`n / (n + k)`).
   The first cutoff was 50; at that width it hid half the league's Overall,
   because one season of baseball is that noisy. The second rule exists
   because blending two independent noisy inputs narrows a band by itself.
6. **Overall is shown on a 50-centred scale, not as a rank.** A hitter's is
   `50 + (his runs − the average hitter's) / 1.4` (`RUNS_PER_POINT`), where
   the average is this season's pool weighted by plate appearances. Among
   hitters with 400+ PA the runs spread was 13.0–14.7 in each of 2023–26, so
   ten points is about one standard deviation, 14 runs, a win and a half. It
   is linear and uncapped: a percentile squeezed the top, where the 90th to
   99th percentile was worth far more runs than the 50th to 59th; on the
   scale Judge's 2024 is just over 100 and 2026 runs from 28 to 88 (Witt).
   The runs are over a full season whatever he played, so it rates skill,
   not playing time. A pitcher's is `50 + (role average FIP- − his) / 1.3`
   (`FIP_MINUS_PER_POINT`), **within his role**: 50 is the average starter,
   or the average reliever (starting half his games or more makes a
   starter), weighted by pitches. Relief by itself makes a pitcher look
   better -- one time through the order, full effort, chosen matchups -- and
   relievers averaged about 94 FIP- to starters' 100 in 2023–26, so on one
   ladder closers crowded out aces. One standard deviation was 12.2–13.8
   FIP- points in both roles in each season, so ten points is about one
   standard deviation for everyone. What a role is worth to a team is left
   to team numbers, by innings. So the Players page lists starters by
   default, with a Starters / Relievers / All switch (`role`, in the address
   as `role=rp` or `role=all`); the board sends each pitcher's `role`, and a
   pitcher preset looks at both roles. 2026: Misiorowski 83, Skubal 76 among
   starters; Mason Miller 93, Duran 86 among relievers. Overall is the same
   number in both scale modes; the percentile within his role stays in the
   payload as `rank`, and the hide rule still reads the percentile band.
   **Team numbers** (`team_numbers`): Hitting, Starters and Relievers are the
   club's average Overall in each part, weighted by plate appearances or
   batters faced, so 50 is an average lineup, rotation or bullpen. A two-way
   player who has pitched is two rows on the board, so his bat counts in
   Hitting and his arm in Starters. Team
   Overall weighs them by the runs a point of each is worth over a season
   (`TEAM_WEIGHTS`: 57% / 25% / 18%, steady within a point in every season
   2016–2026), so a point of Team Overall is about 22 runs, two wins.
   `pitching` (Starters and Relievers alone) stays in the payload for the
   ratings report; an old `?cat=pitching` link opens Starters.
   `scripts/backtest_team_runs.py` checks the runs behind this on 300
   club-seasons: each club built from the players who played for it, in
   runs, centred each season so wins equal losses. r 0.83 with wins.
   `scripts/backtest_team_projection.py` does the same for next season from
   40-man rosters and the card projections.
   Team stats counts every player for the club he is on now; the How Overall
   works report (`scripts/build_ratings_report.py`) instead counts him for
   every club he played for, by his time there, so a finished season is not
   judged on its winter's transactions (2026: r 0.645 by current club, about
   0.71 by time played). It also rates every season from `--since` (2016)
   the same way for a figure over many seasons, `winsOverSeasons`.

Fielding rules that guard real cases: a hitter under **2 defensive outs per
PA** is a DH (Yordan Alvarez fields 0.84, a regular ~5.9), so a few
left-field innings cannot drag his card down; under 150 defensive outs the
glove is not shown or counted; ranges are ranked within position.

### The Stuff model

Stuff replaced a Movement slice that rated break against the league's average
pitch of the same type. That idea turned out to say almost nothing: 0.13
correlation with a pitcher's run value in 2026, and *negative* before its
vertical sign was fixed (Savant's `diff_z` is positive for **less** drop).
Cease rated 2nd percentile on it. Elite arms are elite on velocity, arm angle
and how their pitches play off their own fastball, which it never saw.

`ml/stuff_prepare.py` builds a per-pitch table from the raw Statcast pitches
(2.84M, 2023–26); `ml/stuff_train.py` fits LightGBM to each pitch's run value
(`delta_run_exp`) from velocity, arm-side horizontal break, induced vertical
break, arm angle, and the gaps in all three to his primary fastball. Location is
never an input — that is command. Fit on 2023–24, settings chosen on 2025,
refit on 2023–25 and scored once on 2026:

| pitcher level, 1000+ pitches | 2026 run value | 2026 whiff% | next season's run value |
|---|---|---|---|
| Movement (old slice) | 0.13 | 0.15 | 0.05 |
| velocity only | 0.29 | 0.42 | 0.31 |
| **Stuff** | **0.45** | **0.49** | **0.39** (2025 → 2026) |
| this season's own run value | — | — | 0.39 |

The deployed server sees only Savant's season boards, so the model is trained
on inputs coarsened to match: arm angle is the pitcher's season average, and
knuckle curves count as curveballs (the board folds KC into CU). The board's
horizontal break is unsigned; `stuff_model.py` re-signs it by pitch type, which
is right for 98.9% of pitcher-pitches. Run on those averages, a pitcher's Stuff
tracks the every-pitch version at r = 0.94. `ml/stuff_export.py` writes the 51
trees to `server/models/stuff_trees.json` (210 KB) after checking the plain
walker against LightGBM; `selftest.py` re-checks a stored sample. Year to year,
Stuff repeats at r = 0.78, so k is ~300 pitches.

Known lean: sinkerballers rate lower than their results (Valdez ~50), as in
public Stuff+ models — their value is weak contact, which Contact Management
carries.

### Similar players

The back of every card lists the five players with the closest ratings —
strictly the numbers, nothing about team, age or reputation
(`Model.similar` in `server/ratings.py`):

* **Grade space.** Attributes are compared in standard deviations from
  average, not percentile points, which squash the ends (95 vs 99 is a real
  gap; 45 vs 55 a small one).
* **Each skill counted once.** Mahalanobis distance against the league's
  correlation of attributes, so Raw Power, Game Power and Contact Quality share
  their weight instead of tripling it. A small ridge keeps the inverse stable;
  `_invert` is a plain Gauss-Jordan because the server has no numpy.
* **What they share.** Compared on the attributes both have; fielding only
  between players in the same role (IF, OF, C). So a DH's top match can be a
  shortstop who hits like him, matched on the bat alone. Distance is per
  attribute compared, and a pair must share 70% of the target's attributes.
* Hidden ratings are left out of both sides, and a match needs a shown Overall.
  Similarity is shown as `100 · exp(−d²/2)`, with the three attributes the two
  are most alike on (weighted toward notable ones) and where they differ most.

Pitchers only match pitchers; starters and relievers can match each other.
Picking a match opens its card to the right (`PlayerCard.jsx`) with each wheel
outlining the other player; picking from the right-hand card moves the chain
along. On a phone only the right-hand card shows, with a way back.

### Season hits, each one a replay

A hitter's card back has a spray chart of every hit he had in the card's
season, the way Savant draws one, and any of them plays its own replay on
the card itself.

**Where the hits come from.** `server/player_hits.py` asks Savant's Statcast
search for one batter's regular-season singles, doubles, triples and home
runs: one request of about two seconds, cached for an hour while the season
is on and a week after it. Hits only, not every ball in play: a third as many
dots, and each one a play worth watching. Checked against MLB's season line,
57 hits and 18 home runs for one hitter in 2026 on both. Nothing is fetched
until the card is flipped to its back.

**How a hit finds its play.** Each row carries `game_pk` and
`at_bat_number`, and `at_bat_number` is GUMBO's `atBatIndex + 1` (the join
`game_statcast.py` checked 276 of 276), so the hit names the at-bat id the
game's snapshot already uses, `ab-<index>`. `hc_x` / `hc_y` are GUMBO's
`hitData.coordinates` exactly, so the chart draws them with the game block's
conversion (`SprayField.jsx`, now one module for both charts). The season
chart is drawn smaller and cropped to the fair side, so a 480 ft home run
lands on it.

**Playing it on the card.** Picking a hit turns the card on its side, the
way a phone turns to landscape, and plays the hit on a replay face
(`CardReplay.jsx`) instead of leaving for the game. It is all transforms, so
nothing around the card reflows: a wrapper around the faces rotates a quarter
turn, and the replay face inside it is laid out landscape (the card's height
by its width) and rotated back the other way, so it comes out upright. It
fades in while the card turns, as a phone's screen redraws mid-rotation, and
Close turns the card back upright to the stats. Where a card on its side
would not fit the window (a phone), it is shrunk to fit, and the HUD undoes
the shrink (`--hud`) so its buttons stay big enough to tap. In a comparison
the turned card reaches over its neighbour, so it goes on top. Escape turns
back from a replay before it closes the card.

The home page plays its home runs on the same face with no card behind it
(`HomeRunReplay.jsx`): it grows from the middle of the window to the size of a
card on its side, and Close shrinks it away. On both, the words at the top left
name the play and open its game on the live page, at that play.

The face runs an engine of its own rather than the live screen's. That one is
wired to the page through a single mount (`replay/index.js`), and the card
opens over the live screen, so sharing it would take the game's replay away
from behind the card. The play comes from the game's snapshot (`/api/game`,
the same one a finished game loads): the at-bat `ab-<index>` and the players
map that numbers both backs. The engine is only built once the card has
turned. Building the scene holds the page for the best part of a second,
which would freeze the card mid-turn; behind the loading note it goes
unseen. Closing disposes of it and drops its WebGL context, so one replay
after another does not run the browser out of them.

**Plays in the address.** Any play picked by hand on the live screen is in the
address (`/live?game=…&date=…&ab=58`), so it can be shared. Plays the app
follows on its own (the live at-bat, highlights) stay out of it. A shared
play is selected only once its game is the one loaded: until then the
at-bats on hand are the previous game's, and picking among them would replay
the wrong play. If the at-bat is not in the game, the game opens as usual.

**Picking on a small chart.** A season is a hundred-odd dots, some on top of
each other. Pointing anywhere picks the nearest hit within reach, not the dot
under the pointer, so a fingertip works. The list under the chart (hardest
hit first) is the same hits for a keyboard.

### Season strikeouts, on the strike zone

The pitcher's counterpart, on the back of his card: every strike three of the
season where it crossed the plate, from the catcher's side
(`StrikeoutChart.jsx`). Strikeouts only: a season is 100 to 250 dots where all
his pitches would be 2,500. Picking, filtering, the replay on the turned card
and the caching are the hit chart's own, now shared (`seasonPlays.js`,
`useSeasonPlays.js`, `_season_plays` in `app.py`).

`server/pitcher_strikeouts.py` makes the same Savant request with the pitcher
asked for instead of the batter. A row is the pitch that ended the at-bat, so
its game and at-bat replay it with nothing else needed. Checked against GUMBO on
117 strikeouts in 24 games: the at-bat, batter, call and zone all agree. A
strike three called on the pitch clock has no pitch, so it is not drawn and the
chart can be one short of his season line.

**Where it crossed is worked out, not read.** From 2026 Savant's `plate_x` /
`plate_z` are at the middle of the plate; before that, and in GUMBO and the
replay always, they are at its front edge. The pitch drops about an inch in
between, enough to move a dot off the spot its replay shows. So the location
comes from the release point and the tracked velocity and acceleration instead,
which lands within 0.005 ft of GUMBO in 2023, 2025 and 2026 alike.

**One zone for every batter.** The real zone's top and bottom move with the
batter's height, so pitches drawn at their own heights would land on the wrong
side of a shared line. `strikeZone.js` keeps a pitch's share of the way up when
it is inside its batter's zone, and its distance in feet from the edge when it
is outside.

**Pitch colors** are near Savant's, moved apart until any two pitches one man
throws stay distinct with protan or deutan color blindness (OKLab difference of
8 or more). Changeup and splitter are closer than that, because only 4 pitchers
in 2026 threw both. Hollow is a called strike.

**Nastiest is Stuff+, not spin.** Ranked by spin the list is whoever throws a
curveball: Skubal's top five were 82 mph curves the Stuff model rates below
average. `stuff_model.pitch_stuff_plus` scores each pitch against the pitcher's
season arm angle and primary fastball from the boards, then puts it on a scale
where 100 is the average pitch and 10 points is one standard deviation of
single pitches. `stuff_export.py` measures that scale (`pitchScale` in
`stuff_trees.json`), so a retrain moves it too. It is for picking pitches worth
watching and feeds no rating: the model was built to judge a pitcher's typical
pitch, one pitch is noisier, and it says nothing of location. If the season
boards are unavailable the chart still draws, without the list.

### Player search

A box in the header (an icon on a phone; `/` from anywhere) opens any player's
card, and the same component on a card's back compares with any player on the
same side of the ball. The browser loads the whole roster once, on first focus
(`/api/players`, ~1,560 rows, 118 KB), and matches locally in
`src/data/playerSearch.js`, so results keep up with typing. Names are folded
first — accents, case, punctuation — so "acuna" finds Acuña and "ohoppe" finds
O'Hoppe; then exact > starts-with > word prefixes > initials ("pca") > anywhere
> team abbreviation > typos. Ties go to whoever has played more. Each result's
overall and top rating come from `/api/players/summary` (at most 12 ids), from
the same `Model.rate()` as the card, which is remembered per data refresh, so
the number in the list is the number on the card. With nothing typed the box
offers who is at the plate in live games (the scoreboard now carries the batter
and pitcher ids from the line score) and recently viewed cards; a live badge
jumps to the game.

### The wRC+ projection

`server/forecast.py` projects a hitter's wRC+ for the season after the one on
his card, shown in a Projection section on the card's back. It uses **the bat
only**: each of his last three seasons' bat (xwOBA plus the direction
adjustment, put on the wRC+ scale with that season's own wOBA → wRC+ line),
pulled toward 100 by PA / (PA + 200); his career bat since 2015, pooled with
400 PA of average; and his age on 30 June, in three pieces (to 27, after 27,
after 32). The weights are fitted by `scripts/build_forecast.py`, which writes
`server/models/forecast_hitting.json` and `src/data/forecastReport.json`; rerun
it after a season ends.

The fit (2018–2026 targets, 2020 skipped, every hitter with 100+ PA weighted by
PA, 3,291 hitter-seasons): last season 0.40, the two before 0.07 and 0.05,
career 0.52; −1.35 wRC+ a year after 27 and −0.46 more after 32. Backtested
season by season on weights fitted only on earlier seasons, the typical miss is
21.65 wRC+ points, against 22.33 for a three-season projection on actual wRC+
and 22.02 for MLB.com's preseason projection (21.52 once MLB.com's steady
overestimate of about 5 points is removed — a tie within noise). The two rank
hitters equally well (r 0.52), and their average beats either (21.13). Luck
alone puts the floor near 17.

The band is the middle 80% of where a full season (600 PA) would land: a fixed
part plus luck that shrinks with PA, fitted on the backtest's misses. It holds
80% overall and for every career length up to 3,000 PA, 76% beyond.

Choices that could change:

* **Actual wRC+ is left out on purpose.** The projection rests on the bat,
  so it says what a hitter's contact and approach are worth rather than
  echoing last season's results, luck included. Leaving out past actual wRC+
  costs little: adding it improves the typical miss only from about 21.8 to
  21.7, and what it adds is speed (infield hits) and hit-by-pitches, which
  the bat does not measure. Inputs of their own for those are the cleaner way
  back in.
* **No park factors.** The target is park-adjusted and xwOBA does not depend on
  the park, so a factor would count the park twice. Left open: a pull hitter's
  side of his home park (pulled air by handedness and park).
* **Not yet:** rookies (no MLB plate appearances in three seasons gets "no
  projection"). Playing time and WAR are built on top of it: see the next
  section.

### The pitcher projection

`server/forecast_pitching.py` gives a pitcher's card the same Projection
section with three numbers for the season after the card's: **FIP-**,
**innings** and **WAR**. `scripts/build_forecast_pitching.py` fits all three and
writes `server/models/forecast_pitching.json` and
`src/data/forecastPitchingReport.json`; rerun it after a season ends. It
loads only the pitching and pitch-movement boards (`LIGHT`), while the server
reuses the seasons the card's ratings already hold.

* **FIP-, from ability only**, the pitcher's version of bat-only: K%, BB%,
  ground-ball%, barrel%, zone contact% and Stuff, each against its own
  season's league, pooled over three seasons weighted 1 / .5 / .25 and by
  pitches, with 1,000 pitches of average blended in; plus age (as for hitters)
  and starter share. Fitted on 100+ batters faced, weighted by batters faced.
  Past FIP- is not an input. In the backtest a projection from past FIP- misses
  by more (20.1 vs 19.3), and adding it to the inputs gains nothing. xERA added
  nothing; xwOBAcon gained 0.05 but took a wrong-signed weight beside barrel%,
  so both are out.
* **Innings for a healthy season:** the last three seasons' innings (2020
  scaled to 162 games), starter share, age past 30, and last season's innings
  × starter share, fitted **only on seasons the pitcher spent off the injured
  list** (`mlb_api.get_injured_list`: MLB transactions, March to October;
  about 32% of seasons drop out). The first version fitted every season and
  projected the average with injuries in it: a 190-inning ace came out near
  140, which is right across thirty aces and wrong for each one, and dragged
  their WAR down with it. For one pitcher a full season is the likeliest
  outcome, so the card projects the healthy season. It is not labelled "if
  healthy", because a projection assumes that already; the injury risk is in
  the WAR band. Pitchers who did not pitch the next year without an injury
  (released, demoted, retired) still count as 0.
  The fit leans almost entirely on last season (0.62 of it, 0.84 for a
  starter, plus 8; −2.3 a year past 30), so a healthy 190-inning starter
  projects about 176. A reliever's leverage last season (the gmLI term below,
  times his relief share) adds 28 innings per point: clubs keep using the
  arms they trust late. Without it, healthy relievers in high-leverage roles
  projected 44 innings and pitched 56; with it, 55. Starts as extra inputs,
  and the season before last when last season had an injured-list stint,
  were tried and gained under one inning.
* **Leverage** for relievers: next season's gmLI (MLB's `gmli`, the leverage
  index when he enters; 1 is average, a closer's near 1.8), from the last
  two seasons' gmLI above 1, each pulled toward 1 by relief games /
  (games + 20), last season's saves, holds and games finished per game, and
  his projected FIP- (good arms get the late innings). Fitted on seasons with
  10+ relief games, weighted by them; held out, r 0.55 with what he got.
  Kept between 0.6 and 2.2.
* **WAR = innings / 9 × (0.035 + 0.087 × starter share − 0.0041 × (FIP- − 100))
  × (starter share + relief share × (1 + gmLI) / 2)**, fitted on MLB's own
  (FanGraphs-scale) WAR, where it matches at r 0.99. The last factor is
  FanGraphs' own leverage credit for relief innings. Without it a closer was
  valued like a middle reliever with his innings: run on 2026's actual
  innings and FIP-, the formula gave 18 relievers 1.5+ WAR to MLB's 24 (25
  with it), and its miss for relievers falls from 0.15 to 0.09 WAR. In the
  projections the gap was wider: no reliever at all was projected for 1.5+
  WAR in a season (23 got there each year), and actual WAR ran 1.13 times
  the projection for relievers. Their FIP- was not the cause: projected FIP-
  lands where it should for relievers (actual on projected, slope 0.96).

  With leverage in the WAR and the innings, relievers miss the way starters
  do. Over every season, injured ones in, the 30 best-projected relievers a
  year come in 0.14 WAR under their projection (starters 0.18); over healthy
  seasons, 0.18 over it (starters 0.48), since the card projects a healthy
  season. About 5 relievers a season now project for 1.5+ WAR; 23 get
  there, mostly from among the many projected near 1, as for hitters and
  starters: a projection is each one's middle outcome, and few relievers'
  middle outcome is a great season. Overall WAR accuracy is unchanged.

Backtest, 2018–2026 (2020 skipped; innings also skip 2021, after the short
season), weights fitted only on earlier seasons:

| | Ours | Simple | MLB.com (2022–26) | ZiPS (2026) |
|---|---|---|---|---|
| FIP-, typical miss | 19.3 | 20.1 (past FIP-) | 20.5 vs ours 19.1 | 19.9 vs ours 18.8 |
| Innings, healthy seasons | 32.5 | | 23.6 vs ours 32.7 | |
| Innings, every season | 37.2 | | 33.4 vs ours 37.5 | 54.0 vs ours 38.7 |
| WAR, healthy seasons | 0.66 | 0.69 (past WAR) | 0.60 vs ours 0.65 | |
| WAR, every season | 0.75 | 0.77 (past WAR) | 0.70 vs ours 0.74 | 0.87 vs ours 0.81 |

FIP- beats both published systems clearly (and ranks pitchers better: r 0.42
against 0.37 and 0.34); MLB.com's FIP- runs 14 too high in one season
(2022) and 6 too low in the next, so removing an average offset does not
help it; it does win 2025 (18.5 vs 19.1). Innings are where MLB.com wins,
and with them WAR, narrowly: a preseason projection knows the winter's news
(rotation spots, injuries, signings) that three seasons of innings cannot.
ZiPS publishes innings as if everyone stays healthy, 35 too many on average.

Bands, both 80%: FIP- over his projected innings (about 4.26 batters an
inning), a fixed part plus luck fitted on squared misses against 1 / batters
faced, **weighted by batters faced** — unweighted, the many short relief
seasons set it and a full-time starter's band held only 71%. Now 78–82% in
every workload bucket. WAR's band is read off the backtest's misses by
projected innings (under 40, 40–80, 80–130, more), over every season,
injured ones included, so it holds 80% of all of them; for starters it
reaches further below the healthy projection (−2.0 WAR) than above (+1.7).

Choices that could change: an innings model that knows roles from depth
charts (where MLB.com's lead comes from; it would also know a new closer);
rookies.

### Would he make a good starter?

`server/starter_odds.py`, fitted and tested by `scripts/build_starter_odds.py`.
It is the **Starter Converter**, first of the **Tools** (`/tools/starter`,
`WhatIfScreen.jsx`), explained at `/tools/starter/how`. The menu was called What If until
December 2026: the code and `/api/what-if` still say so, and links to the old
`/what-if` pages open the new ones (`MOVED` in `urlState.js`). Or ask it from a terminal:

```bash
python server/starter_odds.py "Clay Holmes" 2024
```

It gives a reliever's chances of a decent (1.5+ WAR), good (2.5+) and great
(4+) season **if his club tried him as a starter** the next year. About 90, 50
and 15 starters a year have reached those lines since 2021.

`GET /api/what-if/starters` has every reliever's chances, his similar tries and
the typical reliever's, built off the request thread like the projections. His
club comes from the roster records still open (`mlb_api.get_contracts`), not
`currentTeam`, which over a winter puts men playing winter ball on Dominican and
Venezuelan clubs and leaves free agents on the club they left. The figures in
the two pages' text come from `src/data/starterOddsReport.json`, which the build
script writes with the model, so a refit updates the words too.

**The page** has his hundred tries beside a chart of the 371 real ones
(`TriesChart.jsx`), both cut into the same four rows. Up is WAR as a starter,
right is the FIP- each was projected for beforehand, and the line is where his
own is. The list below says "at least this good" (70 decent), while the rows
count each season once (23 decent). The answer carries every try's WAR to three
decimals, because to a tenth four of them would land in the row above and the
rows would not add up to the figures in the text. Nothing on the page is pinned
and nothing scrolls in a box, so it all moves together.

**Who it learns from decides the answer.** Since 1997, 91 relievers with usable
numbers opened a season in a rotation, and 43% were decent. A model of them is
accurate about them, and useless: it calls the average reliever 46% to be
decent, because the ones who were stretched out and never won a job are
missing. So the final step is learned from every **try**: a reliever (30+
innings, almost no starts) who made 5+ real starts the next season in the
majors or minors. There are 371, and 17.5% were decent, 8.1% good, 2.7% great.

1. **FIP- as a starter**, from three seasons of strikeouts, walks, homers and
   ground balls. Relief numbers are marked down first by what the same men lost
   starting in the same season (2.2 points of strikeouts, over 1,481 pairs).
   Held out, r 0.36 for relievers.
2. **Innings** in a rotation, from that FIP-, past innings and age.
3. **A simulated season:** each of 4,190 past rotation members projected for
   about his innings replays his own misses in FIP- and innings together.
4. **The correction** from the 371 tries, plus a term for how surprising each
   try was (a club that picks an unlikely man knows something). The term is
   fitted and then left out of the answer. It is loosely measured (0.26 on the
   log-odds, standard error 0.25) and mostly there to err low.

Nobody is rated past the best projection anyone really tried has had.

Tests, on seasons the fit has not seen (log loss, lower is better):

| | Model | Average of the tries | Past FIP- alone |
|---|---|---|---|
| Each season left out, 371 tries: decent / good / great | .384 / .228 / .098 | .467 / .283 / .127 | .410 / .251 / .116 |
| Fitted on earlier seasons only, 2006 on, 245 tries | .363 / .205 / .065 | .445 / .245 / .093 | .385 / .212 / .085 |

It beats the average clearly in both. Its edge over past FIP- alone is clear in
the first and just short of it in the second (95% range -0.103 to +0.004). The
quarter it likes best: said 41% decent, 40% were. On earlier seasons only it was
too cautious there: said 29%, 40% were.

**Every reliever since 1997, tried or not:** the median is 16% decent, 5% good,
under 1% great, and 4% of them have a 30% chance at good. `forecasttest.py`
fails if a refit ever loosens that.

**One pitcher by hand.** The explaining page works Adrian Morejon's chances out line by
line (`WorkedExample.jsx`). The build script writes every number to the report, so
a refit redoes the sum, and `npm run selftest:starter` checks that it adds up. If he
was not a reliever, or is rated at the cap, the best-rated reliever who can be
worked out takes his place. To pick someone else without refitting:
`python scripts/build_starter_odds.py --example <player id>`.

Tried and left out: number of pitches, platoon splits, Stuff, recent and career
starts (minors included) and batters faced a game added nothing. Leverage did
help, and is out on purpose: with it twice as many relievers got a 30% chance
at good, nearly all closers nobody has tried. Fitting the tries directly, with
no simulation, scored the same and was looser with the top names.

What it cannot know: whether a reliever nobody would try could do it, or who was
tried only in spring training. Only 26 tries had no start in the three years
before, and "great" rests on 10 seasons, so read it as rough.

### How few runs would they allow?

The **Defense Builder** (`/tools/defense`, `RunPreventionScreen.jsx`,
explained at `/tools/defense/how`): a glove at every position, an arm in every
inning, and what it adds up to, over a leaderboard of each club's best nine.
`server/run_prevention.py` gathers the players and `scripts/build_run_prevention.py`
fits the rest. `GET /api/what-if/runs` sends it all once and
`src/data/runPrevention.js` does the adding up, so a pick or the slider answers
at once.

```
runs in an inning = (pitcher's runs per nine / 9 - gloves' runs per game / 9) x park
```

**Pitchers** start from projected FIP-, not ERA, which already has the defense in
it. **Tiring** is measured on 903,000 plate appearances, 2022-26, valued in runs,
with every pitcher-season and hitter-season its own average: +0.139 runs per nine
for each inning a starter stays in (standard error 0.014, no sign of a bend). The
splits MLB publishes by pitch count hide this, because a tired pitcher is taken
out; what is left of that problem makes the figure, if anything, low.

**Relief** is worth 0.77 (0.18), from men who started one season and relieved in
another. Within one season it reads 1.05 (0.10), but a man is often sent to the
bullpen after bad luck, and his luck evening out would count. A reliever's FIP-
has it in already. `rate()` puts everyone on a starter's footing and gives it back
to short outings: in full to `SHORT` innings, none by `LONG`. Those two are
judged. The record shows no fade for relievers left in, who are the ones having
a good day.

**Gloves** are Savant's fielding run value one position at a time
(`statcast.fielding_by_position`). It is not zero at each: in 2026 center
fielders totalled +174 and left fielders -102, so each man is set against his own
position first. Three seasons are pooled, the positions around his count at 0.75
after a fitted allowance for how hard each is (shortstop -5.8 runs a season, first
base +4.0; center -6.8, left +3.9), and the lot is shrunk. Against the next
season, 2021 on: r2 0.28 for catchers, 0.18 for outfielders, 0.16 for infielders.
Going by the one position alone gives 0.15 and 0.13 for the last two.

**Parks:** runs there over runs on the road, three seasons, 70% kept (r 0.59 with
the next season, over 233). The feed's home and road splits need a `limit`: without
one it sends 50 of the 60 rows and says nothing, which for a while lost a few clubs
a season and made parks look less steady than they are (55%, r 0.42).

**The page** is a ballpark seen from behind the plate, with the lineup and its total
on a scoreboard over the wall (`Ballpark`, `Board` and `Picker` in
`components/Builder.jsx`). `data/parkView.js` draws it: the walls the replay engine
builds (`parkFor()`), at their own distances and heights, through a perspective with
the lens shifted, not tilted, so walls stand straight. `cameraFor()` is given where
the plate, the wall and the poles should land, which is how one camera fits a
monitor and a phone; `npm run selftest:parkview` puts all thirty parks through both.
An outfielder comes in from a near wall. Foul ground runs off both
sides of the page, with no fence along it. The walls are only drawn: the runs come
from the park's factor, and with the park on Neutral the team's own field is still
drawn, with a line saying its effect is left out. The Athletics' park in Sacramento
is not in `parks.js`, so it gets the ordinary field and says so.

Under 1080 pixels the board moves off the sky and stands on the wall below it, and
under 760 its nine columns become a list (`WIDE` and `NARROW`, which `app.css`
repeats). The dark theme has its own greens for it (`--c-board` and the rest).

**"Your total"** beside each name in the list is what picking him really gives. For
hitters that means finding the best order again, 13 ms a man, so the list fills in
from the top (`useTotals`). Guessing with the order as it stands was a hundredth out
for a third of them.

**The thirty teams** in the Defense Builder show who pitches, in order, each man across the
innings he goes (`Arms`); under 1080 pixels the names follow the team instead, with
their innings. The Lineup Builder has a plain list with each team's best hitter.

**The slider** is one setting for the lineup and the thirty teams. Coming out
sooner brings in the club's best unused relievers, the best of them last.
`arms` in the page's state is never rewritten by it, so dragging back restores
what was there. It changes the order: a one-inning start is mostly a ranking of
bullpens, and a long one of aces.

Left out: matching the infield to a ground-ball pitcher, rest and platoons. The
total has nothing to be tested against, since nobody has played these nine
innings; only its parts have.

### How many runs would they score?

The **Lineup Builder** (`/tools/lineup`, `RunScoringScreen.jsx`, explained at
`/tools/lineup/how`): nine hitters in order. It shares its pieces with the page
above (`components/Builder.jsx`). `server/run_scoring.py` gathers the hitters,
`scripts/build_run_scoring.py` fits the rest, `GET /api/what-if/scoring` sends it
once, and `src/data/runScoring.js` plays the innings.

**The innings** are odds, not dice. An inning is one of 24 situations (outs and
bases); each plate appearance moves the odds along by the hitter's mix of seven
results and by where each result led from there in 904,000 plate appearances,
2022-26 (`moves`). What happens between two plate appearances goes with the first,
so steals, wild pitches and errors are in at the league's rates. Given each team
season's real results by spot in the order, it lands on the runs really scored with
r 0.95 and a miss of 0.14 a game (150 team seasons). Nine average men come out 2%
under the league, so everything is scaled to its runs per nine.

**A hitter's mix** is three seasons of his own, each result shrunk by how well it
repeats (r2 with the next season: strikeouts 0.65, walks 0.52, homers 0.40, doubles
0.06), then everything but his outs is scaled until the mix is worth his projected
wRC+. Projected baserunning is added on top, by plate appearance.

**The order** is found by trading spots until no trade helps, from the best bat
down. Best to worst is under a tenth of a run a game for most clubs, and best to
random about 0.04.

**Looking ahead**, the hitters who started each season, as projected the winter
before, against what their club scored: r 0.58, a miss of 0.39 runs a game, against
an average team that season. Without the legs, r 0.55. They scored 0.13 less than
said, so the totals run a little high. The projections' few weights were fitted on
these seasons too, so it is not wholly out of sample.

Left out: gloves (that is the page above), platoons, the pitcher, rest.

### Calling pitches: the odds behind it

The **Pitch Caller** (`/tools/pitches`, explained at `/tools/pitches/how`): pick
a pitcher and a hitter, get a pitch and a target for every count, and throw it, each
pitch's result drawn from its odds. The odds are made in `ml/pitch_*.py`. In order:

```
python ml/pitch_prepare.py            every pitch since 2023, located at the plate's front edge
python ml/pitch_train.py              fit, settings chosen on 2025, each question scored on 2026
python ml/pitch_train.py --june       as known on June 30, 2026, for the tests below
python ml/pitch_atbats.py             do at-bats end as they really do?
python ml/pitch_atbats.py --choices   when pitchers threw what it likes, did it work?
python ml/pitch_atbats.py --plans     what a plan promises
python ml/pitch_train.py --final      refit on everything
python ml/pitch_export.py             save them for the site
```

A pitch is a chain of questions (`pitch_model.py`): does he swing; if not, is it a
strike, or does it hit him; if so, does he miss, is it fair, is it a homer, a hit,
extra bases. Each has the league's log odds for that pitch, side, count and spot, plus
what this hitter and this pitcher add, shrunk by how well that carries to the next
season. The last three go by the contact, not the result.

**His own splits.** The league's table knows only that a hitter does worse against his
own side, which says nothing of a switch hitter, who never faces it. So each man also has
an effect by the other's hand: for hitters, by pitch type too, and for switch hitters one
of their own (`switch`), believed sooner, since theirs are two different swings. It
improved five of the six questions it is in on 2026, and left home runs as they were; for
swings and misses it was worth four to five times as much on switch hitters. From July 2026, switch hitters who had struck out more
against lefties were given 22.9% there and had 23.3%; those who had struck out less,
17.0% and 15.9%. It is pulled in hard, because splits repeat poorly: Ian Happ has been
0.053 runs an at-bat worse against lefties since 2023, and is given 0.015.

**Every pitch.** Ten types. Rarer names go with their nearest (`ALSO` in
`pitch_prepare.py`): a forkball is a splitter, a screwball a changeup, a slow curve a
curveball. A knuckleball is its own, and nearly all of them are Matt Waldron's, so the
odds of one are his. Eephuses and the like are left out.

**Weakness means misses and chases.** By kind of pitch (fast, breaking, offspeed) and
against his own average, a hitter's whiffs repeat at r 0.46 and his chases at 0.44, but
his run value at 0.05. Pitcher and hitter meet for a median of six pitches a season, so
their history together is not used.

**Order matters little.** The pitch before adds 0.0006 to the 0.207 of whiffs explained.
It is in at that size.

**The league moves.** The 2026 zone called fewer strikes and hitters swung less, so
called strikes are fitted on the newest season alone and the rest are set to its level.

| July 2026 on, 6,000 at-bats | said | was (standard error) |
|---|---|---|
| strikeout | 22.1% | 23.0% (0.5) |
| walk | 9.6% | 8.3% (0.4) |
| home run | 3.1% | 3.1% (0.2) |
| out in play | 45.6% | 46.7% (0.6) |

Walks run about a point high. Strikeouts and homers are told apart about as well as by
combining the two men's own rates, and walks less well. Two things the walks
depend on: every count needs its own locations (put 0-2 with 3-2 and they come out at
11.4%), and his locations must not be smoothed.

**The advice** (`--choices`), on 60,988 pitches from July on: for each run the odds said
a pitch would save over his usual mix, it saved 0.85 (0.14); for the spot, 0.97 (0.02).

**A plan** (`pitch_plan.py`) works back from the end of the at-bat. Two rules keep it
honest. It pays for straying from his own mix, `PRICE`, a judgment; and it aims and
misses, by the whole spread of his pitches in a count, about a foot. That is the most
he could be missing by, and the promise hangs on it: at 70% of it, plans walk 1% of
hitters. As it stands, 400 plans gain 0.010 runs an at-bat (strikeouts 21.9% to 24.0%,
walks 9.4% to 8.9%), and 16% of them gain nothing. `suggest()` also marks down a pitch
already used more than its share, without evidence, for want of any at-bats to say.

Left out: how a hitter would adjust to a plan, who is on base, the score, tiredness.

**The page works it all out in the browser**, since the odds move as the target is
dragged. `src/data/pitchCalling.js` is `pitch_plan.py` over again (about 0.1 s to set
two men up, 0.1 ms for a new target), and `npm run selftest:pitching` holds it to four
at-bats Python worked out, within a tenth of a point. Change one and change the other.
It needs the league's tables (`public/data/pitch_league.json`, 265 KB gzipped, fetched
once) and a few KB for each man (`GET /api/what-if/pitching/pitcher/<id>` and
`/batter/<id>`, out of `server/models/pitch_calling.zip`). `GET /api/what-if/pitching`
is who can be picked: 300 pitches thrown, or 400 seen, in three seasons.

**Drawing a pitch** (`deal`): a square of the grid around the target, then one result
from that square's odds, which is the same sum the board shows. A pitch he takes is
marked where in the square its call was likely, since a square on the zone's edge is part
in and part out: 97.8% of those marked inside are strikes, against 97.6% really in 2026
(94.9% when marked anywhere in the square). A ball in play is then
one he really hit that ended that way (the league's, if he has under four).

**What the suggestion is not.** It is not always the pitch with the fewest runs, because
straying costs: in 19% of counts another reads better by over 0.005 runs. The page says
how often he throws each, and calls anything within 0.005 "About even".

**The page** (`PitchCallingScreen.jsx`) runs an engine of its own
(`hooks/useReplayEngine.js`, shared with the card's replay) in the live mode, so the
hitter stands in between pitches, and hands it one-pitch at-bats (`replayOf`). Pitches
fly with his own movement and release point: `solvePitch` takes `move` and `release`,
and without them flies as it always has. The target is drawn over the picture, put
where the engine's camera would put it. A result is held back until the ball has been
seen to come down. A pitch picked on the plate is for that pitch; one picked in the
Every count panel is kept for that count, until the men change. The target and the
pitch marks are `components/PlateMarks.jsx`, shared with the daily at-bat.

### Calling the day's pitches

`/daily/calling` (`CallingDayScreen.jsx`, `src/data/daily.js`, `server/daily.py`): one at-bat a
day on the Pitch Caller's odds, the same for everyone, with runners, outs and a score. It was
the daily before the real moments were, and nothing on the live site leads to it now.

```
python ml/daily_situations.py                              -> public/data/daily_tables.json
node scripts/build_daily_skill.mjs                         -> public/data/daily_skill.json
node scripts/build_daily.mjs --from 2026-12-29 --days 300  -> server/models/daily.json
```

**What a result is worth** is the pitching club's chance of winning after it: how
runners move on each kind of ball in play, the runs the rest of an inning brings, and
the inning and score. Grounders depend on the pitch, its height and both men (log loss
on 2026: 0.6416, against 0.6895 for one rate for all), which is where a sinker earns
its double play.

**Sharper than life.** On the real odds the call hardly shows: a pitcher misses by
about a foot, and a curveball Andrew Abbott hangs to Yordan Alvarez is a hit one time in
five. So the daily has odds of its own (`gameOf`, handed to `createMatchup`; the Pitch
Caller's are untouched). Pitchers miss by about half as much, less the better their
command. A pitch over the middle (`meatOf`; a slow one is worst a little up) is missed
less, fouled off less and hit harder, by the hitter's power and contact and the
pitcher's stuff. That curveball is now a hit about half the time and a homer one time in
four; to Steven Kwan it is a hit one time in four and hardly ever a homer. **The sizes
were picked by playing it, not measured.** Skill is the site's ratings, saved in a file
so that a day replayed from its calls comes out the same.

**A grade** is the share of the other calls (25 squares for each pitch he has) that
this one beats: Good from 75, Fair from 40. The letter is the average: A 90, B 75, C 60,
D 45. It grades the call and not where the pitch went.

**Hitters catch on.** A call is marked down for a pitch type thrown more than its share,
the Pitch Caller's own rule, and for a square used before. Without it his usual pitch low
and away every time grades 76, with it 45. (Down the middle every time is about 10 either
way, sensible mixing 67, random calls 48.)
**It is a judgment, not a measurement**, and it is only in the grade: the odds a pitch is
thrown on do not know.

**The days are chosen**, not drawn. `build_daily.mjs` keeps an at-bat only if it is a
puzzle (its header has the rules), and picks its luck so it seldom ends on the first
pitch, can go either way, and ends better for better calls. So how often the
daily ends well says nothing about the odds. The score is made up. Past the last day the
schedule starts over; rerun the builder with the back end up before then. Days before
`--from` are kept.

**No second try.** The nth pitch always gets the nth of the day's draws, and only the
calls are kept (`barrels:daily` in localStorage), so reloading replays the same at-bat.
The luck is sent to the page, so someone who reads it can cheat. Tomorrow's is not sent.
Calls are kept with the day's luck, so if the days are worked out again they are dropped
rather than played on another at-bat.

**Practice** (`/daily/practice`, `DailyPracticeScreen.jsx`) is the same game against
anyone, as often as you like, with a tally and nothing kept. Only a development server
links to it. In development `/daily/calling?day=2027-01-08` plays another day, if the server allows it (as
`?asOf=`: on loopback, or with `ALLOW_AS_OF=1`).

### Batting practice

`/daily/batting` (`BattingPracticeScreen.jsx`, `src/data/batting.js`): one pitcher, his own
pitches one after another, and you hit. It is a tryout for a daily game from the batter's
side, and is where the daily sends people to warm up. The hitting itself is `components/Cage.jsx`, which the real moments share.

```
ml/.venv/Scripts/python ml/batted_grid.py   -> public/data/batted.json
npm run selftest:batting
```

**There is no luck in a swing.** Where the circle was and when the press came decide it all,
and the same two always give the same ball (`meet`):

- off the middle of the circle: softer, half as hard at the edge
- under the ball or over it: the launch angle, 12 degrees dead center and 58 more or less at the edge
- early or late: the direction, a foul line at 0.050 seconds, a miss past 0.110, and a little off how hard

The hitter sets the ceiling (the average of his five hardest balls on file) and the size of
the circle (his contact rating). **Those sizes were picked, not measured.** 12 degrees is
there because a perfect swing should be a hit for anyone, and at 14 it was a lineout.

**Hit or out** is the park's wall first: over it is a homer, off it on the fly is a double.
Otherwise it is what that ball most often is, from the model behind the card's expected
stats, asked once for every exit velocity, angle and direction and smoothed a little.
Triples never come up, since no ball is a triple more often than not.

**The pitch** is drawn from his real mix and spots in that count (`tendency`). It plays at 65%
of real speed unless told otherwise. Timing is in real seconds whatever the speed, so
slowing it down gives you longer to look and does not make the timing easier. "Fastballs
down the middle" throws his four-seamer (or sinker, cutter, or hardest pitch, whichever he has
first) to the dead middle of the zone every time, at his own speeds.

**With a finger** there is no circle to move: a tap swings right where it lands, when it lands,
and the circle shows there afterwards with the ball. It used to ride above the finger and swing
on lifting off, which nobody would guess. With a mouse it follows the pointer and a click swings.

**Between pitches** he goes back to standing on the rubber and takes his time: about 5 seconds
from one pitch reaching the plate to the next being let go (`LOOK`, `REST` in `Cage.jsx`). A
press cuts short watching a ball in play, never that pause.

**The crack of the bat** starts at 95 mph here (`HARD`), the page's own line for a hard-hit
ball, not at the 105 the replays use: past 105 only the best hitters' best swings ever got it.
Step in wakes the audio up (`wakeSound`), so the first hit is on time.

**The engine** is handed the pitch as one nobody swings at, with `atPlate`. The hitter loads
with it and waits; `engine.swing()` then splices in the ball (`withSwing`, `play.js`) and fits
the rest of his swing between the press and contact. A press is placed on the play's clock by
its own timestamp (`clockAt`), not by the frame it was handled in. The best press is 0.1
seconds of the pitch's time before the plate, which is how long the bat takes.

### The real moments

`/daily` (`DailyScreen.jsx`): one of the biggest at-bats there has been, and you have it
instead of him. One a day, the same for everyone, and one try. `/daily/moment`
(`MomentScreen.jsx`) goes through them all, for trying them out, and only works where the server
gives them all away (`/api/moments`: on loopback, or with `ALLOW_AS_OF=1`). Both are
`components/AtBat.jsx`, and the hitting is `components/Cage.jsx`, shared with batting practice,
so a change tried there is a change here.

```
ml/.venv/Scripts/python ml/fetch.py 2026 --playoffs   -> ml/data/raw/2026/playoffs_2026.parquet
ml/.venv/Scripts/python ml/moments.py                 -> server/models/moments.json
node scripts/build_moment_days.mjs                    -> server/models/moment_days.json
npm run selftest:moment
npm run selftest:today
npm run selftest:dailystats
```

**The bank** is 365 at-bats since 2023, by leverage: how far one moves the chance of winning,
against an ordinary at-bat. The batter's club was tied or behind, he did not walk or bunt, and
the Pitch Caller has both men. Leverage is then multiplied by how much the game mattered (3 for
the World Series, 2.2 for a championship series, 1.8 for the rounds before, `STAGE`), and nobody
is in it too often. **Those multipliers are a judgment.** Without them hardly a tenth are playoff
at-bats.

**What it did to the game** is worked out ahead for every way an at-bat can end, so the page
looks it up. Runners do what they most often do, and the chance of winning is Statcast's own for
the situation that leaves, averaged over every time it has come up. A ground ball is a double
play from 85 mph and a fly ball brings a man in from third from 250 feet, which is about where
each becomes the likelier thing. So there is still no luck in it.

**The two men are today's**: they throw and hit by what the Pitch Caller has on them now, not by
what they were that night. The clubs, park, score and numbers are that night's.

**The pitches** come from a die made from the moment and the pitch's number (`dieFor`), so two
people who do the same things see the same at-bat. On `/daily/moment`, taking it again throws new ones.

**Which day gets which** is an order worked out ahead: playoff ones every three or four days,
and no man or game again too soon. `server/moments.py` hands out the day's alone, so tomorrow's
is not in the page. Day 1 is `start` in `moment_days.json`: run the builder with
`--start <day it goes live>` so the first day anyone sees is number 1. It never reorders days it
already has, and after the last moment it starts over. `/daily?day=2027-01-08` plays another day
where `/api/moments` works.

**One try** (`src/data/today.js`, `barrels:today` in localStorage). Each pitch is written down
when he starts to throw it, and what was done with it the moment that is settled. Closing the
page with one on its way takes it, and closing it once the ball is hit keeps that ball. The
streak is days played in a row. "Came through" is leaving the club likelier to win than before,
because on 38 days the real one could not have gone better, and nobody can beat that.
Clearing the browser's storage gets another try.

**Your stats** (`/daily/stats`, `DailyStatsScreen.jsx`, `src/data/dailyStats.js`) come from the
days that browser has kept: how each ended, its pitches, how the ball was hit, and the chance of
winning before, after yours and after the real one. There are no accounts and nothing is sent, so
`/api/daily/past` only says who each day was. **Wins added** is the change in the chance of
winning, summed, beside the real hitters' in the same at-bats. wOBA uses fixed weights close to
FanGraphs' for recent seasons.

**The backup code** is those days packed into about 20 letters each, with a checksum, so half a
code is refused rather than half read. Days join up when one is pasted, and a day both devices
have stays as it is here. A day that came from another device is over: it cannot be played again.
Its format is version 1 (`B3D1-`). People will keep old codes, so a change to it needs a new
number and has to go on reading this one.

### The hitter WAR projection

`server/forecast_war.py` adds **PA** and **WAR** to a hitter's Projection
section, beside the wRC+. MLB's stats API publishes every hitter's WAR in its
parts (FanGraphs' version: batting, fielding, baserunning, positional, league,
replacement), so WAR is projected part by part and added up, and the card
shows the parts in runs with the runs a win costs. `scripts/build_forecast_war.py`
fits it into `server/models/forecast_war.json` and writes the backtest to
`src/data/forecastWarReport.json`; rerun it after a season ends (after
`build_forecast.py`).

* **PA for a healthy season**, as the pitchers' innings: the last three
  seasons' PA (2020 stretched), age either side of the prime, and the
  projected wRC+, alone and times last season's PA (better hitters keep their
  jobs), fitted only on seasons spent off the injured list. When last season
  had an injured-list stint, the larger of it and the season before stands in
  for it, with a term for the stint: without that, Judge (285 PA in 2026 after
  679 and 704) projected to 416 PA. Good hitters coming back from a season like
  that got 613 on average; this gives them 593, and it is unbiased over all
  1,042 hitters coming off an injured-list season, for under 2 PA of typical
  miss overall. Capped at 700: the fit is a line, and hitters projected at
  wRC+ 140+ after 650-plus PA got 674 to 711.
* **Batting**: (wRC+ − 100) / 100 × the runs a PA is worth × PA.
* **Fielding**: Statcast fielding run value per PA in each of the last three
  seasons (from 2016; 2015's board has no runs), each pulled toward 0 by
  PA / (PA + 300), and −0.09 runs per 600 PA a year past 27. Fitted on next
  season's fielding runs in MLB's WAR, which run about 0.7 of Statcast's.
* **Baserunning**: Statcast baserunning run value per PA, shrunk the same way,
  and his latest sprint speed against the league (+1.2 runs per 600 PA a
  foot per second). Age adds nothing once sprint speed is in.
* **Positional**: the card's positional adjustment for where he played last,
  over his projected PA. A player whose club has said it is moving him is listed
  by hand, by season, in `server/planned_positions.py`: Tatis at shortstop and Bogaerts at second for
  2027. He gets the new position's adjustment, label and place in the
  builders' lineups and the standings. His glove there comes from `run_prevention.glove`
  (his infield work, pulled toward average), not from his old position, or the
  move would be paid for twice.
* **League and replacement** runs per PA, the runs a PA is worth and runs per
  win (about 9.8) are read off last season's WAR (`SeasonBat.war_scale`).

Fielding and running use Statcast, not past WAR parts, as the bat does: MLB's
own past fielding and baserunning runs would gain 0.14 and 0.03 runs a season.

Backtest, 2018–2026 (2020 skipped), each part fitted with its season held
out, 6,148 hitter-seasons (everyone who batted in either of the two seasons
before, 0 WAR if he did not play):

| | Ours | Past WAR (5/4/3, calibrated) | MLB.com (2022–26) |
|---|---|---|---|
| WAR, every season | 1.106 | 1.172 | 1.091 vs ours 1.092 |
| WAR, healthy seasons | 0.993 | 1.091 | |
| WAR, 400+ PA last season | 1.594 | 1.686 | |
| PA, every season (MAE) | 104 | | 84 vs ours 103 |

Ours beats past WAR in all eight seasons and ties MLB.com, which ranks players
a little better (r 0.707 vs 0.687) because it knows the winter's depth
charts; the average of the two beats both (1.058). Fielding is the weakest
part (r 0.38 with next season's: gloves repeat far less than bats), running
the steadiest (0.65).

The band is the middle 80% of the held-out misses by projected PA (under
150, 150–350, 350–500, more), every season in, injured ones too; it holds
80% in each.

Not in it: rookies; a position change over the winter (he is charged for
where he played last); depth charts. The team standings still use their own
expected PA and the card's Defense + Legs, not these parts.

### The Stats menu

Stats in the header is a menu, not a page: Player stats (`/players`), Team
stats (`/teams`, the club leaderboard; a club's roster counts as Team stats
too) and Projections (`/projections`). It opens on hover with a mouse and on a
tap or a key otherwise (`StatsMenu.jsx`); on a phone it opens upward from the
bottom bar. Player and team stats are the one `PlayersScreen` in its two views,
so the old Team leaderboard toggle on the page is gone. How Overall works keeps
Stats lit and its back link returns to whichever of the two sent you.

### Stat categories on Player stats

Player stats opens on **Overall** (the ratings), as before. A switch above the
list shows the same players, through the same filters and presets, by the
back of their cards instead: **Traditional**, **Expected & batted ball** and
**Speed & defense** for hitters; Traditional and **Expected & discipline**
for pitchers (they have no Speed & defense tiles). With the position filter on
catchers, Speed & defense shows a catcher's glove in its parts (framing,
blocking, throwing). The category is in the address (`?stat=traditional`);
each one sorts by its own columns, kept apart from the ratings' sort.

The numbers are the card's (`server/stat_sheet.py`), read from the
league-wide feeds rather than one player at a time: statsapi's
`stats=season` and `stats=sabermetrics` with `playerPool=All` (so a reliever
has FIP and xFIP here, where the card's qualified-only board leaves a dash),
and the season's Statcast boards, wOPS and xOPS included.
`GET /api/players/stats?season=` serves them built in the background like the
ratings (`STATS`, a `PlayerBoard`), about 480 KB, 100 KB gzipped, and the page
asks for them only when a category is first opened.

Sorting by a rate (AVG, xOPS, ERA, K%...) would put a one-PA 1.000 on top, so
players under a light sample floor come after everyone over it: 1 PA per team
game for hitters (162 by season's end), half a batter faced for pitchers (81,
about 20 innings). That is lighter than the page's "regular" (2.5 PA, 1.5
batters faced a game), which would leave out most relievers. Counting stats
(HR, WAR, runs saved) rank everyone together.

### The Projections page

`/projections` (Stats → Projections) ranks next season's projections
for everyone on a roster, both by WAR: hitters with wRC+ and PA beside it,
pitchers with FIP- and innings, sortable, with a team filter, positions for hitters and starters/relievers for
pitchers. `server/forecast_board.py` gathers the cards' own projections, so
the page and a card never disagree, and `GET /api/projections` serves it built
in the background like the Players page's ratings (`PlayerBoard`, now given
its builder). Over the winter it projects from the last season played. Only
players a card would project are listed: no MLB plate appearances (or pitches)
in three seasons, no row. Two-way players are on both lists.

All winter a player is on the club he is **under contract to**
(`app._contract_rows`, from `mlb_api.get_contracts`): "SD minors" if he is in
its system, "Free agent" if nobody has him. The Players page
goes by the same, and there a minor leaguer is on no roster and in no team's
numbers: his club is `org`, not `team`. `currentTeam`, which both pages used
to go by, had about 100 players on no club on 2026-12-26 because they were
playing winter ball, Fernando Tatis Jr. among them, and free agents still on
the clubs they left. Checked that day against all thirty 40-man rosters: the
only men on a club here and not on its 40-man were 22 designated for
assignment. If the contracts cannot be read, `clubsKnown` is false,
`currentTeam` stands in and nobody is called a free agent.

**Standings** (third tab): next season's record for every club, built by
`server/team_projection.py` into the same payload (`standings`), so it is
rebuilt hourly and follows the 40-man rosters as transactions land. Picking a
club opens the numbers behind its record (`ProjectedStandings.jsx`).

* **Runs.** Each player's card projection over the time he can expect
  (`server/playing_time.py`): offense (wRC+ − 100) / 100 × runs per PA × PA;
  fielding his latest Defense + Legs × PA / 688; pitching (100 − FIP-) / 100
  × runs per 9 × IP / 9, split starters and relievers. A roster expected to
  play more than a season is scaled down to the league's PA and innings per
  club; what it leaves is replacement time.
* **Expected playing time** is fitted on what players actually got, injuries
  and lost jobs in, from the last three seasons, age and last season's
  injured list (`scripts/build_playing_time.py`). Hitters' PA, each season
  held out: r 0.78, missing by 104 a player, against 0.70 and 122 for a
  5/3/2 average. Pitchers' innings: no better than the card's healthy
  innings per pitcher (r 0.72), but not biased high, which is what a club
  total needs.
* **Weights** per part, replacement time and runs per win are fitted on
  2017–2026 from each December's 40-man rosters
  (`scripts/backtest_team_projection.py --when december --write` into
  `models/team_projection.json`): offense ×1.03, fielding ×2.18, starters
  ×1.91, relievers ×3.50 (late, close innings), −30 runs per 688 unfilled PA,
  −0.84 per 9 unfilled innings, 10.6 runs a win.
* **Wins equal losses.** Every part is centred across the clubs, so run
  differential sums to zero, and wins are rounded by largest remainder so
  the thirty records add to 81 a club.
* **How good.** Held out a season at a time: r 0.63, missing a club's wins by
  8.2 on average (RMSE 10.2), 67% within 10, against 8.5 / 10.5 for last
  season's run differential. March rosters do slightly better (RMSE 10.1).
  Tried and dropped: a depth chart that gives time to the best player at each
  position first (missed by more), last season's run differential as an
  extra input (helps 0.15 wins; it would not be a projection from players).

**Bouncebacks** (fourth tab, winter only): who the projection expects to be
clearly better than last season, as hitters, starters and relievers
(`server/bouncebacks.py`, `Bouncebacks.jsx`, in the same payload as
`bouncebacks`). Nothing new is projected: it is the gap between a player's
card projection and last season, on rate stats (wRC+, FIP-), because a
projected WAR is pulled so far toward the middle that almost no pitcher
projects to gain a win. The rules:

| | Last season | Projected | Better by |
|---|---|---|---|
| Hitters | 250+ PA | wRC+ 100 or better | 15+ |
| Starters | 60+ IP | FIP- 100 or better | 12+ |
| Relievers | 30+ IP | FIP- 100 or better | 15+ |

The floor on the projection keeps it to players expected to be at least
average, not bad ones expected to be less bad. Each row shows the two seasons
before (left out under 50 PA or 10 innings) and why: an injured-list stint,
a track record (a season in the two before at least as good as the
projection), for hitters xwOBA .020+ over wOBA, for pitchers Stuff 0.2 runs
per 100 pitches better than the league's.

Backtest, 2018–2026 (2020 skipped; hitters on held-out projections, pitchers
on the fitted model's, which has few weights to overfit):

| | Picks a season | Improved | Last → actual next season | Projected |
|---|---|---|---|---|
| Hitters | 13 | 66% | 88 → 101 wRC+ | 110 |
| Starters | 5 | 88% | 111 → 96 FIP- | 92 |
| Relievers | 16 | 78% | 119 → 95 FIP- | 94 |

Picks bounce back, but hitters by less than projected: the list selects the
biggest gaps, and some of a gap is the projection's own miss. Ranking by
projected WAR gain instead mostly found hitters coming off injuries (half of
them) and almost no pitchers. The frozen Opening Day copy does not carry the
tab.

### Opening Day: the projections freeze, the page goes live

The page has two lives a year, decided by `server/season_phase.py` from
MLB's season dates (`/v1/seasons/{y}`; Opening Day is the first regular-season
game on the schedule that was not cancelled or postponed, cached six hours):

| from | to | the page |
|---|---|---|
| the day after the World Series | the day before Opening Day | next season's projections, as above |
| Opening Day | the last day of the World Series | live standings and odds (`LiveStandings.jsx`) |

If MLB's dates cannot be read, the page stays as it is all winter. Times are
Eastern (UTC−4), so a night game on the West Coast counts on its own day.

**Why Opening Day.** Rosters are set that day (in a lockout year,
transactions may run right up to it), and a projection that kept following
the roster after the games began would quietly absorb what the games said.
So the projections stop changing on Opening Day and stay as they were, for
checking later.

**The frozen copy** (`server/preseason.py`). Every player's projection and
every club's record, built from the 40-man rosters on Opening Day (MLB's
`roster?date=`) with the season before as the base. Rebuilding gives the same
answer whenever it runs, as long as the stats for the season before don't
change, so the server rebuilds it on demand; `scripts/freeze_preseason.py
--season Y` writes it to `server/models/preseason/Y.json` to commit, which
then wins over the rebuild for good. `GET
/api/projections/preseason?season=Y` serves it with what has happened since:
each hitter's wRC+ and PA, each pitcher's FIP-, innings and WAR, each club's
record, the wins that record would reach over 162 games, and how far that is
from the projection. The page is `/projections/preseason?season=Y`, linked
from the live standings, with a season picker once there is more than one.

**Player cards** show the projection for the season the page is on
(`season_phase.projection_base`): all winter, the coming season; from Opening
Day, the same season, frozen, beside what he has done; an older card keeps
projecting the season after it.

**Live standings** (`server/live_standings.py`, `GET /api/projections` in
live mode). Each club starts from its Opening Day projection and moves toward
what its games say:

* **Strength.** What the games say is mostly run differential (60%), the
  rest the record: 0.5 + RD / G / runs per win, and W / G. The two are
  blended with the projection as prior + G / (G + 80) × (games − prior), so
  after 80 games they count the same. The doubt left is
  0.084 × √(80 / (G + 80)) in winning percentage, 13.7 wins at the start.
* **The rest of the schedule** (MLB's, deduplicated: a postponed game is
  listed twice under one gamePk, and the made-up date is kept) is played 5,000
  times: each club's strength drawn from what is known about it, each game
  by log5 with the home side's edge (53.1%) as an odds ratio. Division winners
  and wild cards go by wins, ties to the head-to-head record among the tied
  clubs, then to chance; three wild cards and two byes a league from 2022
  (two and none before), and the bracket played out (3, 5, 7, 7) for the
  pennant and title. Once no games remain, one run and no bracket.
* **Updated as games end.** `LiveBoard` reads the schedule at most every two
  minutes and rebuilds only when the fingerprint of the games played (count,
  sum of gamePks, total runs) changes; the seed is that fingerprint, so the
  same games give the same odds. The page asks again every two minutes.
* **Fitted** by `scripts/backtest_live_standings.py --cache <folder> --write`
  on 2017–2026 (not 2020), from held-out March-roster projections and each
  season's real schedule, checked weekly: k and the run weight minimise the
  miss in final wins; the doubt starts from the projection's own miss less
  luck (7.8 wins) and is widened (×1.75) to the best Brier score, because a
  club's strength changes during a season (injuries, trades). Final-wins RMSE
  6.3 against 6.7 for the projection alone and 11.1 for the record's pace;
  playoff odds Brier 0.108 against 0.116 for the projection alone and 0.124
  for the standings alone, and they land where they say they will (clubs given
  35% made it 36% of the time; 85% made it 79%).

`?asOf=YYYY-MM-DD` runs the whole page as of a past day, live standings,
frozen projections and all, so a past season can be checked against the code.
Only a development server honours it: one on a loopback address, or with
`ALLOW_AS_OF=1`.

### Where the numbers come from

Every board is fetched down to a single PA / inning / throw — small samples
are needed in order to shrink them — and the `*_MIN_*` constants in
`statcast.py` define the **reference pool** a percentile is measured against.
Three seasons are loaded (this one and two priors, cached a week) in parallel;
`ratings.warm()` runs at startup so the first card does not wait ~20 s.

| board | gives |
|---|---|
| `custom` (batter) | xwOBA, xwOBAcon, ISO, xISO (xSLG − xBA), best-half EV, barrel%, sweet-spot%, zone contact, whiff, chase, K%, BB%, meatball swing%, pull/FB/GB%, samples |
| `custom` (pitcher) | xERA, whiff, zone contact, K%, chase, BB%, edge%, xwOBAcon, barrel%, GB%, FB velo, games/starts |
| `bat-tracking` | bat speed, squared-up per contact |
| `sprint_speed`, `baserunning-run-value` | sprint speed; baserunning runs and opportunities |
| `outs_above_average`, `fielding-run-value`, `arm-strength`, `outfield_jump` | position; range and arm runs, defensive outs; arm mph; jump |
| `batted-ball` (batter) | pulled-air rate (share of batted balls hit in the air to the pull side) |
| `catcher-framing` / `-blocking` / `-throwing`, `poptime` | catcher run values; pop time |
| `pitch-arsenals` + `pitch-arsenal-stats`, `pitch-movement` (one per type) | usage, velo, run value per pitch; per-type speed and break for Stuff |

Things established by probing the live boards rather than assumed:

* **An unknown `selections` column still comes back — empty.** `bip`,
  `swing_count`, `p_gs` and `release_extension` all do. `batted_ball`,
  `p_starting_p` and pitches × `swing_percent` are the ones that fill. So a
  header check proves nothing; check values. (Extension is on no board, which
  is why Velocity is fastball velo alone.)
* **The catcher boards ignore `year`** and always answer with the current
  season. Framing takes `seasonStart`/`seasonEnd`; blocking and throwing take
  `season_start`/`season_end`. Unnoticed while only the current season was
  asked for.
* **`min` means different units per board**: PA on the batter board, innings
  on the pitcher board.
* **Some rates arrive display-formatted** (`"-3%"`); `_num` strips the sign.
* Responses are UTF-8 with a BOM, and numbers arrive quoted (`".227"`).

Every board is fetched independently: one failing board costs its own
attributes, not the card, and `ratings.profile()` never raises.

### Gaps, stated rather than filled

* **Command has no public ground truth.** Walk avoidance plus edge% is the best
  proxy the public data supports, and the card labels it as one.
* **Swing/take run value** — the cleanest swing-decision measure — returned no
  rows when probed, so Swing Decisions uses chase, walks and meatball swings.
* **SIERA** is a FanGraphs stat with no public API. Pitcher Overall is built
  from the same kind of inputs (strikeouts, walks, ground balls) plus barrels,
  zone contact and Stuff, with FIP, xFIP and ERA- shown on the back.
* Extension and spin would add a little to Stuff (0.53 vs 0.49 against whiff
  rate) but are on no season board, so the shipped model leaves them out.
* Deferred: pitcher platoon gap and stamina, hitter ratings by pitch type, and
  similar players against PAST seasons ("his 2026 looks like X's 2019").

### wOPS and xOPS

A hitter's card shows wOBA and xwOBA twice: as themselves, and on the OPS
scale as **wOPS** and **xOPS**, because OPS is the rate stat most people can
read at a glance (about .720 average, .800 good, .900 great, 1.000 elite).
OPS itself gets two things wrong that wOBA gets right: it counts a point of
SLG the same as a point of OBP, which is worth about 1.8 times as much, and
it counts a homer as four singles and a walk as nothing beyond on-base. On
the OPS scale, walk-heavy hitters move up and low-OBP sluggers move down
(2026: Kwan .731 OPS, .764 wOPS; Goodman .839 OPS, .818 wOPS).

`statcast.ops_scale` fits the scale once a season from the batter
leaderboard: league wOBA and OPS weighted by PA, and the spread ratio among
hitters with 300+ PA:

    wOPS = league OPS + (wOBA − league wOBA) × (OPS spread / wOBA spread)

On 2019–2026 that matched a regular's actual OPS within about .010 (r 0.99).
A plain ratio (wOBA × league OPS / league wOBA, about 2.3) missed by .015 and
squeezed the top: a 1.150 OPS season came out near 1.090. The spread ratio
held between 2.55 and 2.68 every season, so until 100 hitters have 300 PA
(the first months) 2.6 stands in. xOPS uses the same scale as wOPS, so a
hitter whose xwOBA equals his wOBA has equal wOPS and xOPS.

### Adding to the card later

An input is one `Input(...)` in `HITTER_INPUTS` / `PITCHER_INPUTS` (how to
read it, its sample, its pool, its polarity, its scope); an attribute is one
`Attribute(...)` naming inputs and weights. k, the band and the grade come for
free. A new Savant board is a loader in `statcast.py` registered in
`_LOADERS`.

## Team colours and logos

Club colours come from files dropped into `assets/`:

```
assets/colors/team_colors.csv                official club colours, by team name
assets/audios/*.mp3                          sound effects
```

`scripts/build_team_assets.py` turns those into what the app actually uses:

```bash
python scripts/build_team_assets.py
```

* `public/audio/<name>.mp3`: the sounds, copied through so Vite serves them.
* `src/data/teams.js`: generated, so don't edit it. It's keyed by the
  **abbreviation** the MLB feed sends on every game, so the UI never
  string-matches team names. It also carries each club's MLB team id and its
  two logo URLs.

Re-run the script after changing anything in `assets/`.

### Logos come from MLB's CDN

The repository ships no logo files. `TeamLogo.jsx` loads MLB's own SVGs by team
id, from the same CDN the player headshots come from:

| field | URL | used |
|-------|-----|------|
| `logo` | `mlbstatic.com/team-logos/<id>.svg` | light theme |
| `logoDark` | `mlbstatic.com/team-logos/team-cap-on-dark/<id>.svg` | dark theme, and anything drawn over the 3D scene (the replay HUD and interludes pass `surface="dark"`) |

The dark variant isn't a nicety. Most club marks are navy or black and
disappear on the espresso palette, so MLB's cap-on-dark set recolours them (a
white Braves "A", a white Yankees "NY"). Each file is 0.5–1.5 KB, vector so
it's crisp at any size, and served with a two-week cache. All thirty load in
well under a second from cold.

When a mark can't load (offline, or an abbreviation the table lacks), the
component falls back to a monogram in the club's colours. It remembers which
URL failed rather than giving up on the team, so switching theme retries with
the other mark.

The alternatives were measured before switching. A local 128px PNG pack worked
but shipped 6.6 MB of source art, blurred above 128px and had no dark
variants. MLB's `team-primary-on-*` set uses the full wordmark logos (Braves
script, Phillies bell), which are illegible at the 14–26px the UI draws them.

### Colours

Each entry carries `primary`, `secondary`, the full `palette`, and two derived
values:

* `ink` — a team colour guaranteed to clear 4.5:1 on the cream page. Five
  primaries are too light to read as text on cream (Orioles orange, Guardians
  and Marlins red, Phillies red, Giants orange), so the generator falls back to
  the club's secondary, then darkens until it passes, rather than dropping to a
  generic grey.
* `onPrimary` — text colour for a chip filled with the primary.

`src/data/teamStyle.js` turns an abbreviation into CSS custom properties
(`--team`, `--team-ink`, `--team-wash`, ...) for spreading onto an element. What
components mostly receive are *low-alpha* washes — cream and tan still lead, and
club colour arrives as a hairline accent, a tinted row, or a small mark:

| surface | treatment |
|---------|-----------|
| Box score | accent bar in the selected club's colours, logo + colour on the team tabs, club wash behind the table head |
| Scorebug | logo per side; the side at bat gets a club wash and a coloured spine |
| Game list | both clubs split across the card's top edge, logos on each row |

`TeamLogo` falls back to a monogram in the club's colours whenever a logo is
missing, so an abbreviation the pack does not cover still renders sensibly.

One CSS trap worth knowing: **do not transition a property whose value comes
from a changing custom property.** The scorebug's batting-row wash is set from
`--team-wash`, which React rewrites on every snapshot; with a `transition` on
it, the computed value sticks a flip behind and the row keeps the *previous*
batting team's colour. The highlight snaps instead, which is what a scorebug
should do.

## Strike zone / pitch location

The replay draws the zone and each pitch's crossing mark in the 3D scene
(`src/replay/strikezone.js`), flat on the front edge of home plate where the
crossing is measured. It is in real units: the zone is 17 inches wide and the
ball is true size (2.9"), so a pitch reads as a strike exactly when the ball
clips the zone. (It began as a 2D plot, `StrikeZone.jsx`, since removed.)

**Where the numbers come from.** MLB tracks every pitch with Hawk-Eye optical
cameras and publishes the fit in `pitchData`:

| field | meaning |
|-------|---------|
| `coordinates.pX`, `pZ` | plate crossing, in **feet** — this is the dot |
| `strikeZoneTop`, `strikeZoneBottom` | that batter's zone, in feet, measured per pitch |
| `strikeZoneWidth` | 17.0 inches, constant |
| `zone` | MLB's own 1–9 grid, 11–14 for the outside quadrants |

Top and bottom are per batter and, as of 2026, **fixed**: MLB's ABS zone, 53.5%
and 27% of the batter's measured height (league averages 3.20 and 1.62 ft). Over
2,299 pitches in 8 September games every batter had exactly one top/bottom pair
for the whole game. `projection.py` puts that pair on each at-bat as `zone`
{top, bottom, source} — tracked when the batter has seen a pitch, from his
listed height (within 0.3 in) when he has not — so the 3D replay draws his zone
from the moment he steps in rather than a generic one that jumps on the first
pitch. The replay draws it exactly as given; it once padded short zones to 1.3
plate widths tall, which put the bottom edge 1.5 in too low.

**The sign convention was verified, not assumed** — getting it backwards
silently mislabels every pitch. Two independent checks over 12 games:

* 9 of 9 hit-by-pitches to right-handed batters had `pX < 0` (mean −2.00 ft). A
  HBP is by definition on the batter's own side, and a RHB stands on the
  third-base side.
* MLB's own zone grid agrees: zones 1/4/7 average `pX` −0.53 ft, zones 3/6/9
  average +0.51 ft.

So negative `pX` is the third-base side — the catcher's view, looking out toward
the mound. Plotting `pX` straight onto a left-to-right axis matches MLB's zone
numbering, and a right-handed batter appears on the left.

That makes inside/away derivable, and `projection.py` now labels it
("Up and in", "Low and away"). Checked against a full game: RHB "inside" pitches
average −0.85 ft and LHB "inside" +0.69 ft — mirrored, as they must be.

**The dashed box** is the zone widened by one ball radius (0.121 ft). A pitch is
a strike if any part of the ball touches the zone, which is why called strikes
reach |pX| ≈ 0.83 ft — and the data agrees: over 564 called strikes the 95th
percentile was 0.82 ft against a predicted 0.708 + 0.121 = 0.829.

## Landing screen behaviour

* Phase `idle` — static splash. **The login form is not in the DOM**, which keeps
  its controls out of the tab order until revealed.
* Phase `swing` — bat/ball animation, 1060ms, contact at 420ms. The hit is
  scheduled on the Web Audio clock against that same 420ms. `Escape` skips to
  the card.
* Phase `login` — card mounts, focus moves to the email field.
* `prefers-reduced-motion: reduce` skips the animation and sound entirely.
  Settings → Reduce motion → Always forces the same for in-app motion.

The bat sweeps up-left through contact, so the ball leaves back along the path it
arrived on. A ball only departs perpendicular to the bat's long axis — reverse the
swing direction and it reads as a foul ball instead of a hit.

Sign-in is stubbed: any email + password gets in, as does "Continue as guest".
Nothing is fetched until sign-in.

## Contact sounds

`src/audio/crack.js` owns three variants, one per tier of contact, and each is a
real recording under `assets/audios/`, published to `public/audio/`:

| variant | what it is |
|---------|------------|
| `barrel` | flush contact on the sweet spot — the crack |
| `muffled`| solid but off the sweet spot: the energy went into the bat |
| `miffed` | a mishit — jam shot, end of the bat, off the handle |

### The thresholds

Purely exit velocity, in `contactVariantFor()` — the one place tiers are
decided, and the only place to change them:

| exit velocity | variant |
|---------------|---------|
| over 105 mph | `barrel` |
| 90 to 105 mph | `muffled` |
| under 90 mph | `miffed` |

Exactly 105 and exactly 90 fall to the *lower* tier, so "greater than" means
what it says. A foul takes the tier below whatever its exit velocity earned — a
foul is a mishit by definition — and a ball with no tracked exit velocity at all
gets `muffled` rather than claiming a barrel nothing measured.

### How a replay plays one

The engine owns the clock, so it raises the cue; it makes no sound itself and
knows nothing about what a cue turns into.

* `engine.onContact(fn)` fires **once per play**, when playback starts with
  contact still ahead of it, carrying `{ exitVelo, delay }`. `delay` is in real
  seconds — the run-up to contact plays at the fixed `PITCH_RATE` fraction of
  real time, so play-time to wall-time is one division.
* It has to be a cue *before* contact rather than a moment *at* it, because each
  recording has a lead-in before its transient. Handed the delay, the audio
  clock places the crack **on** the frame the bat meets the ball instead of a
  fifth of a second after it.
* Pausing, scrubbing or loading another at-bat **withdraws** the cue (the
  listener is called with `null`) and `playContact`'s return value cancels the
  scheduled hit. A crack with no swing under it is worse than no sound at all.
* `replay/index.js` is the only file that joins the two — it is already the one
  file that knows about the host app. Whether sound is on reaches it as a
  `barrels:sound` DOM event, the same way render quality does. It is always on
  now — the Sound effects setting was taken out — but the event is still sent.

### The numbers, measured from each file

Both numbers in `SAMPLES` are measured off the decoded audio, never assumed, and
both change how a file has to be played:

* **`transientOffsetMs`** — where the hit actually peaks inside the recording.
  Every file has a lead-in. Start it *on* the contact frame and the hit lands
  that much late, so playback starts early by exactly that much.
* **`gain`** — what to multiply the file by. These are quiet recordings, and at
  unity they are inaudible next to everything else.

| variant | peak | peaks at | × gain | → output peak |
|---------|------|----------|--------|---------------|
| `barrel` | 0.041 (−27.7 dBFS) | 338 ms | 22.0 | ~0.90 |
| `muffled`| 0.213 (−13.4 dBFS) | 196 ms | 2.9 | ~0.62 |
| `miffed` | 0.110 (−19.2 dBFS) | 107 ms | 4.1 | ~0.45 |

The gains are deliberately **not** normalised to a common peak. A mishit that
comes out of the speakers as loud as a barrel throws away the one thing the
tiering is for, so each target peak steps down with the tier. Re-measure (decode,
find max `|sample|` and its index) if a file is replaced.

Each variant also keeps a **synthesized** fallback — bat bending modes, a
transient, a body sweep and a thud — used when its recording cannot be fetched
or decoded, so a hit is never silent. The tiers differ there in shape, not just
level: `barrel` is short + bright + weak modes, `muffled` is dull + long + strong
modes, `miffed` is the same again with the last of the brightness gone.

To switch what the intro plays, change `INTRO_CONTACT` at the top of
`src/screens/SplashScreen.jsx`. To compare the three back to back, run
`(await import('/src/audio/crack.js')).playContact('barrel')` (or `'muffled'`,
`'miffed'`) in the browser console under `npm run dev` — Settings used to have
buttons for this.

The bytes are fetched at module load (no AudioContext and no user gesture
needed), and decoded on the first gesture, so the buffer is ready well before
any click. `playContact` pins the target moment on the audio clock immediately,
so even a decode that resolves late schedules against the instant the caller
asked for rather than drifting.

## Theming

Every colour is a custom property in `src/styles/tokens.css`. The dark theme
redefines that same token set under `:root[data-theme='dark']` — no component
names a colour directly, so nothing else needed editing.

Settings → Display & motion → **Dark mode**. It ships **off**, and is
deliberately *not* wired to `prefers-color-scheme`: a media query would override
that default for anyone on a dark OS. `App.jsx` stamps `data-theme` on `<html>`
and sets `color-scheme` so the browser's own form controls and scrollbars follow.

Warm dark rather than grey — espresso and bronze, to answer the light theme's
cream and tan.

### Three things that do not survive a palette flip on their own

* **Transitions freeze on the old theme.** Chrome keeps a transitioned property
  whose value comes from a custom property on its *previous* computed value when
  that property changes underneath it. The variable updates; the rendered colour
  does not. Nav pills kept cream backgrounds on a dark page. `App.jsx` adds a
  `.theme-switching` class that kills transitions for the frame the swap happens
  on, then removes it two frames later. (Same root cause as the scorebug's team
  wash — see the note on `.scoreteam` in `app.css`.)
* **Team ink.** 29 of 30 club primaries are navies, reds and blacks chosen for
  light backgrounds, and fail 4.5:1 on espresso. The generator now emits
  `inkDark` alongside `ink`, falling back to the club's *secondary* where that
  reads — Rays navy becomes their light blue, Pirates black becomes their gold —
  rather than dropping to a generic grey. `teamStyle.js` emits both, and three
  rules in `app.css` pick the dark pair.
* **Labels drawn on filled swatches.** The strike-zone dots fill with `--c-seam`
  and `--c-text`, both of which invert between themes, so a hardcoded white
  numeral vanished in one of them. Those labels are tokens now (`--c-on-seam`,
  `--c-on-warn`).

### Contrast

Audited by walking every visible text node on all three screens, compositing the
real background stack, and measuring against WCAG AA:

| theme | elements | failures |
|-------|----------|----------|
| dark  | 1091 | **1** |
| light | 1074 | 636 |

The single dark failure is the `·` placeholder for innings not yet played —
deliberately faint decoration, not information.

**The light theme's numbers are pre-existing and worth a look.** `--c-text-faint`
(`#a3937f`) sits at **2.44–2.98:1** on cream, well under the 4.5 AA floor, and it
carries real content: at-bat detail lines, pitch-feed timestamps, venue names,
section eyebrows. Dark mode did not cause this and this change does not alter the
light palette. Raising `--c-text-faint` to roughly `#8a7864` would clear AA
without changing the design's character.

## Notes on the data

Field paths were verified against live feeds rather than assumed, including the
three the prototype README flagged as unconfirmed
(`playEvents[].pitchData.startSpeed`, `playEvents[].hitData.*`,
`linescore.offense.{first,second,third}`). Two traps worth knowing:

* `linescore.defense.{first,second,third}` are **fielders**. Only `offense`
  describes who is on base, and the keys are absent when a base is empty.
* GUMBO files advisories (status changes, delays, replay reviews) as plays with
  an `atBatIndex`. `projection.py` filters `game_advisory` out of the at-bat list.
* The hydrated schedule reports `currentInning`/`inningState` for games hours from
  first pitch, so live state is gated on the game actually being live.
* The **boxscore** team object carries only `id`/`link`/`name` — no
  abbreviation. A player card's club mark comes from `gameData.teams` instead.

Player cards show real season stats. Batted-ball figures on the back are
aggregated from the current game's tracked contact and labelled "this game";
the season Statcast block beside them comes from Baseball Savant. Nothing on a
card is estimated — see [Player cards](#player-cards) for what is unavailable
and why it is left blank rather than filled in.

## Still stubbed

* Settings are session-local; no persistence layer.
* The transport bar under the viewport is deliberately disabled — the engine owns
  playback, so the controls are laid out but inert.
* `feed/live/diffPatch?startTimecode=…` would fetch deltas instead of full
  snapshots; we still pull the whole feed each poll.
* SIERA, and a real command model. Both are explained under
  [Player cards](#player-cards); neither is faked in the meantime.
