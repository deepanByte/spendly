"""Split Expenses service. Mirrors static/js/split.js with integer paise."""
import math

from database.db import get_db
from .. import clock
from ..errors import bad, conflict, not_found
from ..validators import (
    MAX_AMOUNT_PAISE,
    clean_name,
    clean_text,
    parse_iso_date,
    require_int,
)

MAX_MEMBERS = 30
MAX_GROUP_NAME = 50
MAX_MEMBER_NAME = 40
MAX_EXPENSE_TITLE = 80
MAX_NOTE = 200


def _jround(value):
    return int(math.floor(float(value) + 0.5))


def _get_group(db, user_id, group_id):
    row = db.execute(
        "SELECT * FROM split_groups WHERE id = ? AND user_id = ?", (group_id, user_id)
    ).fetchone()
    if row is None:
        not_found("Group not found.")
    return row


def _members(db, group_id):
    return db.execute(
        "SELECT * FROM split_members WHERE group_id = ? ORDER BY sort_order ASC, id ASC", (group_id,)
    ).fetchall()


def _member_in_group(db, group_id, member_id, label="Member"):
    row = db.execute(
        "SELECT * FROM split_members WHERE id = ? AND group_id = ?", (member_id, group_id)
    ).fetchone()
    if row is None:
        not_found(f"{label} not found in this group.")
    return row


