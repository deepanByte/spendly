"""Daily Spending Streak service. Mirrors static/js/streak.js with integer paise."""
import math
from datetime import timedelta

from database.db import get_db
from .. import clock
from ..errors import bad, not_found, semantic
from ..validators import (
    MAX_AMOUNT_PAISE,
    MAX_LIMIT_PAISE,
    clean_text,
    parse_iso_date,
    parse_month,
    require_int,
)

MILESTONES = [3, 7, 14, 30, 60, 100]
DEFAULT_LIMIT_PAISE = 50000  # ₹500
ACHIEVEMENTS = [
    {"id": "a3", "emoji": "\U0001f331", "title": "First 3 Days", "req_days": 3,
     "description": "Stay within your daily budget for 3 days in a row."},
    {"id": "a7", "emoji": "\U0001f525", "title": "7-Day Warrior", "req_days": 7,
     "description": "Complete one full week of staying within budget."},
    {"id": "a14", "emoji": "\U0001f48e", "title": "14-Day Diamond", "req_days": 14,
     "description": "Two weeks of steady, mindful spending."},
    {"id": "a30", "emoji": "\U0001f451", "title": "30-Day Legend", "req_days": 30,
     "description": "A full month of smart money choices."},
    {"id": "a60", "emoji": "\U0001f3c6", "title": "60-Day Master", "req_days": 60,
     "description": "Two months of strong spending discipline."},
    {"id": "a100", "emoji": "\U0001f680", "title": "100-Day Champion", "req_days": 100,
     "description": "100 days within budget. An incredible run."},
]


def _jround(value):
    return int(math.floor(float(value) + 0.5))


def _ensure_settings(db, user_id):
    db.execute(
        "INSERT OR IGNORE INTO streak_settings (user_id, daily_limit_paise, best_streak, updated_at) VALUES (?, ?, 0, ?)",
        (user_id, DEFAULT_LIMIT_PAISE, clock.now_iso()),
    )
    return db.execute("SELECT * FROM streak_settings WHERE user_id = ?", (user_id,)).fetchone()


def _checkins_map(db, user_id):
    rows = db.execute(
        "SELECT * FROM streak_checkins WHERE user_id = ? ORDER BY checkin_date ASC", (user_id,)
    ).fetchall()
    return {r["checkin_date"]: r for r in rows}


def serialize_checkin(row):
    if row is None:
        return None
    return {
        "id": row["id"],
        "date": row["checkin_date"],
        "status": row["status"],
        "spent_paise": row["spent_paise"],
        "essential_paise": row["essential_paise"],
        "limit_paise_snapshot": row["limit_paise_snapshot"],
        "note": row["note"],
        "checked_at": row["checked_at"],
    }


def _seen_badges(db, user_id):
    rows = db.execute("SELECT badge_id FROM streak_seen_badges WHERE user_id = ?", (user_id,)).fetchall()
    return {r["badge_id"] for r in rows}


