"""Personal expense CRUD, filtering, and dashboard analytics."""
import calendar

from database.db import get_db
from .. import clock
from ..errors import bad, not_found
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
    "Food", "Travel", "Bills", "Shopping", "Entertainment", "Groceries",
    "Medicine", "Education", "Rent", "Subscriptions", "Other",
]
SORTS = {
    "date_desc": "expense_date DESC, id DESC",
    "date_asc": "expense_date ASC, id ASC",
    "amount_desc": "amount_paise DESC, id DESC",
    "amount_asc": "amount_paise ASC, id ASC",
}


def serialize_expense(row):
    return {
        "id": row["id"],
        "title": row["title"],
        "amount_paise": row["amount_paise"],
        "category": row["category"],
        "expense_date": row["expense_date"],
        "description": row["description"],
        "is_essential": bool(row["is_essential"]),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def _clean_fields(data, partial=False):
    fields = {}
    if "title" in data or not partial:
        fields["title"] = clean_name(data.get("title"), "title", "Title", 1, 100)
    if "amount_paise" in data or not partial:
        fields["amount_paise"] = require_int(data.get("amount_paise"), "amount_paise", "Amount", 1, MAX_AMOUNT_PAISE)
    if "category" in data or not partial:
        fields["category"] = clean_name(data.get("category"), "category", "Category", 1, 40)
    if "expense_date" in data or not partial:
        day = parse_iso_date(data.get("expense_date"), "expense_date", "Expense date")
        if day > clock.today():
            bad("Expense date cannot be in the future.", "expense_date")
        fields["expense_date"] = day.isoformat()
    if "description" in data or not partial:
        fields["description"] = clean_text(data.get("description"), "description", "Description", 500)
    if "is_essential" in data or not partial:
        value = data.get("is_essential", False)
        fields["is_essential"] = 1 if require_bool(value, "is_essential", "Essential") else 0
    return fields


def create_expense(user_id, data):
    fields = _clean_fields(data)
    db = get_db()
    now = clock.now_iso()
    cur = db.execute(
        "INSERT INTO expenses (user_id, title, amount_paise, category, expense_date, description, is_essential, created_at, updated_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (user_id, fields["title"], fields["amount_paise"], fields["category"], fields["expense_date"],
         fields["description"], fields["is_essential"], now, now),
    )
    db.commit()
    return get_expense(user_id, cur.lastrowid)


def get_expense(user_id, expense_id):
    row = get_db().execute(
        "SELECT * FROM expenses WHERE id = ? AND user_id = ?", (expense_id, user_id)
    ).fetchone()
    if row is None:
        not_found("Expense not found.")
    return row


def update_expense(user_id, expense_id, data):
    if not data:
        bad("Send at least one field to update.")
    fields = _clean_fields(data, partial=True)
    get_expense(user_id, expense_id)
    assignments = ", ".join(f"{name} = ?" for name in fields)
    values = list(fields.values()) + [clock.now_iso(), expense_id, user_id]
    db = get_db()
    db.execute(f"UPDATE expenses SET {assignments}, updated_at = ? WHERE id = ? AND user_id = ?", values)
    db.commit()
    return get_expense(user_id, expense_id)


def delete_expense(user_id, expense_id):
    get_expense(user_id, expense_id)
    db = get_db()
    db.execute("DELETE FROM expenses WHERE id = ? AND user_id = ?", (expense_id, user_id))
    db.commit()


def _parse_bool_arg(value, field):
    if value is None or value == "":
        return None
    low = str(value).strip().lower()
    if low in ("1", "true", "yes"):
        return 1
    if low in ("0", "false", "no"):
        return 0
    bad(f"{field} must be true or false.", field)


def build_filters(args):
    where = []
    params = []
    if args.get("start_date"):
        where.append("expense_date >= ?")
        params.append(parse_iso_date(args.get("start_date"), "start_date", "Start date").isoformat())
    if args.get("end_date"):
        where.append("expense_date <= ?")
        params.append(parse_iso_date(args.get("end_date"), "end_date", "End date").isoformat())
    if args.get("category"):
        where.append("category = ? COLLATE NOCASE")
        params.append(args.get("category").strip())
    essential = _parse_bool_arg(args.get("is_essential"), "is_essential")
    if essential is not None:
        where.append("is_essential = ?")
        params.append(essential)
    q = (args.get("q") or "").strip()
    if q:
        where.append("(title LIKE ? OR description LIKE ?)")
        like = f"%{q}%"
        params.extend([like, like])
    return where, params


