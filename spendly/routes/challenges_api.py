"""No-Spend Challenge API routes."""
from flask import Blueprint, g, jsonify, request

from ..security import api_login_required
from ..services import challenge_service
from ..validators import require_json

bp = Blueprint("challenges_api", __name__)


@bp.get("/challenges/presets")
@api_login_required
def presets():
    return jsonify(challenge_service.presets())


@bp.get("/challenges/current")
@api_login_required
def current():
    return jsonify(challenge_service.get_current(g.user["id"]))


@bp.get("/challenges/bests")
@api_login_required
def bests():
    return jsonify({"bests": challenge_service.get_bests(g.user["id"])})


@bp.get("/challenges")
@api_login_required
def list_challenges():
    return jsonify(challenge_service.list_challenges(g.user["id"], request.args))


@bp.post("/challenges")
@api_login_required
def create_challenge():
    return jsonify(challenge_service.create_challenge(g.user["id"], require_json())), 201


@bp.get("/challenges/<int:challenge_id>")
@api_login_required
def get_challenge(challenge_id):
    return jsonify(challenge_service.get_challenge(g.user["id"], challenge_id))


@bp.delete("/challenges/<int:challenge_id>")
@api_login_required
def delete_challenge(challenge_id):
    challenge_service.delete_challenge(g.user["id"], challenge_id)
    return "", 204


@bp.post("/challenges/<int:challenge_id>/end")
@api_login_required
def end_challenge(challenge_id):
    return jsonify(challenge_service.end_challenge(g.user["id"], challenge_id))


@bp.put("/challenges/<int:challenge_id>/checkins/<date>")
@api_login_required
def upsert_checkin(challenge_id, date):
    return jsonify(challenge_service.upsert_checkin(g.user["id"], challenge_id, date, require_json()))


@bp.get("/challenges/<int:challenge_id>/calendar")
@api_login_required
def calendar(challenge_id):
    return jsonify(challenge_service.calendar(g.user["id"], challenge_id, request.args.get("month")))


@bp.get("/challenges/<int:challenge_id>/insights")
@api_login_required
def insights(challenge_id):
    return jsonify(challenge_service.insights(g.user["id"], challenge_id))
