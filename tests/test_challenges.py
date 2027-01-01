from datetime import date, timedelta

import pytest


def make_challenge(api, **overrides):
    payload = {
        "name": "No Spend Week",
        "duration_days": 7,
        "start_date": "2027-01-10",
        "target_paise": 300000,
        "baseline_weekly_paise": 140000,
        "categories": ["Shopping", "Eating Out"],
        "rules": "No impulse buys",
        "allow_rest_days": True,
    }
    payload.update(overrides)
    return api.post("/api/v1/challenges", payload)


def checkin(api, cid, day, data=None, **kwargs):
    payload = dict(data or {})
    payload.update(kwargs)
    return api.put(f"/api/v1/challenges/{cid}/checkins/{day}", payload)


@pytest.fixture
def today(freeze):
    return freeze(date(2027, 1, 10))


def test_presets_and_empty_current(api, today):
    presets = api.get("/api/v1/challenges/presets").get_json()
    assert [p["key"] for p in presets["presets"]] == ["3", "7", "14", "30", "custom"]
    assert presets["presets"][0]["default_target_paise"] == 150000
    assert "Shopping" in presets["default_categories"]
    assert "Medicine" in presets["essentials"]

    current = api.get("/api/v1/challenges/current").get_json()
    assert current["challenge"] is None
    assert current["stats"] is None
    assert current["rows"] == []
    assert current["bests"]["completed_count"] == 0
    assert len(current["badges"]) == 6
    assert all(not b["unlocked"] for b in current["badges"])


def test_create_challenge_validation(api, today):
    cases = [
        {"name": "x"},
        {"name": "x" * 61},
        {"duration_days": 0},
        {"duration_days": 366},
        {"duration_days": 3.5},
        {"start_date": "2027-01-09"},
        {"start_date": (date(2027, 1, 10) + timedelta(days=366)).isoformat()},
        {"start_date": "bad-date"},
        {"target_paise": 0},
        {"target_paise": 10_000_000_001},
        {"baseline_weekly_paise": -1},
        {"categories": []},
        {"categories": [f"Cat {i}" for i in range(16)]},
        {"categories": ["x" * 41]},
        {"categories": "Shopping"},
        {"rules": "x" * 1001},
        {"allow_rest_days": "yes"},
    ]
    for override in cases:
        resp = make_challenge(api, **override)
        assert resp.status_code == 400, override
        assert resp.get_json()["error"]["code"] == "VALIDATION_ERROR"


def test_create_challenge_and_stats(api, today):
    resp = make_challenge(api)
    assert resp.status_code == 201
    body = resp.get_json()
    ch = body["challenge"]
    assert ch["status"] == "active"
    assert ch["start_date"] == "2027-01-10"
    assert ch["end_date"] == "2027-01-16"
    assert ch["categories"] == ["Shopping", "Eating Out"]
    assert ch["allow_rest_days"] is True
    stats = body["stats"]
    assert stats["elapsed"] == 1
    assert stats["remaining"] == 6
    assert stats["completion_pct"] == 14
    assert stats["can_checkin"] is True
    assert len(body["rows"]) == 7
    assert body["rows"][0]["date"] == "2027-01-10"

    current = api.get("/api/v1/challenges/current").get_json()
    assert current["challenge"]["id"] == ch["id"]


def test_duplicate_categories_are_collapsed(api, today):
    resp = make_challenge(api, categories=["Shopping", "shopping", "Games"])
    assert resp.status_code == 201
    assert resp.get_json()["challenge"]["categories"] == ["Shopping", "Games"]


def test_one_active_challenge_and_replace(api, today, freeze):
    first = make_challenge(api).get_json()["challenge"]
    resp = make_challenge(api)
    assert resp.status_code == 409
    err = resp.get_json()["error"]
    assert err["code"] == "ACTIVE_CHALLENGE_EXISTS"
    assert err["details"]["active_challenge_id"] == first["id"]

    freeze(date(2027, 1, 11))
    resp = make_challenge(api, replace_active=True, name="Second Challenge", start_date="2027-01-11")
    assert resp.status_code == 201
    old = api.get(f"/api/v1/challenges/{first['id']}").get_json()["challenge"]
    assert old["status"] == "ended"
    assert old["ended_on"] == "2027-01-11"
    active = api.get("/api/v1/challenges/current").get_json()["challenge"]
    assert active["name"] == "Second Challenge"


