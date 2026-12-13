"""Database configuration checks that do not require PostgreSQL."""

import pytest

from ingestion.persistence.database import connect


@pytest.mark.parametrize("value", [None, "", "   "])
def test_database_url_is_required(monkeypatch, value):
    if value is None:
        monkeypatch.delenv("DATABASE_URL", raising=False)
    else:
        monkeypatch.setenv("DATABASE_URL", value)

    with pytest.raises(RuntimeError, match="^DATABASE_URL must be set$"):
        connect()
