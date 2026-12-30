# Barrels 3D

**Every MLB at-bat, rebuilt in three dimensions: live, pitch by pitch.**

See it live at **[barrels3d.app](https://barrels3d.app)**. Made by
[Ethan Alder](https://github.com/ethanalder0).

> **Work in progress.** The live companion, the 3D replay, the player ratings
> and next season's projections all work end to end. Fielders, runners and
> plenty of polish are still to come. See [Status](#status).

## What it is

A box score tells you *that* a ball was hit 104 mph to right field. Barrels 3D shows you the play.

MLB publishes tracking data for every pitch of every game: where the ball was
released, how fast it was going, where it crossed the plate, and for balls in
play the exit velocity, launch angle and where the ball landed. Barrels 3D takes
that data as the game happens and turns each pitch into a short 3D replay. It
has a batter and a pitcher, the real ballpark's dimensions, and a broadcast-style
camera. Around the replay sits a full game companion: scorebug, box score,
at-bat feed, player cards and league leaders.

The goal is a second screen for watching baseball that shows what the numbers
actually looked like, not just the numbers.

Behind the cards is a stats site built on the same data. Every player is
rated on what Statcast measures: how hard he swings, how good his pitches are
on shape and velocity alone, how much ground he covers. Every rating is
shrunk for sample size and shown with its uncertainty. The ratings add up to
an Overall in runs, to team ratings, and to projections for next season:
wRC+, plate appearances and WAR for hitters, FIP-, innings and WAR for
pitchers, and a record for every club. Each model is backtested season by
season against what actually happened, and against MLB.com's published
projections and ZiPS where they exist.

## Tour

### Where the home runs landed

The home page opens on a field seen from above, with every home run from the
latest day of games drawn where it landed, longest first in the list beside
it. Switch to **Home run leaders** for every home run this season by any of
the top five hitters, which is where the page opens in the winter. Pick a home
run and its 3D replay opens over the page.

Below the field are today's games, your favourite teams first, and sabermetric
leaderboards (WAR, wRC+, wOBA, FIP, ERA-). Each board opens to a full top 50.

### Follow a game pitch by pitch

Pick a game and the replay follows it. Each new pitch plays in 3D as the feed
reports it. The scorebug, count, runners and at-bat list stay in step
with what's on screen.

### Two broadcast cameras, day or night

Watch from behind the plate or from the centre-field TV camera. A night game
gets a dark sky and stadium lights. You can also force day or night for every
game in Settings.

### Tools: Starter Converter

Would a reliever make a good starter? Pick one to see how a hundred tries would
go: great, good, decent or not good enough. Beside them is a chart of all 371
relievers clubs have really tried since 1997, a baseball each, with the five most
like him named. Most of them failed, so most chances are low.

### Tools: Defense Builder

How few runs would they allow? Put a player at every position and a pitcher in every
inning, from any team, and it says how many runs they would allow. A pitcher who
comes out cannot come back. Drag the slider to set how long the starter goes,
from one inning to nine, and see whose bullpen holds up. Below is every team's
best nine innings, ranked; pick one to put it on the field and change it.
You see it all from behind home plate, with the team's own walls at their real
heights and the lineup on a scoreboard above them. Each name in the list says what
your total would be with him. The address holds your lineup, so you can share it.

### Tools: Lineup Builder

How many runs would they score? The same builder from the other side: pick a hitter for every position and a
designated hitter, and it says how many runs they would score. They bat in their
best order until you drag somebody. It also shows how little the order matters:
for most teams the best is worth less than a tenth of a run a game over the worst.

### Tools: Pitch Caller

How would you pitch to him? Pick a pitcher and a hitter, and call the at-bat from behind the plate. Each pitch
comes with a suggestion, from what he really throws and what the hitter really
misses. Take it, pick another, or drag the target, and the odds of a strikeout, a
hit or a homer move as you do. Then throw it in 3D. The result is drawn from those
odds, so he might homer on the second pitch or strike out on three, and the next
suggestion is fresh. Open **Every count** to see and change the whole plan.

### Daily

One at-bat a day, the same for everyone, and it really happened: a big spot late in
a real game since 2023, many of them in the playoffs. You are the hitter. Put the
circle on the ball and click as it gets there, or on a phone tap where you want to
swing. How hard and where the ball goes comes only from where and when you swung.
Then you see what it did to the game, what really happened, and whether you beat it.
You get one try, a streak and a result to share. Batting practice is there to warm up in.
**Your stats** has your wOBA, your line and the wins you have added next to what the real
hitters did in the same at-bats. It is kept in your browser, with no account, and a backup
code moves it to another device.

### Player cards

Click any player's name to open their card. The front has his Overall and
headline ratings. Flip it for a wheel of every rating, his bio, season line,
Statcast numbers, pitch arsenal, next season's projection, and the five
players most like him. Pick one of the five to see the two cards side by
side, or compare with anyone through the search.

A hitter's card also has a spray chart of every hit he had that season. Click
any hit and the card turns on its side, like a phone going landscape, to play
its 3D replay; close it and the card turns back upright to the stats. The
words at the top of the replay say what the play was, and open its game at
that play.

A pitcher's card has the same for his strikeouts: a strike zone with every
strike three of the season where it crossed the plate, colored by pitch and
hollow when it was called. Filter it to one pitch, or start with his nastiest,
the five with the highest Stuff+.

### Player and team stats

**Stats → Player stats** lists every rostered player by any rating, with
filters (minimums and maximums), presets, and starters and relievers apart.
The same list can show the numbers behind the ratings instead: traditional
stats, expected and batted-ball stats, or speed and defence.
**Team stats** ranks the thirty clubs on Hitting, Starters, Relievers and Team
Overall, and opens any club's roster. **How Overall works** explains the
numbers and checks them against each club's actual record.

### Projections and standings

**Stats → Projections** ranks next season's projections for everyone on a
40-man roster by WAR, hitters with wRC+ and plate appearances beside it and
pitchers with FIP- and innings, each with the range it is likely to land in.
Filter by team, by position, or by starters and relievers. The **Standings**
tab adds the players up into a projected record for every club. Pick a club
for the runs behind it, player by player. It rebuilds every hour, so a signing
or trade reaches the standings when the roster changes. **Bouncebacks** lists
who the projections expect to be clearly better than last season, and why.

On Opening Day the projections freeze, and the page becomes the season
under way: every club's record, the record it is headed for, and its odds of
the division, the playoffs, a bye and the title, updated as games end. The
Opening Day projections stay a click away, beside what every player and club
has done since. After the World Series, the page projects the next season.

### Favourite teams and dark mode

Follow your clubs so their games come first. The site is white with one
green; dark mode is near-black with the same green, and team logos switch to
versions drawn for dark backgrounds.

## Features

**3D replay**
- The pitch flies on a path fit to its tracked release point and its exact
  plate crossing.
- Batted balls are reconstructed from exit velocity, launch angle and spray,
  and simulated with drag, lift, bounce and roll. They land where MLB recorded
  them.
- An animated batter and pitcher. The swing is timed so contact happens where
  the ball actually is, and left-handed hitters are mirrored.
- A camera director that works the play like a broadcast: the catcher's view
  through contact, then a high camera that follows and zooms with the ball.
  There's also a centre-field broadcast shot, and free roam to watch from
  anywhere in the park.
- Every park's own outfield wall distances and heights.
- Pre-game, between-innings and final screens, taken from the game's own
  state.
- Highlights play every play of the game in order, from the first inning to
  now. Joined late? They catch you up, then switch back to following live.
- Pick any earlier play and the on-screen score box goes back in time with
  it: the score, count, outs and runners as they stood before that pitch,
  updating as the play lands.
- Contact sounds picked by how well the ball was hit: a barrel, a solid hit,
  or a mishit.
- The strike zone drawn at each batter's own fixed ABS zone.
- The odds of each result once a ball is in play (out, single, double, triple,
  home run), from a batted-ball model on exit velocity, launch angle and spray.

**Game companion**
- Live games streamed pitch by pitch from MLB's live game feed.
- Scorebug with the count, outs and runners, plus the line score, box score,
  at-bat feed, and the two lineups compared side by side, expected batting
  average and slugging included.
- Any past date can be browsed, and *replay mode* re-runs a finished game as if
  it were live.
- The latest day's home runs, and the season's home run leaders', on an overhead
  field on the home page. Each plays its 3D replay over the page.
- League leaderboards: WAR, wRC+, wOBA, FIP, ERA-, xBA, sprint speed and more.
- Player search from anywhere (<kbd>/</kbd>), shareable addresses for pages
  and cards, favourite teams, and light and dark themes.

**Ratings**
- Flippable player cards, shown as percentiles or on the 20–80 scouting
  scale. Hitters are rated on Raw Power, Game Power, Contact Quality, Contact
  Consistency, Bat-to-Ball, Swing Decisions, speed, baserunning and fielding
  by position. Pitchers are rated on Velocity, Stuff, Bat-Missing, Chase,
  Command, Contact Management and Arsenal Depth.
- **Stuff**: a gradient-boosted model of each pitch's run value from its
  velocity, movement and arm angle alone, trained on 2.8 million pitches.
- Each rating blends three seasons and the league average by sample size, with
  the shrinkage measured from how well each stat repeats year to year. Every
  rating comes with its band, and one too uncertain to mean much is hidden.
- **Overall** in runs over a full season, centred on 50 (ten points is about
  a standard deviation). A hitter's is bat, defence and legs. A pitcher's is
  FIP- from his skills, rated against his own role (starter or reliever).
- The five most similar players for every card, matched on the ratings alone.
- A spray chart of every hit a batter had that season, from Statcast. Each
  hit plays its own 3D replay on the card, which links to its game, and the
  hardest-hit balls are listed under it.
- A strike zone chart of every strikeout a pitcher had that season, by pitch,
  replayed the same way, with the highest Stuff+ listed under it.
- Player and team stats pages with filters, presets, rosters and team ratings,
  and traditional, expected and defensive stats for the same players.

**Projections**
- Next season's **wRC+** for hitters, from the bat alone: three seasons and a
  career of expected stats, and age.
- Next season's **plate appearances** and **WAR** for hitters. WAR is projected
  part by part (batting, fielding, baserunning, position) and added up.
- Next season's **FIP-**, **innings** and **WAR** for pitchers. FIP- comes from
  skills (strikeouts, walks, ground balls, barrels, zone contact and Stuff),
  not past results.
- **Projected standings** for every club from its 40-man roster, expected
  playing time and each player's projection, balanced so the league's wins
  equal its losses.
- **Bouncebacks**: hitters, starters and relievers projected to be clearly better
  than last season, with the reason (an injury, a track record, bad luck, good
  Stuff). In the backtest, two in three of the hitters it picked improved.
- Every projection has an 80% range, checked to hold 80% of the time in the
  backtest.
- **Live standings and odds** from Opening Day: each club's projection blended
  with its run differential and record, and the rest of the schedule played
  5,000 times. Its playoff odds beat both the projection alone and the
  standings alone over 2017–2026.
- **Frozen Opening Day projections** for every season, next to what happened.

## How it works

```mermaid
flowchart LR
    MLB["MLB Stats API<br/>(GUMBO live feed, stats, rosters)"] --> Hub
    MLB --> Models
    Savant["Baseball Savant<br/>(Statcast leaderboards)"] --> Models
    Offline["ml/ and scripts/<br/>trained and fitted offline"] -. "model files" .-> Models
    subgraph Server["Python backend (server/)"]
        Hub["feed_hub<br/>one poller per game"] --> Proj["projection<br/>GUMBO → view models"]
        Models["ratings, Stuff,<br/>projections, standings"]
    end
    Proj -- "SSE stream:<br/>snapshot / play / status" --> App
    Models -- "JSON: cards, boards,<br/>projections" --> App
    subgraph Browser
        App["React app (src/)<br/>scorebug, box score, cards, stats"] -- "at-bat payloads" --> Engine["Three.js replay engine<br/>(src/replay/)"]
    end
```

1. **Backend (`server/`).** A small Python server built on the standard
   library's HTTP server, with `requests` as its only dependency. It polls the
   MLB Stats API live feed for each game being watched, every 8 seconds while
   the game is live. It turns the raw feed into compact view models and streams
   them to the browser over Server-Sent Events. It also serves the
   leaderboards, player cards, stats pages and projections, joining MLB stats
   with Baseball Savant's Statcast boards. The trained models ship as plain
   JSON (decision trees and fitted weights) and run without NumPy, so the
   server's only dependency stays `requests`. The stats boards are rebuilt in
   the background every hour.
2. **Frontend (`src/`).** A React app (Vite) renders the live state: scorebug,
   box score, at-bat list and player cards, plus the stats and projections
   pages. Without the backend it falls back to built-in demo data, so the UI
   always runs.
3. **Replay engine (`src/replay/`).** A plain Three.js module with no React
   inside. The app hands it each at-bat. The engine fits the pitch path,
   solves the batted-ball flight, and puts both on a single clock with the
   batter and pitcher animations, so release, contact and landing all line up.
4. **Characters (`assets/animations/player_build.blend`).** One rigged
   character with seven animation clips and a modelled uniform, exported as
   `public/models/player.glb`. Team colours and jersey numbers are applied at
   runtime.
5. **Models (`ml/`, `scripts/`).** Offline, never on the server. `ml/` trains
   the two LightGBM models (batted-ball outcomes and Stuff) on pitch-by-pitch
   Statcast data and exports them to `server/models/`. `scripts/` fits the
   projections, playing time and standings weights, backtests each one, and
   writes the reports the site shows.

### How good the projections are

Each is backtested a season at a time (2018–2026, 2020 skipped). The wRC+ and
FIP- rows use weights fitted only on earlier seasons; the WAR and club wins
rows use weights fitted on every season but the one being projected:

| | Barrels 3D | Simple baseline | Published |
|---|---|---|---|
| Hitter wRC+, typical miss | 21.65 | 22.33 (three seasons of wRC+) | 22.02 (MLB.com) |
| Hitter WAR, typical miss | 1.11 | 1.17 (three seasons of WAR) | 1.09 (MLB.com, 2022–26; ours is also 1.09 on those) |
| Pitcher FIP-, typical miss | 19.3 | 20.1 (past FIP-) | 20.5 (MLB.com, 2022–26), 19.9 (ZiPS, 2026) |
| Club wins, typical miss (RMSE) | 10.2 | 10.5 (last season's run differential) | |

Where the published systems win is pitcher innings, and with them WAR: a
preseason projection knows the winter's news about rotation spots and
injuries, which past innings cannot. The full comparison, and the choices
behind each model, are in the engineering notes.

The detailed engineering notes live in
**[docs/ENGINEERING.md](docs/ENGINEERING.md)**. They cover the physics, the
camera director, how the swing is timed to the ball, the park walls, the
uniforms, the ratings and projections, and the data quirks found along the
way.

## Run it locally

You need Node 18+, Python 3.10+ and [Git LFS](https://git-lfs.com). The 3D
models are stored with LFS, so install it before cloning, or the player model
arrives as a small placeholder file and the characters won't load:

```bash
git lfs install
```

```bash
git clone https://github.com/ethanalder0/Barrels-3D.git
```

Start the backend:

```bash
pip install -r server/requirements.txt
```

```bash
python server/app.py
```

Then the frontend, in a second terminal:

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:5173. Vite forwards `/api` to the backend on port 8787.

**No live game on?** Use replay mode to re-run a finished game as though it
were happening now:

```
http://localhost:5173/?replay=1&speed=12&gamePk=822940&date=2026-08-16
```

`speed` sets how fast the recorded feed is replayed; 12 gets through a whole
game in a couple of minutes. The frontend also runs without the backend, using
demo data (the header says "Demo data").

**While watching:** <kbd>F</kbd> toggles full screen and <kbd>Space</kbd>
pauses or replays the play on screen. <kbd>L</kbd> (or the camera button on the
replay) cycles the camera: home plate → broadcast → free roam.

**In free roam:** <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> or the
arrow keys move, click and drag to look around, <kbd>Space</kbd> goes up and
<kbd>Shift</kbd>+<kbd>Space</kbd> down, and the scroll wheel zooms.
<kbd>B</kbd> turns to the ball and keeps following it from where you are, until
you drag or press <kbd>B</kbd> again.

**Highlights:** the **Highlights** button on Action Replay plays every play in
its list, oldest first. In a game that is still going it switches back to
following live after the newest one; in a finished game it stops on the last
play. Picking a play, pressing **Follow live** or **Stop** ends it early.

**Offline checks.** The replay engine:

```bash
npm run selftest
```

```bash
npm run selftest:parks
```

```bash
npm run selftest:follow
```

```bash
npm run selftest:batdrop
```

The app's data helpers (player search, the Players page, the How Overall works
report, shareable addresses, the home page's field):

```bash
npm run selftest:search
```

```bash
npm run selftest:players
```

```bash
npm run selftest:report
```

```bash
npm run selftest:url
```

```bash
npm run selftest:homefield
npm run selftest:parkview
```

```bash
npm run selftest:zone
```

```bash
npm run selftest:starter
```

```bash
npm run selftest:runs
npm run selftest:scoring

# the daily: the swing, the real moments, and the one try at each
npm run selftest:batting
npm run selftest:moment
npm run selftest:today
npm run selftest:dailystats

# the daily where you call the pitches
npm run selftest:daily
```

And the backend:

```bash
python server/selftest.py
```

```bash
python server/ratingstest.py
```

```bash
python server/forecasttest.py
```

```bash
python server/situationtest.py
```

```bash
python server/livetest.py
```

```bash
python server/homerunstest.py
```

## Refitting the models

The fitted models live in `server/models/` and are refitted once a year,
after the season ends. The scripts fetch what they need from the MLB Stats API
and Baseball Savant and need nothing beyond the server's requirements. Run
them in this order, because each one builds on the files written by the ones
before it:

```bash
python scripts/build_forecast.py
```

```bash
python scripts/build_forecast_pitching.py
```

```bash
python scripts/build_starter_odds.py
```

```bash
python scripts/build_run_prevention.py --cache DIR
```

```bash
python scripts/build_run_scoring.py --cache DIR
```

```bash
python scripts/build_forecast_war.py
```

```bash
python scripts/build_playing_time.py
```

```bash
python scripts/backtest_team_projection.py --cache <folder> --when december --write
```

```bash
python scripts/backtest_live_standings.py --cache <folder> --write
```

```bash
python scripts/build_ratings_report.py
```

The fits write to `server/models/`. The three projection scripts and the ratings
report also write their backtests to `src/data/`, where the site's explainer
pages read them. `--cache` is a folder of your choice for the rosters and
seasons the team backtest downloads.

Once Opening Day has passed, store that season's projections and commit the
file, so the next refit cannot change the record:

```bash
python scripts/freeze_preseason.py --season 2027
```

The two LightGBM models in `ml/` (batted-ball outcomes and Stuff) train on
every Statcast pitch since 2023, which `ml/fetch.py` downloads through
[pybaseball](https://github.com/jldbc/pybaseball). They need pandas, NumPy,
LightGBM and pybaseball. Each script's header says how to run it;
`ml/export_model.py` and `ml/stuff_export.py` write the trees the server
walks. The `ml/pitch_*.py` scripts fit the pitch-by-pitch odds behind the
Pitch Caller. `ml/moments.py` finds the real at-bats for the daily and
`scripts/build_moment_days.mjs` puts them in order, one a day.

## Status

What works today:
- Live and past games, streamed or replayed, end to end.
- The 3D replay of every pitch and ball in play, with an animated batter and
  pitcher, in every park.
- Player cards, ratings, player and team stats, leaderboards and favourite
  teams.
- Next season's projections for players and the projected standings, and
  from Opening Day, live standings with odds and the frozen preseason
  projections. The live side has only been run against past seasons so far;
  2027 is its first season for real.

Not done yet:
- **No fielders or runners.** Only the batter and pitcher are on the field.
- The pitcher's glove never opens or closes, and the cloth follows the body
  but doesn't swing or wrinkle.
- Only favourite teams, the rating scale and recent searches are saved
  between visits; other settings reset.
- Rookies with no MLB time in the last three seasons get no projection, and
  count as replacement-level time in the standings.

## Deploying

The production build is one container: the Python backend serves both the API
and the built frontend from `dist/`, so the whole site is one process on one
origin. To try that locally:

```bash
npm run build
```

```bash
python server/app.py
```

Then open http://localhost:8787.

The site deploys to Heroku from GitHub Actions on every push to `main`
([.github/workflows/deploy.yml](.github/workflows/deploy.yml)). The workflow
checks out with Git LFS (Heroku's own git builds don't fetch LFS files, so the
player model would be missing), runs the self-tests, builds the
[Dockerfile](Dockerfile) and releases it. One-time setup:

1. Create a Heroku app, on a plan that doesn't sleep (Basic or above). The
   backend polls MLB in the background, and an app that sleeps stops polling.
2. In the GitHub repository, under *Settings → Secrets and variables →
   Actions*, add a secret `HEROKU_API_KEY` (Heroku dashboard → *Account
   settings → API Key*) and a variable `HEROKU_APP` (the app's name).
3. Push to `main`, or run the workflow by hand from the *Actions* tab.

In production the backend rate-limits each visitor and caps how many games it
polls at once, so a public site can't be used to flood MLB's API. The limits
are in [server/ratelimit.py](server/ratelimit.py) and
[server/feed_hub.py](server/feed_hub.py).

## Project layout

```
server/            Python backend: MLB feed polling, SSE, leaders, player cards,
                   ratings, projections, and the built site in production
  models/            trained and fitted models, as JSON
src/               React app
  screens/           home, live game, games, leaderboards, player and team
                     stats, projections, How Overall works, settings
  components/        scorebug, replay viewport, player cards, box score…
  data/              API client, page logic, and the models' backtest reports
  replay/            Three.js replay engine: field, pitch, ball, players, cameras
ml/                batted-ball outcome and Stuff models: data, training,
                   evaluation and export
scripts/           model fits and backtests, and asset builds (parks, teams)
public/            static assets served as-is (player model, fonts, audio)
assets/            source assets (Blender build file, park and colour data)
docs/              engineering notes
field.html         the replay lab: the engine on its own, with test at-bats
skintones.html     dev-only picker: a skin tone per player, one headshot at a time
```

## Credits

- **Data:** [MLB Stats API](https://statsapi.mlb.com) and
  [Baseball Savant](https://baseballsavant.mlb.com).
- **Character and animations:** [Mixamo](https://www.mixamo.com) (Adobe),
  rigged and outfitted in Blender. They are included only in built form
  (`public/models/player.glb` and `player_build.blend`). The raw Mixamo FBX
  downloads aren't in this repository, because Adobe's terms don't allow
  sharing them on their own.
- **Typefaces:** [Archivo](https://fonts.google.com/specimen/Archivo),
  [Barlow Condensed](https://fonts.google.com/specimen/Barlow+Condensed),
  and [Besley](https://fonts.google.com/specimen/Besley), all under the SIL
  Open Font License.
- **Skin tone reference:** the [Monk Skin Tone Scale](https://skintone.google)
  by Ellis Monk (Google), under CC BY 4.0, used as the swatches in the picker.
- **3D:** [Three.js](https://threejs.org). **UI:** [React](https://react.dev) and
  [Vite](https://vite.dev).
- **Models:** [LightGBM](https://lightgbm.readthedocs.io) for training, and
  [pybaseball](https://github.com/jldbc/pybaseball) for downloading Statcast
  pitches.

## Disclaimer

Barrels 3D is an independent, non-commercial fan project. It is **not
affiliated with, endorsed by, or sponsored by Major League Baseball**, MLB
Advanced Media, or any MLB club.

MLB, team names, team logos, and broadcast audio clips are the trademarks or
copyrighted material of their owners. They appear here only to identify the
teams and games being shown. Game data comes from MLB Advanced Media and is
subject to [its terms of use](http://gdx.mlb.com/components/copyright.txt). It
is used here for personal, non-commercial purposes.

## License

Made by [Ethan Alder](https://github.com/ethanalder0).

The source code is released under the [MIT License](LICENSE). The license
covers this project's own code and original assets only. It does not cover the
third-party material listed under [Credits](#credits) and
[Disclaimer](#disclaimer), which stays under its owners' terms.
