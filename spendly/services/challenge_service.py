"""No-Spend Challenge service. Mirrors static/js/challenges.js with integer paise."""
import math
from datetime import date, timedelta

from database.db import get_db
from .. import clock
from ..errors import ApiError, bad, conflict, not_found
from ..validators import (
    MAX_AMOUNT_PAISE,
    clean_name,
    clean_text,
    pagination_meta,
    parse_iso_date,
    parse_month,
    parse_pagination,
    require_bool,
    require_int,
)

DEFAULT_CATEGORIES = [
    "Shopping", "Eating Out", "Entertainment", "Gaming",
    "Caffeine & Snacks", "Subscriptions", "Travel & Outings", "Other",
]
ESSENTIALS = ["Food & Groceries", "Medicine", "Education", "Rent", "Transportation", "Bills & Utilities"]
PRESET_TARGETS_PAISE = {"3": 150000, "7": 300000, "14": 500000, "30": 1000000}
PRESETS = [
    {
        "key": "3", "days": 3, "tag": "Quick Challenge",
        "description": "A short reset to prove you can pause impulse spending.",
        "difficulty": 1, "difficulty_label": "Easy",
        "default_target_paise": PRESET_TARGETS_PAISE["3"],
        "default_categories": ["Eating Out", "Caffeine & Snacks"],
    },
    {
        "key": "7", "days": 7, "tag": "Weekly Challenge",
        "description": "One focused week to build a no-spend habit.",
        "difficulty": 2, "difficulty_label": "Moderate",
        "default_target_paise": PRESET_TARGETS_PAISE["7"],
        "default_categories": ["Shopping", "Eating Out", "Entertainment"],
    },
    {
        "key": "14", "days": 14, "tag": "Habit Builder",
        "description": "Two weeks to turn careful spending into a routine.",
        "difficulty": 3, "difficulty_label": "Challenging",
        "default_target_paise": PRESET_TARGETS_PAISE["14"],
        "default_categories": ["Shopping", "Eating Out", "Gaming", "Subscriptions"],
    },
    {
        "key": "30", "days": 30, "tag": "Monthly Challenge",
        "description": "A full month of mindful spending and real savings.",
        "difficulty": 4, "difficulty_label": "Hard",
        "default_target_paise": PRESET_TARGETS_PAISE["30"],
        "default_categories": ["Shopping", "Eating Out", "Entertainment", "Gaming", "Subscriptions"],
    },
    {
        "key": "custom", "days": 0, "tag": "Custom Challenge",
        "description": "Set your own duration, target and personal rules.",
        "difficulty": 0, "difficulty_label": "Flexible",
        "default_target_paise": None,
        "default_categories": ["Shopping"],
    },
]


def jround(value):
    """Round half up, like JavaScript Math.round, for positive numbers."""
    return int(math.floor(float(value) + 0.5))


def _get_row(db, user_id, challenge_id):
    row = db.execute(
        "SELECT * FROM challenges WHERE id = ? AND user_id = ?", (challenge_id, user_id)
    ).fetchone()
    if row is None:
        not_found("Challenge not found.")
    return row


def _ensure_bests(db, user_id):
    db.execute(
        "INSERT OR IGNORE INTO user_challenge_bests (user_id, updated_at) VALUES (?, ?)",
        (user_id, clock.now_iso()),
    )
    return db.execute("SELECT * FROM user_challenge_bests WHERE user_id = ?", (user_id,)).fetchone()


def _bests_public(row):
    return {
        "longest_streak": row["longest_streak"],
        "best_saved_paise": row["best_saved_paise"],
        "most_success_days": row["most_success_days"],
        "completed_count": row["completed_count"],
        "updated_at": row["updated_at"],
    }


def _categories(db, challenge_id):
    rows = db.execute(
        "SELECT name FROM challenge_categories WHERE challenge_id = ? ORDER BY id ASC", (challenge_id,)
    ).fetchall()
    return [r["name"] for r in rows]


def _checkins_map(db, challenge_id):
    rows = db.execute(
        "SELECT * FROM challenge_checkins WHERE challenge_id = ? ORDER BY checkin_date ASC", (challenge_id,)
    ).fetchall()
    return {r["checkin_date"]: r for r in rows}


def serialize_checkin(row):
    if row is None:
        return None
    return {
        "id": row["id"],
        "date": row["checkin_date"],
        "status": row["status"],
        "saved_paise": row["saved_paise"],
        "spent_paise": row["spent_paise"],
        "category": row["category"],
        "note": row["note"],
        "checked_at": row["checked_at"],
    }


