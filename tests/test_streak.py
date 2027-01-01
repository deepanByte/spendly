from datetime import date

import pytest


@pytest.fixture
def today(freeze):
    return freeze(date(2027, 1, 10))


def put_checkin(api, day, **data):
    return api.put(f"/api/v1/streak/checkins/{day}", data)


def test_summary_defaults(api, today):
    body = api.get("/api/v1/streak/summary").get_json()
    assert body["daily_limit_paise"] == 50000
    assert body["streak"] == 0
    assert body["longest_streak"] == 0
    assert body["best_streak"] == 0
    assert body["total_success"] == 0
    assert body["total_failed"] == 0
    assert body["total_spent_paise"] == 0
    assert body["today"] == "2027-01-10"
    assert len(body["weekly"]["days"]) == 7
    assert body["weekly"]["days"][-1]["is_today"] is True
    assert [m["days"] for m in body["milestones"]] == [3, 7, 14, 30, 60, 100]
    assert len(body["achievements"]) == 6
    assert all(not a["unlocked"] for a in body["achievements"])


def test_budget_validation_and_update(api, today):
    assert api.put("/api/v1/streak/budget", {"daily_limit_paise": 0}).status_code == 400
    assert api.put("/api/v1/streak/budget", {"daily_limit_paise": -1}).status_code == 400
    assert api.put("/api/v1/streak/budget", {"daily_limit_paise": 1_000_000_001}).status_code == 400
    assert api.put("/api/v1/streak/budget", {"daily_limit_paise": "500"}).status_code == 400
    resp = api.put("/api/v1/streak/budget", {"daily_limit_paise": 75000})
    assert resp.status_code == 200
    assert resp.get_json()["daily_limit_paise"] == 75000
    assert api.get("/api/v1/streak/summary").get_json()["daily_limit_paise"] == 75000


def test_checkin_upsert_and_outcome_rules(api, today):
    resp = put_checkin(api, "2027-01-10", spent_paise=30000, essential_paise=5000, note="Lunch")
    assert resp.status_code == 200
    body = resp.get_json()
    assert body["checkin"]["status"] == "success"
    assert body["checkin"]["limit_paise_snapshot"] == 50000
    assert body["checkin"]["spent_paise"] == 30000
    assert body["checkin"]["essential_paise"] == 5000
    assert body["summary"]["streak"] == 1
    assert body["summary"]["remaining_paise"] == 20000
    assert body["summary"]["pct_used"] == 60.0
    assert body["newly_unlocked"] == []
    assert body["milestone_reached"] is None

    # Update the same date.
    body = put_checkin(api, "2027-01-10", spent_paise=40000, outcome="success").get_json()
    assert body["checkin"]["spent_paise"] == 40000
    assert body["summary"]["total_success"] == 1
    assert body["summary"]["total_spent_paise"] == 40000

    # Outcome must match the limit rule.
    assert put_checkin(api, "2027-01-10", spent_paise=60000, outcome="success").status_code == 422
    assert put_checkin(api, "2027-01-10", spent_paise=10000, outcome="failed").status_code == 422
    assert put_checkin(api, "2027-01-10", spent_paise=10000, outcome="maybe").status_code == 400
    assert put_checkin(api, "2027-01-10", spent_paise=60000, outcome="failed").status_code == 200

    # Server derives the outcome when the client omits it.
    body = put_checkin(api, "2027-01-10", spent_paise=50000).get_json()
    assert body["checkin"]["status"] == "success"

    # Bad input.
    assert put_checkin(api, "2027-01-11", spent_paise=100).status_code == 400
    assert put_checkin(api, "bad-date", spent_paise=100).status_code == 400
    assert put_checkin(api, "2027-01-10", spent_paise=-1).status_code == 400
    assert put_checkin(api, "2027-01-10", spent_paise=10_000_000_001).status_code == 400
    assert put_checkin(api, "2027-01-10", essential_paise=-1).status_code == 400
    assert put_checkin(api, "2027-01-10", spent_paise=100, note="x" * 501).status_code == 400
    assert put_checkin(api, "2027-01-10").status_code == 400


