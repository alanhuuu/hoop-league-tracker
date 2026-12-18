# Persistence integration coverage

Run against local PostgreSQL after applying the Drizzle migrations and exporting
`DATABASE_URL`:

```sh
RUN_DATABASE_TESTS=1 .venv/bin/python -m pytest ingestion/tests -q
```

The tests use copies of the migrated tables and do not change application data.
Workflow tests verify committed data through independent database connections.
Upstream responses are fixtures or mocked client calls; live-source tests remain
separately opt-in.

The table below maps the 16 acceptance cases to their regression tests.

| Group | Case | Test | File |
| --- | --- | --- | --- |
| DScore | Insert a new scheduled game | `test_scheduled_game_becomes_completed_and_accepts_score_corrections` | [Game persistence](../ingestion/tests/test_game_persistence_integration.py) |
| DScore | Upsert without duplicates | `test_schedule_inserts_and_repeated_updates` | Game persistence |
| DScore | Update scores and status | `test_scheduled_game_becomes_completed_and_accepts_score_corrections` | Game persistence |
| DScore | Update both teams' statistics | `test_box_score_updates_preserve_schedule_and_schedule_preserves_box_score` | Game persistence |
| DScore | Refresh schedule without erasing team statistics | `test_box_score_updates_preserve_schedule_and_schedule_preserves_box_score` | Game persistence |
| KSS season | Insert a player's season statistics | `test_insert_and_repeated_ingestion_preserve_published_summary` | [Season persistence](../ingestion/tests/test_player_season_persistence_integration.py) |
| KSS season | Update totals and averages | `test_corrections_replace_all_non_key_fields` | Season persistence |
| KSS season | Preserve valid zeros and negative efficiency | `test_zero_values_replace_existing_statistics` | Season persistence |
| KSS season | Keep different seasons independent | `test_composite_key_keeps_player_and_competition_rows_separate` (season parameter; different statistics in each season) | Season persistence |
| KSS game | Insert multiple performances | `test_insert_and_repeated_ingestion` | [Player game persistence](../ingestion/tests/test_player_game_persistence_integration.py) |
| KSS game | Update a performance without duplication | `test_statistical_corrections_replace_existing_values` | Player game persistence |
| KSS game | Preserve reported rows and missing-value distinctions | `test_zero_performance_is_distinct_from_missing_history`; `test_missing_player_game_stat_preserves_previous_snapshot` | Player game persistence; [Workflows](../ingestion/tests/test_workflows_integration.py) |
| KSS game | Associate history with the correct DScore contests | `test_game_history_joins_to_correct_dscore_contests` (includes a misleading DScore contest ID equal to a KSS ID) | Player game persistence |
| Transactions | Commit summary and game history together | `test_repeated_refreshes_and_corrections` | Workflows |
| Transactions | Roll back both when one write fails | `test_failed_player_rolls_back_summary_and_all_games_and_later_players_continue` | Workflows |
| Transactions | Preserve other players' commits after a player fails | `test_failed_player_rolls_back_summary_and_all_games_and_later_players_continue`; `test_commit_failure_is_reported_and_later_players_continue` | Workflows |

The current KSS model has required statistics and no explicit participation flag.
A reported zero-minute row is retained; an absent history row is not fabricated
as an all-zero performance. Blank or missing statistics reject that player's
fetched snapshot and preserve its last committed summary and history. The tests
do not claim to distinguish confirmed participation, DNP, and unknown attendance,
or to support nullable statistics; those are not represented by the current model.

Additional workflow coverage includes schedule-batch rollback, independent
box-score commits, missing schedule references, failed and partial fetches,
commit-time constraint failures, connection cleanup, and fetching only completed,
unsynced games before opening database write connections. Completed-game sync
coverage verifies previously saved finals are skipped, incomplete/provisional
records remain eligible, and fetch, validation, write and commit failures are
retried without fetching successfully committed games again.

Schedule persistence also checks both ingested team names on inserts and team
changes. `test_schedule_refresh_updates_names_without_changing_ids_or_box_score`
verifies a name-only correction, including accents and an apostrophe, while
preserving schedule IDs and all saved box-score fields.
