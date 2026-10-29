from contextlib import contextmanager
from sqlalchemy import create_engine, text
from sqlalchemy.orm import DeclarativeBase, sessionmaker
from .config import settings


class Base(DeclarativeBase):
    pass


engine = create_engine(settings().database_url, pool_pre_ping=True, pool_size=10, max_overflow=10)
SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)


@contextmanager
def session():
    with SessionLocal() as db:
        try:
            yield db
            db.commit()
        except BaseException:
            db.rollback()
            raise


def initialize():
    from . import models  # noqa: F401
    with engine.begin() as conn:
        conn.execute(text("SELECT pg_advisory_xact_lock(78264803)"))
        Base.metadata.create_all(conn)
        conn.execute(text("CREATE EXTENSION IF NOT EXISTS pg_trgm"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_items_search_trgm ON items USING gin (search_text gin_trgm_ops)"))
        conn.execute(text("CREATE TABLE IF NOT EXISTS schema_versions (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())"))
        conn.execute(text("INSERT INTO schema_versions(version) VALUES (1) ON CONFLICT DO NOTHING"))
        # Migration 2 adds isolated publication, recovery and throttle tables;
        # existing user, archive and ingestion tables are unchanged.
        conn.execute(text("INSERT INTO schema_versions(version) VALUES (2) ON CONFLICT DO NOTHING"))
        conn.execute(text("INSERT INTO schema_versions(version) VALUES (3) ON CONFLICT DO NOTHING"))
        conn.execute(text("INSERT INTO schema_versions(version) VALUES (4) ON CONFLICT DO NOTHING"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_items_tags_gin ON items USING gin ((tags::jsonb)) WHERE deleted_at IS NULL"))
        conn.execute(text("INSERT INTO schema_versions(version) VALUES (5) ON CONFLICT DO NOTHING"))