def list_expenses(user_id, args):
    where, params = build_filters(args)
    sort = args.get("sort") or "date_desc"
    if sort not in SORTS:
        bad("sort must be one of: date_desc, date_asc, amount_desc, amount_asc.", "sort")
    page, per_page = parse_pagination(args)
    clause = (" WHERE user_id = ?" + "".join(f" AND {w}" for w in where))
    all_params = [user_id] + params
    db = get_db()
    total = db.execute(f"SELECT COUNT(*) AS c FROM expenses{clause}", all_params).fetchone()["c"]
    rows = db.execute(
        f"SELECT * FROM expenses{clause} ORDER BY {SORTS[sort]} LIMIT ? OFFSET ?",
        all_params + [per_page, (page - 1) * per_page],
    ).fetchall()
    return {
        "items": [serialize_expense(r) for r in rows],
        "pagination": pagination_meta(page, per_page, total),
    }


def export_rows(user_id, args):
    where, params = build_filters(args)
    sort = args.get("sort") or "date_desc"
    if sort not in SORTS:
        bad("sort must be one of: date_desc, date_asc, amount_desc, amount_asc.", "sort")
    clause = " WHERE user_id = ?" + "".join(f" AND {w}" for w in where)
    rows = get_db().execute(
        f"SELECT * FROM expenses{clause} ORDER BY {SORTS[sort]}", [user_id] + params
    ).fetchall()
    return [serialize_expense(r) for r in rows]


def list_categories(user_id):
    db = get_db()
    rows = db.execute(
        "SELECT DISTINCT category FROM expenses WHERE user_id = ? ORDER BY category COLLATE NOCASE", (user_id,)
    ).fetchall()
    seen = {c.lower() for c in DEFAULT_CATEGORIES}
    merged = list(DEFAULT_CATEGORIES)
    for row in rows:
        if row["category"].lower() not in seen:
            seen.add(row["category"].lower())
            merged.append(row["category"])
    return merged


def dashboard_summary(user_id, month_arg=None):
    db = get_db()
    today = clock.today()
    if month_arg:
        year, month = parse_month(month_arg)
    else:
        year, month = today.year, today.month
    start = f"{year:04d}-{month:02d}-01"
    last_day = calendar.monthrange(year, month)[1]
    end = f"{year:04d}-{month:02d}-{last_day:02d}"

    prev_year, prev_month = (year - 1, 12) if month == 1 else (year, month - 1)
    prev_start = f"{prev_year:04d}-{prev_month:02d}-01"
    prev_end = f"{prev_year:04d}-{prev_month:02d}-{calendar.monthrange(prev_year, prev_month)[1]:02d}"

    total = db.execute(
        "SELECT COALESCE(SUM(amount_paise), 0) AS s, COUNT(*) AS c FROM expenses "
        "WHERE user_id = ? AND expense_date BETWEEN ? AND ?",
        (user_id, start, end),
    ).fetchone()
    prev_total = db.execute(
        "SELECT COALESCE(SUM(amount_paise), 0) AS s FROM expenses WHERE user_id = ? AND expense_date BETWEEN ? AND ?",
        (user_id, prev_start, prev_end),
    ).fetchone()["s"]

    total_spent = total["s"]
    if prev_total > 0:
        mom_pct = round((total_spent - prev_total) / prev_total * 100, 1)
    elif total_spent > 0:
        mom_pct = None
    else:
        mom_pct = 0.0

    user = db.execute("SELECT monthly_budget_paise FROM users WHERE id = ?", (user_id,)).fetchone()
    budget = user["monthly_budget_paise"] if user else None
    if budget is not None:
        budget_left = budget - total_spent
        budget_pct = round(budget_left / budget * 100, 1) if budget > 0 else None
    else:
        budget_left = None
        budget_pct = None

    rows = db.execute(
        "SELECT category, SUM(amount_paise) AS amount_paise, COUNT(*) AS count FROM expenses "
        "WHERE user_id = ? AND expense_date BETWEEN ? AND ? GROUP BY category ORDER BY amount_paise DESC, category ASC",
        (user_id, start, end),
    ).fetchall()
    breakdown = [
        {
            "category": r["category"],
            "amount_paise": r["amount_paise"],
            "count": r["count"],
            "pct": round(r["amount_paise"] / total_spent * 100, 1) if total_spent else 0.0,
        }
        for r in rows
    ]

    return {
        "month": f"{year:04d}-{month:02d}",
        "total_spent_paise": total_spent,
        "prev_month_spent_paise": prev_total,
        "month_over_month_pct": mom_pct,
        "monthly_budget_paise": budget,
        "budget_left_paise": budget_left,
        "budget_remaining_pct": budget_pct,
        "transaction_count": total["c"],
        "category_breakdown": breakdown,
    }