def test_checkin_validation(api, today):
    cid = make_challenge(api).get_json()["challenge"]["id"]
    assert checkin(api, cid, "2027-01-09", {"status": "success", "saved_paise": 100}).status_code == 400
    assert checkin(api, cid, "2027-01-11", {"status": "success", "saved_paise": 100}).status_code == 400
    assert checkin(api, cid, "bad", {"status": "success", "saved_paise": 100}).status_code == 400
    assert checkin(api, cid, "2027-01-10", {"status": "maybe"}).status_code == 400
    assert checkin(api, cid, "2027-01-10", {"status": "success", "saved_paise": -1}).status_code == 400
    assert checkin(api, cid, "2027-01-10", {"status": "failed", "spent_paise": 10_000_000_001}).status_code == 400
    assert checkin(api, cid, "2027-01-10", {"status": "success", "note": "x" * 501}).status_code == 400
    assert checkin(api, cid, "2027-01-10", {"status": "success", "category": "x" * 41}).status_code == 400
    assert checkin(api, cid, "2027-01-10", {}).status_code == 400


def test_rest_day_disallowed(api, today):
    cid = make_challenge(api, allow_rest_days=False).get_json()["challenge"]["id"]
    resp = checkin(api, cid, "2027-01-10", {"status": "rest"})
    assert resp.status_code == 400
    assert "Rest days" in resp.get_json()["error"]["message"]
    assert checkin(api, cid, "2027-01-10", {"status": "rest", "note": "x", "saved_paise": 500, "spent_paise": 500}).status_code == 400


def test_success_failed_rest_and_update_checkin(api, today):
    cid = make_challenge(api).get_json()["challenge"]["id"]
    resp = checkin(api, cid, "2027-01-10", {
        "status": "success", "saved_paise": 30000, "spent_paise": 999, "category": "Shopping", "note": "Skipped cart",
    })
    assert resp.status_code == 200
    body = resp.get_json()
    assert body["checkin"]["status"] == "success"
    assert body["checkin"]["saved_paise"] == 30000
    assert body["checkin"]["spent_paise"] == 0
    assert body["checkin"]["category"] == "Shopping"
    assert body["just_completed"] is False
    stats = body["stats"]
    assert stats["saved_paise"] == 30000
    assert stats["logged_days"] == 1
    assert stats["success_days"] == 1
    assert stats["current_streak"] == 1
    assert stats["best_streak"] == 1
    assert stats["target_pct"] == 10.0
    assert stats["categories"] == [{"name": "Shopping", "amount_paise": 30000, "pct": 100}]
    assert body["badges"][0]["id"] == "first"
    assert body["badges"][0]["unlocked"] is True

    # Updating the same date replaces the row.
    resp = checkin(api, cid, "2027-01-10", {"status": "failed", "spent_paise": 12000, "saved_paise": 999, "category": "Shopping"})
    body = resp.get_json()
    assert body["checkin"]["status"] == "failed"
    assert body["checkin"]["saved_paise"] == 0
    assert body["checkin"]["spent_paise"] == 12000
    assert body["checkin"]["category"] == ""
    assert body["stats"]["logged_days"] == 1
    assert body["stats"]["failed_days"] == 1
    assert body["stats"]["spent_paise"] == 12000
    assert body["stats"]["saved_paise"] == 0
    assert body["stats"]["current_streak"] == 0

    resp = checkin(api, cid, "2027-01-10", {"status": "rest"})
    assert resp.status_code == 200
    assert resp.get_json()["checkin"]["status"] == "rest"
    assert resp.get_json()["stats"]["rest_days"] == 1


