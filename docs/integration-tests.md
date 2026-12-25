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

The table below maps the persistence acceptance cases to regression tests.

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
| DScore players | Insert and repeat complete rosters | `test_complete_snapshot_repeats_without_duplicates_and_preserves_all_stats` | [Player game persistence](../ingestion/tests/test_player_game_persistence_integration.py) |
| DScore players | Update only the changed performance and retain omitted players | `test_correction_updates_only_changed_player_and_preserves_omitted_players` | Player game persistence |
| DScore players | Insert a new player without rewriting existing rows | `test_new_player_is_inserted_without_rewriting_existing_performances` | Player game persistence |
| DScore players | Preserve zero-minute rows, signed efficiency and historical membership | `test_zero_minutes_signed_efficiency_and_game_membership_are_preserved` | Player game persistence |
| DScore players | Use contest IDs even without a KSS reference | `test_contest_identity_is_independent_of_kss_reference` | Player game persistence |
| DScore players | Retry missing performances on either side | `test_missing_players_on_either_side_trigger_retry` | Player game persistence |
| Transactions | Roll back teams and players together | `test_game_and_players_roll_back_together_after_late_player_failure` | Player game persistence |
| Transactions | Preserve other game commits and retry the failed game | `test_player_write_failure_rolls_back_team_box_score_and_later_games_continue` | [Workflows](../ingestion/tests/test_workflows_integration.py) |
| KSS season | Ignore game-history data and never write performances | `test_kss_refresh_is_independent_of_schedule_and_does_not_write_performances`; `test_kss_history_is_ignored_while_refreshing_season_summary` | Workflows |

DScore player rosters require valid statistics and at least one player per side;
player IDs must be unique across both teams. All listed rows are retained,
including zero-minute/all-zero rows, without inferring DNP or participation.
KSS footer summaries are preserved independently and never rebuilt from games.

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
