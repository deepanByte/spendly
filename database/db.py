import os
import sqlite3
from pathlib import Path

from flask import current_app, g, has_app_context

_DEFAULT_DB_PATH = Path(__file__).resolve().parent / "spendly.db"
_SCHEMA_PATH = Path(__file__).resolve().parent / "schema.sql"


def get_db_path():
    """Return the SQLite file path from app config, env var, or the default."""
    if has_app_context():
        configured = current_app.config.get("DATABASE")
        if configured:
            return Path(configured)
    return Path(os.environ.get("SPENDLY_DB", str(_DEFAULT_DB_PATH)))


def connect(path=None):
    """Open a connection with row access by name, foreign keys, and WAL mode."""
    conn = sqlite3.connect(str(path or get_db_path()))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


def get_db():
    """Return the per-request connection from flask.g."""
    if "db" not in g:
        g.db = connect()
    return g.db


def close_db(exc=None):
    db = g.pop("db", None)
    if db is not None:
        db.close()


def _migrate_users(db):
    """Add columns that older databases do not have yet."""
    columns = {row["name"] for row in db.execute("PRAGMA table_info(users)")}
    if "monthly_budget_paise" not in columns:
        db.execute(
            "ALTER TABLE users ADD COLUMN monthly_budget_paise INTEGER "
            "CHECK (monthly_budget_paise IS NULL OR monthly_budget_paise >= 0)"
        )
    if "updated_at" not in columns:
        db.execute("ALTER TABLE users ADD COLUMN updated_at TEXT")
        db.execute("UPDATE users SET updated_at = created_at WHERE updated_at IS NULL")


def init_db():
    """Create every table and run idempotent migrations."""
    db = connect()
    try:
        db.executescript(_SCHEMA_PATH.read_text(encoding="utf-8"))
        _migrate_users(db)
        db.commit()
    finally:
        db.close()


def init_app(app):
    """Register connection cleanup and the flask init-db command."""
    app.teardown_appcontext(close_db)

    @app.cli.command("init-db")
    def init_db_command():
        init_db()
        print("Initialized the database.")
