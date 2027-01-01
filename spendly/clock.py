"""Single clock helper so dates are consistent and tests can freeze time."""
from datetime import date, datetime, timedelta, timezone

from flask import current_app, has_app_context

try:
    from zoneinfo import ZoneInfo
except Exception:  # pragma: no cover
    ZoneInfo = None


def _tz():
    name = current_app.config.get("APP_TIMEZONE", "Asia/Kolkata") if has_app_context() else "Asia/Kolkata"
    if ZoneInfo is not None:
        try:
            return ZoneInfo(name)
        except Exception:
            pass
    if name == "Asia/Kolkata":
        return timezone(timedelta(hours=5, minutes=30))
    return timezone.utc


def today():
    return datetime.now(_tz()).date()


def today_iso():
    return today().isoformat()


def now_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
