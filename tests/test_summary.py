import json

import pytest
from fastapi.testclient import TestClient

INCOME = ["Carly Sky", "Carly Teaching", "Ben Elm", "Other Income"]
SPENDING = [
    "Phones",
    "Electricity",
    "Water",
    "Car/Gas",
    "Hockey",
    "Synchro",
    "Violin",
    "Life Insurance",
    "Charity",
    "Subscriptions",
    "Gym",
    "Entertainment",
    "Groceries",
    "Braces",
    "Medication",
    "Pets",
    "Beauty appt.",
]
SAVINGS = ["Ben Savings", "Carly Retirement"]


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("APP_PASSWORD", "household-test")
    monkeypatch.setenv("SESSION_SECRET", "test-secret-value-123")
    monkeypatch.setenv("BUDGET_DB", str(tmp_path / "budget.db"))
    monkeypatch.setenv("COOKIE_SECURE", "0")
    from app.main import create_app

    with TestClient(create_app()) as test_client:
        yield test_client


def login(client: TestClient) -> None:
    response = client.post("/api/login", json={"password": "household-test"})
    assert response.status_code == 200
    cookie = response.headers["set-cookie"].lower()
    assert "httponly" in cookie
    assert "samesite=lax" in cookie


def grouped(client: TestClient, name: str, total: str, count: int, kind: str = "spending") -> dict:
    return {
        "category": name,
        "category_id": category_id(client, name, kind),
        "total": total,
        "count": count,
    }


def category_id(client: TestClient, name: str, kind: str = "spending") -> int:
    rows = client.get("/api/categories").json()
    for row in rows:
        if row["name"] == name and row["kind"] == kind:
            return row["id"]
    raise AssertionError(name)


def test_refuses_to_start_without_password(tmp_path, monkeypatch):
    monkeypatch.delenv("APP_PASSWORD", raising=False)
    monkeypatch.delenv("SESSION_SECRET", raising=False)
    monkeypatch.setenv("BUDGET_DB", str(tmp_path / "budget.db"))
    from app.main import create_app

    with pytest.raises(RuntimeError, match="APP_PASSWORD"):
        with TestClient(create_app()):
            pass


def test_refuses_sample_password(tmp_path, monkeypatch):
    monkeypatch.setenv("APP_PASSWORD", "replace-with-a-shared-password")
    monkeypatch.setenv("SESSION_SECRET", "test-secret-value-123")
    monkeypatch.setenv("BUDGET_DB", str(tmp_path / "budget.db"))
    from app.main import create_app

    with pytest.raises(RuntimeError, match="sample"):
        with TestClient(create_app()):
            pass


def test_requires_login(client):
    assert client.get("/api/summary", params={"month": "2026-11"}).status_code == 401
    assert client.get("/api/export", params={"month": "2026-11", "format": "md"}).status_code == 401
    assert client.post("/api/login", json={"password": "nope"}).status_code == 401
    assert client.get("/health").json() == {"ok": True}


def test_starter_categories(client):
    login(client)
    rows = client.get("/api/categories").json()
    income = [row["name"] for row in rows if row["kind"] == "income"]
    spending = [row["name"] for row in rows if row["kind"] == "spending"]
    savings = [row["name"] for row in rows if row["kind"] == "savings"]
    assert income == INCOME
    assert spending == SPENDING
    assert savings == SAVINGS
    assert all(row["hidden"] is False for row in rows)

    duplicate = client.post("/api/categories", json={"name": "groceries", "kind": "spending"})
    assert duplicate.status_code == 409
    created = client.post("/api/categories", json={"name": "Coffee", "kind": "spending"})
    assert created.status_code == 201
    assert created.json()["name"] == "Coffee"
    assert created.json()["hidden"] is False


