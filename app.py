import os
import re
import sqlite3

from flask import Flask, redirect, render_template, request, session, url_for
from werkzeug.security import check_password_hash, generate_password_hash

from database.db import get_db, init_db

app = Flask(__name__)
app.config["SECRET_KEY"] = os.environ.get("SPENDLY_SECRET_KEY", "spendly-dev-secret-change-me")

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

init_db()


# ------------------------------------------------------------------ #
# Routes                                                              #
# ------------------------------------------------------------------ #

@app.route("/")
def landing():
    return render_template("landing.html")


@app.route("/register", methods=["GET", "POST"])
def register():
    if request.method == "POST":
        name = (request.form.get("name") or "").strip()
        email = (request.form.get("email") or "").strip().lower()
        password = request.form.get("password") or ""
        error = None

        if not name:
            error = "Enter your full name."
        elif len(name) > 80:
            error = "Name must be 80 characters or fewer."
        elif not EMAIL_RE.match(email) or len(email) > 254:
            error = "Enter a valid email address."
        elif len(password) < 8:
            error = "Password must be at least 8 characters."
        elif len(password) > 200:
            error = "Password is too long."

        if error is None:
            db = get_db()
            try:
                cur = db.execute(
                    "INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)",
                    (name, email, generate_password_hash(password)),
                )
                db.commit()
                user_id = cur.lastrowid
            except sqlite3.IntegrityError:
                error = "An account with this email already exists."
                user_id = None
            finally:
                db.close()

            if error is None:
                session.clear()
                session["user_id"] = user_id
                session["user_name"] = name
                return redirect(url_for("landing"))

        return render_template("register.html", error=error)

    return render_template("register.html")


@app.route("/login", methods=["GET", "POST"])
def login():
    if request.method == "POST":
        email = (request.form.get("email") or "").strip().lower()
        password = request.form.get("password") or ""
        error = None

        if not email or not password:
            error = "Enter your email and password."
        else:
            db = get_db()
            user = db.execute(
                "SELECT id, name, password_hash FROM users WHERE email = ?", (email,)
            ).fetchone()
            db.close()

            if user is None or not check_password_hash(user["password_hash"], password):
                error = "Incorrect email or password."
            else:
                session.clear()
                session["user_id"] = user["id"]
                session["user_name"] = user["name"]
                return redirect(url_for("landing"))

        return render_template("login.html", error=error)

    return render_template("login.html")


@app.route("/terms")
def terms():
    return render_template("terms.html")


@app.route("/privacy")
def privacy():
    return render_template("privacy.html")


@app.route("/challenges")
def nospend_challenge():
    # Frontend-only preview page. Challenge data lives in the browser (localStorage).
    return render_template("challenges.html")


@app.route("/streak")
def daily_streak():
    # Frontend-only preview page. Streak data lives in the browser (localStorage).
    return render_template("streak.html")


@app.route("/split")
def split_expenses():
    # Frontend-only preview page. Group and expense data lives in the browser (localStorage).
    return render_template("split.html")


# ------------------------------------------------------------------ #
# Placeholder routes — students will implement these                  #
# ------------------------------------------------------------------ #

@app.route("/logout")
def logout():
    session.clear()
    return redirect(url_for("landing"))


@app.route("/profile")
def profile():
    if not session.get("user_id"):
        return redirect(url_for("login"))
    db = get_db()
    user = db.execute(
        "SELECT name, email, created_at FROM users WHERE id = ?", (session["user_id"],)
    ).fetchone()
    db.close()
    if user is None:
        session.clear()
        return redirect(url_for("login"))
    return render_template("profile.html", user=user)


@app.route("/expenses/add")
def add_expense():
    return "Add expense — coming in Step 7"


@app.route("/expenses/<int:id>/edit")
def edit_expense(id):
    return "Edit expense — coming in Step 8"


@app.route("/expenses/<int:id>/delete")
def delete_expense(id):
    return "Delete expense — coming in Step 9"


if __name__ == "__main__":
    app.run(debug=True, port=5001)
