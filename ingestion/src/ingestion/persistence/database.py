"""Open PostgreSQL connections using the shared DATABASE_URL environment variable."""

import os

import psycopg


def connect() -> psycopg.Connection:
    """Open a connection; use ``with connect() as conn`` to manage its lifetime.

    The context commits on success, rolls back on error, and closes the connection.
    """
    database_url = os.environ.get("DATABASE_URL")
    if not database_url or not database_url.strip():
        raise RuntimeError("DATABASE_URL must be set")
    return psycopg.connect(database_url)
