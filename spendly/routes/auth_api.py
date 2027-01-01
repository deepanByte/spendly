"""Auth and account API routes (/api/v1/auth/*, /api/v1/account)."""
from flask import Blueprint, g, jsonify, session

from ..security import api_login_required, get_csrf_token
from ..services import auth_service
from ..validators import require_json

bp = Blueprint("auth_api", __name__)


def _start_session(user):
    session.clear()
    session["user_id"] = user["id"]
    session["user_name"] = user["name"]
    get_csrf_token()


@bp.get("/auth/csrf")
def csrf():
    return jsonify({"csrf_token": get_csrf_token()})


@bp.post("/auth/register")
def register():
    user = auth_service.register_user(require_json())
    _start_session(user)
    return jsonify({"user": auth_service.user_public(user), "csrf_token": session["_csrf"]}), 201


@bp.post("/auth/login")
def login():
    data = require_json()
    user = auth_service.authenticate(data.get("email"), data.get("password"))
    _start_session(user)
    return jsonify({"user": auth_service.user_public(user), "csrf_token": session["_csrf"]})


@bp.post("/auth/logout")
@api_login_required
def logout():
    session.clear()
    return "", 204


@bp.get("/account")
@api_login_required
def get_account():
    row = auth_service.get_user_row(g.user["id"])
    return jsonify({"user": auth_service.user_public(row)})


@bp.patch("/account")
@api_login_required
def update_account():
    row = auth_service.update_account(g.user["id"], require_json())
    session["user_name"] = row["name"]
    return jsonify({"user": auth_service.user_public(row)})


@bp.put("/account/password")
@api_login_required
def change_password():
    auth_service.change_password(g.user["id"], require_json())
    user_id = g.user["id"]
    name = g.user["name"]
    session.clear()
    session["user_id"] = user_id
    session["user_name"] = name
    return jsonify({"message": "Password updated.", "csrf_token": get_csrf_token()})


@bp.delete("/account")
@api_login_required
def delete_account():
    auth_service.delete_account(g.user["id"], require_json())
    session.clear()
    return "", 204