def test_summary_net_and_export(client):
    login(client)
    income = category_id(client, "Ben Elm", "income")
    groceries = category_id(client, "Groceries")
    assert client.post(
        "/api/transactions",
        json={
            "date": "2026-11-02",
            "amount": "100.00",
            "kind": "income",
            "category_id": income,
            "notes": "",
        },
    ).status_code == 201
    noted = client.post(
        "/api/transactions",
        json={
            "date": "2026-11-03",
            "amount": "0.10",
            "kind": "spending",
            "method": "debit",
            "category_id": groceries,
            "notes": "a|b\nline",
        },
    )
    assert noted.status_code == 201
    assert client.post(
        "/api/transactions",
        json={
            "date": "2026-11-04",
            "amount": "0.20",
            "kind": "spending",
            "method": "debit",
            "category_id": groceries,
            "notes": "",
        },
    ).status_code == 201

    summary = client.get("/api/summary", params={"month": "2026-11"}).json()
    assert summary["currency"] == "CAD"
    assert summary["totals"] == {
        "income": "100.00",
        "spending": "0.30",
        "savings": "0.00",
        "net": "99.70",
    }
    assert summary["income_by_category"] == [grouped(client, "Ben Elm", "100.00", 1, "income")]
    assert summary["spending_by_category"] == [grouped(client, "Groceries", "0.30", 2)]
    assert summary["savings_by_category"] == []

    other = client.get("/api/summary", params={"month": "2026-10"}).json()
    assert other["totals"] == {"income": "0.00", "spending": "0.00", "savings": "0.00", "net": "0.00"}
    assert client.get("/api/summary", params={"month": "2026-13"}).status_code == 400

    markdown = client.get("/api/export", params={"month": "2026-11", "format": "md"})
    assert markdown.status_code == 200
    assert "budget-2026-11.md" in markdown.headers["content-disposition"]
    text = markdown.text
    assert "schema: budget-report/v1" in text
    assert "currency: CAD" in text
    assert "income_total: 100.00" in text
    assert "spending_total: 0.30" in text
    assert "savings_total: 0.00" in text
    assert "net: 99.70" in text
    assert "## Savings by category" in text
    assert "- Ben Elm: 100.00 (1)" in text
    assert "- Groceries: 0.30 (2)" in text
    assert "a/b line" in text

    payload = json.loads(client.get("/api/export", params={"month": "2026-11", "format": "json"}).text)
    assert payload["schema"] == "budget-report/v1"
    assert payload["currency"] == "CAD"
    assert payload["totals"]["net"] == "99.70"
    assert payload["transactions"][1]["notes"] == "a|b\nline"
    assert payload["transactions"][1]["amount"] == "0.10"
    assert [row["date"] for row in payload["transactions"]] == [
        "2026-11-02",
        "2026-11-03",
        "2026-11-04",
    ]


def test_negative_net(client):
    login(client)
    client.post(
        "/api/transactions",
        json={
            "date": "2026-12-01",
            "amount": "10.00",
            "kind": "income",
            "category_id": category_id(client, "Other Income", "income"),
            "notes": "",
        },
    )
    client.post(
        "/api/transactions",
        json={
            "date": "2026-12-02",
            "amount": "25.00",
            "kind": "spending",
            "method": "debit",
            "category_id": category_id(client, "Hockey"),
            "notes": "",
        },
    )
    summary = client.get("/api/summary", params={"month": "2026-12"}).json()
    assert summary["totals"]["net"] == "-15.00"
    text = client.get("/api/export", params={"month": "2026-12", "format": "md"}).text
    assert "net: -15.00" in text


