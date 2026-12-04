# Serbian boy's basketball league tracker

Basketball league tracker with a Next.js web app and a
Python data-ingestion package.

## Project layout

- `apps/web` contains the Next.js application and Drizzle database setup.
- `ingestion` contains the Python package for data sources, parsing, and
  normalization.
- `docs` describes the system architecture and planned data sources.

## Getting started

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

The source adapters and parsers are placeholders; no external data is fetched
by this scaffold.