def serialize_expense(row):
    return {
        "id": row["id"],
        "group_id": row["group_id"],
        "title": row["title"],
        "amount_paise": row["amount_paise"],
        "payer_id": row["payer_id"],
        "expense_date": row["expense_date"],
        "note": row["note"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def serialize_payment(row):
    return {
        "id": row["id"],
        "group_id": row["group_id"],
        "from_member_id": row["from_member_id"],
        "to_member_id": row["to_member_id"],
        "amount_paise": row["amount_paise"],
        "paid_at": row["paid_at"],
    }


def compute_split(members, expenses, payments):
    """Equal-share split with remainder by sort order and greedy settlement."""
    n = len(members)
    total = sum(e["amount_paise"] for e in expenses)
    base = total // n if n else 0
    remainder = total - base * n if n else 0

    rows = []
    for i, member in enumerate(members):
        rows.append({
            "id": member["id"],
            "name": member["name"],
            "sort_order": member["sort_order"],
            "index": i,
            "paid_paise": 0,
            "share_paise": base + (1 if i < remainder else 0),
            "net_paise": 0,
        })
    by_id = {r["id"]: r for r in rows}
    for expense in expenses:
        if expense["payer_id"] in by_id:
            by_id[expense["payer_id"]]["paid_paise"] += expense["amount_paise"]
    for r in rows:
        r["net_paise"] = r["paid_paise"] - r["share_paise"]

    # A completed payment moves cash from the payer to the receiver.
    for payment in payments:
        if payment["from_member_id"] in by_id and payment["to_member_id"] in by_id:
            by_id[payment["from_member_id"]]["net_paise"] += payment["amount_paise"]
            by_id[payment["to_member_id"]]["net_paise"] -= payment["amount_paise"]

    creditors = sorted(
        ({"row": r, "left": r["net_paise"]} for r in rows if r["net_paise"] > 0),
        key=lambda x: (-x["left"], x["row"]["index"]),
    )
    debtors = sorted(
        ({"row": r, "left": -r["net_paise"]} for r in rows if r["net_paise"] < 0),
        key=lambda x: (-x["left"], x["row"]["index"]),
    )

    pending = []
    ci = di = 0
    while ci < len(creditors) and di < len(debtors):
        credit = creditors[ci]
        debt = debtors[di]
        amount = min(credit["left"], debt["left"])
        if amount > 0:
            pending.append({
                "from_member_id": debt["row"]["id"],
                "to_member_id": credit["row"]["id"],
                "amount_paise": amount,
            })
        credit["left"] -= amount
        debt["left"] -= amount
        if credit["left"] == 0:
            ci += 1
        if debt["left"] == 0:
            di += 1

    public_rows = [
        {
            "id": r["id"],
            "name": r["name"],
            "sort_order": r["sort_order"],
            "paid_paise": r["paid_paise"],
            "share_paise": r["share_paise"],
            "net_paise": r["net_paise"],
        }
        for r in rows
    ]
    return {
        "members": public_rows,
        "total_paise": total,
        "share_display_paise": _jround(total / n) if n else 0,
        "pending": pending,
        "pending_total_paise": sum(p["amount_paise"] for p in pending),
    }


def _expense_filter(args):
    where = []
    params = []
    if args.get("payer_id") not in (None, ""):
        try:
            payer_id = int(args.get("payer_id"))
        except (TypeError, ValueError):
            bad("payer_id must be a whole number.", "payer_id")
        where.append("payer_id = ?")
        params.append(payer_id)
    if args.get("date"):
        where.append("expense_date = ?")
        params.append(parse_iso_date(args.get("date"), "date", "Date").isoformat())
    if args.get("start_date"):
        where.append("expense_date >= ?")
        params.append(parse_iso_date(args.get("start_date"), "start_date", "Start date").isoformat())
    if args.get("end_date"):
        where.append("expense_date <= ?")
        params.append(parse_iso_date(args.get("end_date"), "end_date", "End date").isoformat())
    return where, params


def snapshot(db, group, args=None):
    members = _members(db, group["id"])
    expenses = db.execute(
        "SELECT * FROM split_expenses WHERE group_id = ? ORDER BY expense_date DESC, id DESC", (group["id"],)
    ).fetchall()
    payments = db.execute(
        "SELECT * FROM split_payments WHERE group_id = ? ORDER BY paid_at DESC, id DESC", (group["id"],)
    ).fetchall()
    computed = compute_split(members, expenses, payments)

    where, params = _expense_filter(args or {})
    clause = "".join(f" AND {w}" for w in where)
    filtered = db.execute(
        f"SELECT * FROM split_expenses WHERE group_id = ?{clause} ORDER BY expense_date DESC, id DESC",
        [group["id"]] + params,
    ).fetchall()

    return {
        "group": {
            "id": group["id"],
            "name": group["name"],
            "created_at": group["created_at"],
            "updated_at": group["updated_at"],
        },
        "member_count": len(members),
        "expense_count": len(expenses),
        "total_paise": computed["total_paise"],
        "share_display_paise": computed["share_display_paise"],
        "pending_total_paise": computed["pending_total_paise"],
        "members": computed["members"],
        "pending_settlements": computed["pending"],
        "completed_payments": [serialize_payment(p) for p in payments],
        "expenses": [serialize_expense(e) for e in filtered],
    }


def list_groups(user_id):
    db = get_db()
    groups = db.execute(
        "SELECT * FROM split_groups WHERE user_id = ? ORDER BY created_at ASC, id ASC", (user_id,)
    ).fetchall()
    items = []
    for group in groups:
        members = _members(db, group["id"])
        expenses = db.execute("SELECT * FROM split_expenses WHERE group_id = ?", (group["id"],)).fetchall()
        payments = db.execute(
            "SELECT * FROM split_payments WHERE group_id = ? ORDER BY paid_at DESC, id DESC", (group["id"],)
        ).fetchall()
        computed = compute_split(members, expenses, payments)
        items.append({
            "id": group["id"],
            "name": group["name"],
            "created_at": group["created_at"],
            "updated_at": group["updated_at"],
            "member_count": len(members),
            "expense_count": len(expenses),
            "total_paise": computed["total_paise"],
            "pending_count": len(computed["pending"]),
            "pending_total_paise": computed["pending_total_paise"],
        })
    return {"groups": items}


def create_group(user_id, data):
    name = clean_name(data.get("name"), "name", "Group name", 1, MAX_GROUP_NAME)
    members_raw = data.get("members")
    if not isinstance(members_raw, list):
        bad("Add at least 2 members to create a group.", "members")
    members = []
    seen = set()
    for item in members_raw:
        member = clean_name(item, "members", "Member name", 1, MAX_MEMBER_NAME)
        key = member.lower()
        if key in seen:
            bad("Member names must be unique in a group.", "members")
        seen.add(key)
        members.append(member)
    if len(members) < 2:
        bad("Add at least 2 members to create a group.", "members")
    if len(members) > MAX_MEMBERS:
        bad(f"A group can have up to {MAX_MEMBERS} members.", "members")

    db = get_db()
    now = clock.now_iso()
    cur = db.execute(
        "INSERT INTO split_groups (user_id, name, created_at, updated_at) VALUES (?, ?, ?, ?)",
        (user_id, name, now, now),
    )
    group_id = cur.lastrowid
    for index, member in enumerate(members):
        db.execute(
            "INSERT INTO split_members (group_id, name, sort_order, created_at) VALUES (?, ?, ?, ?)",
            (group_id, member, index, now),
        )
    group = _get_group(db, user_id, group_id)
    result = snapshot(db, group)
    db.commit()
    return result


def get_group_view(user_id, group_id, args=None):
    db = get_db()
    group = _get_group(db, user_id, group_id)
    return snapshot(db, group, args)


def rename_group(user_id, group_id, data):
    name = clean_name(data.get("name"), "name", "Group name", 1, MAX_GROUP_NAME)
    db = get_db()
    _get_group(db, user_id, group_id)
    db.execute(
        "UPDATE split_groups SET name = ?, updated_at = ? WHERE id = ? AND user_id = ?",
        (name, clock.now_iso(), group_id, user_id),
    )
    group = _get_group(db, user_id, group_id)
    result = snapshot(db, group)
    db.commit()
    return result


def delete_group(user_id, group_id):
    db = get_db()
    _get_group(db, user_id, group_id)
    db.execute("DELETE FROM split_groups WHERE id = ? AND user_id = ?", (group_id, user_id))
    db.commit()


def add_member(user_id, group_id, data):
    name = clean_name(data.get("name"), "name", "Member name", 1, MAX_MEMBER_NAME)
    db = get_db()
    _get_group(db, user_id, group_id)
    members = _members(db, group_id)
    if len(members) >= MAX_MEMBERS:
        bad(f"A group can have up to {MAX_MEMBERS} members.", "name")
    if any(m["name"].lower() == name.lower() for m in members):
        conflict("A member with this name already exists in the group.", "MEMBER_EXISTS")
    next_order = max((m["sort_order"] for m in members), default=-1) + 1
    db.execute(
        "INSERT INTO split_members (group_id, name, sort_order, created_at) VALUES (?, ?, ?, ?)",
        (group_id, name, next_order, clock.now_iso()),
    )
    group = _get_group(db, user_id, group_id)
    result = snapshot(db, group)
    db.commit()
    return result


def remove_member(user_id, group_id, member_id):
    db = get_db()
    _get_group(db, user_id, group_id)
    members = _members(db, group_id)
    if len(members) <= 1:
        bad("A group must keep at least one member.", "member_id")
    _member_in_group(db, group_id, member_id)
    # FK ON DELETE CASCADE removes expenses paid by this member and linked payments.
    db.execute("DELETE FROM split_members WHERE id = ? AND group_id = ?", (member_id, group_id))
    group = _get_group(db, user_id, group_id)
    result = snapshot(db, group)
    db.commit()
    return result


def list_expenses(user_id, group_id, args):
    db = get_db()
    _get_group(db, user_id, group_id)
    where, params = _expense_filter(args or {})
    clause = "".join(f" AND {w}" for w in where)
    rows = db.execute(
        f"SELECT * FROM split_expenses WHERE group_id = ?{clause} ORDER BY expense_date DESC, id DESC",
        [group_id] + params,
    ).fetchall()
    return {"items": [serialize_expense(r) for r in rows]}


def _validate_expense_fields(db, group_id, data, partial=False):
    fields = {}
    if "title" in data or not partial:
        fields["title"] = clean_name(data.get("title"), "title", "Expense title", 1, MAX_EXPENSE_TITLE)
    if "amount_paise" in data or not partial:
        fields["amount_paise"] = require_int(data.get("amount_paise"), "amount_paise", "Amount", 1, MAX_AMOUNT_PAISE)
    if "payer_id" in data or not partial:
        payer_id = require_int(data.get("payer_id"), "payer_id", "Payer", 1)
        _member_in_group(db, group_id, payer_id, "Payer")
        fields["payer_id"] = payer_id
    if "expense_date" in data or not partial:
        day = parse_iso_date(data.get("expense_date"), "expense_date", "Expense date")
        if day > clock.today():
            bad("Expense date cannot be in the future.", "expense_date")
        fields["expense_date"] = day.isoformat()
    if "note" in data or not partial:
        fields["note"] = clean_text(data.get("note"), "note", "Note", MAX_NOTE)
    return fields


def _expense_in_group(db, group_id, expense_id):
    row = db.execute(
        "SELECT * FROM split_expenses WHERE id = ? AND group_id = ?", (expense_id, group_id)
    ).fetchone()
    if row is None:
        not_found("Expense not found in this group.")
    return row


def add_expense(user_id, group_id, data):
    db = get_db()
    _get_group(db, user_id, group_id)
    fields = _validate_expense_fields(db, group_id, data)
    now = clock.now_iso()
    cur = db.execute(
        "INSERT INTO split_expenses (group_id, payer_id, title, amount_paise, expense_date, note, created_at, updated_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (group_id, fields["payer_id"], fields["title"], fields["amount_paise"], fields["expense_date"],
         fields["note"], now, now),
    )
    expense = _expense_in_group(db, group_id, cur.lastrowid)
    group = _get_group(db, user_id, group_id)
    summary = snapshot(db, group)
    db.commit()
    return {"expense": serialize_expense(expense), "summary": summary}


def update_expense(user_id, group_id, expense_id, data):
    if not data:
        bad("Send at least one field to update.")
    db = get_db()
    _get_group(db, user_id, group_id)
    _expense_in_group(db, group_id, expense_id)
    fields = _validate_expense_fields(db, group_id, data, partial=True)
    assignments = ", ".join(f"{name} = ?" for name in fields)
    values = list(fields.values()) + [clock.now_iso(), expense_id, group_id]
    db.execute(f"UPDATE split_expenses SET {assignments}, updated_at = ? WHERE id = ? AND group_id = ?", values)
    expense = _expense_in_group(db, group_id, expense_id)
    group = _get_group(db, user_id, group_id)
    summary = snapshot(db, group)
    db.commit()
    return {"expense": serialize_expense(expense), "summary": summary}


def delete_expense(user_id, group_id, expense_id):
    db = get_db()
    _get_group(db, user_id, group_id)
    _expense_in_group(db, group_id, expense_id)
    db.execute("DELETE FROM split_expenses WHERE id = ? AND group_id = ?", (expense_id, group_id))
    group = _get_group(db, user_id, group_id)
    result = snapshot(db, group)
    db.commit()
    return {"summary": result}


def record_settlement(user_id, group_id, data):
    from_member_id = require_int(data.get("from_member_id"), "from_member_id", "Payer member", 1)
    to_member_id = require_int(data.get("to_member_id"), "to_member_id", "Receiver member", 1)
    if from_member_id == to_member_id:
        bad("A member cannot settle with themselves.", "to_member_id")
    db = get_db()
    group = _get_group(db, user_id, group_id)
    _member_in_group(db, group_id, from_member_id, "Payer member")
    _member_in_group(db, group_id, to_member_id, "Receiver member")

    members = _members(db, group_id)
    expenses = db.execute("SELECT * FROM split_expenses WHERE group_id = ?", (group_id,)).fetchall()
    payments = db.execute("SELECT * FROM split_payments WHERE group_id = ?", (group_id,)).fetchall()
    computed = compute_split(members, expenses, payments)
    match = next(
        (
            p for p in computed["pending"]
            if p["from_member_id"] == from_member_id and p["to_member_id"] == to_member_id
        ),
        None,
    )
    if match is None:
        db.rollback()
        conflict("This settlement is no longer pending. Refresh the group and try again.", "SETTLEMENT_CHANGED")
    now = clock.now_iso()
    cur = db.execute(
        "INSERT INTO split_payments (group_id, from_member_id, to_member_id, amount_paise, paid_at) VALUES (?, ?, ?, ?, ?)",
        (group_id, from_member_id, to_member_id, match["amount_paise"], now),
    )
    payment = db.execute("SELECT * FROM split_payments WHERE id = ?", (cur.lastrowid,)).fetchone()
    db.execute("UPDATE split_groups SET updated_at = ? WHERE id = ?", (now, group_id))
    group = _get_group(db, user_id, group_id)
    summary = snapshot(db, group)
    db.commit()
    return {"payment": serialize_payment(payment), "summary": summary}


def undo_settlement(user_id, group_id, payment_id):
    db = get_db()
    _get_group(db, user_id, group_id)
    payment = db.execute(
        "SELECT * FROM split_payments WHERE id = ? AND group_id = ?", (payment_id, group_id)
    ).fetchone()
    if payment is None:
        not_found("Payment not found in this group.")
    db.execute("DELETE FROM split_payments WHERE id = ? AND group_id = ?", (payment_id, group_id))
    db.execute("UPDATE split_groups SET updated_at = ? WHERE id = ?", (clock.now_iso(), group_id))
    group = _get_group(db, user_id, group_id)
    result = snapshot(db, group)
    db.commit()
    return {"summary": result}