def test_hidden_category_stays_on_old_entries(client):
    login(client)
    groceries = category_id(client, "Groceries")
    created = client.post(
        "/api/transactions",
        json={
            "date": "2026-11-05",
            "amount": "12.50",
            "kind": "spending",
            "method": "debit",
            "category_id": groceries,
            "notes": "milk",
        },
    )
    assert created.status_code == 201
    tx_id = created.json()["id"]

    hidden = client.patch(f"/api/categories/{groceries}", json={"hidden": True})
    assert hidden.status_code == 200
    assert hidden.json()["hidden"] is True
    assert hidden.json()["name"] == "Groceries"

    blocked = client.post(
        "/api/transactions",
        json={
            "date": "2026-11-06",
            "amount": "1.00",
            "kind": "spending",
            "method": "debit",
            "category_id": groceries,
            "notes": "",
        },
    )
    assert blocked.status_code == 400

    updated = client.patch(
        f"/api/transactions/{tx_id}",
        json={
            "date": "2026-11-05",
            "amount": "12.50",
            "kind": "spending",
            "method": "debit",
            "category_id": groceries,
            "notes": "milk and bread",
        },
    )
    assert updated.status_code == 200
    assert updated.json()["category"] == "Groceries"
    assert updated.json()["category_hidden"] is True
    assert updated.json()["notes"] == "milk and bread"

    listed = client.get("/api/transactions", params={"month": "2026-11"}).json()
    assert listed[0]["category"] == "Groceries"

    summary = client.get("/api/summary", params={"month": "2026-11"}).json()
    assert summary["spending_by_category"] == [grouped(client, "Groceries", "12.50", 1)]
    report = json.loads(client.get("/api/export", params={"month": "2026-11", "format": "json"}).text)
    assert report["transactions"][0]["category"] == "Groceries"
    assert "Groceries" in client.get("/api/export", params={"month": "2026-11", "format": "md"}).text

    restored = client.patch(f"/api/categories/{groceries}", json={"hidden": False})
    assert restored.json()["hidden"] is False
    assert (
        client.post(
            "/api/transactions",
            json={
                "date": "2026-11-06",
                "amount": "1.00",
                "kind": "spending",
                "method": "debit",
                "category_id": groceries,
                "notes": "",
            },
        ).status_code
        == 201
    )


def test_rejects_bad_amounts_and_mismatched_kind(client):
    login(client)
    pets = category_id(client, "Pets")

    def post(amount, kind="spending", category=pets, day="2026-11-01", method="debit"):
        body = {
            "date": day,
            "amount": amount,
            "kind": kind,
            "category_id": category,
            "notes": "",
        }
        if kind == "spending":
            body["method"] = method
        return client.post("/api/transactions", json=body)

    assert post("0").status_code == 400
    assert post("-5").status_code == 400
    assert post("1.234").status_code == 400
    assert post("12,50").status_code == 201
    assert post("12,50").json()["amount"] == "12.50"
    large = post("1,234.56")
    assert large.status_code == 201
    assert large.json()["amount"] == "1234.56"
    assert post("10.00", kind="income", category=pets).status_code == 400


def test_edit_and_delete_entry(client):
    login(client)
    created = client.post(
        "/api/transactions",
        json={
            "date": "2026-11-08",
            "amount": "8.00",
            "kind": "spending",
            "method": "debit",
            "category_id": category_id(client, "Violin"),
            "notes": "strings",
        },
    )
    tx_id = created.json()["id"]
    edited = client.patch(
        f"/api/transactions/{tx_id}",
        json={
            "date": "2026-11-09",
            "amount": "9.25",
            "kind": "spending",
            "method": "debit",
            "category_id": category_id(client, "Synchro"),
            "notes": "meet",
        },
    )
    assert edited.status_code == 200
    assert edited.json()["amount"] == "9.25"
    assert edited.json()["category"] == "Synchro"
    assert client.delete(f"/api/transactions/{tx_id}").status_code == 204
    summary = client.get("/api/summary", params={"month": "2026-11"}).json()
    assert summary["totals"]["spending"] == "0.00"
    assert summary["totals"]["savings"] == "0.00"
    assert client.delete(f"/api/transactions/{tx_id}").status_code == 404


