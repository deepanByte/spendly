"""Account and authentication service."""
import re

from database.db import get_db
from .. import clock
from ..errors import ApiError, bad, not_found
from ..security import hash_password, verify_password
from ..validators import MAX_AMOUNT_PAISE, clean_name, require_int

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
MIN_PASSWORD = 8
MAX_PASSWORD = 200


def user_public(row):
    keys = row.keys()
    return {
        "id": row["id"],
        "name": row["name"],
        "email": row["email"],
        "monthly_budget_paise": row["monthly_budget_paise"] if "monthly_budget_paise" in keys else None,
        "created_at": row["created_at"],
        "updated_at": (row["updated_at"] if "updated_at" in keys else None) or row["created_at"],
    }


def _clean_email(value):
    if not isinstance(value, str):
        bad("Enter a valid email address.", "email")
    email = value.strip().lower()
    if not EMAIL_RE.match(email) or len(email) > 254:
        bad("Enter a valid email address.", "email")
    return email


def _clean_password(value, field="password"):
    if not isinstance(value, str) or len(value) < MIN_PASSWORD:
        bad(f"Password must be at least {MIN_PASSWORD} characters.", field)
    if len(value) > MAX_PASSWORD:
        bad("Password is too long.", field)
    return value


def get_user_row(user_id):
    row = get_db().execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    if row is None:
        not_found("Account not found.")
    return row


def register_user(data):
    name = clean_name(data.get("name"), "name", "Full name", 1, 80)
    email = _clean_email(data.get("email"))
    password = _clean_password(data.get("password"))
    db = get_db()
    try:
        cur = db.execute(
            "INSERT INTO users (name, email, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
            (name, email, hash_password(password), clock.now_iso(), clock.now_iso()),
        )
        db.commit()
    except Exception as exc:  # sqlite3.IntegrityError
        db.rollback()
        if exc.__class__.__name__ == "IntegrityError":
            raise ApiError(409, "EMAIL_TAKEN", "An account with this email already exists.", {"field": "email"})
        raise
    return get_user_row(cur.lastrowid)


def authenticate(email, password):
    if not isinstance(email, str) or not isinstance(password, str) or not email.strip() or not password:
        bad("Enter your email and password.", "email")
    db = get_db()
    row = db.execute("SELECT * FROM users WHERE email = ? COLLATE NOCASE", (email.strip().lower(),)).fetchone()
    if row is None or not verify_password(row["password_hash"], password):
        raise ApiError(401, "INVALID_CREDENTIALS", "Incorrect email or password.")
    return row


def update_account(user_id, data):
    allowed = {"name", "monthly_budget_paise"}
    unknown = set(data.keys()) - allowed
    if unknown:
        bad(f"Unknown field: {sorted(unknown)[0]}.", sorted(unknown)[0])
    if not data:
        bad("Send at least one field to update.")
    row = get_user_row(user_id)
    name = row["name"]
    budget = row["monthly_budget_paise"]
    if "name" in data:
        name = clean_name(data.get("name"), "name", "Full name", 1, 80)
    if "monthly_budget_paise" in data:
        value = data.get("monthly_budget_paise")
        if value is None:
            budget = None
        else:
            budget = require_int(value, "monthly_budget_paise", "Monthly budget", 0, MAX_AMOUNT_PAISE)
    db = get_db()
    db.execute(
        "UPDATE users SET name = ?, monthly_budget_paise = ?, updated_at = ? WHERE id = ?",
        (name, budget, clock.now_iso(), user_id),
    )
    db.commit()
    return get_user_row(user_id)


def change_password(user_id, data):
    current = data.get("current_password")
    new = data.get("new_password")
    if not isinstance(current, str) or not current:
        bad("Enter your current password.", "current_password")
    new = _clean_password(new, "new_password")
    row = get_user_row(user_id)
    if not verify_password(row["password_hash"], current):
        bad("Current password is incorrect.", "current_password")
    db = get_db()
    db.execute(
        "UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?",
        (hash_password(new), clock.now_iso(), user_id),
    )
    db.commit()


def delete_account(user_id, data):
    password = data.get("password")
    if not isinstance(password, str) or not password:
        bad("Enter your password to delete the account.", "password")
    row = get_user_row(user_id)
    if not verify_password(row["password_hash"], password):
        bad("Password is incorrect.", "password")
    db = get_db()
    db.execute("DELETE FROM users WHERE id = ?", (user_id,))
    db.commit()
