# Serbian boy's basketball league tracker

Basketball league tracker with a Next.js web app and a
Python data-ingestion package.

## Project layout

- `apps/web` contains the Next.js application and Drizzle database setup.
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

```sh
cd apps/web
npm install
cp ../../.env.example .env.local
npm run dev
```

Set `DATABASE_URL` in `apps/web/.env.local` for the web app. Provide it in the
environment when running Drizzle migrations. The database schema and ingestion
pipeline are starter scaffolds.

### Ingestion package

```sh
python -m venv .venv
source .venv/bin/activate
python -m pip install -e "./ingestion[test]"
python -m pytest ingestion/tests
```

The ingestion package fetches and validates DScore schedules and completed-game
box scores, plus KSS player-season statistics. Database persistence is not yet
implemented. The default test suite uses saved responses and mocked HTTP.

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
