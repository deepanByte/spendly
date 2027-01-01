"""Existing HTML page routes. Endpoint names are unchanged for templates."""
from datetime import date
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

from flask import g, redirect, render_template, request, session, url_for
from markupsafe import escape

from ..errors import ApiError
from ..security import get_csrf_token, login_required, require_csrf_form
from ..services import auth_service, expense_service


def _rupees_to_paise(raw):
    text = (raw or "").strip()
    if not text:
        raise ValueError
    try:
        value = Decimal(text)
    except InvalidOperation:
        raise ValueError
    if not value.is_finite() or value < 0:
        raise ValueError
    return int((value * 100).to_integral_value(rounding=ROUND_HALF_UP))


def _expense_form(action, submit_label, values=None, error=None):
    values = values or {}
    checked = " checked" if values.get("is_essential") else ""
    error_html = f'<div class="auth-error">{escape(error)}</div>' if error else ""
    token = escape(get_csrf_token())
    return f"""<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>Spendly</title></head>
<body>
<main class="main-content">
<h1>{escape(submit_label)}</h1>
{error_html}
<form method="POST" action="{escape(action)}">
<input type="hidden" name="csrf_token" value="{token}">
<p><label>Title <input type="text" name="title" maxlength="100" required value="{escape(values.get('title', ''))}"></label></p>
<p><label>Amount (₹) <input type="text" name="amount" inputmode="decimal" required value="{escape(values.get('amount', ''))}"></label></p>
<p><label>Category <input type="text" name="category" maxlength="40" required value="{escape(values.get('category', ''))}"></label></p>
<p><label>Date <input type="date" name="expense_date" required value="{escape(values.get('expense_date', date.today().isoformat()))}"></label></p>
<p><label>Description <textarea name="description" maxlength="500">{escape(values.get('description', ''))}</textarea></label></p>
<p><label><input type="checkbox" name="is_essential" value="1"{checked}> Essential</label></p>
<p><button type="submit">{escape(submit_label)}</button></p>
</form>
</main>
</body>
</html>"""


def _form_to_payload(form):
    try:
        amount_paise = _rupees_to_paise(form.get("amount"))
    except ValueError:
        raise ApiError(400, "VALIDATION_ERROR", "Enter an amount greater than ₹0.", {"field": "amount"})
    return {
        "title": form.get("title") or "",
        "amount_paise": amount_paise,
        "category": form.get("category") or "",
        "expense_date": form.get("expense_date") or "",
        "description": form.get("description") or "",
        "is_essential": bool(form.get("is_essential")),
    }


def _form_values(form):
    return {
        "title": form.get("title") or "",
        "amount": form.get("amount") or "",
        "category": form.get("category") or "",
        "expense_date": form.get("expense_date") or "",
        "description": form.get("description") or "",
        "is_essential": bool(form.get("is_essential")),
    }


def register_pages(app):
    @app.route("/")
    def landing():
        return render_template("landing.html")

    @app.route("/register", methods=["GET", "POST"])
    def register():
        if request.method == "POST":
            try:
                user = auth_service.register_user({
                    "name": request.form.get("name") or "",
                    "email": request.form.get("email") or "",
                    "password": request.form.get("password") or "",
                })
            except ApiError as err:
                return render_template("register.html", error=err.message)
            session.clear()
            session["user_id"] = user["id"]
            session["user_name"] = user["name"]
            return redirect(url_for("landing"))
        return render_template("register.html")

    @app.route("/login", methods=["GET", "POST"])
    def login():
        if request.method == "POST":
            try:
                user = auth_service.authenticate(
                    request.form.get("email") or "", request.form.get("password") or ""
                )
            except ApiError as err:
                return render_template("login.html", error=err.message)
            session.clear()
            session["user_id"] = user["id"]
            session["user_name"] = user["name"]
            return redirect(url_for("landing"))
        return render_template("login.html")

    @app.route("/terms")
    def terms():
        return render_template("terms.html")

    @app.route("/privacy")
    def privacy():
        return render_template("privacy.html")

    @app.route("/challenges")
    def nospend_challenge():
        return render_template("challenges.html")

    @app.route("/streak")
    def daily_streak():
        return render_template("streak.html")

    @app.route("/split")
    def split_expenses():
        return render_template("split.html")

    @app.route("/logout", methods=["GET", "POST"])
    def logout():
        # GET stays for the current navbar link. POST requires a CSRF token.
        if request.method == "POST":
            require_csrf_form()
        session.clear()
        return redirect(url_for("landing"))

    @app.route("/profile")
    @login_required
    def profile():
        return render_template("profile.html", user=g.user)

    @app.route("/expenses/add", methods=["GET", "POST"])
    @login_required
    def add_expense():
        if request.method == "POST":
            require_csrf_form()
            try:
                payload = _form_to_payload(request.form)
                expense_service.create_expense(g.user["id"], payload)
            except ApiError as err:
                return _expense_form("/expenses/add", "Add expense", _form_values(request.form), err.message), err.status
            return redirect(url_for("landing"))
        return _expense_form("/expenses/add", "Add expense")

    @app.route("/expenses/<int:id>/edit", methods=["GET", "POST"])
    @login_required
    def edit_expense(id):
        if request.method == "POST":
            require_csrf_form()
            try:
                payload = _form_to_payload(request.form)
                expense_service.update_expense(g.user["id"], id, payload)
            except ApiError as err:
                if err.status == 404:
                    raise
                return _expense_form(
                    url_for("edit_expense", id=id), "Save changes", _form_values(request.form), err.message
                ), err.status
            return redirect(url_for("landing"))
        row = expense_service.get_expense(g.user["id"], id)
        values = {
            "title": row["title"],
            "amount": f"{row['amount_paise'] // 100}.{row['amount_paise'] % 100:02d}",
            "category": row["category"],
            "expense_date": row["expense_date"],
            "description": row["description"],
            "is_essential": bool(row["is_essential"]),
        }
        return _expense_form(url_for("edit_expense", id=id), "Edit expense", values)

    @app.route("/expenses/<int:id>/delete", methods=["POST"])
    @login_required
    def delete_expense(id):
        require_csrf_form()
        expense_service.delete_expense(g.user["id"], id)
        return redirect(url_for("landing"))
