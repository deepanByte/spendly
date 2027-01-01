"""Split Expenses API routes."""
from flask import Blueprint, g, jsonify, request

from ..security import api_login_required
from ..services import split_service
from ..validators import require_json

bp = Blueprint("split_api", __name__)


@bp.get("/split/groups")
@api_login_required
def list_groups():
    return jsonify(split_service.list_groups(g.user["id"]))


@bp.post("/split/groups")
@api_login_required
def create_group():
    return jsonify(split_service.create_group(g.user["id"], require_json())), 201


@bp.get("/split/groups/<int:group_id>")
@api_login_required
def get_group(group_id):
    return jsonify(split_service.get_group_view(g.user["id"], group_id, request.args))


@bp.patch("/split/groups/<int:group_id>")
@api_login_required
def rename_group(group_id):
    return jsonify(split_service.rename_group(g.user["id"], group_id, require_json()))


@bp.delete("/split/groups/<int:group_id>")
@api_login_required
def delete_group(group_id):
    split_service.delete_group(g.user["id"], group_id)
    return "", 204


@bp.post("/split/groups/<int:group_id>/members")
@api_login_required
def add_member(group_id):
    return jsonify(split_service.add_member(g.user["id"], group_id, require_json())), 201


@bp.delete("/split/groups/<int:group_id>/members/<int:member_id>")
@api_login_required
def remove_member(group_id, member_id):
    return jsonify(split_service.remove_member(g.user["id"], group_id, member_id))


@bp.get("/split/groups/<int:group_id>/expenses")
@api_login_required
def list_expenses(group_id):
    return jsonify(split_service.list_expenses(g.user["id"], group_id, request.args))


@bp.post("/split/groups/<int:group_id>/expenses")
@api_login_required
def add_expense(group_id):
    return jsonify(split_service.add_expense(g.user["id"], group_id, require_json())), 201


@bp.patch("/split/groups/<int:group_id>/expenses/<int:expense_id>")
@api_login_required
def update_expense(group_id, expense_id):
    return jsonify(split_service.update_expense(g.user["id"], group_id, expense_id, require_json()))


@bp.delete("/split/groups/<int:group_id>/expenses/<int:expense_id>")
@api_login_required
def delete_expense(group_id, expense_id):
    return jsonify(split_service.delete_expense(g.user["id"], group_id, expense_id))


@bp.post("/split/groups/<int:group_id>/settlements")
@api_login_required
def record_settlement(group_id):
    return jsonify(split_service.record_settlement(g.user["id"], group_id, require_json())), 201


@bp.delete("/split/groups/<int:group_id>/settlements/<int:payment_id>")
@api_login_required
def undo_settlement(group_id, payment_id):
    return jsonify(split_service.undo_settlement(g.user["id"], group_id, payment_id))
