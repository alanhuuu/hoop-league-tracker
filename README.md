# Serbian boy's basketball league tracker

Basketball league tracker with a Next.js web app and a
Python data-ingestion package.

## Project layout

- `apps/web` contains the Next.js application.
- `packages/db` contains the independent TypeScript database package, Drizzle
  schema and migrations.
- `ingestion` contains the Python package for data sources, parsing, and
  normalization.
- `docs` describes the system architecture and planned data sources.

## Getting started

### Local PostgreSQL

With Docker running, start PostgreSQL 17 from the repository root:

```sh
docker compose up -d
```

The database is available at `127.0.0.1:5432`, with `courtside` as the database
name, username and password. These credentials are for local development.
The connection URL is already set in `.env.example`.

Open a SQL shell:

```sh
docker compose exec postgres psql -U courtside -d courtside
```

Stop it with `docker compose down`. Data persists in the `postgres_data` volume
across restarts. To delete all local database data and start fresh, run
`docker compose down -v`.

### Web app

With Node.js 22 or newer, build the database package first (from the repository
root):

```sh
npm --prefix packages/db ci
npm --prefix packages/db run build
cd apps/web
npm ci
cp ../../.env.example .env.local
npm run dev
```

Open `http://localhost:3000`. With PostgreSQL running, migrations applied and
ingestion data populated, the home page displays `Games in database: N` using a
read-only Drizzle query against the existing `games` table.

Set `DATABASE_URL` in `apps/web/.env.local` or the server environment. Keep it
server-side; do not prefix it with `NEXT_PUBLIC_`. The server-only database module
reuses one connection pool, including during development hot reloads. The home
page queries at request time; `npm run build` needs neither a database connection
nor `DATABASE_URL`. Use `npm run build` and `npm start` for a production server.

Development output lives in `.next-dev`; production builds use `.next`. Keeping
them separate lets build checks run while the development server is active
without replacing its stylesheets or JavaScript assets.

The app imports the local `@courtside/db` package through a file dependency.
Rebuild that package after changing its schema or connection code.

#### Frontend styling

The app uses Tailwind CSS v4 through `postcss.config.mjs`. Global styles and
the Graphite Silver design tokens live in `apps/web/src/app/globals.css`,
imported by the root layout. It uses system fonts, so builds do not download fonts.
The shared `src/components/app-shell.tsx` provides the route-aware header,
desktop/tablet icon rail, mobile bottom navigation and frosted content surface.
Players displays the season leaderboard; Games displays the weekly schedule
with a month calendar and team-logo matchup cards.

Team names come from schedule ingestion through the Games API. Downloaded logos
are served at `/team-logos/<schedule-team-id>.png`; construct the path using
`firstTeamId` or `secondTeamId` and show a fallback if the image fails to load.
See [team assets](docs/team-assets.md) for source URLs, ID scope and refresh
instructions.

shadcn/ui is initialized with the `base-nova` style, React Server Component
support, and the existing `@/*` alias. Configuration lives in
`apps/web/components.json`; reusable components belong in `src/components/ui`.
The initial `Button` component is available, and `src/lib/utils.ts` exports the
`cn()` class-merging helper. Add further components from `apps/web`, for example:

```sh
npx shadcn add card
```