def test_full_challenge_completion_stats_and_bests(api, today, freeze):
    cid = make_challenge(api, duration_days=3, target_paise=50000).get_json()["challenge"]["id"]
    assert checkin(api, cid, "2027-01-10", {"status": "success", "saved_paise": 30000, "category": "Shopping"}).status_code == 200
    # Rest is allowed by default. Freeze each day so the check-in is not in the future.
    freeze(date(2027, 1, 11))
    resp = checkin(api, cid, "2027-01-11", {"status": "rest"})
    assert resp.status_code == 200

    freeze(date(2027, 1, 12))
    resp = checkin(api, cid, "2027-01-12", {"status": "success", "saved_paise": 20000, "category": "Eating Out"})
    assert resp.status_code == 200
    body = resp.get_json()
    assert body["just_completed"] is True
    stats = body["stats"]
    assert stats["status"] == "completed"
    assert stats["elapsed"] == 3
    assert stats["remaining"] == 0
    assert stats["completion_pct"] == 100
    assert stats["success_days"] == 2
    assert stats["rest_days"] == 1
    assert stats["logged_days"] == 3
    assert stats["missed_days"] == 0
    assert stats["saved_paise"] == 50000
    assert stats["current_streak"] == 2
    assert stats["best_streak"] == 2
    assert stats["target_reached"] is True
    assert stats["target_pct"] == 100.0
    assert stats["before_spend_paise"] == 60000
    assert stats["reduction_pct"] == 100
    assert stats["projected_yearly_paise"] == int(50000 / 3 * 365 + 0.5)
    assert stats["can_checkin"] is False
    assert stats["categories"] == [
        {"name": "Shopping", "amount_paise": 30000, "pct": 60},
        {"name": "Eating Out", "amount_paise": 20000, "pct": 40},
    ]
    bests = body["bests"]
    assert bests["completed_count"] == 1
    assert bests["longest_streak"] == 2
    assert bests["best_saved_paise"] == 50000
    assert bests["most_success_days"] == 2
    badges = {b["id"]: b["unlocked"] for b in body["badges"]}
    assert badges["first"] is True
    assert badges["saver"] is True
    assert badges["streak3"] is False

    detail = api.get(f"/api/v1/challenges/{cid}").get_json()["challenge"]
    assert detail["status"] == "completed"
    assert detail["completed_on"] == "2027-01-12"
    assert detail["counted_in_bests"] is True
    assert api.get("/api/v1/challenges/bests").get_json()["bests"]["completed_count"] == 1
    # Reading again does not count the completion twice.
    assert api.get("/api/v1/challenges/current").get_json()["bests"]["completed_count"] == 1

    # No more check-ins after completion.
    assert checkin(api, cid, "2027-01-12", {"status": "success", "saved_paise": 1}).status_code == 409


def test_auto_expire_without_checkins(api, today, freeze):
    cid = make_challenge(api, duration_days=2).get_json()["challenge"]["id"]
    freeze(date(2027, 1, 12))
    body = api.get(f"/api/v1/challenges/{cid}").get_json()
    assert body["challenge"]["status"] == "ended"
    assert body["challenge"]["ended_on"] == "2027-01-11"
    assert body["challenge"]["expired_without_checkins"] is True
    stats = body["stats"]
    assert stats["elapsed"] == 0
    assert stats["remaining"] == 0
    assert stats["completion_pct"] == 0
    assert stats["missed_days"] == 2
    assert body["bests"]["completed_count"] == 0
    assert checkin(api, cid, "2027-01-12", {"status": "success", "saved_paise": 100}).status_code == 409


def test_auto_expire_with_checkins_completes(api, today, freeze):
    cid = make_challenge(api, duration_days=2).get_json()["challenge"]["id"]
    checkin(api, cid, "2027-01-10", {"status": "success", "saved_paise": 10000})
    freeze(date(2027, 1, 12))
    body = api.get(f"/api/v1/challenges/{cid}").get_json()
    assert body["challenge"]["status"] == "completed"
    assert body["challenge"]["completed_on"] == "2027-01-11"
    assert body["challenge"]["expired_without_checkins"] is False
    assert body["stats"]["elapsed"] == 2
    assert body["bests"]["completed_count"] == 1


