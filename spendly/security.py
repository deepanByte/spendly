"""Auth decorators, CSRF helpers, password helpers, rate limiting, headers."""
import hmac
import secrets
import time
from collections import defaultdict, deque
from functools import wraps

from flask import current_app, g, jsonify, redirect, request, session, url_for
from werkzeug.security import check_password_hash, generate_password_hash

from database.db import get_db
from .errors import ApiError, error_response

MUTATING = {"POST", "PUT", "PATCH", "DELETE"}
_ATTEMPTS = defaultdict(deque)
_RATE_LIMIT = 30
_RATE_WINDOW = 60


def hash_password(password):
    return generate_password_hash(password)


def verify_password(password_hash, password):
    return check_password_hash(password_hash, password)


def get_csrf_token():
    token = session.get("_csrf")
    if not token:
        token = secrets.token_urlsafe(32)
        session["_csrf"] = token
    return token


def csrf_valid():
    token = request.headers.get("X-CSRF-Token") or request.form.get("csrf_token")
    if not token and request.is_json:
        data = request.get_json(silent=True)
        if isinstance(data, dict):
            token = data.get("csrf_token")
    expected = session.get("_csrf")
    return bool(expected and token and hmac.compare_digest(str(expected), str(token)))


def require_csrf_form():
    if not csrf_valid():
        raise ApiError(403, "CSRF_FAILED", "Your session token is missing or invalid. Reload the page and try again.")


def login_required(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        if not g.get("user"):
            return redirect(url_for("login"))
        return view(*args, **kwargs)

    return wrapped


def api_login_required(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        if not g.get("user"):
            raise ApiError(401, "UNAUTHENTICATED", "Sign in to continue.")
        return view(*args, **kwargs)

    return wrapped


def _rate_limited(key):
    limit = current_app.config.get("RATE_LIMIT_MAX", _RATE_LIMIT)
    now = time.time()
    bucket = _ATTEMPTS[key]
    while bucket and bucket[0] < now - _RATE_WINDOW:
        bucket.popleft()
    if len(bucket) >= limit:
        return True
    bucket.append(now)
    return False


def reset_rate_limits():
    _ATTEMPTS.clear()


def init_app(app):
    @app.before_request
    def before_request():
        g._start = time.perf_counter()

        if request.endpoint == "static":
            return None

        # Load the signed-in user once per request.
        g.user = None
        user_id = session.get("user_id")
        if user_id:
            row = get_db().execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
            if row is None:
                session.clear()
            else:
                g.user = row

        # CSRF for all state-changing API calls.
        if request.path.startswith("/api/") and request.method in MUTATING:
            if not csrf_valid():
                return error_response(403, "CSRF_FAILED", "Your session token is missing or invalid. Reload the page and try again.")

        # Basic rate limit on login and register.
        if request.method == "POST" and request.path in (
            "/login", "/register", "/api/v1/auth/login", "/api/v1/auth/register"
        ):
            key = (request.remote_addr or "unknown", request.path)
            if _rate_limited(key):
                if request.path.startswith("/api/"):
                    return error_response(429, "RATE_LIMITED", "Too many attempts. Try again in a minute.")
                return "Too many attempts. Try again in a minute.", 429
        return None

    @app.after_request
    def after_request(response):
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        if request.endpoint != "static" and hasattr(g, "_start"):
            ms = (time.perf_counter() - g._start) * 1000
            app.logger.info("%s %s -> %s (%.1f ms)", request.method, request.path, response.status_code, ms)
        return response


__all__ = [
    "ApiError",
    "api_login_required",
    "csrf_valid",
    "get_csrf_token",
    "hash_password",
    "init_app",
    "jsonify",
    "login_required",
    "require_csrf_form",
    "reset_rate_limits",
    "verify_password",
]
