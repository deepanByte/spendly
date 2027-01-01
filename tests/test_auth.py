from conftest import Api, register


def test_public_pages_and_health(client):
    for path in ("/", "/login", "/register", "/terms", "/privacy", "/healthz"):
        assert client.get(path).status_code == 200


def test_healthz_reports_ok(client):
    assert client.get("/healthz").get_json() == {"status": "ok"}


def test_api_requires_authentication(client):
    assert client.get("/api/v1/account").status_code == 401
    resp = client.get("/api/v1/expenses")
    assert resp.status_code == 401
    assert resp.get_json()["error"]["code"] == "UNAUTHENTICATED"


def test_missing_csrf_is_rejected(client):
    resp = client.post("/api/v1/auth/register", json={
        "name": "No Token", "email": "no@example.com", "password": "password123",
    })
    assert resp.status_code == 403
    assert resp.get_json()["error"]["code"] == "CSRF_FAILED"


def test_register_validation(api):
    resp = api.post("/api/v1/auth/register", {"name": "A", "email": "bad", "password": "short"})
    assert resp.status_code == 400
    assert resp.get_json()["error"]["code"] == "VALIDATION_ERROR"
    resp = api.post("/api/v1/auth/register", {"name": "A", "email": "a@example.com", "password": "short"})
    assert resp.status_code == 400
    resp = api.post("/api/v1/auth/register", {"name": "", "email": "a@example.com", "password": "longenough"})
    assert resp.status_code == 400


def test_register_duplicate_email_conflict(client):
    helper = Api(client)
    assert register(helper).status_code == 201
    helper.csrf()
    resp = helper.post("/api/v1/auth/register", {
        "name": "Dup", "email": "TEST@example.com", "password": "password123",
    })
    assert resp.status_code == 409


def test_login_logout_and_account(client):
    helper = Api(client)
    register(helper)
    assert helper.post("/api/v1/auth/logout").status_code == 204
    assert client.get("/api/v1/account").status_code == 401

    helper.csrf()
    resp = helper.post("/api/v1/auth/login", {"email": "test@example.com", "password": "wrong-password"})
    assert resp.status_code == 401
    assert resp.get_json()["error"]["message"] == "Incorrect email or password."

    resp = helper.post("/api/v1/auth/login", {"email": "TEST@example.com", "password": "password123"})
    assert resp.status_code == 200
    user = resp.get_json()["user"]
    assert user["email"] == "test@example.com"
    assert user["monthly_budget_paise"] is None


def test_account_update_and_password_rotation(client):
    helper = Api(client)
    register(helper)
    assert helper.patch("/api/v1/account", {"name": "New Name", "monthly_budget_paise": 500000}).status_code == 200
    data = helper.get("/api/v1/account").get_json()["user"]
    assert data["name"] == "New Name"
    assert data["monthly_budget_paise"] == 500000

    assert helper.patch("/api/v1/account", {"monthly_budget_paise": -1}).status_code == 400

    resp = helper.put("/api/v1/account/password", {
        "current_password": "wrong", "new_password": "newpassword123",
    })
    assert resp.status_code == 400
    resp = helper.put("/api/v1/account/password", {
        "current_password": "password123", "new_password": "newpassword123",
    })
    assert resp.status_code == 200
    assert helper.get("/api/v1/account").status_code == 200

    helper.post("/api/v1/auth/logout")
    helper.csrf()
    assert helper.post("/api/v1/auth/login", {"email": "test@example.com", "password": "password123"}).status_code == 401
    assert helper.post("/api/v1/auth/login", {"email": "test@example.com", "password": "newpassword123"}).status_code == 200


def test_delete_account_cascades_all_data(client):
    helper = Api(client)
    register(helper)
    resp = helper.post("/api/v1/expenses", {
        "title": "Lunch", "amount_paise": 5000, "category": "Food", "expense_date": "2027-01-01",
    })
    assert resp.status_code == 201
    assert helper.post("/api/v1/challenges", {
        "name": "Test Challenge", "duration_days": 3, "start_date": "2027-01-01",
        "target_paise": 100000, "categories": ["Shopping"],
    }).status_code == 201
    helper.put("/api/v1/streak/budget", {"daily_limit_paise": 40000})
    resp = helper.post("/api/v1/split/groups", {"name": "Trip", "members": ["A", "B"]})
    assert resp.status_code == 201

    assert helper.delete("/api/v1/account", {"password": "wrong"}).status_code == 400
    assert helper.delete("/api/v1/account", {"password": "password123"}).status_code == 204
    assert helper.get("/api/v1/account").status_code == 401

    helper.csrf()
    assert helper.post("/api/v1/auth/login", {"email": "test@example.com", "password": "password123"}).status_code == 401


def test_html_register_login_profile_logout(client):
    resp = client.post("/register", data={"name": "Html User", "email": "html@example.com", "password": "password123"})
    assert resp.status_code == 302
    assert client.get("/profile").status_code == 200
    assert b"Html User" in client.get("/profile").data

    assert client.get("/logout").status_code == 302
    assert client.get("/profile").status_code == 302

    resp = client.post("/login", data={"email": "html@example.com", "password": "nope"})
    assert resp.status_code == 200
    assert b"Incorrect email or password." in resp.data
    resp = client.post("/login", data={"email": "HTML@example.com", "password": "password123"})
    assert resp.status_code == 302
    assert client.get("/profile").status_code == 200


def test_html_register_duplicate_and_validation(client):
    resp = client.post("/register", data={"name": "A", "email": "a@example.com", "password": "short"})
    assert b"Password must be at least 8 characters." in resp.data
    client.post("/register", data={"name": "A", "email": "a@example.com", "password": "password123"})
    client.get("/logout")
    resp = client.post("/register", data={"name": "B", "email": "a@example.com", "password": "password123"})
    assert b"An account with this email already exists." in resp.data
