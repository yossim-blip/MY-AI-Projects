"""Unit tests for portfolio_service valuation functions.
All DB access is redirected to a temp SQLite file via monkeypatch.
All network calls (get_live_quote, get_fx_usd_nis) are monkeypatched.
"""
import database
import portfolio_service
from portfolio_service import value_holding


# ── value_holding: value row, no symbol ──────────────────────────────────────

def test_value_row_no_symbol_returns_fixed_nis():
    h = {"id": 1, "bucket": "indexes", "label": "Nasdaq", "kind": "value",
         "symbol": None, "quantity": None, "value_nis": 71800.0, "sort_order": 0}
    result = value_holding(h, fx=3.6)
    assert result["value_nis"] == 71800.0
    assert result["currency"] == "NIS"
    assert result["tom_action"] is None
    assert result["tom_weight"] is None
    assert result["native_price"] is None


# ── value_holding: quantity row, tracked USD symbol ───────────────────────────

def test_quantity_tracked_usd_applies_fx(tmp_path, monkeypatch):
    monkeypatch.setattr(database, "DB_PATH", str(tmp_path / "test.db"))
    database.init_db()
    with database.get_conn() as conn:
        conn.execute(
            "INSERT INTO stocks (symbol, market, currency, name, added_date, sort_order)"
            " VALUES ('TSLA','NMS','USD','Tesla','2026-01-01',0)"
        )
        # year_high = 500 (older), last_close = 391 → dist -21.8% → 2xDCA
        conn.execute(
            "INSERT INTO prices (symbol, date, open, high, low, close, volume)"
            " VALUES ('TSLA','2026-01-02',500,500,500,500,0)"
        )
        conn.execute(
            "INSERT INTO prices (symbol, date, open, high, low, close, volume)"
            " VALUES ('TSLA','2026-06-01',391,391,391,391,0)"
        )
    h = {"id": 2, "bucket": "stocks", "label": "TSLA", "kind": "quantity",
         "symbol": "TSLA", "quantity": 28.0, "value_nis": None, "sort_order": 0}
    result = value_holding(h, fx=3.6)
    assert result["value_nis"] == round(28 * 391 * 3.6, 2)
    assert result["native_price"] == 391.0
    assert result["currency"] == "USD"
    assert result["tom_action"] == "2xDCA"
    assert result["tom_weight"] == 2.0


# ── value_holding: quantity row, untracked symbol (live quote, no weight) ─────

def test_quantity_untracked_uses_live_quote(tmp_path, monkeypatch):
    monkeypatch.setattr(database, "DB_PATH", str(tmp_path / "test.db"))
    database.init_db()
    monkeypatch.setattr(portfolio_service, "get_live_quote", lambda s: 34.14)
    h = {"id": 3, "bucket": "crypto", "label": "IBIT", "kind": "quantity",
         "symbol": "IBIT", "quantity": 88.0, "value_nis": None, "sort_order": 0}
    result = value_holding(h, fx=3.6)
    assert result["value_nis"] == round(88 * 34.14 * 3.6, 2)
    assert result["currency"] == "USD"
    assert result["tom_weight"] is None
    assert result["native_price"] == 34.14


# ── value_holding: .TA symbol → no FX applied ────────────────────────────────

def test_ta_symbol_no_fx_applied(tmp_path, monkeypatch):
    monkeypatch.setattr(database, "DB_PATH", str(tmp_path / "test.db"))
    database.init_db()
    with database.get_conn() as conn:
        conn.execute(
            "INSERT INTO stocks (symbol, market, currency, name, added_date, sort_order)"
            " VALUES ('^TA125.TA','TLV','ILS','TA-125','2026-01-01',0)"
        )
        conn.execute(
            "INSERT INTO prices (symbol, date, open, high, low, close, volume)"
            " VALUES ('^TA125.TA','2026-06-01',4231,4481,4231,4231,0)"
        )
    h = {"id": 4, "bucket": "indexes", "label": "TA-125", "kind": "quantity",
         "symbol": "^TA125.TA", "quantity": 1.0, "value_nis": None, "sort_order": 0}
    result = value_holding(h, fx=3.6)
    assert result["value_nis"] == 4231.0      # no FX
    assert result["currency"] == "ILS"


# ── value_holding: untracked symbol, live quote fails → value 0, note ─────────

def test_quantity_untracked_quote_failure(tmp_path, monkeypatch):
    monkeypatch.setattr(database, "DB_PATH", str(tmp_path / "test.db"))
    database.init_db()
    monkeypatch.setattr(portfolio_service, "get_live_quote", lambda s: None)
    h = {"id": 5, "bucket": "crypto", "label": "BMNR", "kind": "quantity",
         "symbol": "BMNR", "quantity": 13.0, "value_nis": None, "sort_order": 0}
    result = value_holding(h, fx=3.6)
    assert result["value_nis"] == 0.0
    assert result["note"] == "Price unavailable"
    assert result["tom_weight"] is None


# ── value_holding: value row WITH tracked symbol → weight from symbol ─────────