def _challenge_public(row, categories):
    start = date.fromisoformat(row["start_date"])
    end = start + timedelta(days=row["duration_days"] - 1)
    return {
        "id": row["id"],
        "name": row["name"],
        "duration_days": row["duration_days"],
        "start_date": row["start_date"],
        "end_date": end.isoformat(),
        "target_paise": row["target_paise"],
        "baseline_weekly_paise": row["baseline_weekly_paise"],
        "rules": row["rules"],
        "allow_rest_days": bool(row["allow_rest_days"]),
        "status": row["status"],
        "ended_on": row["ended_on"],
        "completed_on": row["completed_on"],
        "expired_without_checkins": bool(row["expired_without_checkins"]),
        "counted_in_bests": bool(row["counted_in_bests"]),
        "categories": categories,
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def ensure_status(db, ch):
    """Auto-finalize an expired active challenge and count completions once."""
    today = clock.today()
    start = date.fromisoformat(ch["start_date"])
    end = start + timedelta(days=ch["duration_days"] - 1)
    if ch["status"] == "active" and today > end:
        has = db.execute(
            "SELECT 1 FROM challenge_checkins WHERE challenge_id = ? AND checkin_date BETWEEN ? AND ? LIMIT 1",
            (ch["id"], ch["start_date"], end.isoformat()),
        ).fetchone()
        if has:
            db.execute(
                "UPDATE challenges SET status = 'completed', completed_on = ?, updated_at = ? WHERE id = ?",
                (end.isoformat(), clock.now_iso(), ch["id"]),
            )
        else:
            db.execute(
                "UPDATE challenges SET status = 'ended', ended_on = ?, expired_without_checkins = 1, updated_at = ? "
                "WHERE id = ?",
                (end.isoformat(), clock.now_iso(), ch["id"]),
            )
        ch = db.execute("SELECT * FROM challenges WHERE id = ?", (ch["id"],)).fetchone()
    if ch["status"] == "completed" and not ch["counted_in_bests"]:
        db.execute("UPDATE challenges SET counted_in_bests = 1 WHERE id = ?", (ch["id"],))
        _ensure_bests(db, ch["user_id"])
        db.execute(
            "UPDATE user_challenge_bests SET completed_count = completed_count + 1, updated_at = ? WHERE user_id = ?",
            (clock.now_iso(), ch["user_id"]),
        )
        ch = db.execute("SELECT * FROM challenges WHERE id = ?", (ch["id"],)).fetchone()
    return ch


def compute_stats(ch, checkins):
    today = clock.today()
    today_iso = today.isoformat()
    start = date.fromisoformat(ch["start_date"])
    duration = ch["duration_days"]
    end = start + timedelta(days=duration - 1)
    status = ch["status"]
    stop = end
    if status == "ended" and ch["ended_on"]:
        stop = min(end, date.fromisoformat(ch["ended_on"]))

    if status == "completed":
        elapsed = duration
    elif status == "ended":
        if ch["expired_without_checkins"]:
            elapsed = 0
        else:
            elapsed = max(0, min(duration, (stop - start).days + 1))
    else:
        elapsed = max(0, min(duration, (min(today, end) - start).days + 1))

    completion_pct = jround(elapsed / duration * 100) if duration > 0 else 0
    remaining = max(0, duration - elapsed) if status == "active" else 0

    success_days = failed_days = rest_days = missed_days = logged_days = 0
    saved = spent = best_streak = run = cumulative = 0
    cat_totals = {}
    rows = []

    for i in range(duration):
        day = start + timedelta(days=i)
        key = day.isoformat()
        row = checkins.get(key)
        if row:
            logged_days += 1
            if row["status"] == "success":
                amount = row["saved_paise"]
                success_days += 1
                saved += amount
                run += 1
                best_streak = max(best_streak, run)
                if amount > 0:
                    cat = row["category"] or "Other"
                    cat_totals[cat] = cat_totals.get(cat, 0) + amount
            elif row["status"] == "failed":
                failed_days += 1
                spent += row["spent_paise"]
                run = 0
            elif row["status"] == "rest":
                rest_days += 1
        else:
            run = 0
            if status == "active":
                if key < today_iso:
                    missed_days += 1
            elif day <= stop:
                missed_days += 1
        cumulative += row["saved_paise"] if row and row["status"] == "success" else 0
        rows.append({
            "index": i + 1,
            "date": key,
            "cumulative_paise": cumulative,
            "row": serialize_checkin(row),
        })

    streak = 0
    cursor = None
    if status == "active":
        if today >= start:
            cursor = min(today, end)
            if cursor == today and today_iso not in checkins:
                cursor = cursor - timedelta(days=1)
    else:
        cursor = stop
    if cursor is not None:
        while cursor >= start:
            row = checkins.get(cursor.isoformat())
            if not row:
                break
            if row["status"] == "rest":
                cursor = cursor - timedelta(days=1)
                continue
            if row["status"] == "success":
                streak += 1
                cursor = cursor - timedelta(days=1)
                continue
            break

    target = ch["target_paise"]
    target_pct = round(saved / target * 100, 2) if target > 0 else 0.0
    target_reached = target > 0 and saved >= target
    baseline = ch["baseline_weekly_paise"]
    before_spend = jround(baseline / 7 * elapsed) if baseline > 0 else 0
    reduction_pct = jround((before_spend - spent) / before_spend * 100) if before_spend > 0 else None
    yearly = jround(saved / elapsed * 365) if elapsed > 0 else 0
    today_row = checkins.get(today_iso)
    in_range = start <= today <= end
    can_checkin = status == "active" and in_range

    categories = [
        {
            "name": name,
            "amount_paise": amount,
            "pct": jround(amount / saved * 100) if saved > 0 else 0,
        }
        for name, amount in cat_totals.items()
    ]
    categories.sort(key=lambda c: (-c["amount_paise"], c["name"]))

    return {
        "start_date": start.isoformat(),
        "end_date": end.isoformat(),
        "stop_date": stop.isoformat(),
        "duration_days": duration,
        "status": status,
        "elapsed": elapsed,
        "remaining": remaining,
        "completion_pct": completion_pct,
        "success_days": success_days,
        "failed_days": failed_days,
        "rest_days": rest_days,
        "missed_days": missed_days,
        "logged_days": logged_days,
        "saved_paise": saved,
        "spent_paise": spent,
        "current_streak": streak,
        "best_streak": best_streak,
        "target_paise": target,
        "target_pct": target_pct,
        "target_reached": target_reached,
        "before_spend_paise": before_spend,
        "during_spend_paise": spent,
        "reduction_pct": reduction_pct,
        "projected_yearly_paise": yearly,
        "today_row": serialize_checkin(today_row),
        "can_checkin": can_checkin,
        "rows": rows,
        "categories": categories,
    }


def _badges(stats):
    best_streak = stats["best_streak"] if stats else 0
    logged = stats["logged_days"] if stats else 0
    reached = stats["target_reached"] if stats else False
    target_pct = stats["target_pct"] if stats else 0
    definitions = [
        ("first", "First Day Completed", "Complete your first daily check-in.", logged >= 1, f"{min(logged, 1)}/1 check-in"),
        ("streak3", "3-Day Streak", "Stay on track for 3 days in a row.", best_streak >= 3, f"{min(best_streak, 3)}/3 days"),
        ("streak7", "7-Day Streak", "Stay on track for 7 days in a row.", best_streak >= 7, f"{min(best_streak, 7)}/7 days"),
        ("streak14", "14-Day Champion", "Reach a 14-day no-spend streak.", best_streak >= 14, f"{min(best_streak, 14)}/14 days"),
        ("streak30", "30-Day Legend", "Reach a 30-day no-spend streak.", best_streak >= 30, f"{min(best_streak, 30)}/30 days"),
        ("saver", "Savings Master", "Reach your savings target.", reached, f"{min(100, jround(target_pct))}% of target"),
    ]
    return [
        {"id": bid, "title": title, "description": desc, "unlocked": bool(ok), "progress": progress}
        for bid, title, desc, ok, progress in definitions
    ]


def _update_bests(db, user_id, stats):
    _ensure_bests(db, user_id)
    db.execute(
        "UPDATE user_challenge_bests SET longest_streak = MAX(longest_streak, ?), "
        "best_saved_paise = MAX(best_saved_paise, ?), most_success_days = MAX(most_success_days, ?), updated_at = ? "
        "WHERE user_id = ?",
        (stats["best_streak"], stats["saved_paise"], stats["success_days"], clock.now_iso(), user_id),
    )


def snapshot(db, ch):
    """Build the full computed view for one challenge. Caller commits."""
    ch = ensure_status(db, ch)
    checkins = _checkins_map(db, ch["id"])
    stats = compute_stats(ch, checkins)
    _update_bests(db, ch["user_id"], stats)
    bests = _ensure_bests(db, ch["user_id"])
    challenge = _challenge_public(ch, _categories(db, ch["id"]))
    return {
        "challenge": challenge,
        "stats": stats,
        "rows": stats["rows"],
        "categories": stats["categories"],
        "badges": _badges(stats),
        "bests": _bests_public(bests),
    }


def _empty_current(db, user_id):
    bests = _ensure_bests(db, user_id)
    return {
        "challenge": None,
        "stats": None,
        "rows": [],
        "categories": [],
        "badges": _badges(None),
        "bests": _bests_public(bests),
    }


# ------------------------------------------------------------------ #
# Operations
# ------------------------------------------------------------------ #

def presets():
    return {
        "presets": PRESETS,
        "default_categories": DEFAULT_CATEGORIES,
        "essentials": ESSENTIALS,
    }


def get_current(user_id):
    db = get_db()
    row = db.execute(
        "SELECT * FROM challenges WHERE user_id = ? AND status = 'active' LIMIT 1", (user_id,)
    ).fetchone()
    if row is None:
        row = db.execute(
            "SELECT * FROM challenges WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 1", (user_id,)
        ).fetchone()
    if row is None:
        result = _empty_current(db, user_id)
        db.commit()
        return result
    result = snapshot(db, row)
    db.commit()
    return result


def list_challenges(user_id, args):
    page, per_page = parse_pagination(args)
    db = get_db()
    total = db.execute("SELECT COUNT(*) AS c FROM challenges WHERE user_id = ?", (user_id,)).fetchone()["c"]
    rows = db.execute(
        "SELECT * FROM challenges WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?",
        (user_id, per_page, (page - 1) * per_page),
    ).fetchall()
    items = []
    for row in rows:
        row = ensure_status(db, row)
        checkins = _checkins_map(db, row["id"])
        stats = compute_stats(row, checkins)
        _update_bests(db, user_id, stats)
        items.append({
            "challenge": _challenge_public(row, _categories(db, row["id"])),
            "stats": {
                "status": stats["status"],
                "elapsed": stats["elapsed"],
                "remaining": stats["remaining"],
                "completion_pct": stats["completion_pct"],
                "logged_days": stats["logged_days"],
                "success_days": stats["success_days"],
                "failed_days": stats["failed_days"],
                "rest_days": stats["rest_days"],
                "missed_days": stats["missed_days"],
                "saved_paise": stats["saved_paise"],
                "spent_paise": stats["spent_paise"],
                "current_streak": stats["current_streak"],
                "best_streak": stats["best_streak"],
                "target_pct": stats["target_pct"],
                "target_reached": stats["target_reached"],
            },
        })
    db.commit()
    return {"items": items, "pagination": pagination_meta(page, per_page, total)}


def get_challenge(user_id, challenge_id):
    db = get_db()
    row = _get_row(db, user_id, challenge_id)
    result = snapshot(db, row)
    db.commit()
    return result


def _validate_new_challenge(data):
    name = clean_name(data.get("name"), "name", "Challenge name", 2, 60)
    duration_days = require_int(data.get("duration_days"), "duration_days", "Duration", 1, 365)
    start_day = parse_iso_date(data.get("start_date"), "start_date", "Start date")
    today = clock.today()
    if start_day < today:
        bad("Start date must be today or later.", "start_date")
    if start_day > today + timedelta(days=365):
        bad("Start date must be within the next year.", "start_date")
    target = require_int(data.get("target_paise"), "target_paise", "Savings target", 1, MAX_AMOUNT_PAISE)
    baseline = require_int(data.get("baseline_weekly_paise", 0), "baseline_weekly_paise", "Usual weekly spend", 0, MAX_AMOUNT_PAISE)
    allow_rest = data.get("allow_rest_days", True)
    allow_rest = require_bool(allow_rest, "allow_rest_days", "Allow rest days")
    rules = clean_text(data.get("rules"), "rules", "Rules", 1000)
    cats_raw = data.get("categories")
    if not isinstance(cats_raw, list) or not cats_raw:
        bad("Select at least one restricted category.", "categories")
    categories = []
    seen = set()
    for item in cats_raw:
        cat = clean_name(item, "categories", "Category name", 1, 40)
        key = cat.lower()
        if key not in seen:
            seen.add(key)
            categories.append(cat)
    if len(categories) > 15:
        bad("Use up to 15 restricted categories.", "categories")
    replace_active = data.get("replace_active", False)
    replace_active = require_bool(replace_active, "replace_active", "replace_active")
    return {
        "name": name,
        "duration_days": duration_days,
        "start_date": start_day.isoformat(),
        "target_paise": target,
        "baseline_weekly_paise": baseline,
        "allow_rest_days": 1 if allow_rest else 0,
        "rules": rules,
        "categories": categories,
        "replace_active": replace_active,
    }


def create_challenge(user_id, data):
    fields = _validate_new_challenge(data)
    db = get_db()
    now = clock.now_iso()
    active = db.execute(
        "SELECT * FROM challenges WHERE user_id = ? AND status = 'active' LIMIT 1", (user_id,)
    ).fetchone()
    if active is not None:
        active = ensure_status(db, active)
        if active["status"] == "active":
            if not fields["replace_active"]:
                db.rollback()
                raise ApiError(
                    409,
                    "ACTIVE_CHALLENGE_EXISTS",
                    "You already have an active challenge. Pass replace_active: true to replace it.",
                    {"active_challenge_id": active["id"]},
                )
            db.execute(
                "UPDATE challenges SET status = 'ended', ended_on = ?, updated_at = ? WHERE id = ?",
                (clock.today().isoformat(), now, active["id"]),
            )
    cur = db.execute(
        "INSERT INTO challenges (user_id, name, duration_days, start_date, target_paise, baseline_weekly_paise, "
        "rules, allow_rest_days, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)",
        (user_id, fields["name"], fields["duration_days"], fields["start_date"], fields["target_paise"],
         fields["baseline_weekly_paise"], fields["rules"], fields["allow_rest_days"], now, now),
    )
    challenge_id = cur.lastrowid
    for cat in fields["categories"]:
        db.execute("INSERT INTO challenge_categories (challenge_id, name) VALUES (?, ?)", (challenge_id, cat))
    row = _get_row(db, user_id, challenge_id)
    result = snapshot(db, row)
    db.commit()
    return result


def end_challenge(user_id, challenge_id):
    db = get_db()
    row = _get_row(db, user_id, challenge_id)
    row = ensure_status(db, row)
    if row["status"] != "active":
        db.rollback()
        conflict("Only an active challenge can be ended.")
    db.execute(
        "UPDATE challenges SET status = 'ended', ended_on = ?, updated_at = ? WHERE id = ?",
        (clock.today().isoformat(), clock.now_iso(), challenge_id),
    )
    row = _get_row(db, user_id, challenge_id)
    result = snapshot(db, row)
    db.commit()
    return result


def delete_challenge(user_id, challenge_id):
    db = get_db()
    _get_row(db, user_id, challenge_id)
    db.execute("DELETE FROM challenges WHERE id = ? AND user_id = ?", (challenge_id, user_id))
    db.commit()


def upsert_checkin(user_id, challenge_id, date_str, data):
    day = parse_iso_date(date_str, "date", "Check-in date")
    db = get_db()
    ch = _get_row(db, user_id, challenge_id)
    ch = ensure_status(db, ch)
    today = clock.today()
    start = date.fromisoformat(ch["start_date"])
    end = start + timedelta(days=ch["duration_days"] - 1)
    if ch["status"] != "active":
        db.rollback()
        conflict("This challenge is no longer active.")
    if day < start or day > min(today, end):
        bad("Check-in date must be within the challenge dates and not in the future.", "date")

    status = data.get("status")
    if status not in ("success", "failed", "rest"):
        bad("Choose success, failed, or rest as the check-in status.", "status")
    if status == "rest" and not ch["allow_rest_days"]:
        bad("Rest days are not allowed in this challenge.", "status")

    saved = 0
    spent = 0
    category = ""
    if status == "success":
        saved = require_int(data.get("saved_paise", 0), "saved_paise", "Amount saved", 0, MAX_AMOUNT_PAISE)
        category_raw = data.get("category", "")
        if category_raw:
            category = clean_text(category_raw, "category", "Category", 40)
    elif status == "failed":
        spent = require_int(data.get("spent_paise", 0), "spent_paise", "Amount spent", 0, MAX_AMOUNT_PAISE)
    note = clean_text(data.get("note"), "note", "Note", 500)

    now = clock.now_iso()
    db.execute(
        "INSERT INTO challenge_checkins (challenge_id, checkin_date, status, saved_paise, spent_paise, category, note, checked_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?) "
        "ON CONFLICT(challenge_id, checkin_date) DO UPDATE SET "
        "status = excluded.status, saved_paise = excluded.saved_paise, spent_paise = excluded.spent_paise, "
        "category = excluded.category, note = excluded.note, checked_at = excluded.checked_at",
        (challenge_id, day.isoformat(), status, saved, spent, category, note, now),
    )

    just_completed = False
    if day == end:
        db.execute(
            "UPDATE challenges SET status = 'completed', completed_on = ?, updated_at = ? WHERE id = ?",
            (end.isoformat(), now, challenge_id),
        )
        just_completed = True

    ch = _get_row(db, user_id, challenge_id)
    result = snapshot(db, ch)
    db.commit()
    checkin = db.execute(
        "SELECT * FROM challenge_checkins WHERE challenge_id = ? AND checkin_date = ?",
        (challenge_id, day.isoformat()),
    ).fetchone()
    return {
        "checkin": serialize_checkin(checkin),
        "stats": result["stats"],
        "just_completed": just_completed,
        "badges": result["badges"],
        "bests": result["bests"],
    }


def calendar(user_id, challenge_id, month_arg=None):
    db = get_db()
    row = _get_row(db, user_id, challenge_id)
    row = ensure_status(db, row)
    db.commit()
    checkins = _checkins_map(db, row["id"])
    today = clock.today()
    if month_arg:
        year, month = parse_month(month_arg)
    else:
        year, month = today.year, today.month
    start = date.fromisoformat(row["start_date"])
    end = start + timedelta(days=row["duration_days"] - 1)
    days_in_month = (date(year + (1 if month == 12 else 0), 1 if month == 12 else month + 1, 1) - date(year, month, 1)).days

    days = []
    summary = {"success_days": 0, "failed_days": 0, "rest_days": 0, "missed_days": 0, "logged_days": 0}
    for dom in range(1, days_in_month + 1):
        day = date(year, month, dom)
        key = day.isoformat()
        if not (start <= day <= end):
            status = "outside"
            clickable = False
        else:
            clickable = True
            checkin = checkins.get(key)
            if checkin:
                status = checkin["status"]
            elif key == today.isoformat():
                status = "today"
            elif row["status"] != "active" and row["ended_on"] and key > row["ended_on"]:
                status = "upcoming"
            elif key > today.isoformat():
                status = "upcoming"
            else:
                status = "missed"
        if status in ("success", "failed", "rest"):
            summary[f"{status}_days"] += 1
            summary["logged_days"] += 1
        elif status == "missed":
            summary["missed_days"] += 1
        checkin = checkins.get(key)
        days.append({
            "date": key,
            "status": status,
            "clickable": clickable,
            "checkin": serialize_checkin(checkin) if checkin else None,
        })
    return {"month": f"{year:04d}-{month:02d}", "challenge_id": row["id"], "days": days, "summary": summary}


def insights(user_id, challenge_id):
    db = get_db()
    row = _get_row(db, user_id, challenge_id)
    result = snapshot(db, row)
    db.commit()
    stats = result["stats"]
    cumulative = [
        {
            "index": r["index"],
            "date": r["date"],
            "cumulative_paise": r["cumulative_paise"],
            "saved_paise": (r["row"]["saved_paise"] if r["row"] and r["row"]["status"] == "success" else 0),
            "status": r["row"]["status"] if r["row"] else None,
        }
        for r in stats["rows"]
    ]
    return {
        "challenge_id": challenge_id,
        "total_saved_paise": stats["saved_paise"],
        "projected_yearly_paise": stats["projected_yearly_paise"],
        "cumulative": cumulative,
        "categories": stats["categories"],
        "baseline": {
            "baseline_weekly_paise": result["challenge"]["baseline_weekly_paise"],
            "before_spend_paise": stats["before_spend_paise"],
            "during_spend_paise": stats["during_spend_paise"],
            "reduction_pct": stats["reduction_pct"],
        },
    }


def get_bests(user_id):
    db = get_db()
    row = _ensure_bests(db, user_id)
    db.commit()
    return _bests_public(row)