def test_end_challenge_early(api, today, freeze):
    cid = make_challenge(api).get_json()["challenge"]["id"]
    freeze(date(2027, 1, 11))
    resp = api.post(f"/api/v1/challenges/{cid}/end")
    assert resp.status_code == 200
    body = resp.get_json()
    assert body["challenge"]["status"] == "ended"
    assert body["challenge"]["ended_on"] == "2027-01-11"
    assert body["challenge"]["expired_without_checkins"] is False
    assert body["stats"]["elapsed"] == 2
    assert api.post(f"/api/v1/challenges/{cid}/end").status_code == 409


def test_calendar(api, today):
    cid = make_challenge(api, duration_days=3).get_json()["challenge"]["id"]
    checkin(api, cid, "2027-01-10", {"status": "success", "saved_paise": 5000})
    body = api.get(f"/api/v1/challenges/{cid}/calendar?month=2027-01").get_json()
    assert body["month"] == "2027-01"
    assert len(body["days"]) == 31
    by_date = {d["date"]: d for d in body["days"]}
    assert by_date["2027-01-10"]["status"] == "success"
    assert by_date["2027-01-10"]["clickable"] is True
    assert by_date["2027-01-11"]["status"] == "upcoming"
    assert by_date["2027-01-09"]["status"] == "outside"
    assert by_date["2027-01-12"]["status"] == "upcoming"
    assert body["summary"]["logged_days"] == 1
    assert body["summary"]["success_days"] == 1
    assert api.get(f"/api/v1/challenges/{cid}/calendar?month=bad").status_code == 400


def test_insights(api, today):
    cid = make_challenge(api, duration_days=3, baseline_weekly_paise=70000).get_json()["challenge"]["id"]
    checkin(api, cid, "2027-01-10", {"status": "success", "saved_paise": 10000, "category": "Shopping"})
    body = api.get(f"/api/v1/challenges/{cid}/insights").get_json()
    assert body["total_saved_paise"] == 10000
    assert len(body["cumulative"]) == 3
    assert body["cumulative"][0]["cumulative_paise"] == 10000
    assert body["cumulative"][1]["cumulative_paise"] == 10000
    assert body["categories"] == [{"name": "Shopping", "amount_paise": 10000, "pct": 100}]
    assert body["baseline"]["before_spend_paise"] == 10000
    assert body["baseline"]["during_spend_paise"] == 0
    assert body["baseline"]["reduction_pct"] == 100


def test_history_pagination_and_delete(api, today, freeze):
    first = make_challenge(api).get_json()["challenge"]["id"]
    freeze(date(2027, 1, 11))
    second = make_challenge(api, replace_active=True, start_date="2027-01-11").get_json()["challenge"]["id"]
    freeze(date(2027, 1, 12))
    third = make_challenge(api, replace_active=True, start_date="2027-01-12").get_json()["challenge"]["id"]

    body = api.get("/api/v1/challenges?per_page=2").get_json()
    assert body["pagination"] == {"page": 1, "per_page": 2, "total": 3, "pages": 2}
    assert [item["challenge"]["id"] for item in body["items"]] == [third, second]
    assert "saved_paise" in body["items"][0]["stats"]

    assert api.delete(f"/api/v1/challenges/{first}").status_code == 204
    assert api.get(f"/api/v1/challenges/{first}").status_code == 404
    assert api.delete(f"/api/v1/challenges/{first}").status_code == 404


def test_challenge_user_isolation(api, other_api, today):
    cid = make_challenge(api).get_json()["challenge"]["id"]
    assert other_api.get(f"/api/v1/challenges/{cid}").status_code == 404
    assert other_api.put(f"/api/v1/challenges/{cid}/checkins/2027-01-10", {"status": "success"}).status_code == 404
    assert other_api.post(f"/api/v1/challenges/{cid}/end").status_code == 404
    assert other_api.delete(f"/api/v1/challenges/{cid}").status_code == 404
    assert other_api.get("/api/v1/challenges/current").get_json()["challenge"] is None
    assert other_api.get("/api/v1/challenges").get_json()["items"] == []
