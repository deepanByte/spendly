"""Daily Spending Streak API routes."""
from flask import Blueprint, g, jsonify, request

from ..security import api_login_required
from ..services import streak_service
from ..validators import require_json

bp = Blueprint("streak_api", __name__)


@bp.get("/streak/summary")
@api_login_required
def summary():
    return jsonify(streak_service.get_summary(g.user["id"]))


@bp.put("/streak/budget")
@api_login_required
def update_budget():
    return jsonify(streak_service.update_budget(g.user["id"], require_json()))


@bp.get("/streak/calendar")
@api_login_required
def calendar():
    return jsonify(streak_service.calendar(g.user["id"], request.args.get("month")))


@bp.get("/streak/checkins/<date>")
@api_login_required
def get_checkin(date):
    return jsonify({"checkin": streak_service.get_checkin(g.user["id"], date)})


@bp.put("/streak/checkins/<date>")
@api_login_required
def upsert_checkin(date):
    return jsonify(streak_service.upsert_checkin(g.user["id"], date, require_json()))


@bp.delete("/streak/checkins/<date>")
@api_login_required
def delete_checkin(date):
    return jsonify(streak_service.delete_checkin(g.user["id"], date))
