from datetime import date

from conftest import Api, register


def make_expense(api, **overrides):
    payload = {
        "title": "Lunch",
        "amount_paise": 15000,
        "category": "Food",
        "expense_date": "2027-01-01",
        "description": "",
        "is_essential": False,
    }
    payload.update(overrides)
    return api.post("/api/v1/expenses", payload)


def test_expense_crud(api):
    resp = make_expense(api)
    assert resp.status_code == 201
    expense = resp.get_json()["expense"]
    assert expense["amount_paise"] == 15000
    assert expense["is_essential"] is False
    expense_id = expense["id"]

    assert api.get(f"/api/v1/expenses/{expense_id}").get_json()["expense"]["title"] == "Lunch"

    resp = api.patch(f"/api/v1/expenses/{expense_id}", {"title": "Dinner", "amount_paise": 20000, "is_essential": True})
    assert resp.status_code == 200
    updated = resp.get_json()["expense"]
    assert updated["title"] == "Dinner"
    assert updated["amount_paise"] == 20000
    assert updated["is_essential"] is True

    assert api.delete(f"/api/v1/expenses/{expense_id}").status_code == 204
    assert api.get(f"/api/v1/expenses/{expense_id}").status_code == 404
    assert api.get("/api/v1/expenses").get_json()["items"] == []


def test_expense_validation(api, freeze):
    freeze(date(2027, 1, 15))
    cases = [
        {"title": ""},
        {"title": "x" * 101},
        {"amount_paise": 0},
        {"amount_paise": -5},
        {"amount_paise": "100"},
        {"amount_paise": 10_000_000_001},
        {"category": ""},
        {"category": "x" * 41},
        {"expense_date": "2027-02-30"},
        {"expense_date": "2027-01-16"},
        {"description": "x" * 501},
        {"is_essential": "yes"},
    ]
    for override in cases:
        resp = make_expense(api, **override)
        assert resp.status_code == 400, override
        assert resp.get_json()["error"]["code"] == "VALIDATION_ERROR"


def test_expense_list_filters_sort_and_pagination(api, freeze):
    freeze(date(2027, 1, 20))
    make_expense(api, title="Tea", amount_paise=3000, category="Food", expense_date="2027-01-05")
    make_expense(api, title="Bus", amount_paise=2000, category="Travel", expense_date="2027-01-06", is_essential=True)
    make_expense(api, title="Coffee", amount_paise=7000, category="Food", expense_date="2027-01-07", description="with friends")

    all_items = api.get("/api/v1/expenses?per_page=2").get_json()
    assert len(all_items["items"]) == 2
    assert all_items["pagination"] == {"page": 1, "per_page": 2, "total": 3, "pages": 2}
    page2 = api.get("/api/v1/expenses?per_page=2&page=2").get_json()
    assert len(page2["items"]) == 1

    food = api.get("/api/v1/expenses?category=food").get_json()["items"]
    assert {e["title"] for e in food} == {"Tea", "Coffee"}
    essential = api.get("/api/v1/expenses?is_essential=true").get_json()["items"]
    assert [e["title"] for e in essential] == ["Bus"]
    search = api.get("/api/v1/expenses?q=friends").get_json()["items"]
    assert [e["title"] for e in search] == ["Coffee"]
    date_filter = api.get("/api/v1/expenses?start_date=2027-01-06&end_date=2027-01-06").get_json()["items"]
    assert [e["title"] for e in date_filter] == ["Bus"]
    asc = api.get("/api/v1/expenses?sort=amount_asc").get_json()["items"]
    assert [e["amount_paise"] for e in asc] == [2000, 3000, 7000]
    desc = api.get("/api/v1/expenses?sort=amount_desc").get_json()["items"]
    assert [e["amount_paise"] for e in desc] == [7000, 3000, 2000]

    assert api.get("/api/v1/expenses?page=0").status_code == 400
    assert api.get("/api/v1/expenses?per_page=101").status_code == 400
    assert api.get("/api/v1/expenses?sort=bad").status_code == 400


def test_categories_merge_custom(api):
    make_expense(api, category="Pets")
    cats = api.get("/api/v1/expenses/categories").get_json()["categories"]
    assert "Food" in cats
    assert "Pets" in cats
    assert len(cats) == len(set(c.lower() for c in cats))