def test_savings_is_separate_from_spending(client):
    login(client)
    assert client.post(
        "/api/transactions",
        json={
            "date": "2026-11-02",
            "amount": "100.00",
            "kind": "income",
            "category_id": category_id(client, "Ben Elm", "income"),
            "notes": "",
        },
    ).status_code == 201
    assert client.post(
        "/api/transactions",
        json={
            "date": "2026-11-03",
            "amount": "40.00",
            "kind": "spending",
            "method": "debit",
            "category_id": category_id(client, "Groceries"),
            "notes": "",
        },
    ).status_code == 201
    saved = client.post(
        "/api/transactions",
        json={
            "date": "2026-11-04",
            "amount": "25.00",
            "kind": "savings",
            "category_id": category_id(client, "Ben Savings", "savings"),
            "notes": "transfer",
        },
    )
    assert saved.status_code == 201
    assert saved.json()["kind"] == "savings"
    assert saved.json()["method"] is None
    summary = client.get("/api/summary", params={"month": "2026-11"}).json()
    assert summary["totals"] == {
        "income": "100.00",
        "spending": "40.00",
        "savings": "25.00",
        "net": "35.00",
    }
    assert summary["savings_by_category"] == [grouped(client, "Ben Savings", "25.00", 1, "savings")]
    text = client.get("/api/export", params={"month": "2026-11", "format": "md"}).text
    assert "savings_total: 25.00" in text
    assert "- Ben Savings: 25.00 (1)" in text
    assert client.post(
        "/api/categories",
        json={"name": "House fund", "kind": "savings"},
    ).status_code == 201


def test_spending_method_is_one_of_three_accounts(client):
    login(client)
    groceries = category_id(client, "Groceries")

    def spend(method, amount="1.00"):
        return client.post(
            "/api/transactions",
            json={
                "date": "2026-11-02",
                "amount": amount,
                "kind": "spending",
                "method": method,
                "category_id": groceries,
                "notes": "",
            },
        )

    assert spend("cash").status_code == 400
    assert spend("").status_code == 400
    debit = spend("debit", "2.00")
    assert debit.status_code == 201
    assert debit.json()["method"] == "debit"
    ben = spend("ben_mastercard", "3.00")
    assert ben.status_code == 201
    assert ben.json()["method"] == "ben_mastercard"
    carly = spend("carly_mastercard", "4.00")
    assert carly.status_code == 201
    assert carly.json()["method"] == "carly_mastercard"
    text = client.get("/api/export", params={"month": "2026-11", "format": "md"}).text
    assert "Ben Mastercard" in text
    assert "Carly Mastercard" in text
    assert "date | kind | method | category | amount | notes" in text


def test_existing_ledger_moves_savings_categories(tmp_path, monkeypatch):
    import sqlite3

    db = tmp_path / "budget.db"
    conn = sqlite3.connect(db)
    conn.executescript(
        """
        CREATE TABLE categories (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            kind TEXT NOT NULL CHECK (kind IN ('income', 'spending')),
            hidden INTEGER NOT NULL DEFAULT 0,
            sort_order INTEGER NOT NULL,
            UNIQUE (name, kind)
        );
        CREATE TABLE transactions (
            id INTEGER PRIMARY KEY,
            date TEXT NOT NULL,
            amount_cents INTEGER NOT NULL,
            kind TEXT NOT NULL CHECK (kind IN ('income', 'spending')),
            category_id INTEGER NOT NULL REFERENCES categories(id),
            notes TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        INSERT INTO meta (key, value) VALUES ('seeded', '1');
        INSERT INTO categories (name, kind, hidden, sort_order)
        VALUES ('Groceries', 'spending', 0, 0), ('Ben Savings', 'spending', 0, 1);
        INSERT INTO transactions (date, amount_cents, kind, category_id, notes)
        VALUES
            ('2026-11-01', 5000, 'spending', 2, 'transfer'),
            ('2026-11-02', 1200, 'spending', 1, 'milk');
        """
    )
    conn.commit()
    conn.close()
    monkeypatch.setenv("BUDGET_DB", str(db))
    from app.db import connect, init_db

    init_db()
    init_db()
    with connect() as fresh:
        kinds = {
            row["name"]: row["kind"]
            for row in fresh.execute("SELECT name, kind FROM categories")
        }
        assert kinds["Ben Savings"] == "savings"
        assert kinds["Groceries"] == "spending"
        saved = fresh.execute(
            "SELECT kind, method FROM transactions WHERE notes = 'transfer'"
        ).fetchone()
        assert saved["kind"] == "savings"
        assert saved["method"] is None
        groceries = fresh.execute(
            "SELECT kind, method FROM transactions WHERE notes = 'milk'"
        ).fetchone()
        assert groceries["kind"] == "spending"
        assert groceries["method"] == "debit"
