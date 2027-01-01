"""Spendly application factory."""
import os

from flask import Flask

from database import db as database
from . import clock, errors, security
from .routes import (
    auth_api,
    challenges_api,
    expenses_api,
    pages,
    split_api,
    streak_api,
)


def create_app(test_config=None):
    app = Flask(__name__, template_folder="../templates", static_folder="../static")

    env = os.environ.get("SPENDLY_ENV", "development").lower()
    secret_key = os.environ.get("SPENDLY_SECRET_KEY")
    if not secret_key:
        if env == "production":
            raise RuntimeError("SPENDLY_SECRET_KEY must be set in production.")
        secret_key = "spendly-dev-secret-change-me"

    app.config.from_mapping(
        SECRET_KEY=secret_key,
        DATABASE=os.environ.get("SPENDLY_DB"),
        APP_TIMEZONE=os.environ.get("APP_TIMEZONE", "Asia/Kolkata"),
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Lax",
        SESSION_COOKIE_SECURE=os.environ.get("SPENDLY_COOKIE_SECURE", "0") == "1",
        MAX_CONTENT_LENGTH=1 * 1024 * 1024,
    )
    if test_config:
        app.config.update(test_config)

    database.init_app(app)
    errors.init_app(app)
    security.init_app(app)

    pages.register_pages(app)
    app.register_blueprint(auth_api.bp, url_prefix="/api/v1")
    app.register_blueprint(expenses_api.bp, url_prefix="/api/v1")
    app.register_blueprint(challenges_api.bp, url_prefix="/api/v1")
    app.register_blueprint(streak_api.bp, url_prefix="/api/v1")
    app.register_blueprint(split_api.bp, url_prefix="/api/v1")

    @app.route("/healthz")
    def healthz():
        from database.db import get_db

        get_db().execute("SELECT 1").fetchone()
        return {"status": "ok"}

    @app.context_processor
    def inject_template_globals():
        return {"server_today": clock.today_iso()}

    return app
