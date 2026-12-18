# Data sources

Last updated: December 18, 2026.

## Source strategy

MVP architecture: use DScore for schedules and finalized game box scores, the expanded KSS leaderboard for player discovery, and KSS individual player pages for published player-season statistics. Our leaderboard reads those same player-season totals; the upstream leaderboard supplies only player IDs and names. This discovers listed players independently of whether their teams have completed games. The December 10 browser captures establish that KSS exposes season totals, games played and per-game averages without reconstructing participation from DScore play-by-play. This is a technical feasibility finding, not confirmation of permission for automated retrieval or redisplay. The hybrid architecture is recommended pending the remaining access and coverage checks below. Live tracking is outside the MVP.

The current implementation uses KSS player pages for individual player game
statistics as well as season summaries. `PlayerGameStats` represents KSS game
history. DScore models retain game details, team identity, period scores and
team totals; they ignore the individual player arrays. There is no separate
`PlayerBoxScore` model, and team JSONB in `games` excludes player rows. The
DScore player-level findings below remain historical research references.

## Deferred: player transfers and historical team attribution

Transfer support is deferred as of December 18, 2026. The current schema stores
one reported `team_name` per player, league and season in `player_season_stats`;
`player_game_stats` has no team identity. The game details API groups performances
using that season-level name, and player game-history W/L uses the same reported
team. If a refresh changes the name after a transfer, old performances can be
grouped under the new team and historical W/L can become unavailable or incorrect.
The KSS heading is a reported association, not verified current registration.

While running, the local scheduler refreshes players on startup, when it observes
newly completed games, one day after that observation, and every seven days
otherwise. A successful refresh replaces the reported season team; it does not
record a transfer or preserve earlier memberships. Normal discovery uses the KSS
leaderboard, so players who disappear from it remain stored but may stop receiving
updates. KSS behavior after transfers, including player IDs, retained game history
and season-summary scope, has not been verified with an actual transfer example.

The minimal candidate fix is to add a nullable game-specific team ID to each
player performance and use it for roster grouping and historical W/L. Keep KSS
as the statistics source. DScore's already-fetched game responses contain home
and away player lists (`d_igraci` and `g_igraci`), which the current parser discards;
those lists could supply membership without additional KSS requests. Match the
player within the same contest and competition season, then store the schedule
team ID for that side. Box-score team IDs belong to a separate namespace.

Before implementation, verify a transferred player's identity across both
sources. The earlier audit found matching player IDs in its sample, but no player
in that sample represented multiple teams. Saved KSS player-page game rows expose
matchup labels without an explicit player-team field; KSS game-page extraction
is an alternative to investigate, not a verified implementation path. Backfill
existing performances from verified game rosters, leaving unresolved membership
null rather than copying the latest season team. Saved DScore finals are normally
skipped, so backfilling discarded rosters would require an explicit refetch.
Validate with a transfer example that refreshing the season team leaves earlier
game membership and W/L correct. No transfer dates, membership-history service
or dedicated transfer table is proposed for this scope.

## DScore assessment

DScore supplied all data needed to rebuild the completed-game leaderboard for the 2026–27 Triglav KLS snapshot on December 3, 2026. All 29 completed games had complete final player and team box scores. The 168 confirmed participants matched KSS Live on every comparable counting total and shooting percentage. DScore is a viable source for the single-league schedule and completed-game MVP. Its ability to reproduce cumulative season totals remains useful as a validation reference, but custom participation detection and season aggregation are no longer recommended as the primary season-statistics path under the proposed hybrid architecture. Production use remains conditional on confirming permission for recurring retrieval and display, and verifying that corrections and the next rounds continue to reconcile. Live scoring, player metadata and continuity across seasons remain unverified.

## Verified endpoints

These are observed web application endpoints. The checks used ordinary HTTPS GET requests with `Accept: application/json`.

| Request | Observed response |
|---|---|
| `GET /leagues/290/public-schedule` | `{"league": {...}, "contests": [...]}` in one response. The path ID selected the 2026–27 Triglav KLS regular season. The payload contained 132 unique contests over 22 rounds. |
| `GET /contests/{contest_id}/statistics` | Contest context, two team labels, `boxscore`, play-by-play (`pbp`), and source and clock metadata. Use the schedule row's `id`. |
| `GET /active-leagues` | `data[]` with 32 entries at inspection, including league 290, its start date of October 31, 2026, and `kss_live_slug: "kls"`. |
| `GET /leagues/284/public-schedule` | Another league, 2.MLS, returned 240 schedule rows. Its player statistics and identity scope are unverified. |
| `GET /season?date=2025-12-03` | The response reported `selectedYear: 2027`. Historical selection by date and a reliable way to discover earlier Triglav KLS IDs remain unverified. |

