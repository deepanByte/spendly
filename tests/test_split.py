from datetime import date

import pytest


@pytest.fixture
def today(freeze):
    return freeze(date(2027, 1, 15))


def create_group(api, name="Trip", members=("You", "Rahul", "Aman")):
    return api.post("/api/v1/split/groups", {"name": name, "members": list(members)})


def add_expense(api, gid, payer_id, amount, title="Shared", day="2027-01-10", note=""):
    return api.post(f"/api/v1/split/groups/{gid}/expenses", {
        "title": title, "amount_paise": amount, "payer_id": payer_id, "expense_date": day, "note": note,
    })


def test_create_group_validation(api):
    assert api.post("/api/v1/split/groups", {"name": "", "members": ["A", "B"]}).status_code == 400
    assert api.post("/api/v1/split/groups", {"name": "x" * 51, "members": ["A", "B"]}).status_code == 400
    assert api.post("/api/v1/split/groups", {"name": "Trip", "members": ["A"]}).status_code == 400
    assert api.post("/api/v1/split/groups", {"name": "Trip", "members": "A,B"}).status_code == 400
    assert api.post("/api/v1/split/groups", {"name": "Trip", "members": ["A", "a"]}).status_code == 400
    assert api.post("/api/v1/split/groups", {"name": "Trip", "members": ["A", "B", "x" * 41]}).status_code == 400
    too_many = [f"Member {i}" for i in range(31)]
    assert api.post("/api/v1/split/groups", {"name": "Trip", "members": too_many}).status_code == 400


def test_equal_split_math_and_greedy_pending(api, today):
    resp = create_group(api, members=("A", "B", "C"))
    assert resp.status_code == 201
    group = resp.get_json()
    gid = group["group"]["id"]
    assert [m["name"] for m in group["members"]] == ["A", "B", "C"]
    assert group["member_count"] == 3

    members = {m["name"]: m["id"] for m in group["members"]}
    resp = add_expense(api, gid, members["A"], 10000)
    assert resp.status_code == 201
    summary = resp.get_json()["summary"]
    assert summary["total_paise"] == 10000
    assert summary["share_display_paise"] == 3333
    by_name = {m["name"]: m for m in summary["members"]}
    # 10000 paise / 3: remainder goes to the first members by sort order.
    assert [by_name[n]["share_paise"] for n in ("A", "B", "C")] == [3334, 3333, 3333]
    assert by_name["A"]["paid_paise"] == 10000
    assert [by_name[n]["net_paise"] for n in ("A", "B", "C")] == [6666, -3333, -3333]
    assert sum(m["net_paise"] for m in summary["members"]) == 0
    assert summary["pending_settlements"] == [
        {"from_member_id": members["B"], "to_member_id": members["A"], "amount_paise": 3333},
        {"from_member_id": members["C"], "to_member_id": members["A"], "amount_paise": 3333},
    ]
    assert summary["pending_total_paise"] == 6666
    assert len(summary["pending_settlements"]) <= 2


def test_greedy_settlement_conserves_money(api, today):
    gid = create_group(api, members=("A", "B", "C", "D")).get_json()["group"]["id"]
    view = api.get(f"/api/v1/split/groups/{gid}").get_json()
    m = {x["name"]: x["id"] for x in view["members"]}
    add_expense(api, gid, m["A"], 10000)
    add_expense(api, gid, m["B"], 6000)
    add_expense(api, gid, m["C"], 2000)
    view = api.get(f"/api/v1/split/groups/{gid}").get_json()
    assert sum(x["net_paise"] for x in view["members"]) == 0
    assert sum(p["amount_paise"] for p in view["pending_settlements"]) == view["pending_total_paise"]
    assert len(view["pending_settlements"]) <= 3
    for p in view["pending_settlements"]:
        assert p["amount_paise"] > 0
        assert p["from_member_id"] != p["to_member_id"]


def test_members_add_and_remove(api, today):
    gid = create_group(api, members=("You", "Rahul")).get_json()["group"]["id"]
    view = api.get(f"/api/v1/split/groups/{gid}").get_json()
    members = {m["name"]: m["id"] for m in view["members"]}

    resp = api.post(f"/api/v1/split/groups/{gid}/members", {"name": "Neha"})
    assert resp.status_code == 201
    assert resp.get_json()["member_count"] == 3
    assert api.post(f"/api/v1/split/groups/{gid}/members", {"name": "neha"}).status_code == 409

    # Rahul pays; removing Rahul removes his expense.
    add_expense(api, gid, members["Rahul"], 9000)
    assert api.get(f"/api/v1/split/groups/{gid}").get_json()["expense_count"] == 1
    resp = api.delete(f"/api/v1/split/groups/{gid}/members/{members['Rahul']}")
    assert resp.status_code == 200
    summary = resp.get_json()
    assert summary["member_count"] == 2
    assert summary["expense_count"] == 0
    assert summary["total_paise"] == 0

    # The last member cannot be removed.
    two = create_group(api, name="Pair", members=("One", "Two")).get_json()
    pair_id = two["group"]["id"]
    one_id, two_id = two["members"][0]["id"], two["members"][1]["id"]
    assert api.delete(f"/api/v1/split/groups/{pair_id}/members/{one_id}").status_code == 200
    assert api.delete(f"/api/v1/split/groups/{pair_id}/members/{two_id}").status_code == 400
    assert api.delete(f"/api/v1/split/groups/{gid}/members/99999").status_code == 404


