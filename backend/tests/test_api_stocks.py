"""Integration: /api/stocks must expose dca_weight matching the DCA rule.

Runs against a throwaway temp SQLite DB (never the production data/stocks.db)
and asserts literal expected values for a stock seeded 25% below its year high.
"""
import database
from fastapi.testclient import TestClient

TEST_SYMBOL = "__DCATEST__"


def test_api_stocks_exposes_dca_weight(tmp_path, monkeypatch):
    # Redirect all DB access to a temp file before anything connects.
    monkeypatch.setattr(database, "DB_PATH", str(tmp_path / "test_stocks.db"))
    database.init_db()
    with database.get_conn() as conn:
        conn.execute(
            "INSERT INTO stocks (symbol, market, currency, name, added_date, sort_order)"
            " VALUES (?, '', 'USD', 'DCA Test', '2026-01-01', 9999)",
            (TEST_SYMBOL,),
        )
        # Year high 100 (older), last close 75 -> -25% -> 2xDCA / weight 2.0
        conn.execute(
            "INSERT INTO prices (symbol, date, open, high, low, close, volume)"
            " VALUES (?, '2026-01-02', 100, 100, 100, 100, 0)",
            (TEST_SYMBOL,),
        )
        conn.execute(
            "INSERT INTO prices (symbol, date, open, high, low, close, volume)"
            " VALUES (?, '2026-06-01', 75, 75, 75, 75, 0)",
            (TEST_SYMBOL,),
        )

    from main import app
    client = TestClient(app)
    rows = client.get("/api/stocks").json()
    row = next(r for r in rows if r["symbol"] == TEST_SYMBOL)

    assert row["last_close"] == 75.0
    assert row["year_high"] == 100.0
    assert "dca_weight" in row
    assert row["tom_nash"] == "2xDCA"
    assert row["dca_weight"] == 2.0