def test_value_row_with_tracked_symbol_gets_weight(tmp_path, monkeypatch):
    monkeypatch.setattr(database, "DB_PATH", str(tmp_path / "test.db"))
    database.init_db()
    with database.get_conn() as conn:
        conn.execute(
            "INSERT INTO stocks (symbol, market, currency, name, added_date, sort_order)"
            " VALUES ('QQQ','NMS','USD','QQQ ETF','2026-01-01',0)"
        )
        # Within 5% of high → 1/2 DCA
        conn.execute(
            "INSERT INTO prices (symbol, date, open, high, low, close, volume)"
            " VALUES ('QQQ','2026-01-02',750,750,750,750,0)"
        )
        conn.execute(
            "INSERT INTO prices (symbol, date, open, high, low, close, volume)"
            " VALUES ('QQQ','2026-06-01',718,718,718,718,0)"
        )
    h = {"id": 6, "bucket": "indexes", "label": "Nasdaq", "kind": "value",
         "symbol": "QQQ", "quantity": None, "value_nis": 71800.0, "sort_order": 0}
    result = value_holding(h, fx=3.6)
    assert result["value_nis"] == 71800.0     # fixed, unchanged
    assert result["tom_action"] == "1/2 DCA"  # 718/750 = -4.3% → within 5% → half
    assert result["tom_weight"] == 0.5


# ── portfolio_summary ─────────────────────────────────────────────────────────

from portfolio_service import portfolio_summary, buy_recommendation


def test_portfolio_summary_bucket_math(tmp_path, monkeypatch):
    monkeypatch.setattr(database, "DB_PATH", str(tmp_path / "test.db"))
    database.init_db()
    with database.get_conn() as conn:
        conn.execute("INSERT INTO holdings (bucket,label,kind,value_nis,sort_order) VALUES ('indexes','X','value',100000,0)")
        conn.execute("INSERT INTO holdings (bucket,label,kind,value_nis,sort_order) VALUES ('stocks','Y','value',55000,0)")
        conn.execute("INSERT INTO holdings (bucket,label,kind,value_nis,sort_order) VALUES ('crypto','Z','value',5000,0)")
    result = portfolio_summary(fx=3.6)
    assert result["grand_total"] == 160000.0
    assert result["buckets"]["indexes"]["value_nis"] == 100000.0
    assert result["buckets"]["indexes"]["current_pct"] == round(100000 / 160000 * 100, 2)
    assert result["buckets"]["indexes"]["target_pct"] == 40.0
    assert result["buckets"]["stocks"]["value_nis"] == 55000.0
    assert result["buckets"]["crypto"]["value_nis"] == 5000.0
    assert len(result["holdings"]) == 3


def test_portfolio_summary_gap_calculation(tmp_path, monkeypatch):
    monkeypatch.setattr(database, "DB_PATH", str(tmp_path / "test.db"))
    database.init_db()
    # 100% in indexes, target 40 → gap = +60pp
    with database.get_conn() as conn:
        conn.execute("INSERT INTO holdings (bucket,label,kind,value_nis,sort_order) VALUES ('indexes','X','value',100000,0)")
    result = portfolio_summary(fx=3.6)
    assert result["buckets"]["indexes"]["gap_pct"] == round(100.0 - 40.0, 2)
    assert result["buckets"]["stocks"]["gap_pct"] == round(0.0 - 55.0, 2)


# ── buy_recommendation ────────────────────────────────────────────────────────

def test_buy_recommendation_weight_proportional():
    holdings = [
        {"id": 1, "bucket": "stocks", "label": "TSLA", "tom_weight": 2.0, "tom_action": "2xDCA"},
        {"id": 2, "bucket": "stocks", "label": "AMD",  "tom_weight": 1.0, "tom_action": "DCA"},
    ]
    targets = {"indexes": 0, "stocks": 100, "crypto": 0}
    result = buy_recommendation(3000, targets, holdings, fx=3.6)
    recs = result["by_bucket"]["stocks"]["holdings"]
    tsla = next(r for r in recs if r["label"] == "TSLA")
    amd  = next(r for r in recs if r["label"] == "AMD")
    assert result["by_bucket"]["stocks"]["budget"] == 3000.0
    # weight sum = 3; TSLA = 2/3, AMD = 1/3
    assert tsla["amount_nis"] == round(3000 * 2 / 3, 2)
    assert amd["amount_nis"]  == round(3000 * 1 / 3, 2)


def test_buy_recommendation_missing_weight_baseline():
    """Holdings with no Tom weight fall back to 1.0 and are flagged."""
    holdings = [
        {"id": 1, "bucket": "crypto", "label": "IBIT", "tom_weight": None, "tom_action": None},
        {"id": 2, "bucket": "crypto", "label": "ETHA", "tom_weight": None, "tom_action": None},
    ]
    targets = {"indexes": 0, "stocks": 0, "crypto": 100}
    result = buy_recommendation(1000, targets, holdings, fx=3.6)
    recs = result["by_bucket"]["crypto"]["holdings"]
    assert all(r["used_baseline"] for r in recs)
    assert all(r["amount_nis"] == 500.0 for r in recs)


def test_buy_recommendation_budget_split():
    """Bucket budgets are exactly budget × target_pct / 100."""
    holdings = [
        {"id": 1, "bucket": "indexes", "label": "QQQ",  "tom_weight": 1.0,  "tom_action": "DCA"},
        {"id": 2, "bucket": "stocks",  "label": "TSLA", "tom_weight": 2.0,  "tom_action": "2xDCA"},
        {"id": 3, "bucket": "crypto",  "label": "IBIT", "tom_weight": None, "tom_action": None},
    ]
    targets = {"indexes": 40, "stocks": 55, "crypto": 5}
    result = buy_recommendation(7000, targets, holdings, fx=3.6)
    assert result["by_bucket"]["indexes"]["budget"] == 2800.0
    assert result["by_bucket"]["stocks"]["budget"]  == 3850.0
    assert result["by_bucket"]["crypto"]["budget"]  == 350.0