def test_dashboard_summary(api, freeze):
    freeze(date(2027, 1, 20))
    api.patch("/api/v1/account", {"monthly_budget_paise": 50000})
    make_expense(api, title="A", amount_paise=10000, category="Food", expense_date="2027-01-05")
    make_expense(api, title="B", amount_paise=5000, category="Food", expense_date="2027-01-06")
    make_expense(api, title="C", amount_paise=5000, category="Travel", expense_date="2027-01-07")
    make_expense(api, title="D", amount_paise=10000, category="Bills", expense_date="2026-12-10")

    summary = api.get("/api/v1/dashboard/summary").get_json()
    assert summary["month"] == "2027-01"
    assert summary["total_spent_paise"] == 20000
    assert summary["prev_month_spent_paise"] == 10000
    assert summary["month_over_month_pct"] == 100.0
    assert summary["monthly_budget_paise"] == 50000
    assert summary["budget_left_paise"] == 30000
    assert summary["budget_remaining_pct"] == 60.0
    assert summary["transaction_count"] == 3
    assert summary["category_breakdown"] == [
        {"category": "Food", "amount_paise": 15000, "count": 2, "pct": 75.0},
        {"category": "Travel", "amount_paise": 5000, "count": 1, "pct": 25.0},
    ]
    december = api.get("/api/v1/dashboard/summary?month=2026-12").get_json()
    assert december["total_spent_paise"] == 10000
    assert api.get("/api/v1/dashboard/summary?month=2027-13").status_code == 400


def test_csv_export(api):
    make_expense(api, title="Tea", amount_paise=3000, category="Food")
    make_expense(api, title="Bus", amount_paise=2000, category="Travel")
    resp = api.get("/api/v1/expenses/export?category=Food")
    assert resp.status_code == 200
    assert resp.mimetype == "text/csv"
    assert "attachment" in resp.headers["Content-Disposition"]
    text = resp.get_data(as_text=True)
    assert "Tea" in text
    assert "Bus" not in text
    assert "amount_paise" in text.splitlines()[0]


def test_expense_user_isolation(api, other_api):
    expense_id = make_expense(api, title="Mine").get_json()["expense"]["id"]
    assert other_api.get(f"/api/v1/expenses/{expense_id}").status_code == 404
    assert other_api.patch(f"/api/v1/expenses/{expense_id}", {"title": "Stolen"}).status_code == 404
    assert other_api.delete(f"/api/v1/expenses/{expense_id}").status_code == 404
    assert other_api.get("/api/v1/expenses").get_json()["items"] == []
    assert api.get(f"/api/v1/expenses/{expense_id}").status_code == 200


def test_html_expense_routes(client, app, freeze):
    freeze(date(2027, 1, 20))
    assert client.get("/expenses/add").status_code == 302

    helper = Api(client)
    register(helper)
    page = client.get("/expenses/add")
    assert page.status_code == 200
    token = client.get("/api/v1/auth/csrf").get_json()["csrf_token"]

    resp = client.post("/expenses/add", data={
        "csrf_token": token, "title": "Form Lunch", "amount": "150.50", "category": "Food",
        "expense_date": "2027-01-10", "description": "form", "is_essential": "1",
    })
    assert resp.status_code == 302
    items = helper.get("/api/v1/expenses").get_json()["items"]
    assert items[0]["title"] == "Form Lunch"
    assert items[0]["amount_paise"] == 15050
    assert items[0]["is_essential"] is True

    expense_id = items[0]["id"]
    edit_page = client.get(f"/expenses/{expense_id}/edit")
    assert edit_page.status_code == 200
    assert b"Form Lunch" in edit_page.data
    resp = client.post(f"/expenses/{expense_id}/edit", data={
        "csrf_token": token, "title": "Form Dinner", "amount": "200", "category": "Food",
        "expense_date": "2027-01-10", "description": "",
    })
    assert resp.status_code == 302
    assert helper.get(f"/api/v1/expenses/{expense_id}").get_json()["expense"]["title"] == "Form Dinner"

    bad = client.post("/expenses/add", data={
        "csrf_token": token, "title": "Bad", "amount": "abc", "category": "Food", "expense_date": "2027-01-10",
    })
    assert bad.status_code == 400
    assert b"Enter an amount" in bad.data

    assert client.get(f"/expenses/{expense_id}/delete").status_code == 405
    resp = client.post(f"/expenses/{expense_id}/delete", data={"csrf_token": token})
    assert resp.status_code == 302
    assert helper.get(f"/api/v1/expenses/{expense_id}").status_code == 404


def test_html_delete_requires_csrf(client):
    helper = Api(client)
    register(helper)
    expense_id = make_expense(helper).get_json()["expense"]["id"]
    assert client.post(f"/expenses/{expense_id}/delete").status_code == 403
    assert helper.get(f"/api/v1/expenses/{expense_id}").status_code == 200
