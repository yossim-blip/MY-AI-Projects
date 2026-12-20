"""Price refresh: CA bundle for the corporate proxy, upsert of the latest day,
and the stocks.last_updated stamp. Uses a temp DB and a fake yfinance ticker."""
from datetime import date, timedelta

import pandas as pd
import pytest
from fastapi.testclient import TestClient

import database
import stock_service

SYMBOL = "__REFRESHTEST__"


class FakeTicker:
    def __init__(self, df):
        self.df = df

    def history(self, **_kwargs):
        return self.df


class FailingTicker:
    def history(self, **_kwargs):
        raise RuntimeError("SSL certificate problem")


def _frame(rows):
    """rows: list of (date, close) -> yfinance-shaped DataFrame."""
    idx = pd.DatetimeIndex([pd.Timestamp(d) for d, _ in rows])
    closes = [c for _, c in rows]
    return pd.DataFrame(
        {"Open": closes, "High": closes, "Low": closes, "Close": closes, "Volume": [0] * len(rows)},
        index=idx,
    )


@pytest.fixture
def db(tmp_path, monkeypatch):
    monkeypatch.setattr(database, "DB_PATH", str(tmp_path / "test.db"))
    database.init_db()
    with database.get_conn() as conn:
        conn.execute(
            "INSERT INTO stocks (symbol, name, added_date, sort_order) VALUES (?, 'T', '2026-01-01', 1)",
            (SYMBOL,),
        )
    return database


def _seed_price(db, day, close):
    with db.get_conn() as conn:
        conn.execute(
            "INSERT INTO prices (symbol, date, open, high, low, close, volume) VALUES (?, ?, ?, ?, ?, ?, 0)",
            (SYMBOL, day, close, close, close, close),
        )


def _close_on(db, day):
    with db.get_conn() as conn:
        return conn.execute(
            "SELECT close FROM prices WHERE symbol = ? AND date = ?", (SYMBOL, day)
        ).fetchone()["close"]


def _last_updated(db):
    with db.get_conn() as conn:
        return conn.execute(
            "SELECT last_updated FROM stocks WHERE symbol = ?", (SYMBOL,)
        ).fetchone()["last_updated"]


def test_build_ca_bundle_includes_certifi(tmp_path):
    path = stock_service.build_ca_bundle(str(tmp_path / "ca.pem"))
    text = open(path, encoding="utf-8").read()
    assert text.count("BEGIN CERTIFICATE") > 10


def test_refresh_replaces_stale_latest_day_and_adds_new(db, monkeypatch):
    today = date.today()
    two_years_ago = (today - timedelta(days=730)).isoformat()
    yesterday = (today - timedelta(days=1)).isoformat()
    _seed_price(db, two_years_ago, 50.0)
    _seed_price(db, yesterday, 90.0)  # partial intraday close saved earlier

    df = _frame([(yesterday, 100.0), (today.isoformat(), 105.0)])
    monkeypatch.setattr(stock_service, "ticker", lambda _s: FakeTicker(df))

    new_records = stock_service.fetch_and_store_prices(SYMBOL)

    assert new_records == 1                       # only today is new
    assert _close_on(db, yesterday) == 100.0      # stale close replaced
    assert _close_on(db, today.isoformat()) == 105.0
    assert _last_updated(db) is not None


def test_refresh_failure_leaves_last_updated_unset(db, monkeypatch):
    _seed_price(db, (date.today() - timedelta(days=3)).isoformat(), 10.0)
    monkeypatch.setattr(stock_service, "ticker", lambda _s: FailingTicker())

    with pytest.raises(RuntimeError):
        stock_service.fetch_and_store_prices(SYMBOL)
    assert _last_updated(db) is None


def test_api_stocks_exposes_last_updated(db, monkeypatch):
    _seed_price(db, (date.today() - timedelta(days=1)).isoformat(), 10.0)
    monkeypatch.setattr(stock_service, "ticker", lambda _s: FakeTicker(_frame([])))

    from main import app
    client = TestClient(app)
    assert client.post(f"/api/stocks/{SYMBOL}/refresh").status_code == 200

    row = next(r for r in client.get("/api/stocks").json() if r["symbol"] == SYMBOL)
    assert row["last_updated"] == _last_updated(db)
    assert len(row["last_updated"]) == len("YYYY-MM-DD HH:MM")


def test_refresh_all_reports_per_symbol_errors(db, monkeypatch):
    """A failing Yahoo call must come back as status=error (the UI shows it), not ok."""
    monkeypatch.setattr(stock_service, "ticker", lambda _s: FailingTicker())

    from main import app
    res = TestClient(app).post("/api/refresh-all")

    assert res.status_code == 200
    assert res.json()[SYMBOL] == {"status": "error", "error": "SSL certificate problem"}
    assert _last_updated(db) is None