def _build_summary(settings, checkins):
    limit = settings["daily_limit_paise"]
    keys = sorted(checkins.keys())
    total_success = total_failed = total_spent = 0
    longest = run = 0
    prev_key = None
    milestone_dates = {}

    for key in keys:
        row = checkins[key]
        if row["status"] == "success":
            total_success += 1
            consecutive = False
            if prev_key:
                prev_day = parse_iso_date(prev_key, "date")
                consecutive = (prev_day + timedelta(days=1)).isoformat() == key
            run = run + 1 if consecutive else 1
            if run in MILESTONES:
                milestone_dates[key] = run
            longest = max(longest, run)
        else:
            total_failed += 1
            run = 0
        total_spent += row["spent_paise"]
        prev_key = key

    best = max(longest, settings["best_streak"])

    today = clock.today()
    tkey = today.isoformat()
    cursor = today if tkey in checkins else today - timedelta(days=1)
    streak = 0
    guard = 0
    while guard < 4000:
        row = checkins.get(cursor.isoformat())
        if not row or row["status"] != "success":
            break
        streak += 1
        cursor = cursor - timedelta(days=1)
        guard += 1

    today_row = checkins.get(tkey)
    today_spent = today_row["spent_paise"] if today_row else 0
    today_essential = today_row["essential_paise"] if today_row else 0
    remaining = limit - today_spent
    pct = (today_spent / limit * 100) if limit > 0 else 0

    week = []
    w_success = w_failed = w_confirmed = w_total = w_max = 0
    for i in range(6, -1, -1):
        day = today - timedelta(days=i)
        key = day.isoformat()
        wr = checkins.get(key)
        w_spent = wr["spent_paise"] if wr else 0
        if wr:
            w_confirmed += 1
            w_total += w_spent
            if wr["status"] == "success":
                w_success += 1
            else:
                w_failed += 1
            w_max = max(w_max, w_spent)
        week.append({
            "date": key,
            "row": serialize_checkin(wr) if wr else None,
            "spent_paise": w_spent,
            "is_today": key == tkey,
            "milestone": milestone_dates.get(key, 0),
        })
    avg = round(w_total / w_confirmed, 2) if w_confirmed > 0 else 0
    adherence = _jround(w_success / w_confirmed * 100) if w_confirmed > 0 else None

    return {
        "daily_limit_paise": limit,
        "streak": streak,
        "longest_streak": longest,
        "best_streak": best,
        "total_success": total_success,
        "total_failed": total_failed,
        "total_spent_paise": total_spent,
        "today": tkey,
        "today_checkin": serialize_checkin(today_row),
        "today_spent_paise": today_spent,
        "today_essential_paise": today_essential,
        "remaining_paise": remaining,
        "pct_used": round(pct, 2),
        "weekly": {
            "days": week,
            "success_days": w_success,
            "failed_days": w_failed,
            "confirmed_days": w_confirmed,
            "max_spent_paise": w_max,
            "avg_spent_paise": avg,
            "adherence_pct": adherence,
        },
        "milestones": [{"days": m, "reached": best >= m} for m in MILESTONES],
        "milestone_dates": milestone_dates,
    }


def _summary_for(db, user_id):
    settings = _ensure_settings(db, user_id)
    checkins = _checkins_map(db, user_id)
    summary = _build_summary(settings, checkins)
    if summary["best_streak"] > settings["best_streak"]:
        db.execute(
            "UPDATE streak_settings SET best_streak = ?, updated_at = ? WHERE user_id = ?",
            (summary["best_streak"], clock.now_iso(), user_id),
        )
    seen = _seen_badges(db, user_id)
    summary["achievements"] = [
        {**a, "unlocked": summary["best_streak"] >= a["req_days"], "seen": a["id"] in seen}
        for a in ACHIEVEMENTS
    ]
    return summary


def get_summary(user_id):
    db = get_db()
    summary = _summary_for(db, user_id)
    db.commit()
    return summary


def update_budget(user_id, data):
    new_limit = require_int(data.get("daily_limit_paise"), "daily_limit_paise", "Daily limit", 1, MAX_LIMIT_PAISE)
    db = get_db()
    _ensure_settings(db, user_id)
    now = clock.now_iso()
    db.execute(
        "UPDATE streak_settings SET daily_limit_paise = ?, updated_at = ? WHERE user_id = ?",
        (new_limit, now, user_id),
    )
    # Re-evaluate today's saved check-in against the new limit. Past days keep their snapshot.
    today_row = db.execute(
        "SELECT * FROM streak_checkins WHERE user_id = ? AND checkin_date = ?",
        (user_id, clock.today_iso()),
    ).fetchone()
    if today_row:
        status = "success" if today_row["spent_paise"] <= new_limit else "failed"
        db.execute(
            "UPDATE streak_checkins SET limit_paise_snapshot = ?, status = ? WHERE id = ?",
            (new_limit, status, today_row["id"]),
        )
    summary = _summary_for(db, user_id)
    db.commit()
    return summary


def get_checkin(user_id, date_str):
    day = parse_iso_date(date_str, "date", "Check-in date")
    row = get_db().execute(
        "SELECT * FROM streak_checkins WHERE user_id = ? AND checkin_date = ?", (user_id, day.isoformat())
    ).fetchone()
    if row is None:
        not_found("No check-in found for that date.")
    return serialize_checkin(row)