Frosted surfaces use [Liqui Design](https://liqui.design/docs), with
`@liqui-design/glass` as the rendering dependency. Its editable Base UI button
and select components live separately in `src/components/ui/liqui`, with the
upstream MIT license. The original shadcn Button remains available.
`components.json` registers the `@liqui-design` registry for further components.
The shared optical settings are in `ui/liqui/material.ts`; the neutral `--lq-*`
color tokens are in `globals.css`.

The application uses a fixed light appearance. CSS and the initial color-scheme
meta tag both declare `only light` to opt out of automatic browser darkening and
keep the table and glass surfaces consistent.

The main panel and dropdown popup use the library's frosted material; search,
the team trigger and action buttons use glass surfaces with restrained refraction. Table text
stays above the material layers. The scrolling content wrapper is now
`.page-glass-content`. The library supplies frosted fallbacks where SVG backdrop
refraction is unavailable; actual Safari/Firefox rendering has not been verified.

Run `npm test`, `npm run typecheck` and `npm run build` from `apps/web` to validate
frontend changes. The homepage retains its database count as a local connectivity
check.

#### Games schedule

The Games page loads `GET /api/games` and opens the Monday–Sunday week containing
today in `Europe/Belgrade`. The left month calendar marks dates with games;
selecting a date selects its week and brings the date into view. Month controls
browse the calendar, week controls change the displayed week, and Today resets
the selection. The team filter uses schedule team IDs and applies to the cards
and calendar markers. Desktop cards use two columns where space permits; mobile
uses a compact week strip, an expandable month calendar, and one card per row.

Completed-game scores come from the stored schedule quarters plus overtime,
independently of detailed box scores. Explicitly null overtime contributes zero;
missing or null regulation periods leave the final score unavailable. Winning
scores are emphasized only when the schedule winner agrees with the totals.
Upcoming fixtures show the supplied tip-off time in Serbia; schedule times may
be unconfirmed, and midnight timestamps are preserved without inferring TBD.
Postponed and unknown games retain explicit labels and unavailable scores stay
dashes. Missing team names and logos have neutral fallbacks. Loading, retryable
error, season-empty, week-empty and team-filter-empty states are distinct.

Matchup cards link to `/games/{contestId}` using the DScore contest ID. Schedule
date and team selections are stored in `?date=YYYY-MM-DD&team={scheduleTeamId}`
and carried onto game links, so browser Back and Back to schedule restore them.
Direct game links return to the game's date when it is available. Invalid date
and team query values are ignored.

The game page fetches `GET /api/games/{id}` and checks the returned contest ID.
Its matchup overview shows team logos, final score or game status, the date and
tip-off in Serbia, and available quarter scores with a combined OT column.
Scores use the stored schedule first and fall back to complete team box-score
scores for completed games. DScore comparisons show field goal percentage,
rebounds, assists, steals and turnovers with blue home and green away bars.
The DScore player box score switches rosters above one table showing MIN, PTS, REB,
AST, STL, BLK, TO, FG made/attempted and EFF. Minutes retain the source's whole
minutes. Missing statistics show dashes, while zeroes and negative efficiency
remain visible. Roster matching uses the schedule team ID saved with each game
performance.
Team comparisons and player statistics sit side by side on desktop and stack on
small screens, with horizontal scrolling confined to the tables. The close
button returns to the selected schedule. Loading, invalid ID, not found,
retryable error, upcoming, postponed and unavailable statistics states are handled.
Transfer registration/history support remains [deferred](docs/data-sources.md#deferred-player-transfers-and-historical-team-attribution).

With the app and Chrome running with `--remote-debugging-port=9333`, run the
browser checks from `apps/web`:

```sh
node --env-file=../../.env.example tests/browser/games.mjs
node tests/browser/game-details.mjs
```

This checks every live schedule card against the API and compares the API with a
read-only PostgreSQL snapshot when `DATABASE_URL` is set. It also exercises
calendar and week navigation, team filtering, keyboard date selection, loading,
retry, missing-data states and responsive layouts. Screenshots and results are
saved under `/private/tmp/courtside-games/browser` by default. Override
`GAMES_APP_URL`, `GAMES_BROWSER_URL` or `GAMES_OUTPUT` as needed.
The game details check also compares rendered team and player statistics with
the live endpoint and checks roster switching, overtime and mobile table scrolling.
Set `GAME_DETAILS_SCREENSHOTS` to a directory to save its screenshots.

#### Players leaderboard and drawer

The Players table shows player, team, games played (GP), and per-game MIN, PTS,
REB, AST, STL, BLK, TO, FG%, 3P%, FT% and EFF. It fetches the leaderboard once
per mount, then searches names, filters teams and sorts columns in the browser.
Name search ignores case and accents, including `đ` / `dj`. Points descending is
the default order; ties use player ID, and missing values remain last in either
direction. Missing statistics display as `—`; zeroes remain zeroes. Shooting
percentages use the source's percentage scale (0–100).

All matching players render immediately in the scrollable table, with no
pagination or Load more button. Search, team and sort changes return the table
to its top. The count shows matching players against the full dataset.
The table scrolls within its region, with sticky headings and player
names. Loading, retryable errors, empty season data and no matching players each
have dedicated states.

Click a player row, or focus its player-name button and press Enter or Space,
to open the modal player drawer. Its header shows a circular player initial,
name, team, season, games played and the Per game / Totals switch. A season
overview on the left features points, efficiency, rebounds, assists and minutes.
The right side groups shooting, ball handling, defense, rebounding and fouls;
the sections stack on narrow screens. Shooting rows show makes/attempts,
percentages and accuracy bars for field goals, two-pointers, three-pointers and
free throws. Switching modes updates both the overview and detailed statistics.

The drawer fetches `/api/players/{id}` when opened and uses its season snapshot
directly; switching modes does not refetch or reconstruct totals from rounded
averages. Totals display as integers, averages use one decimal, and percentages
use one decimal in both modes. Missing values display as a dash, distinct from
zero. Loading and retryable error states keep the drawer dismissible; closing
aborts any pending request.

Overview and Game log tabs share that same response. Game log shows a chronological
performance chart above the complete game-statistics table. The chart can display
points, rebounds, assists, efficiency, minutes, steals or blocks; selecting a point
or matchup highlights its performance. The table defaults to newest first, and
date, matchup and all statistical headings toggle sorting without another request.
The chart always retains chronological order. Missing dates and statistics sort
last in either direction. Tab selection persists while navigating between players;
opening a new drawer starts on Overview. Per game / Totals applies to Overview.

Game matchups use the schedule team names in home/away order. Minutes retain
whole-minute DScore precision, and shooting percentages retain the source game
values. Zero-minute and all-zero roster rows remain visible; no DNP status is
inferred. Dates use `Europe/Belgrade`. Results show scores in matchup order, with
W in green and L in red, based on the schedule winner and the team ID stored with
that performance. A later KSS season-team change does not relabel old games.
Missing finalized box scores show a dash. The table scrolls horizontally within
the drawer, with the matchup pinned. Loading, retryable errors and empty history
have dedicated states, and player navigation clears stale history immediately.

Previous/Next arrows and the player count sit beside the name in the header and
follow the current filtered, sorted leaderboard. They preserve the Per game / Totals setting and
stop at the first/last player. Navigating cancels any unfinished player request.
The header reserves space for navigation and the counter so name length and
position digits cannot shift the controls. Long names truncate with the full
name in a tooltip; compact headers use a separate controls row.

Escape, the close button or the backdrop dismisses the drawer and restores focus
to the opening player without changing filters, sorting or either table scroll position.
The drawer floats on the right on desktop, widens on tablet and fills the screen
on mobile. It slides in from the right and slides out on dismissal while the
backdrop fades; reduced-motion preferences disable these transitions.

#### API endpoints

For username/password accounts, player stars and the **Starred only** filter,
see [accounts and saved players](docs/accounts.md), including setup and
integration/browser checks. No email service is required.

`GET /api/leaderboard` returns the player leaderboard from `player_season_stats`
for league `290`, season `2026-27`, matching the ingestion scheduler. Players are
ordered by average points descending, then player ID ascending for ties. Each
record in the JSON array contains only `playerId`, `playerName`, `teamName`,
`gamesPlayed` and `averages`. Averages retain the values stored by ingestion.
The endpoint and page share a validated response contract in `src/lib/stats.ts`.
The endpoint queries on each request, returns `[]` when no players match, and returns HTTP `500` with
a generic JSON error if the database query fails. To check it while the server
is running:

```sh
curl --fail http://localhost:3000/api/leaderboard
```

`GET /api/games` returns the schedule for league `290`, season `2026-27`, ordered
by tip-off time ascending, then contest ID ascending for ties. Each record in the
JSON array contains only `contestId`, `round`, `time`, `firstTeamId`,
`secondTeamId`, `firstTeamName`, `secondTeamName`, `gameStatus`, `score` and
`winnerId`. Names come from the schedule and are available without box scores.
They remain `null` on legacy records until the next schedule refresh. Both names
are also included by `GET /api/games/{id}`. Times are ISO 8601
timestamps; scores and game statuses retain their stored values, including
`null` scores and postponed games. The endpoint queries on each request, returns
`[]` when no games match, and returns HTTP `500` with a generic JSON error if
the database query fails. To check it while the server is running:

```sh
curl --fail http://localhost:3000/api/games
```

`GET /api/games/{id}` returns one game's stored schedule and box-score fields
for the same league and season, including `firstTeam` and `secondTeam` with
their period scores and team totals. League and season metadata are omitted.
`playersByTeam` is an array of `{ teamId, teamName, players }` groups. Player
records contain DScore individual game statistics, player ID/name, contest ID
and the schedule team ID/name represented in that game. League and season
metadata are omitted. Performances are matched by DScore `contestId`, league
and season, then grouped by their game-specific team ID. This works before KSS
season summaries are available and does not relabel history after a transfer.
Transfer registration and cross-season identity remain unverified; see
[player transfers and historical team attribution](docs/data-sources.md#deferred-player-transfers-and-historical-team-attribution).

Upcoming, postponed and incomplete games return the available data without
inventing statistics: missing scores and team box scores stay `null`, and
missing player records produce `playersByTeam: []`. The game
and players are read in one read-only snapshot. Contest IDs must be positive
PostgreSQL integers (`1` to `2147483647`): invalid IDs return HTTP `400`, missing
or out-of-scope games return HTTP `404`, and database failures return HTTP `500`
with a generic JSON error. For example:

```sh
curl --fail http://localhost:3000/api/games/18328
```

`GET /api/players/{id}` returns one player's season summary and game history for
the same league and season. The JSON object contains `playerId`, `playerName`,
`teamName`, `gamesPlayed`, `averages`, `totals` and `games`. Each game contains
`contestId`, `teamId`, `teamName`, `playerName`, `matchup`, `time` and the stored
DScore game statistics. `time` is an ISO
8601 timestamp from the schedule's `games` table, matched by `contestId`. History
is ordered by `time` descending, then `contestId` descending for ties. A missing
schedule timestamp is returned as `null` and sorted last, preserving the
performance. League and season metadata are omitted from the response; game rows
also omit the repeated player ID. Players without game history return
`games: []`. The tables are read in one read-only snapshot so an ingestion
refresh cannot mix different versions of the summary and game history.

Each performance also contains `result`: either `null` when finalized box-score
scores are unavailable, or `{ outcome, firstScore, secondScore }`. Scores follow
the matchup's team order. `outcome` is `W`, `L` or `null` when the stored
game-specific team ID or schedule winner is unavailable. Result metadata is read
in the same transaction. The schedule join is scoped by
DScore contest ID, league and season.

Player IDs must be positive PostgreSQL integers (`1` to `2147483647`). Invalid
IDs return HTTP `400`, missing players return HTTP `404`, and database failures
return HTTP `500` with a generic JSON error. For example:

```sh
curl --fail http://localhost:3000/api/players/15
```

### Database package

With Node.js 22 or newer installed:

```sh
cd packages/db
npm install
cp ../../.env.example .env
npm run build
```

`@courtside/db` builds independently of the web app. It exports `createDb(url)`
and a `Database` type; schema definitions are available through
`@courtside/db/schema`. Call `db.$client.end()` when closing a connection.

The statistics baseline is `packages/db/drizzle/0000_initial_schema.sql` and its
`0000_snapshot.json`. Accounts and saves use the additive
`0001_accounts_and_saved_players.sql` migration, and username credentials add
`0002_username_password.sql`. These preserve existing statistics and saves.
Keep `packages/db/src/schema.ts` and migration snapshots aligned; use additive
migrations for further changes. Initialize a fresh database from `packages/db`:

```sh
npm run db:migrate
```

The migration command loads `DATABASE_URL` from `packages/db/.env` or the shell
environment. The initial schema includes game statuses, competition context and
team names. See the [Drizzle PostgreSQL documentation](https://orm.drizzle.team/docs/get-started/postgresql-new)
for the database tooling.

The `games` table mirrors `GameBoxScore` in `ingestion/src/ingestion/models.py`, with the
DScore `contest_id` as its primary key (`Game.id` in the schedule). It adds the
required `league_id` and `season`, plus the schedule's round, timezone-aware time,
team IDs and names, winner ID, game status and optional KSS/Genius IDs and forfeit flag.
The initial schema includes nullable `first_team_name` and `second_team_name`
columns. Schedule ingestion populates and updates them from the source without
changing stored box-score team names or statistics.
`game_status` holds the schedule's
`completed`, `unplayed`, `unknown` or `postponed` classification; `status`
preserves the box-score source value such as `F`.

An explicit DScore `postponed` status is retained when score and winner are
null. Future unscored fixtures are `unplayed`; elapsed unscored fixtures without
an explicit postponement are `unknown`. A postponed game carrying a score or
winner is reported as invalid, leaving its previous stored record intact.
Schedule refreshes update the same contest ID when a game is rescheduled.
Only `completed` games are eligible for box-score retrieval; postponement is
not inferred from missing results. Preserve the source timestamp, but display
postponed fixtures as "Postponed" rather than a confirmed upcoming tip-off.

The nullable `score` JSONB column preserves `Game.score` independently of the
box score, including the source score ID, quarter scores and overtime scores.
Use Pydantic's English field names when serializing it; store SQL `NULL` when
the schedule has no score.

`first_team` and `second_team` are JSONB columns containing each complete
`TeamBoxScore`, excluding player rows and including team identity, period scores and totals, using
Pydantic's English field names (`model_dump(mode="json", by_alias=False)`).
DScore player rows are stored separately in `player_game_stats`.
Box-score columns are nullable so unplayed games can be stored before statistics
are available. Python writes
use the SQL column names in snake case; Drizzle properties use camel case.

The `player_season_stats` table stores the season summary from `PlayerSeasonStats`,
with a composite primary key on `player_id`, `league_id` and `season`. Its required
`totals` and `averages` JSONB columns preserve the nested Pydantic models using
their English field names (`model_dump(mode="json", by_alias=False)`).

The `player_game_stats` table stores DScore performances as individual columns,
keyed by `(player_id, league_id, season, contest_id)`. Schedule context supplies
competition and team IDs; DScore supplies player names and statistics. Each row
stores its game-specific `team_id` and `team_name`. Counts use integers (including
signed efficiency); percentage columns retain the existing double-precision type.
KSS game references remain in `games.kss_live_id`, separate from DScore contest IDs.

The source switch targets a fresh database through the initial migration. An
already-migrated database with the old KSS performance schema is not upgraded by
rerunning `db:migrate`; no data conversion or reset is performed automatically.

### Ingestion package

```sh
python -m venv .venv
source .venv/bin/activate
python -m pip install -e "./ingestion[test]"
python -m pytest ingestion/tests
```

The ingestion package fetches and validates DScore schedules and completed-game
box scores, plus KSS player-season statistics. Game schedules, team box scores,
player season summaries and individual player game statistics can be persisted
to PostgreSQL. The default test suite uses saved responses and mocked HTTP.

Python uses Psycopg 3 and the same `DATABASE_URL` as Drizzle. Export it in the
shell before connecting; the Python package does not load `.env` files itself.
For local development, load the existing example from the repository root:

```sh
set -a
source .env.example
set +a
```

Use the connection as a context manager to commit on success, roll back on an
exception, and close it on either path:

```python
from ingestion.persistence.database import connect

with connect() as conn:
    assert conn.execute("SELECT 1").fetchone() == (1,)
```

Use the refresh workflows to fetch and save records with the transaction
boundaries used by ingestion:

```python
from ingestion.workflows import (
    refresh_game_stats,
    refresh_player_season_stats,
    refresh_schedule,
)

schedule_result = refresh_schedule(league_id=290, season="2026-27")
box_score_result = refresh_game_stats(games=schedule_result.records)
player_result = refresh_player_season_stats(league_id=290, season="2026-27")

# Inspect every result: records contain committed successes, and failures
# contain fetch/validation failures and, for box scores/players, write failures.
for result in (schedule_result, box_score_result, player_result):
    print(result.status, len(result.records), result.failures)
```

By default, `fetch_player_season_stats` and `refresh_player_season_stats` discover
players from the KSS leaderboard on each call. Supply `player_ids` to fetch only
known players directly, without a leaderboard request:

```python
player_result = refresh_player_season_stats(
    league_id=290, season="2026-27", player_ids=[15],
)
```

An empty list makes no requests or writes. Repeated IDs are processed once, in
first-occurrence order. Each player's published season summary commits independently;
game histories are populated by DScore game ingestion.

Each refresh function fetches and parses its input before opening database write
connections. The valid schedule records commit as one batch; a write failure
rolls back that batch and raises `IngestionWorkflowError`. Each game's team and
player box scores commit together. Each KSS season summary commits independently.
A box-score or player write failure rolls back that item, reports its ID and error, and lets later items continue. Successes are recorded only after
commit. Failed fetches retain existing data. Each validated player performance is
inserted or updated in place; unchanged rows and omitted players stay untouched.
Empty fetch results perform no writes.

The operations can run independently. `refresh_game_stats` accepts previously
obtained `Game` objects and does not fetch or update the schedule. Only completed
games stored in the database are eligible. Before fetching, it queries their
stored box scores and skips games only when `status = 'F'`, both team payloads
and player performances for both schedule team IDs are present. Missing player
rows on either side make an otherwise saved final eligible again. The selection
connection closes before fetching. A selection failure raises
`IngestionWorkflowError` without fetching. Refresh the schedule to discover newly
completed games.

Schedule rows must already exist before saving box scores or referenced player
games. Box-score responses must match the requested contest ID and have final
status `F`. Non-final responses and failed fetches or writes leave the stored
values unchanged and eligible for retry on the next run. No separate sync flag
is needed: final status, team totals and both player rosters commit together. To apply a
correction to an already saved final, explicitly fetch it with `fetch_game_stats`
and write it with `save_box_score`; the refresh workflow skips saved finals. Run
ingestion sequentially so overlapping runs do not overwrite newer snapshots with
older ones.

#### Logging and monitoring

The scheduler configures Python's built-in logging at `INFO` level on stderr.
For manual refreshes, configure it once before calling the workflows:

```python
from ingestion.logging import configure_logging

configure_logging()
```

Existing application logging configuration is preserved. Each refresh logs its
start and completion, workflow name, league/season where applicable, status,
`saved` and `failed` record counts, and `duration_seconds` measured with a
monotonic clock. Saved counts include only committed schedule rows, box scores,
or KSS season snapshots. Player performances commit with their DScore box score
and are not counted as separately refreshed season snapshots. Skipped finals
and empty inputs count as zero saved records and are successful no-ops.

Successful summaries use `INFO`, partial summaries use `WARNING`, and failed
summaries use `ERROR`. Individual failures include the player or contest ID,
exception type and message, and source row number when available; an unavailable
ID is shown as `None`. Schedule persistence failures count every rolled-back row
as failed. Workflow exceptions produce one traceback at the refresh boundary
and propagate to the caller. Their summaries include `aborted=true`; counts
cover committed successes and known record failures, excluding unprocessed
records. An interruption logs `status=interrupted` and propagates too.

The scheduler logs its retry decisions without duplicating workflow tracebacks
or treating partial results as exceptions. To keep a local log while running:

```sh
.venv/bin/courtside-scheduler 2>> ingestion.log
```

These lifecycle summaries provide basic monitoring without additional services.

#### Local scheduled ingestion

With PostgreSQL running, migrations applied, and `DATABASE_URL` exported, install
the updated package and start the scheduler from the repository root:

```sh
.venv/bin/python -m pip install -e "./ingestion[test]"
.venv/bin/courtside-scheduler
# Equivalent without reinstalling the console command:
.venv/bin/python -m ingestion.scheduler
```

This is a foreground process for the supported 2026–27 Triglav KLS sources
(DScore league 290 and KSS `s2627/kls`). Leave it running with the computer awake;
Ctrl-C stops it. It uses the existing refresh workflows and these frequencies:

| Data | Frequency |
| --- | --- |
| Schedule | At startup, then at least daily while running. |
| Newly completed games | Check every 30 minutes from two hours after tip-off until twelve hours after tip-off, stopping once the final box score is saved. Daily schedule checks also retry older missing results/box scores. |
| Player season summaries | At startup, after newly observed completed games, 24 hours after each completion batch, and weekly between games. |

The scheduler wakes every 30 minutes and makes source requests only when work
is due. Checks can be delayed by up to one polling interval plus the duration of
the previous run. A daily schedule refresh discovers changed tip-off times and
postponements; explicitly postponed games do not trigger frequent checks.
Unknown/unscored games stop triggering frequent checks twelve hours after their
scheduled tip-off. Newly observed final results trigger player refreshes even
when their DScore box scores are not yet available. The next-day refresh allows
for delayed KSS publication; it does not assume both sources publish together.

Every batch refreshes and commits the schedule before fetching box scores or
player snapshots. A failed/empty schedule blocks dependent work for that tick;
valid committed records from a partial schedule can proceed. Exceptions and
record failures are logged without stopping the loop. Incomplete player refreshes
retry every 30 minutes for up to twelve hours, then daily until successful.
Retries target only failed player IDs when all failures identify a player;
discovery failures without IDs require another full attempt. New completion
and next-day follow-up refreshes still include all players.
Saved final box scores retain the existing workflow's explicit-correction policy.

Runs execute sequentially, with no backlog of missed ticks. A POSIX file lock in
the system temporary directory prevents a second scheduler for this league on
the same machine and user from running; the OS releases it if the process exits.
Run manual ingestion separately while the scheduler is stopped. Timing state is
kept in memory: restarting refreshes the schedule and players immediately, while
the database still prevents refetching saved final box scores. There is no
background service, persistent job queue, or catch-up after sleep/shutdown.

HTTP attempt starts, including retries, are spaced by at least 1.5 seconds.
`--request-interval SECONDS` changes that spacing. `--poll-seconds SECONDS`
changes the scheduler's check/retry interval; use short intervals only with
mocked workflows. Both options accept 0.001 to 86400 seconds. The automatic-loop
test uses real 10ms waits and mocked
sources, with separate tests for timing boundaries, failures, and process locks:

```sh
.venv/bin/python -m pytest ingestion/tests/test_scheduler.py -q
```

The `ingestion.persistence` package also exposes lower-level writes that leave
connection and transaction management to the caller. To persist already parsed
games and box scores with the same boundaries:

```python
from ingestion.persistence.game_persistence import save_box_score, upsert_schedule

# schedule_result and box_score_result are the fetchers' parsed results.
# Inspect their statuses/failures before deciding which records to persist.
with connect() as conn:
    upsert_schedule(conn, schedule_result.records, league_id=290, season="2026-27")

for box_score in box_score_result.records:
    with connect() as conn:
        save_box_score(conn, box_score)
```

`upsert_schedule` inserts or updates schedule fields by contest ID without
changing stored box scores. Both `upsert_schedule` and `refresh_schedule` require
league and season context; the scheduler supplies `290` and `2026-27`. The
initial schema requires both fields without database defaults.
`save_box_score` replaces game details and both team
JSONB values, including team scores and totals. It raises `ValueError` if the
contest has no schedule row. Both functions use parameterized SQL and leave commits,
rollbacks, connection cleanup and database errors to the caller.

Persist KSS season summaries from each `PlayerSeasonStats` snapshot:

```python
from ingestion.persistence.player_season_persistence import upsert_player_season_stats

# player_result comes from fetch_player_season_stats; inspect its failures first.
with connect() as conn:
    for player in player_result.records:
        upsert_player_season_stats(conn, player)
```

`upsert_player_season_stats` inserts or replaces player information, published
totals and averages by `(player_id, league_id, season)`. Shooting percentages
remain in the `totals` and `averages` JSONB values using English field names.
It preserves zeros, decimal values and negative efficiency without recalculating
the summary from game history. All fields in the current season model and table
are required; the function does not replace missing values with zeros. It does not parse game histories or require a persisted schedule. SQL is parameterized;
connection management, commits, rollbacks and database errors belong to the caller.

Persist a DScore game box score and all player performances together:

```python
from ingestion.persistence.game_persistence import save_box_score
from ingestion.persistence.player_game_persistence import save_player_game_stats

# Persist the schedule first. box_score is a validated final GameBoxScore.
with connect() as conn:
    save_box_score(conn, box_score)
    save_player_game_stats(conn, box_score)
```

`save_player_game_stats` uses the stored contest's league, season and schedule
team IDs, then upserts the performances from both validated DScore rosters.
The key is `(player_id, league_id, season, contest_id)`. New rows are inserted,
changed rows are updated, and identical rows are not rewritten. Players omitted
from a response are retained. Player IDs must be unique across the game; missing/empty rosters and
invalid statistics fail validation. Zero-minute rows and negative efficiency
are retained. Team JSONB excludes these player rows. The caller owns the shared
transaction so a failed player insert also rolls back team statistics.

After starting local PostgreSQL and applying the Drizzle migrations, verify
connectivity, transaction handling, game persistence and player season/game upserts:

```sh
RUN_DATABASE_TESTS=1 .venv/bin/python -m pytest \
  ingestion/tests/test_database_integration.py \
  ingestion/tests/test_game_persistence_integration.py \
  ingestion/tests/test_player_season_persistence_integration.py \
  ingestion/tests/test_player_game_persistence_integration.py \
  ingestion/tests/test_workflows_integration.py -v
```

These opt-in tests create and remove their own test tables. Persistence tests
use temporary copies of the migrated `games`, `player_season_stats` and
`player_game_stats` tables and verify stored values with SQL, without changing
application records. Workflow tests use isolated copies in a temporary test
schema to verify commits across independent connections and remove it afterward.
See the [integration coverage matrix](docs/integration-tests.md) for the 16
persistence and transaction acceptance cases and the current missing-value rules.

Player and box-score fetchers return `IngestionResult` with `records`, `failures`
and a `status` of `success`, `partial` or `failed`. The schedule fetcher returns
`ScheduleResult`, which adds `league` metadata and holds valid games in `records`.
Malformed leaderboard rows, schedule entries and individual statistics are
reported without stopping later records. Failures include the exception type,
message, record ID when available, and source row number when applicable.
Check each result's `status` before reporting a successful run. Unavailable or
unusable top-level schedule/leaderboard responses raise `IngestionWorkflowError`
with the original cause. Box-score failures leave the schedule intact. See
[data-source examples](docs/data-sources.md) for usage.

To test the full fetch-and-parse flows against the live 2026–27 Triglav KLS
sources (DScore league 290 and KSS `s2627/kls`), run:

```sh
RUN_LIVE_INGESTION=1 .venv/bin/python -m pytest \
  ingestion/tests/test_live_ingestion.py -v -s
```

These opt-in tests retrieve every completed game's box score and every listed
player's season page, sequentially with at least 1.5 seconds between request
starts. They can take several minutes. Raw responses, normalized JSON, request
manifests and summaries are saved in the pytest temporary directories printed
during the run. KSS footer/history discrepancies are reported in its summary;
the published season totals are preserved.