def test_group_with_more_than_30_members(api, today):
    gid = create_group(api).get_json()["group"]["id"]
    for i in range(27):
        assert api.post(f"/api/v1/split/groups/{gid}/members", {"name": f"Extra {i}"}).status_code == 201
    assert api.get(f"/api/v1/split/groups/{gid}").get_json()["member_count"] == 30
    assert api.post(f"/api/v1/split/groups/{gid}/members", {"name": "Too Many"}).status_code == 400


def test_expense_crud_validation_and_filters(api, today):
    gid = create_group(api, members=("A", "B")).get_json()["group"]["id"]
    view = api.get(f"/api/v1/split/groups/{gid}").get_json()
    m = {x["name"]: x["id"] for x in view["members"]}

    assert add_expense(api, gid, m["A"], 0).status_code == 400
    assert add_expense(api, gid, m["A"], 10_000_000_001).status_code == 400
    assert add_expense(api, gid, m["A"], 1000, title="").status_code == 400
    assert add_expense(api, gid, m["A"], 1000, title="x" * 81).status_code == 400
    assert add_expense(api, gid, m["A"], 1000, day="2027-01-16").status_code == 400
    assert add_expense(api, gid, m["A"], 1000, day="bad").status_code == 400
    assert add_expense(api, gid, m["A"], 1000, note="x" * 201).status_code == 400
    assert add_expense(api, gid, 99999, 1000).status_code == 404

    first = add_expense(api, gid, m["A"], 5000, title="Cab", day="2027-01-10").get_json()["expense"]
    add_expense(api, gid, m["B"], 3000, title="Snacks", day="2027-01-12")

    assert api.get(f"/api/v1/split/groups/{gid}/expenses").get_json()["items"].__len__() == 2
    by_payer = api.get(f"/api/v1/split/groups/{gid}/expenses?payer_id={m['A']}").get_json()["items"]
    assert [e["title"] for e in by_payer] == ["Cab"]
    by_date = api.get(f"/api/v1/split/groups/{gid}/expenses?date=2027-01-12").get_json()["items"]
    assert [e["title"] for e in by_date] == ["Snacks"]
    by_range = api.get(f"/api/v1/split/groups/{gid}/expenses?start_date=2027-01-11&end_date=2027-01-15").get_json()["items"]
    assert [e["title"] for e in by_range] == ["Snacks"]

    resp = api.patch(f"/api/v1/split/groups/{gid}/expenses/{first['id']}", {
        "title": "Cab fare", "amount_paise": 6000, "payer_id": m["B"], "expense_date": "2027-01-11", "note": "Late night",
    })
    assert resp.status_code == 200
    updated = resp.get_json()["expense"]
    assert updated["title"] == "Cab fare"
    assert updated["amount_paise"] == 6000
    assert updated["payer_id"] == m["B"]
    assert resp.get_json()["summary"]["total_paise"] == 9000

    resp = api.delete(f"/api/v1/split/groups/{gid}/expenses/{first['id']}")
    assert resp.status_code == 200
    assert resp.get_json()["summary"]["total_paise"] == 3000
    assert api.delete(f"/api/v1/split/groups/{gid}/expenses/{first['id']}").status_code == 404
    assert api.patch(f"/api/v1/split/groups/{gid}/expenses/{first['id']}", {"title": "x"}).status_code == 404


