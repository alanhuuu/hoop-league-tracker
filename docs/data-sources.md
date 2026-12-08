# Data sources

## DScore assessment

DScore supplied all data needed to rebuild the completed-game leaderboard for the 2026–27 Triglav KLS snapshot on December 3, 2026. All 29 completed games had complete final player and team box scores. The 168 confirmed participants matched KSS Live on every comparable counting total and shooting percentage. DScore is a viable candidate for the single-league historical and schedule MVP. Production use remains conditional on confirming permission for recurring retrieval and display, and verifying that corrections and the next rounds continue to reconcile. Live scoring, player metadata and continuity across seasons remain unverified.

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
- Require a final `boxscore.status: "F"`, both player arrays and both team totals, matching contest context and valid box-score math before season aggregation. All 132 schedule rows had `status: "scheduled"` in this capture.
- A future contest with null score and winner is an upcoming fixture. An elapsed unscored fixture or conflicting result markers need review. Preserve explicit postponement or cancellation when the result fields are empty. Forfeit, cancellation and overtime workflows have yet to be verified on actual games.
- Of the 103 upcoming fixtures, 96 used a `00:00:00Z` time. Preserve the raw value and treat the tip-off time as potentially unconfirmed. Contest 18455 returned HTTP 200, `source: "kss"`, box-score status `P`, string-valued 0–0 scores, empty player arrays and no play-by-play events. Its availability envelope labeled the box score and play-by-play available, so it is insufficient as a finality or completeness signal.

