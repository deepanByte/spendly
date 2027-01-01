"""Core expenses API and dashboard summary."""
import csv
import io

from flask import Blueprint, Response, g, jsonify, request

from .. import clock
from ..security import api_login_required
from ..services import expense_service
from ..validators import require_json

bp = Blueprint("expenses_api", __name__)


@bp.get("/expenses")
@api_login_required
def list_expenses():
    return jsonify(expense_service.list_expenses(g.user["id"], request.args))


@bp.post("/expenses")
@api_login_required
def create_expense():
    row = expense_service.create_expense(g.user["id"], require_json())
    return jsonify({"expense": expense_service.serialize_expense(row)}), 201


@bp.get("/expenses/categories")
@api_login_required
def categories():
    return jsonify({"categories": expense_service.list_categories(g.user["id"])})


@bp.get("/expenses/export")
@api_login_required
def export_expenses():
    rows = expense_service.export_rows(g.user["id"], request.args)
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow([
        "id", "title", "amount_paise", "amount_rupees", "category",
        "expense_date", "description", "is_essential", "created_at",
    ])
    for item in rows:
        writer.writerow([
            item["id"], item["title"], item["amount_paise"],
            f"{item['amount_paise'] / 100:.2f}", item["category"], item["expense_date"],
            item["description"], 1 if item["is_essential"] else 0, item["created_at"],
        ])
    filename = f"spendly-expenses-{clock.today_iso()}.csv"
    return Response(
        buffer.getvalue(),
        mimetype="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@bp.get("/expenses/<int:expense_id>")
@api_login_required
def get_expense(expense_id):
    row = expense_service.get_expense(g.user["id"], expense_id)
    return jsonify({"expense": expense_service.serialize_expense(row)})


@bp.patch("/expenses/<int:expense_id>")
@api_login_required
def update_expense(expense_id):
    row = expense_service.update_expense(g.user["id"], expense_id, require_json())
    return jsonify({"expense": expense_service.serialize_expense(row)})


@bp.delete("/expenses/<int:expense_id>")
@api_login_required
def delete_expense(expense_id):
    expense_service.delete_expense(g.user["id"], expense_id)
    return "", 204


@bp.get("/dashboard/summary")
@api_login_required
def dashboard_summary():
    return jsonify(expense_service.dashboard_summary(g.user["id"], request.args.get("month")))
