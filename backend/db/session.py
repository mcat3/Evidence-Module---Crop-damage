"""PostGIS connection pool + idempotent migrations."""
from __future__ import annotations

import logging
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

import psycopg
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from backend.config import get_settings

log = logging.getLogger(__name__)
MIGRATIONS = Path(__file__).parent / "migrations"
BASE_SCHEMA = Path(__file__).resolve().parents[2] / "infra" / "postgis" / "init" / "01_schema.sql"

_pool: ConnectionPool | None = None


def pool() -> ConnectionPool:
    global _pool
    if _pool is None:
        _pool = ConnectionPool(get_settings().database_dsn, min_size=1, max_size=8,
                               kwargs={"row_factory": dict_row}, open=True)
    return _pool


def reset_pool() -> None:
    global _pool
    if _pool is not None:
        _pool.close()
    _pool = None


@contextmanager
def connection() -> Iterator[psycopg.Connection]:
    with pool().connection() as conn:
        yield conn


def apply_migrations(dsn: str | None = None) -> list[str]:
    """Apply the base schema (idempotent) and every migrations/*.sql in order."""
    applied = []
    with psycopg.connect(dsn or get_settings().database_dsn, autocommit=True) as conn:
        conn.execute(BASE_SCHEMA.read_text())
        for f in sorted(MIGRATIONS.glob("*.sql")):
            conn.execute(f.read_text())
            applied.append(f.name)
    log.info("migrations applied: %s", applied)
    return applied