[Schedule JSON](https://new-api.dscore.live/leagues/290/public-schedule) · [Null overtime example](https://new-api.dscore.live/contests/18333/statistics) · [Upcoming statistics example](https://new-api.dscore.live/contests/18455/statistics)

### Schedule models

Parse the client's raw response into the Pydantic models in `ingestion.models`:

```python
from ingestion.parsers.games import parse_schedule
from ingestion.sources.dscore import DScoreClient

schedule = parse_schedule(DScoreClient().get_schedule(290))
contest = schedule.contests[0]
print(contest.first_team.name, contest.time)
if contest.score is not None:
    print(contest.score.first_team_total_pts, contest.score.second_team_total_pts)
```

`parse_schedule` accepts decoded response data or raw JSON as `str`, `bytes`, or
`bytearray`. It reads the root `league` object and `contests` array, explicitly
extracts their fields, and constructs the league, game, team, and score models.
It never skips invalid contests.
The nested models cover league, team, contest and period scores. `A1`–`A4` map to
`first_team_q1`–`first_team_q4`; B fields map to the second team. Overtime maps to
`first_team_overtime` and `second_team_overtime`. All period keys are required;
only overtime values may be null, contributing zero to the totals. Contest
`score` and `winner` keys are required but nullable; `winner` is a team object.
Reference IDs, team logos and league integration metadata may be omitted or null.
IDs and points require JSON integers, excluding booleans and numeric strings.
Timestamps require a timezone; midnight stays midnight without inferring a
confirmed tip-off. Unknown metadata is ignored and source status is preserved.
Team IDs, winner/score consistency (except unverified forfeit scoring), and unique
contest IDs are checked. These models do not establish box-score finality or
classify games as completed. Malformed JSON raises `json.JSONDecodeError`;
missing required fields raise `KeyError`, invalid containers raise `TypeError`,
and invalid model values raise `pydantic.ValidationError`.
Use `model_dump(mode="json", by_alias=True)` to serialize with source score keys.

The schedule test fixture contains three trimmed rows from a public league 290
response: a scored contest, a scored contest with null overtime, and an unscored
contest at midnight. Tests modify copies explicitly to exercise invalid inputs.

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

Minutes are integer strings at whole-minute resolution. All 58 team totals showed 200 minutes and equaled the sum of their player minutes. The source's minute rounding or adjustment algorithm and underlying elapsed seconds remain unverified. A displayed zero can represent an appearance. In contest 18324, player ID 7 showed zero minutes and two fouls, with both substitution and foul events in play-by-play. In contest 18333, player ID 59 showed zero minutes and all zero counts, with a recorded substitution. The audit counts both. It uses positive minutes, a starter marker, a matching substitution entry or exit, or attributable box-score activity as evidence of participation. A zero-minute row with only fouls committed or an efficiency value requires corroboration. The 41 zero-minute rows with no participation evidence were excluded from GP and per-game denominators. Keep their participation unconfirmed because a very short appearance can be invisible in rounded minutes and incomplete events.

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
| GP, starts, per-game averages | The KSS season table omits these columns. Independent verification of counts and denominators remains open. |

There were zero unexplained statistical differences or missing game records in this comparison. The matching identifiers and the `archive`/ `kss` response evidence suggest an upstream relationship. This is strong reconciliation of the two published views, with no independent check against official scoresheets or sub-minute playing time. Correction timing and future update consistency remain unverified. [KSS Live season results](https://kss-live.com/s2627/kls/rezultati.php) · [KSS Live season player statistics](https://kss-live.com/s2627/kls/statistika_igraci.php)

## Remaining limitations and access

| Capability | Evidence and status |
|---|---|
| Live scores | **Unverified.** Schedule rows expose `kss_live_score`. It was null in this snapshot. All 29 archive responses had a disabled, unavailable `console_clock`. A timed sample during a target game is still needed. |
| Live player box scores | **Unverified.** The future fixture returned placeholder rows and a provisional status. Completeness, latency, correction behavior and rate needs during play are unknown. |
| Player biographies | **Unverified for Courtside.** Game rows contain player ID, name, jersey and lineup flag. KSS PlayerBase exposes a registry interface with a birth-date column, but a permitted mapping to these box-score IDs and usable position or birth-year coverage have yet to be confirmed. |
| Team membership and transfers | Team at the time of a game is verified. Current membership, effective dates, transfers and matching to the PlayerBase transfer register are **unverified**. |
| Stable IDs and expansion | Within-league-season identities are verified for the snapshot. Permanent player and team IDs, cross-season links, archived coverage and other leagues' player statistics are **unverified**. |
| Permission and polling | DScore's API robots file allows fetching public JSON and explains its `noindex` policy. The site robots file excludes administration, officials and video-zone paths. The published terms provide no verified recurring API license, redisplay permission, rate quota or service guarantee for this project. Confirm production use and frequency with DScore before scheduling. The one-off capture used one request at a time with at least 1.5 seconds between request starts, a 20-second socket timeout, bounded transient retries, and a stop on throttling or access denial. This cadence is an audit setting. KSS Live's robots file disallows crawling. Reference processing used a previously saved results snapshot and user-provided browser HTML and PDF and runs entirely offline. |

[DScore API robots](https://new-api.dscore.live/robots.txt) · [DScore site robots](https://dscore.live/robots.txt) · [DScore terms](https://dscore.live/terms) · [KSS PlayerBase](https://playerbase.dscore.live/public/players) · [KSS Live robots](https://kss-live.com/robots.txt)

## Database recommendations

1. Use internal player, team, game and competition-season IDs. Uniquely constrain external IDs by source, identifier namespace and the verified scope. Start with competition-season scope for the box-score player and team IDs and keep explicit crosswalks. Preserve label spellings and game-time team assignments. Names can help review identity claims.
2. Store the raw source status, normalized status and box-score eligibility separately. Use nullable scores, date-only or precision metadata for uncertain tip-offs, and distinguish null or unknown stats from zero. Keep a successful snapshot timestamp and source revision or fingerprint for corrections.
3. Key player-game data by game and internal player ID. Keep the team ID, jersey, starter flag and participation evidence on the game row. Preserve the reported whole minutes with source precision metadata. Support an unknown participation state and count only confirmed appearances in official season aggregates.
4. Store validated team totals separately from player rows, keyed by game and team. Retain additive counting totals, including signed efficiency and separate shooting makes and attempts. Derive averages and percentages from cumulative values, with SQL NULL for undefined ratios.
5. When persistence is implemented, apply validated final corrections transactionally and retain the last good record on a partial response. Make the batch rebuild independently reproducible from finalized rows. Under the $0 constraint, start with low-frequency batch refresh after permission is confirmed. Live polling can be evaluated once availability and a permitted cadence are established.

## Reproduce the audit locally

Run from the repository root with Python 3.10 or later. The two DScore commands use only the Python standard library. Captures and reports under `ingestion/artifacts/` are local and ignored by Git. `ingestion/tests/fixtures/dscore_schedule.json` contains the full JSON response from a GET to `https://new-api.dscore.live/leagues/290/public-schedule`, captured December 7, 2026 at 20:20:27 Toronto time (December 8 at 01:20:27 UTC). It preserves all 132 contests and all source fields and values, with only JSON formatting changed for readability.

```sh
capture=ingestion/artifacts/2026-12-03-league-290
export PYTHONPATH=ingestion/src

# Offline, using the existing directory and capture.json.
python3 -m ingestion.audit_dscore "$capture" --season 2026-27 --output "$capture/audit.json"

# Offline, for the browser's expanded KSS table printed to PDF on macOS.
swift ingestion/validation/kss_pdf.swift "$capture/STATISTIKApdf.pdf" > "$capture/kss-players.tsv"
python3 ingestion/validation/compare_kss.py \
  --audit "$capture/audit.json" --schedule "$capture/schedule.json" \
  --players "$capture/kss-players.tsv" --results "$capture/hoop-kss-results.html" \
  --output "$capture/kss-comparison.json"
```

The comparator also accepts saved player-table HTML via `--players`. For a new audit, confirm applicable access terms and use a fresh output directory.

```sh
PYTHONPATH=ingestion/src python3 -m ingestion.inspect_dscore \
  --league-id 290 --output "ingestion/artifacts/league-290-$(date -u +%Y%m%dT%H%M%SZ)"
```

Resume a partial capture by passing `--resume` with the same league and the existing directory. The script uses the original schedule and keeps saved response bodies. Run `python -m pytest ingestion/tests` in the repository's ingestion test environment.
