import pytest

from database import db as database
from spendly import clock, create_app


class Api:
    """Small test client wrapper that sends the CSRF token automatically."""

    def __init__(self, client):
        self.client = client
        self.token = None

    def csrf(self):
        self.token = self.client.get("/api/v1/auth/csrf").get_json()["csrf_token"]
        return self.token

    def open(self, method, path, json=None, headers=None, **kw):
        headers = dict(headers or {})
        if method.upper() in ("POST", "PUT", "PATCH", "DELETE") and self.token:
            headers.setdefault("X-CSRF-Token", self.token)
        resp = self.client.open(path, method=method, json=json, headers=headers, **kw)
        data = resp.get_json(silent=True) if resp.is_json else None
        if isinstance(data, dict) and data.get("csrf_token"):
            self.token = data["csrf_token"]
        return resp

    def get(self, path, **kw):
        return self.open("GET", path, **kw)

    def post(self, path, json=None, **kw):
        return self.open("POST", path, json=json, **kw)

    def put(self, path, json=None, **kw):
        return self.open("PUT", path, json=json, **kw)

    def patch(self, path, json=None, **kw):
        return self.open("PATCH", path, json=json, **kw)

    def delete(self, path, json=None, **kw):
        return self.open("DELETE", path, json=json, **kw)


def register(api, name="Test User", email="test@example.com", password="password123"):
    api.csrf()
    return api.post("/api/v1/auth/register", {"name": name, "email": email, "password": password})


@pytest.fixture
def app(tmp_path):
    application = create_app({
        "TESTING": True,
        "DATABASE": str(tmp_path / "test.db"),
        "SECRET_KEY": "test-secret",
        "APP_TIMEZONE": "Asia/Kolkata",
        "RATE_LIMIT_MAX": 100000,
    })
    with application.app_context():
        database.init_db()
    yield application


@pytest.fixture
def client(app):
    return app.test_client()


@pytest.fixture
def api(client):
    helper = Api(client)
    resp = register(helper)
    assert resp.status_code == 201, resp.get_json()
    return helper


@pytest.fixture
def other_api(app):
    helper = Api(app.test_client())
    resp = register(helper, name="Other User", email="other@example.com")
    assert resp.status_code == 201, resp.get_json()
    return helper


@pytest.fixture
def freeze(monkeypatch):
    def _freeze(day):
        monkeypatch.setattr(clock, "today", lambda: day)
        monkeypatch.setattr(clock, "today_iso", lambda: day.isoformat())
        return day

    return _freeze