def test_budget_update_reevaluates_today_and_keeps_past_snapshots(api, today):
    put_checkin(api, "2027-01-09", spent_paise=30000)
    body = put_checkin(api, "2027-01-10", spent_paise=30000).get_json()
    assert body["checkin"]["status"] == "success"
    assert body["summary"]["streak"] == 2

    # Lower the budget below today's spending.
    body = api.put("/api/v1/streak/budget", {"daily_limit_paise": 20000}).get_json()
    today_row = body["today_checkin"]
    assert today_row["limit_paise_snapshot"] == 20000
    assert today_row["status"] == "failed"
    assert body["streak"] == 0
    # Past day keeps its recorded limit and status.
    past = api.get("/api/v1/streak/checkins/2027-01-09").get_json()["checkin"]
    assert past["limit_paise_snapshot"] == 50000
    assert past["status"] == "success"

    # Editing a past day uses that day's snapshot, not the current budget.
    body = put_checkin(api, "2027-01-09", spent_paise=30000).get_json()
    assert body["checkin"]["status"] == "success"
    assert body["checkin"]["limit_paise_snapshot"] == 50000

    # Raise the budget again; today is re-evaluated to success.
    body = api.put("/api/v1/streak/budget", {"daily_limit_paise": 40000}).get_json()
    assert body["today_checkin"]["limit_paise_snapshot"] == 40000
    assert body["today_checkin"]["status"] == "success"
    assert body["streak"] == 2


def test_milestones_and_badge_unlocks(api, today):
    resp = put_checkin(api, "2027-01-08", spent_paise=10000)
    assert resp.get_json()["newly_unlocked"] == []
    put_checkin(api, "2027-01-09", spent_paise=10000)
    body = put_checkin(api, "2027-01-10", spent_paise=10000).get_json()
    assert body["summary"]["streak"] == 3
    assert body["summary"]["longest_streak"] == 3
    assert body["summary"]["best_streak"] == 3
    assert body["milestone_reached"] == 3
    assert body["summary"]["milestone_dates"]["2027-01-10"] == 3
    assert [a["id"] for a in body["newly_unlocked"]] == ["a3"]
    assert any(m["days"] == 3 and m["reached"] for m in body["summary"]["milestones"])

    # The badge is not reported again on the next save.
    body = put_checkin(api, "2027-01-10", spent_paise=20000).get_json()
    assert body["newly_unlocked"] == []
    a3 = next(a for a in body["summary"]["achievements"] if a["id"] == "a3")
    assert a3["unlocked"] is True and a3["seen"] is True


def test_weekly_metrics(api, today):
    put_checkin(api, "2027-01-04", spent_paise=10000)
    put_checkin(api, "2027-01-05", spent_paise=60000)
    put_checkin(api, "2027-01-10", spent_paise=20000)
    weekly = api.get("/api/v1/streak/summary").get_json()["weekly"]
    assert [d["date"] for d in weekly["days"]] == [
        "2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08", "2027-01-09", "2027-01-10",
    ]
    assert weekly["success_days"] == 2
    assert weekly["failed_days"] == 1
    assert weekly["confirmed_days"] == 3
    assert weekly["max_spent_paise"] == 60000
    assert weekly["avg_spent_paise"] == 30000.0
    assert weekly["adherence_pct"] == 67


def test_calendar_get_and_delete_checkin(api, today):
    put_checkin(api, "2027-01-09", spent_paise=10000)
    resp = put_checkin(api, "2027-01-10", spent_paise=10000)
    assert resp.get_json()["summary"]["streak"] == 2

    cal = api.get("/api/v1/streak/calendar?month=2027-01").get_json()
    assert cal["month"] == "2027-01"
    assert len(cal["days"]) == 31
    by_date = {d["date"]: d for d in cal["days"]}
    assert by_date["2027-01-10"]["status"] == "success"
    assert by_date["2027-01-10"]["is_today"] is True
    assert by_date["2027-01-11"]["is_future"] is True
    assert cal["summary"] == {"success_days": 2, "failed_days": 0, "confirmed_days": 2, "milestone_days": 0}
    assert api.get("/api/v1/streak/calendar").get_json()["month"] == "2027-01"
    assert api.get("/api/v1/streak/calendar?month=2027-13").status_code == 400

    assert api.get("/api/v1/streak/checkins/2027-01-10").status_code == 200
    assert api.get("/api/v1/streak/checkins/2027-01-08").status_code == 404

    body = api.delete("/api/v1/streak/checkins/2027-01-10").get_json()
    assert body["deleted"] is True
    assert body["summary"]["streak"] == 1
    assert api.delete("/api/v1/streak/checkins/2027-01-10").status_code == 404
    assert api.get("/api/v1/streak/checkins/2027-01-10").status_code == 404


def test_streak_user_isolation(api, other_api, today):
    put_checkin(api, "2027-01-10", spent_paise=10000)
    assert other_api.get("/api/v1/streak/summary").get_json()["total_success"] == 0
    assert other_api.get("/api/v1/streak/checkins/2027-01-10").status_code == 404
    assert other_api.delete("/api/v1/streak/checkins/2027-01-10").status_code == 404
    other_api.put("/api/v1/streak/budget", {"daily_limit_paise": 100000})
    assert api.get("/api/v1/streak/summary").get_json()["daily_limit_paise"] == 50000