def upsert_checkin(user_id, date_str, data):
    day = parse_iso_date(date_str, "date", "Check-in date")
    today = clock.today()
    if day > today:
        bad("You can only check in for today or a past day.", "date")
    spent = require_int(data.get("spent_paise"), "spent_paise", "Spending amount", 0, MAX_AMOUNT_PAISE)
    essential = require_int(data.get("essential_paise", 0), "essential_paise", "Essential expenses", 0, MAX_AMOUNT_PAISE)
    note = clean_text(data.get("note"), "note", "Note", 500)

    db = get_db()
    settings = _ensure_settings(db, user_id)
    key = day.isoformat()
    existing = db.execute(
        "SELECT * FROM streak_checkins WHERE user_id = ? AND checkin_date = ?", (user_id, key)
    ).fetchone()
    limit = existing["limit_paise_snapshot"] if existing else settings["daily_limit_paise"]
    derived = "success" if spent <= limit else "failed"

    provided = data.get("outcome", data.get("status"))
    if provided is not None:
        if provided not in ("success", "failed"):
            db.rollback()
            bad("outcome must be success or failed.", "outcome")
        if provided != derived:
            db.rollback()
            if derived == "success":
                semantic(f"₹{spent / 100:g} is within your ₹{limit / 100:g} limit. The outcome must be success.")
            else:
                semantic(f"₹{spent / 100:g} is over your ₹{limit / 100:g} limit. The outcome must be failed.")

    now = clock.now_iso()
    db.execute(
        "INSERT INTO streak_checkins (user_id, checkin_date, status, spent_paise, essential_paise, limit_paise_snapshot, note, checked_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?) "
        "ON CONFLICT(user_id, checkin_date) DO UPDATE SET status = excluded.status, spent_paise = excluded.spent_paise, "
        "essential_paise = excluded.essential_paise, limit_paise_snapshot = excluded.limit_paise_snapshot, "
        "note = excluded.note, checked_at = excluded.checked_at",
        (user_id, key, derived, spent, essential, limit, note, now),
    )

    previously_seen = _seen_badges(db, user_id)
    summary = _summary_for(db, user_id)
    newly_unlocked = []
    for badge in summary["achievements"]:
        if badge["unlocked"]:
            if badge["id"] not in previously_seen:
                newly_unlocked.append(badge)
            db.execute(
                "INSERT OR IGNORE INTO streak_seen_badges (user_id, badge_id, unlocked_at) VALUES (?, ?, ?)",
                (user_id, badge["id"], now),
            )
    badge_ids = {a["id"]: a for a in summary["achievements"]}
    for badge in newly_unlocked:
        badge["seen"] = True
    summary["achievements"] = [badge_ids[a["id"]] for a in summary["achievements"]]
    row = db.execute(
        "SELECT * FROM streak_checkins WHERE user_id = ? AND checkin_date = ?", (user_id, key)
    ).fetchone()
    db.commit()
    return {
        "checkin": serialize_checkin(row),
        "summary": summary,
        "milestone_reached": summary["milestone_dates"].get(key),
        "newly_unlocked": newly_unlocked,
    }


def delete_checkin(user_id, date_str):
    day = parse_iso_date(date_str, "date", "Check-in date")
    db = get_db()
    row = db.execute(
        "SELECT id FROM streak_checkins WHERE user_id = ? AND checkin_date = ?", (user_id, day.isoformat())
    ).fetchone()
    if row is None:
        not_found("No check-in found for that date.")
    db.execute("DELETE FROM streak_checkins WHERE id = ?", (row["id"],))
    summary = _summary_for(db, user_id)
    db.commit()
    return {"deleted": True, "summary": summary}


def calendar(user_id, month_arg=None):
    db = get_db()
    settings = _ensure_settings(db, user_id)
    checkins = _checkins_map(db, user_id)
    summary = _build_summary(settings, checkins)
    today = clock.today()
    if month_arg:
        year, month = parse_month(month_arg)
    else:
        year, month = today.year, today.month
    next_month = (year + 1, 1) if month == 12 else (year, month + 1)
    from datetime import date as date_cls

    days_in_month = (date_cls(next_month[0], next_month[1], 1) - date_cls(year, month, 1)).days
    days = []
    month_summary = {"success_days": 0, "failed_days": 0, "confirmed_days": 0, "milestone_days": 0}
    for dom in range(1, days_in_month + 1):
        key = date_cls(year, month, dom).isoformat()
        row = checkins.get(key)
        milestone = summary["milestone_dates"].get(key, 0)
        if row:
            month_summary["confirmed_days"] += 1
            if row["status"] == "success":
                month_summary["success_days"] += 1
            else:
                month_summary["failed_days"] += 1
        if milestone:
            month_summary["milestone_days"] += 1
        days.append({
            "date": key,
            "status": row["status"] if row else None,
            "checked_in": bool(row),
            "is_today": key == today.isoformat(),
            "is_future": key > today.isoformat(),
            "milestone": milestone,
            "checkin": serialize_checkin(row) if row else None,
        })
    db.commit()
    return {"month": f"{year:04d}-{month:02d}", "days": days, "summary": month_summary}
