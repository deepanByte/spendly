"""Shared validation helpers. All money values are integer paise."""
import re
from datetime import date

from flask import request

from .errors import bad

MAX_AMOUNT_PAISE = 10_000_000_000  # ₹10 crore
MAX_LIMIT_PAISE = 1_000_000_000  # ₹1 crore, matches streak.js
ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
MONTH_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")


def require_json():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        bad("Send a JSON object.")
    return data


def clean_name(value, field, label, min_len=1, max_len=100):
    if value is None:
        value = ""
    if not isinstance(value, str):
        bad(f"{label} must be text.", field)
    text = " ".join(value.split())
    if len(text) < min_len:
        bad(f"Enter {label.lower()}.", field)
    if len(text) > max_len:
        bad(f"{label} must be {max_len} characters or fewer.", field)
    return text


def clean_text(value, field, label, max_len=500, required=False, min_len=1):
    if value is None:
        value = ""
    if not isinstance(value, str):
        bad(f"{label} must be text.", field)
    text = value.strip()
    if required and not text:
        bad(f"Enter {label.lower()}.", field)
    if required and len(text) < min_len:
        bad(f"{label} must be at least {min_len} characters.", field)
    if len(text) > max_len:
        bad(f"{label} must be {max_len} characters or fewer.", field)
    return text


def parse_iso_date(value, field, label="Date"):
    if not isinstance(value, str) or not ISO_DATE_RE.match(value):
        bad(f"{label} must be a valid date in YYYY-MM-DD format.", field)
    try:
        return date.fromisoformat(value)
    except ValueError:
        bad(f"{label} must be a valid date in YYYY-MM-DD format.", field)


def parse_month(value, field="month"):
    if not isinstance(value, str) or not MONTH_RE.match(value):
        bad("Month must be in YYYY-MM format.", field)
    year, month = value.split("-")
    return int(year), int(month)


def require_int(value, field, label, minimum=None, maximum=None):
    if isinstance(value, bool) or not isinstance(value, int):
        bad(f"{label} must be a whole number.", field)
    if minimum is not None and value < minimum:
        if minimum == 1:
            bad(f"{label} must be greater than 0.", field)
        else:
            bad(f"{label} must be at least {minimum}.", field)
    if maximum is not None and value > maximum:
        bad(f"{label} is too large.", field)
    return value


def require_bool(value, field, label):
    if not isinstance(value, bool):
        bad(f"{label} must be true or false.", field)
    return value


def parse_pagination(args):
    try:
        page = int(args.get("page", 1))
    except (TypeError, ValueError):
        page = None
    try:
        per_page = int(args.get("per_page", 20))
    except (TypeError, ValueError):
        per_page = None
    if page is None or page < 1:
        bad("page must be a whole number of 1 or more.", "page")
    if per_page is None or per_page < 1 or per_page > 100:
        bad("per_page must be a whole number from 1 to 100.", "per_page")
    return page, per_page


def pagination_meta(page, per_page, total):
    pages = (total + per_page - 1) // per_page if total else 0
    return {"page": page, "per_page": per_page, "total": total, "pages": pages}
