"""Opt-in checks against PostgreSQL after applying the Drizzle migrations."""

import os
from uuid import uuid4

import psycopg
from psycopg import sql
import pytest

from ingestion.persistence.database import connect


pytestmark = pytest.mark.skipif(
    os.environ.get("RUN_DATABASE_TESTS") != "1",
    reason="Set RUN_DATABASE_TESTS=1 and DATABASE_URL to test PostgreSQL",
)


def test_connectivity_and_drizzle_tables():
    with connect() as conn:
        assert conn.execute("SELECT 1").fetchone() == (1,)
        for table in ("games", "player_season_stats", "player_game_stats"):
            result = conn.execute(
                sql.SQL("SELECT * FROM public.{} LIMIT 0").format(sql.Identifier(table))
            )
            assert result.description
    assert conn.closed


@pytest.fixture
def transaction_table():
    # A separate table verifies commits and rollbacks without altering app data.
    table = sql.Identifier(f"connection_test_{uuid4().hex}")
    with connect() as conn:
        conn.execute(sql.SQL("CREATE TABLE public.{} (id integer)").format(table))
    try:
        yield table
    finally:
        with connect() as conn:
            conn.execute(sql.SQL("DROP TABLE public.{}").format(table))


def test_success_commits_and_closes(transaction_table):
    with connect() as conn:
        conn.execute(sql.SQL("INSERT INTO public.{} VALUES (1)").format(transaction_table))
    assert conn.closed

    with connect() as check:
        assert check.execute(
            sql.SQL("SELECT id FROM public.{}").format(transaction_table)
        ).fetchall() == [(1,)]


@pytest.mark.parametrize("failure", ["application", "sql"])
def test_failure_rolls_back_and_closes(transaction_table, failure):
    error = RuntimeError if failure == "application" else psycopg.errors.DivisionByZero
    with pytest.raises(error):
        with connect() as conn:
            conn.execute(sql.SQL("INSERT INTO public.{} VALUES (1)").format(transaction_table))
            if failure == "application":
                raise RuntimeError("test rollback")
            conn.execute("SELECT 1 / 0")
    assert conn.closed

    with connect() as check:
        assert check.execute(
            sql.SQL("SELECT id FROM public.{}").format(transaction_table)
        ).fetchall() == []