def test_settlement_record_stale_and_undo(api, today):
    view = create_group(api, members=("A", "B")).get_json()
    gid = view["group"]["id"]
    m = {x["name"]: x["id"] for x in view["members"]}
    add_expense(api, gid, m["A"], 10000)
    view = api.get(f"/api/v1/split/groups/{gid}").get_json()
    assert view["pending_settlements"] == [{"from_member_id": m["B"], "to_member_id": m["A"], "amount_paise": 5000}]

    # Wrong direction is not a pending settlement.
    resp = api.post(f"/api/v1/split/groups/{gid}/settlements", {"from_member_id": m["A"], "to_member_id": m["B"]})
    assert resp.status_code == 409
    assert resp.get_json()["error"]["code"] == "SETTLEMENT_CHANGED"
    # Client cannot choose the amount; the server uses the pending amount.
    resp = api.post(f"/api/v1/split/groups/{gid}/settlements", {
        "from_member_id": m["B"], "to_member_id": m["A"], "amount_paise": 1,
    })
    assert resp.status_code == 201
    body = resp.get_json()
    assert body["payment"]["amount_paise"] == 5000
    assert body["payment"]["from_member_id"] == m["B"]
    assert body["payment"]["to_member_id"] == m["A"]
    summary = body["summary"]
    assert summary["pending_settlements"] == []
    assert summary["pending_total_paise"] == 0
    assert len(summary["completed_payments"]) == 1
    assert all(x["net_paise"] == 0 for x in summary["members"])

    # The same transfer is no longer pending.
    assert api.post(f"/api/v1/split/groups/{gid}/settlements", {
        "from_member_id": m["B"], "to_member_id": m["A"],
    }).status_code == 409
    assert api.post(f"/api/v1/split/groups/{gid}/settlements", {
        "from_member_id": m["A"], "to_member_id": m["A"],
    }).status_code == 400

    payment_id = body["payment"]["id"]
    resp = api.delete(f"/api/v1/split/groups/{gid}/settlements/{payment_id}")
    assert resp.status_code == 200
    summary = resp.get_json()["summary"]
    assert summary["completed_payments"] == []
    assert summary["pending_settlements"] == [{"from_member_id": m["B"], "to_member_id": m["A"], "amount_paise": 5000}]
    assert api.delete(f"/api/v1/split/groups/{gid}/settlements/{payment_id}").status_code == 404


def test_cross_group_ids_are_rejected(api, today):
    g1 = create_group(api, name="One", members=("A", "B")).get_json()
    g2 = create_group(api, name="Two", members=("C", "D")).get_json()
    gid1, gid2 = g1["group"]["id"], g2["group"]["id"]
    m2 = {x["name"]: x["id"] for x in g2["members"]}

    # Member of group two cannot pay for an expense in group one.
    assert add_expense(api, gid1, m2["C"], 1000).status_code == 404
    # A group-one expense cannot be reached through group two.
    g1_m = {x["name"]: x["id"] for x in g1["members"]}
    expense = add_expense(api, gid1, g1_m["A"], 1000).get_json()["expense"]
    assert api.patch(f"/api/v1/split/groups/{gid2}/expenses/{expense['id']}", {"title": "x"}).status_code == 404
    assert api.delete(f"/api/v1/split/groups/{gid2}/expenses/{expense['id']}").status_code == 404
    # Settlement with a member from another group is rejected.
    assert api.post(f"/api/v1/split/groups/{gid1}/settlements", {
        "from_member_id": m2["C"], "to_member_id": g1_m["A"],
    }).status_code == 404
    # Removing a member through the wrong group is rejected.
    assert api.delete(f"/api/v1/split/groups/{gid2}/members/{g1_m['A']}").status_code == 404


def test_group_list_rename_delete(api, today):
    gid = create_group(api, name="Trip", members=("A", "B")).get_json()["group"]["id"]
    m = {x["name"]: x["id"] for x in api.get(f"/api/v1/split/groups/{gid}").get_json()["members"]}
    add_expense(api, gid, m["A"], 10000)

    groups = api.get("/api/v1/split/groups").get_json()["groups"]
    assert len(groups) == 1
    assert groups[0]["name"] == "Trip"
    assert groups[0]["member_count"] == 2
    assert groups[0]["expense_count"] == 1
    assert groups[0]["total_paise"] == 10000
    assert groups[0]["pending_count"] == 1

    resp = api.patch(f"/api/v1/split/groups/{gid}", {"name": "Weekend Trip"})
    assert resp.status_code == 200
    assert resp.get_json()["group"]["name"] == "Weekend Trip"
    assert api.patch(f"/api/v1/split/groups/{gid}", {"name": ""}).status_code == 400

    assert api.delete(f"/api/v1/split/groups/{gid}").status_code == 204
    assert api.get(f"/api/v1/split/groups/{gid}").status_code == 404
    assert api.get("/api/v1/split/groups").get_json()["groups"] == []


def test_split_user_isolation(api, other_api, today):
    view = create_group(api).get_json()
    gid = view["group"]["id"]
    assert other_api.get(f"/api/v1/split/groups/{gid}").status_code == 404
    assert other_api.patch(f"/api/v1/split/groups/{gid}", {"name": "Stolen"}).status_code == 404
    assert other_api.delete(f"/api/v1/split/groups/{gid}").status_code == 404
    assert other_api.post(f"/api/v1/split/groups/{gid}/members", {"name": "X"}).status_code == 404
    assert other_api.get("/api/v1/split/groups").get_json()["groups"] == []
