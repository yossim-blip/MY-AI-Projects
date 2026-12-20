"""Integration tests for portfolio API endpoints.
DB redirected to tmp_path; network calls (get_live_quote, get_fx_usd_nis) monkeypatched.
seed_portfolio_data is suppressed by pre-seeding data so COUNT(*) > 0.
"""
import database
import portfolio_service
from fastapi.testclient import TestClient
from main import app


def _setup(tmp_path, monkeypatch):
    monkeypatch.setattr(database, "DB_PATH", str(tmp_path / "test.db"))
    monkeypatch.setattr(portfolio_service, "get_live_quote", lambda s: 10.0)
    monkeypatch.setattr(portfolio_service, "get_fx_usd_nis", lambda override=None: 3.6)
    database.init_db()


def test_get_portfolio_returns_buckets(tmp_path, monkeypatch):
    _setup(tmp_path, monkeypatch)
    with database.get_conn() as conn:
        conn.execute("INSERT INTO holdings (bucket,label,kind,value_nis,sort_order) VALUES ('indexes','X','value',100000,0)")
        conn.execute("INSERT INTO holdings (bucket,label,kind,value_nis,sort_order) VALUES ('stocks','Y','value',55000,0)")
        conn.execute("INSERT INTO holdings (bucket,label,kind,value_nis,sort_order) VALUES ('crypto','Z','value',5000,0)")
    client = TestClient(app)
    resp = client.get("/api/portfolio")
    assert resp.status_code == 200
    data = resp.json()
    assert set(data["buckets"].keys()) == {"indexes", "stocks", "crypto"}
    assert data["grand_total"] == 160000.0


def test_get_recommendation(tmp_path, monkeypatch):
    _setup(tmp_path, monkeypatch)
    with database.get_conn() as conn:
        conn.execute("INSERT INTO holdings (bucket,label,kind,value_nis,sort_order) VALUES ('stocks','TSLA','value',50000,0)")
    client = TestClient(app)
    resp = client.get("/api/portfolio/recommendation?budget=7000")
    assert resp.status_code == 200
    data = resp.json()
    assert data["total_budget"] == 7000.0
    assert "by_bucket" in data


def test_holdings_crud(tmp_path, monkeypatch):
    _setup(tmp_path, monkeypatch)
    # Pre-seed one row so seed_portfolio_data is suppressed
    with database.get_conn() as conn:
        conn.execute("INSERT INTO holdings (bucket,label,kind,value_nis,sort_order) VALUES ('indexes','seed','value',1000,0)")
    client = TestClient(app)

    # Add
    resp = client.post("/api/holdings", json={
        "bucket": "stocks", "label": "TEST", "kind": "value", "value_nis": 5000.0
    })
    assert resp.status_code == 200
    hid = resp.json()["id"]

    # Edit
    resp = client.put(f"/api/holdings/{hid}", json={
        "bucket": "stocks", "label": "TEST2", "kind": "value", "value_nis": 6000.0
    })
    assert resp.status_code == 200

    # Verify edit
    resp = client.get("/api/portfolio")
    holdings = resp.json()["holdings"]
    edited = next((h for h in holdings if h["id"] == hid), None)
    assert edited is not None
    assert edited["label"] == "TEST2"
    assert edited["value_nis"] == 6000.0

    # Delete
    resp = client.delete(f"/api/holdings/{hid}")
    assert resp.status_code == 200
    resp = client.get("/api/portfolio")
    ids = [h["id"] for h in resp.json()["holdings"]]
    assert hid not in ids


def test_update_config(tmp_path, monkeypatch):
    _setup(tmp_path, monkeypatch)
    with database.get_conn() as conn:
        conn.execute("INSERT INTO holdings (bucket,label,kind,value_nis,sort_order) VALUES ('indexes','X','value',1000,0)")
    client = TestClient(app)
    resp = client.put("/api/portfolio/config", json={
        "target_indexes": 30, "target_stocks": 65, "target_crypto": 5,
        "monthly_budget": 8000, "fx_usd_nis": 3.7
    })
    assert resp.status_code == 200
    resp = client.get("/api/portfolio")
    cfg = resp.json()["config"]
    assert cfg["target_indexes"] == 30
    assert cfg["monthly_budget"] == 8000


def test_add_holding_invalid_bucket(tmp_path, monkeypatch):
    _setup(tmp_path, monkeypatch)
    with database.get_conn() as conn:
        conn.execute("INSERT INTO holdings (bucket,label,kind,value_nis,sort_order) VALUES ('indexes','X','value',1000,0)")
    client = TestClient(app)
    resp = client.post("/api/holdings", json={
        "bucket": "savings", "label": "TEST", "kind": "value", "value_nis": 100.0
    })
    assert resp.status_code == 400


def test_add_quantity_holding_missing_symbol(tmp_path, monkeypatch):
    _setup(tmp_path, monkeypatch)
    with database.get_conn() as conn:
        conn.execute("INSERT INTO holdings (bucket,label,kind,value_nis,sort_order) VALUES ('indexes','X','value',1000,0)")
    client = TestClient(app)
    resp = client.post("/api/holdings", json={
        "bucket": "stocks", "label": "BAD", "kind": "quantity", "quantity": 10.0
        # symbol missing → should fail
    })
    assert resp.status_code == 400