[Schedule interface](https://dscore.live/integrations/leagues/league/290/schedule) · [Triglav KLS schedule JSON](https://new-api.dscore.live/leagues/290/public-schedule) · [Completed statistics example](https://new-api.dscore.live/contests/18328/statistics) · [Upcoming statistics example](https://new-api.dscore.live/contests/18455/statistics) · [Active leagues](https://new-api.dscore.live/active-leagues) · [2.MLS schedule JSON](https://new-api.dscore.live/leagues/284/public-schedule) · [Season selector probe](https://new-api.dscore.live/season?date=2025-12-03)

### Schedule and classification

- `league` gives the competition ID, name, type, KSS slug and optional Genius competition ID. Each contest gives `id`, `round`, `time`, `first_team_id`, `second_team_id`, corresponding team objects, `status`, `score`, `winner` and optional reference IDs. Preserve `kss_live_id` as a separate contest reference.
- For a completed candidate, require an elapsed scheduled time, a valid score, and a winner ID matching the team with the higher score. Add `A1`–`A4` and `A_extra` for the first team and the corresponding B fields for the second. In contests 18333 and 18344 both schedule overtime fields were explicitly `null`. The regulation totals matched their final box scores. A missing field or null regulation period is a validation failure.
- Require a final `boxscore.status: "F"`, both player arrays and both team totals, matching contest context and valid box-score math before persisting finalized game statistics. All 132 schedule rows had `status: "scheduled"` in this capture.
- A future contest with null score and winner is `unplayed`. An elapsed unscored fixture without an explicit explanation is `unknown`. An explicit source `status: "postponed"` with null score and winner is `postponed`, preserving the original timestamp and contest ID until a later schedule refresh supplies a new time/status. A postponed contest carrying a score or winner is reported as a validation failure, preserving the previous stored record. Do not infer postponement or cancellation from missing scores. Forfeit, cancellation and overtime workflows have yet to be verified on actual games.
- The December 14 API inspection confirmed explicit postponements for December 12 contests 18360 (Dunav 2014–Dynamic BG), 18362 (Futog–Mega Super) and 18364 (BKK Radnički–Vojvodina mts). These fixtures are excluded from completed-game statistics retrieval. The initial PostgreSQL schema includes the `postponed` enum value.
- Of the 103 upcoming fixtures, 96 used a `00:00:00Z` time. Preserve the raw value and treat the tip-off time as potentially unconfirmed. Contest 18455 returned HTTP 200, `source: "kss"`, box-score status `P`, string-valued 0–0 scores, empty player arrays and no play-by-play events. Its availability envelope labeled the box score and play-by-play available, so it is insufficient as a finality or completeness signal.

[Schedule JSON](https://new-api.dscore.live/leagues/290/public-schedule) · [Null overtime example](https://new-api.dscore.live/contests/18333/statistics) · [Upcoming statistics example](https://new-api.dscore.live/contests/18455/statistics)

### Schedule models

Parse the client's raw response into the Pydantic models in `ingestion.models`:

```python
from ingestion.parsers.games_parser import parse_schedule
from ingestion.sources.dscore import DScoreClient

schedule = parse_schedule(DScoreClient().get_schedule(290))
if schedule.status != "success":
    print(schedule.status, schedule.failures)
contest = schedule.records[0]  # When at least one valid game was returned.
print(contest.first_team.name, contest.time)
if contest.score is not None:
    print(contest.score.first_team_total_pts, contest.score.second_team_total_pts)
```

`parse_schedule` accepts decoded response data or raw JSON as `str`, `bytes`, or
`bytearray`. It reads the root `league` object and `contests` array, explicitly
extracts their fields, and constructs the league, game, team, and score models.
It returns a `ScheduleResult` with validated league metadata, valid games in
`records`, individual `failures`, and a `success`/`partial`/`failed` status.
Invalid contests are reported and skipped so later games can still be parsed.
Duplicate contest IDs retain the first valid game and report later duplicates.
The nested models cover league, team, contest and period scores. `A1`–`A4` map to
`first_team_q1`–`first_team_q4`; B fields map to the second team. Overtime maps to
`first_team_overtime` and `second_team_overtime`. All period keys are required;
only overtime values may be null, contributing zero to the totals. Contest
`score` and `winner` keys are required but nullable; `winner` is a team object.
Reference IDs, team logos and league integration metadata may be omitted or null.
IDs and points require JSON integers, excluding booleans and numeric strings.
Timestamps require a timezone; midnight stays midnight without inferring a
confirmed tip-off. Unknown metadata and the unreliable source status are ignored.
Team IDs, winner/score consistency (except unverified forfeit scoring), and unique
contest IDs are checked. `Game.status` returns a `GameStatus` enum:
`COMPLETED` (`"completed"`) when both score and winner are present,
`UNPLAYED` (`"unplayed"`) when both are null, and `UNKNOWN` (`"unknown"`) for
partial results. The `status: GameStatus` field is set during model validation
and included in model serialization. Unplayed means no recorded result and
includes overdue fixtures. This schedule-based classification does not establish
box-score finality or distinguish live, postponed or cancelled games.
Malformed JSON and unusable root/league fields raise exceptions. Missing required
game fields, invalid containers and invalid model values produce per-game failure
details. Each includes the exception type/message, a valid contest ID if available
and a one-based source `row_number`.
The individual Pydantic models remain strict. To serialize a complete normalized
schedule with source score keys, construct
`LeagueSchedule(league=schedule.league, contests=schedule.records)` and call
`model_dump(mode="json", by_alias=True)` on it.

The schedule test fixture contains three trimmed rows from a public league 290
response: a scored contest, a scored contest with null overtime, and an unscored
contest at midnight. Tests modify copies explicitly to exercise invalid inputs.

### DScore orchestration

`ingestion.fetcher.schedule_and_box_scores_fetcher` provides two independent operations: `fetch_schedule`
returns a `ScheduleResult`; `fetch_game_stats` takes parsed `Game`
records and returns an `IngestionResult[GameBoxScore]` for completed games only.

```python
from ingestion.fetcher.schedule_and_box_scores_fetcher import fetch_game_stats, fetch_schedule

schedule = fetch_schedule(league_id=290)
if schedule.status != "success":
    print(schedule.status, schedule.failures)
result = fetch_game_stats(games=schedule.records)
box_scores = result.records
if result.status != "success":
    print(result.status, result.failures)
```

Schedule ingestion makes no statistics requests. Box-score ingestion makes no
schedule requests. It checks each supplied game's status and fetches statistics
only for `COMPLETED` games, sequentially in input order. Unplayed and unknown
games make no statistics requests. Requests use each game's DScore `id`,
preserving the separate `kss_live_id` references in the schedule. An empty list
or one without completed games returns a successful result with no records or
failures, without making requests.
Existing parsers validate required fields and
statistical math; orchestration does not compare responses with the schedule.
Expected HTTP, parsing and validation failures are collected per game; later
games continue. Each failure includes `record_id` (the DScore contest ID),
`error_type` and `message`. The schedule remains available unchanged even if
every box score fails. `result.status` is `success` with no failures, `partial`
with successes and failures, or `failed` when every attempted record fails.
Callers must check this status before reporting a fully successful run.

Schedule retrieval failures or unusable root/league data raise `IngestionWorkflowError` from
`ingestion.fetcher.exceptions`, with the original exception chained as `__cause__`.
Malformed individual schedule entries are recorded in `schedule.failures`; valid
games remain available for box-score ingestion. An all-invalid schedule returns
`failed` with no games and retains its league metadata. Check the schedule's
status as well as the box-score result's status: successfully fetching all valid
games' statistics does not make an incomplete schedule successful. Unexpected
exceptions propagate. Tests use mocked HTTP and saved JSON.

### Statistics response and box-score mapping

All 29 finals had the same root fields `id`, `source`, `round`, `time`, `league`, `first_team`, `second_team`, `boxscore`, `pbp`, `bsv_statistics_available`, `bsv_sync` and `console_clock`. The source was `archive` in all 29. Root `id`, `league.id` and `round` were integers. The root team objects provided names and logos. The `pbp` array held events with `tip`, `min`, `rez`, `akc` for event type, displayed minute, displayed score and action text, respectively.

| DScore box-score field | English field or meaning |
|---|---|
| `poruka`, `status` | Response message and game state. All audited finals reported `OK` and `F`. |
| `d_id`, `g_id` | Home and away box-score team IDs, in their own namespace |
| `d_naziv`, `g_naziv` | Home and away box-score team names |
| `d_rez`, `g_rez` | Home and away final score |
| `d_1c`–`d_4c`, `g_1c`–`g_4c` | Home and away quarter scores |
| `d_pr`, `g_pr` | Home and away overtime points, null in all 29 archived box scores |
| `sudija1`, `sudija2`, `sudija3`, `delegat` | Referee names and delegate name. Vacant entries may be empty strings. |
| `gledalaca` | Spectator count |
| `d_igraci`, `g_igraci` | Home and away player rows |
| `d_ukupno`, `g_ukupno` | Home and away team totals, using the same statistical fields as player rows |

| DScore player or team field | Normalized English field |
|---|---|
| `igrac_id`, `igrac_ime`, `dres`, `starter` | Player ID, source name, jersey number, starter indicator (`*` or empty). Player rows only. |
| `min` | `minutes` |
| `po`, `ind` | `points`, `efficiency_index`. The index can be negative. |
| `1pu`, `1pp`, `1p%` | `free_throws_made`, `free_throws_attempted`, source free-throw percentage |
| `2pu`, `2pp`, `2p%` | `two_pointers_made`, `two_pointers_attempted`, source two-point percentage |
| `3pu`, `3pp`, `3p%` | `three_pointers_made`, `three_pointers_attempted`, source three-point percentage |
| `23pu`, `23pp`, `23p%` | `field_goals_made`, `field_goals_attempted`, source field-goal percentage |
| `skn`, `sko` | `offensive_rebounds`, `defensive_rebounds`. Add for total rebounds. |
| `os`, `iz`, `as` | `steals`, `turnovers`, `assists` |
| `bl`, `bln` | `blocks`, `blocks_received` |
| `lg`, `lgn` | `fouls_committed`, `fouls_drawn` |

All 686 player rows shared the same field set and string types. All 58 team totals shared the same statistical fields and string encodings. Player IDs and counting values were base-10 strings such as `"0"`, and reported percentages were whole-percent strings such as `"71%"`. Box-score team IDs, final and quarter scores, and attendance were JSON integers in the archive. The upcoming sample showed that final and non-final encodings can differ. Required counting fields must be present and parse as integers. Explicit zero is a value. Missing, null or malformed required statistics are counted as validation failures.

The checks confirmed makes never exceeded attempts, and field goals equaled two- plus three-point shooting for both makes and attempts. Points equaled `FTM + 2 × 2PM + 3 × 3PM`. Source percentages matched nearest-integer percentages rounded half up, with `0%` shown when attempts were zero. The formula below reproduced the efficiency index on every player and team row.

```text
points + offensive rebounds + defensive rebounds + assists + steals + blocks
+ fouls drawn - missed field goals - missed free throws - turnovers
- blocks received - fouls committed
```

[Archived statistics example](https://new-api.dscore.live/contests/18328/statistics) · [KSS Live season player statistics](https://kss-live.com/s2627/kls/statistika_igraci.php)

## Coverage, identity and participation

| Check | December 3, 2026 result |
|---|---|
| Completed and upcoming schedule rows | 29 completed and 103 upcoming. Rounds 1–4 contained six finals each and round 5 contained five. |
| Retrieval | 29/29 completed responses retrieved. Zero failed requests, missing box scores or malformed responses in the finished capture. |
| Game and team reconciliation | 29/29 matched contest ID, league ID, round, timestamp and ordered team names. All 58 quarter and final score sets reconciled to the schedule. All 58 team totals, including points, matched the sum of their player rows in this sample. |
| Player identity | 172 distinct source player IDs across 686 player-game roster rows. Zero conflicting names per ID, duplicate player-game keys, or normalized names shared by different IDs in the sample. |
| Participating players | 168 players and 645 player-game appearances, including 290 starts. |
| Game-level validation | Zero identity, score, shooting, efficiency or required-stat failures. |

Schedule team IDs `4847`–`4858` mapped bijectively to box-score team IDs `1`–`12`, respectively, in all 58 audited sides. The stats root supplied ordered team names and logos. Compare team names and game context while verifying each side's ID crosswalk. Preserve the schedule IDs and the separate box-score IDs. The KSS leaderboard's player link IDs agreed with the DScore player IDs in this competition season. No player appeared for more than one team in the sample. Stability across competitions, seasons and transfers remains unverified.

Minutes are integer strings at whole-minute resolution. All 58 team totals showed 200 minutes and equaled the sum of their player minutes. The source's minute rounding or adjustment algorithm and underlying elapsed seconds remain unverified. A displayed zero can represent an appearance. In contest 18324, player ID 7 showed zero minutes and two fouls, with both substitution and foul events in play-by-play. In contest 18333, player ID 59 showed zero minutes and all zero counts, with a recorded substitution. The audit counts both. It uses positive minutes, a starter marker, a matching substitution entry or exit, or attributable box-score activity as evidence of participation. A zero-minute row with only fouls committed or an efficiency value requires corroboration. The 41 zero-minute rows with no participation evidence were excluded from GP and per-game denominators. Their participation remains unconfirmed because a very short appearance can be invisible in rounded minutes and incomplete events. These rules describe the December 3 research audit, not a required production classifier under the hybrid proposal.

[Zero-minute appearance with fouls](https://new-api.dscore.live/contests/18324/statistics) · [Zero-minute appearance with all counting values zero](https://new-api.dscore.live/contests/18333/statistics)

## Season reconciliation against KSS Live

The offline rebuild grouped validated final-game appearances by league 290, season 2026–27 and verified source player ID. It summed minutes and all counting stats including the efficiency index, counted GP and starts, divided totals by GP for per-game averages, and calculated shooting percentages from summed makes and attempts. A zero-attempt percentage is undefined and is stored as JSON null in the rebuild.

The saved KSS results snapshot and the DScore capture matched all 132 fixtures by round and ordered teams, all 29 final scores, and all 29 completed-game `kss_live_id` values against the KSS box-score links. The earlier results snapshot and the player PDF were captured on the same date. The completed game set matched the DScore audit. The expanded PDF said it covered all played rounds and contained 172 player rows. Its first 12 agreed with the separately saved HTML reference. The DScore capture ran at approximately 16:59–17:02 Toronto time. The expanded KSS PDF's player links were stamped approximately 17:02.

| Comparison | Outcome |
|---|---|
| IDs and names of participating players | 168/168 matched. |
| Counting totals and whole minutes | 3,528/3,528 exact matches across 21 fields per participant, including derived total rebounds. |
| Defined shooting percentages | 591/591 matched after rounding the cumulative ratio half up to one decimal. |
| Zero attempts | KSS displays zero for 81 undefined ratios among participating players. The rebuild preserves null. |
| Roster-only players | KSS displayed four additional all-zero rows. Their IDs 2, 31, 105 and 109 match DScore roster-only entries with no participation evidence. The offline rebuild excluded them from the participating leaderboard. |
| GP, starts, per-game averages | The KSS league-wide season table omits these columns. December 10 individual player pages expose GP and averages; games started and the precise participation definition remain unverified. |

There were zero unexplained statistical differences or missing game records in this comparison. The matching identifiers and the `archive`/ `kss` response evidence suggest an upstream relationship. This is strong reconciliation of the two published views, with no independent check against official scoresheets or sub-minute playing time. Correction timing and future update consistency remain unverified. [KSS Live season results](https://kss-live.com/s2627/kls/rezultati.php) · [KSS Live season player statistics](https://kss-live.com/s2627/kls/statistika_igraci.php)

## KSS Live assessment (December 10, 2026)

Browser Network captures and saved HTML establish that both the expanded league-wide leaderboard and individual player pages are server-rendered HTML. Neither requires PDF extraction or JavaScript rendering to parse the observed responses. A proposed hybrid approach can use the source-published season summaries rather than reconstructing basic season statistics from DScore game rows.

### Verified KSS endpoints

Base URL for the 2026–27 Triglav KLS competition: `https://kss-live.com/s2627/kls/`.

| Request | Observed response |
|---|---|
| `POST /s2627/kls/statistika_igraci.php` | Expanded league-wide cumulative player leaderboard, HTTP 200, `text/html; charset=UTF-8`. |
| `GET /s2627/kls/igrac_stat.php?igrac=15&t=1796926934` | Individual player page with game history, team label, totals, GP and averages, HTTP 200, `text/html; charset=UTF-8`. |
| `GET /s2627/kls/box.php?id={kss_live_id}&t={timestamp}` | Game links observed in individual player histories; use the separate KSS contest identifier. The December 10 capture did not revalidate the destination response. |

[Leaderboard](https://kss-live.com/s2627/kls/statistika_igraci.php) · [Observed individual player URL](https://kss-live.com/s2627/kls/igrac_stat.php?igrac=15&t=1796926934)

### Expanded leaderboard request

The browser submitted the following form fields (URL-encoded form data, not a JSON request):

```text
ord=...
kolo_min=
kolo_max=
max_broj=999
Submit=Izračunaj
id=1
```

The selected `ord` option has text `...` and no explicit value attribute in the saved HTML. The response reports sorting by efficiency index. The form also exposes `idx` as an explicit efficiency-index sort option, but replay with that value was not tested. Blank round bounds produced a response labeled as covering all played rounds. The correct maximum-player parameter is `max_broj`, not `broj`. The form's rendered default for `max_broj` is 12; the captured submitted value is 999.

Offline inspection of the supplied December 10 HTML found **173 player rows, 173 unique player IDs, zero duplicate IDs and 17 cells in every player row**. This supersedes the earlier concern that the expanded response could not be obtained as HTML. It does not independently prove that every current player is present: compare coverage against a same-date DScore snapshot. The earlier December 3 comparison used 172 KSS player rows; the snapshots are from different dates.

### Leaderboard field mapping

The table uses `table.table-stats` with a header and player rows in `tbody`. The player ID is the `igrac` query parameter in the first cell's `igrac_stat.php` link. Preserve the full observed link for follow-up requests until the requirement for the `t` parameter has been tested.

| HTML column | Meaning / normalized fields |
|---|---|
| First (unnamed) | Player name and KSS player ID from the link |
| `Ind.` | Signed efficiency index |
| `Po.` | Points |
| `1P`, `1P%` | Free throws made/attempted, percentage |
| `2P`, `2P%` | Two-pointers made/attempted, percentage |
| `3P`, `3P%` | Three-pointers made/attempted, percentage |
| `23P`, `23P%` | Field goals made/attempted, percentage |
| `Skok. (N/O/U)` | Offensive/defensive/total rebounds |
| `Lop. (O/I)` | Steals/turnovers |
| `As.` | Assists |
| `Blok. (n/na)` | Blocks/blocks received |
| `LG (n/na)` | Fouls committed/fouls drawn |
| `Min.` | Whole minutes |

These mappings describe the source table; the discovery parser reads only the player IDs and names. Leaderboard percentages are numeric text, sometimes with one decimal, without a percent sign in the supplied HTML. The leaderboard does not expose GP, games started, team name or per-game averages.

### Individual player pages

The page header (`h6.team-meta__name`) contains the player name and reported team label in parentheses. The statistics table contains:

- `thead`: statistical columns, similar to the leaderboard, except rebounds are `N/O` without a separate total.
- `tbody`: individual game rows. Each game link contains the KSS box-score ID in its `id` query parameter.
- `tfoot`: `Ukupno: (N ut.)` (total, including source-reported games played) and `Prosek:` (per-game averages).

The individual page exposes cumulative counts, whole minutes, signed efficiency, GP and averages for the same categories. Shooting percentages are displayed as whole-percent strings such as `66%`, whereas the leaderboard provides finer displayed precision. Average makes/attempts and paired statistics can contain decimals. The displayed percentages in the average row represent the source's shooting ratios, not an arithmetic mean of game percentages. Preserve source precision and do not average rounded percentages. Games started are not shown. The team label is a reported association, not proof of current registration or transfer history.

Observed example: player ID 15, six games, 108 points, 174 minutes, 21 assists, efficiency 167; the average row reports 18 points, 29 minutes, 3.5 assists and 27.8 efficiency per game. The leaderboard and individual summary agree on these cumulative counts. Total rebounds can be derived by adding the offensive and defensive counts (28 + 41 = 69). The source's GP can be read directly from the footer without counting game rows.

### Player parser and models

`parse_player_stats` in `ingestion.parsers.players_parser` returns a
`PlayerSeasonStats` containing `player_id`, `player_name`, competition context,
reported team, games played, game history, totals and averages:

```python
from ingestion.parsers.players_parser import parse_player_stats
from ingestion.sources.kss_live import KSSClient

snapshot = parse_player_stats(
    KSSClient().get_player_stats(15),
    15,
    league_id=290,
    season="2026-27",
)
print(snapshot.player_name, snapshot.games_played)
print(snapshot.totals.points, snapshot.averages.points)
```

`parse_league_players` reads the expanded leaderboard and returns an
`IngestionResult[tuple[int, str]]` with unique `(player_id, player_name)` pairs in
`records` and explicit row failures. It includes listed players with zero
statistics, ignores the statistical columns, and requires positive IDs and
nonblank names. Repeated IDs are deduplicated, keeping the first name and
discovery order. `KSSClient.get_league_player_stats()` requests the expanded
page with `max_broj=999`; the full saved response is retained as
`ingestion/tests/fixtures/kss_leaderboard.html`.

`fetch_player_season_stats` in `ingestion.fetcher.player_season_stats_fetcher` connects
discovery to individual-page fetching and parsing:

```python
from ingestion.fetcher.player_season_stats_fetcher import fetch_player_season_stats

result = fetch_player_season_stats(league_id=290, season="2026-27")
snapshots = result.records
if result.status != "success":
    print(result.status, result.failures)
```

This returns an `IngestionResult[PlayerSeasonStats]` containing successful
snapshots and explicit failures, using the same status rules as box scores.
Each unique player ID is fetched sequentially in leaderboard order, with
statistics from their individual page. An empty leaderboard is successful
with no records or failures. Expected individual-page retrieval, parsing and
validation errors produce a failure with the KSS player ID, exception type and
message; later players continue. Malformed leaderboard rows are also collected
in the final result's failures, with their one-based `row_number` and a player ID
when available (`None` otherwise). An all-invalid leaderboard returns `failed`
without fetching player pages. Only leaderboard retrieval failures or a missing
table/body raise `IngestionWorkflowError`, with the original exception chained
as `__cause__`.
It does not fetch DScore box scores to discover players.
League and season context are supplied by the caller; the KSS client currently
targets only the 2026–27 Triglav KLS competition. Cross-season identity remains
unverified.

`PlayerCountStats` covers game and season counting statistics;
`PlayerGameStats` adds the KSS game ID and matchup label. `PlayerSeasonAverages`
accepts decimal statistics without enforcing exact integer box-score equations
on rounded values. Published footer totals, GP and averages are preserved even
when game history differs. Combined rebound counts are derived from offensive
plus defensive rebounds; average total rebounds are derived from published total
rebounds divided by GP, rounded to one decimal (zero when GP is zero).
Shooting percentages retain the individual page's displayed precision.

Leaderboard consumers use `snapshot.player_id`, `snapshot.player_name` and
`snapshot.totals`; no separate totals are populated from the upstream leaderboard.
The full, unmodified player-page HTML response is saved as
`ingestion/tests/fixtures/kss_player_15.html` for offline parser tests.

### Statistical discrepancy and participation limitations

Three additional browser-provided individual pages were examined. All report one game and expose totals and averages.

| Example | Reported GP | Displayed game minutes | Observation |
|---|---:|---:|---|
| Stankovic Vasilije | 1 | 3 | Game row: efficiency -1 and one foul committed. Footer: efficiency -3 and three fouls committed. |
| Stojanovic Vukasin | 1 | 1 | Zero counting activity aside from minutes; footer agrees with the displayed game. |
| Markovic Lazar | 1 | 9 | One point; footer agrees with the displayed game. |

The first example establishes that published totals can differ from the sum of displayed history rows. The cause is unknown: omitted rows, aggregation rules, corrections or source error are possible explanations, not verified findings. The supplied pages do not include a displayed zero-minute appearance; the treatment of such appearances in KSS GP remains unverified. Player IDs and exact correspondence to the December 3 edge cases cannot be established from these three HTML bodies alone.

Use the KSS footer as the source-reported season summary if adopting the hybrid architecture. Do not claim that this guarantees objective statistical accuracy or silently replace the footer with a reconstructed sum. Log discrepancies for review. Use KSS history rows for individual player game statistics and DScore for game details and team totals. Custom participation detection is not needed to reproduce KSS-published GP, but may still be needed if a feature explicitly requires confirmed game appearances independently of KSS.

### Hybrid ingestion and synchronization (proposed)

| Data category | Preferred source |
|---|---|
| Schedule, upcoming fixtures and final scores | DScore schedule |
| Completed game details and team box scores | DScore statistics, excluding individual player rows |
| Player discovery | IDs and names from the expanded KSS leaderboard, scoped to league and season |
| Published season totals, GP, averages and reported team | KSS individual player footer and header |
| Individual player game statistics | KSS player page history, represented by `PlayerGameStats` |
| Additional advanced metrics | Explicitly defined derived calculations, only where inputs are reliable |

A full refresh requires one expanded KSS leaderboard POST and one individual-page GET per listed player, in addition to any DScore game requests. This is a workload description, not a permitted polling rate. Prefer a simple permitted refresh strategy initially; optimize only if necessary. Discovery includes all players listed in the expanded response, including zero-stat rows; complete coverage of every registered player remains unverified. The current request caps the result at 999 players.

Persist the source-published season snapshot instead of incrementing or rebuilding season totals as the primary ingestion path. Record the source and retrieval time separately for season and game data. Keep the previous validated snapshot on a failed or incomplete fetch; do not overwrite fields with zeros or delete players solely because one response is incomplete. The two sources may update at different times. Use same-season ID crosswalks and compare names and contest context, rather than matching solely by names or assuming permanent global ID equivalence.

### Outstanding checks before production use

- Confirm permission for recurring automated retrieval and redisplay from both providers, including a permitted request rate. KSS robots restrictions were documented in the December 3 audit; browser accessibility does not establish automated-use permission.
- Verify a standalone replay of the observed POST, and whether the individual GET requires the `t` parameter.
- Compare current KSS leaderboard coverage and IDs with a same-date DScore snapshot; verify individual-page coverage and footer structure across the roster, including players with no appearances.
- Establish source-update timing and correction behavior; document how incomplete responses and discrepancies are presented.

These checks do not require reimplementing the December 3 research utilities. Offline parser development can use representative supplied HTML samples. Live score support is out of scope.

## Remaining limitations and access

| Capability | Evidence and status |
|---|---|
| Live scores | **Unverified.** Schedule rows expose `kss_live_score`. It was null in this snapshot. All 29 archive responses had a disabled, unavailable `console_clock`. Out of scope for the completed-game MVP. |
| Live player box scores | **Unverified.** The future fixture returned placeholder rows and a provisional status. Completeness, latency, correction behavior and rate needs during play are unknown; live tracking is out of scope. |
| Player biographies | **Unverified for Courtside.** Game rows contain player ID, name, jersey and lineup flag. KSS PlayerBase exposes a registry interface with a birth-date column, but a permitted mapping to these box-score IDs and usable position or birth-year coverage have yet to be confirmed. |
| Team membership and transfers | Team at the time of a game is verified. December 10 KSS player pages also expose a reported team label. Current membership, effective dates, transfers and matching to the PlayerBase transfer register are **unverified**. |
| Stable IDs and expansion | Within-league-season identities are verified for the snapshot. Permanent player and team IDs, cross-season links, archived coverage and other leagues' player statistics are **unverified**. |
| Permission and polling | DScore's API robots file allows fetching public JSON and explains its `noindex` policy. The site robots file excludes administration, officials and video-zone paths. The published terms provide no verified recurring API license, redisplay permission, rate quota or service guarantee for this project. Confirm production use and frequency with DScore before scheduling. The one-off capture used one request at a time with at least 1.5 seconds between request starts, a 20-second socket timeout, bounded transient retries, and a stop on throttling or access denial. This cadence is an audit setting. KSS Live's robots file disallows crawling. Reference processing used a previously saved results snapshot and user-provided browser HTML and PDF and runs entirely offline. |

[DScore API robots](https://new-api.dscore.live/robots.txt) · [DScore site robots](https://dscore.live/robots.txt) · [DScore terms](https://dscore.live/terms) · [KSS PlayerBase](https://playerbase.dscore.live/public/players) · [KSS Live robots](https://kss-live.com/robots.txt)

## Database recommendations (hybrid proposal)

1. Retain the three core statistical tables: `games`, `player_game_stats` and `player_season_stats`. Use internal player, team, game and competition-season IDs. Uniquely constrain external IDs by source, namespace and verified scope. Start with competition-season scope for player and box-score team IDs and retain explicit crosswalks, including `kss_live_id` for contests.
2. Store normalized game status and final box-score eligibility separately. Keep nullable scores, timestamp precision information, source revision or fingerprint where available, and last successful retrieval time. Do not infer live, cancelled or postponed states from missing results.
3. Persist KSS `PlayerGameStats` by player, league, season and KSS game ID, matching the current schema. Preserve the matchup label, reported statistics and whole-minute precision. Jersey numbers and starter flags from DScore are outside the current player model. Custom participation classification is not required for KSS-published season aggregates.
4. Retain source-reported team totals in the ingestion models for reconciliation. A separate team box-score table is optional, depending on whether the UI needs persisted source totals rather than derived team summaries.
5. Key `player_season_stats` by competition-season and internal player ID. Store KSS-published GP, cumulative counts, signed efficiency, averages and shooting percentages from the individual player page with their source and displayed precision. Leaderboards query these same season totals. Retain null for mathematically undefined derived ratios and distinguish that from source-displayed zero. Preserve the reported team label and resolve it through verified mappings. Do not make game-derived counters the authority for published season statistics.
6. Apply validated game corrections and season snapshot replacements transactionally, retaining the last good records on partial or failed responses. Track separate source freshness; flag disagreements without silently adjusting published values. No incremental season aggregation or full batch rebuild is required for the proposed primary path. The historical DScore audit remains useful for optional reconciliation.
7. Under the $0 constraint, begin with low-frequency scheduled synchronization only after both providers' access and redisplay permissions are confirmed. Keep frontend queries independent of external retrieval. No live polling infrastructure is required.
