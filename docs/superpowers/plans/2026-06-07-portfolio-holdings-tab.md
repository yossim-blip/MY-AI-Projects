# Portfolio Holdings Tab Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a Portfolio tab that stores holdings (quantity or fixed-NIS rows), values them in NIS via stored prices + live FX, and shows allocation vs target, a monthly buy recommendation, and per-holding detail.

**Architecture:** Two new SQLite tables (`holdings`, `portfolio_config`) in `database.py`. A new `backend/portfolio_service.py` handles all valuation logic (hybrid: tracked symbol → stored price/weight; untracked → live quote/no weight; value row → fixed NIS). Six new FastAPI endpoints in `main.py`. A third tab in `static/index.html` driven by new JS in `static/js/app.js`. All network calls (FX fetch, live quote) are module-level functions so tests can monkeypatch them without touching the API layer.

**Tech Stack:** Python / FastAPI / SQLite / yfinance (backend); Chart.js + Bootstrap 5 / vanilla JS (frontend); pytest + httpx + FastAPI TestClient (tests). Venv: `backend\.venv\Scripts\python.exe`.

---

## Notes for the implementer

- **NOT a git repo** — skip all git/commit steps.
- All Python commands use the venv: `backend\.venv\Scripts\python.exe`.
- Run tests from the project root: `backend\.venv\Scripts\python.exe -m pytest backend/tests -q`.
- Existing 11 tests must continue to pass throughout.
- `backend/tests/conftest.py` already puts `backend/` on `sys.path`.

---

## File Structure

| File | Action | Responsibility |
|------|--------|----------------|
| `backend/database.py` | Modify | Add `holdings` + `portfolio_config` tables to `init_db()` |
| `backend/portfolio_service.py` | Create | FX fetch, live quote, `value_holding`, `portfolio_summary`, `buy_recommendation`, `seed_portfolio_data` |
| `backend/main.py` | Modify | Import `portfolio_service`; add `HoldingRequest`/`ConfigRequest` models; 6 new endpoints; call `seed_portfolio_data` in startup |
| `backend/tests/test_portfolio.py` | Create | Unit tests for all `portfolio_service` functions |
| `backend/tests/test_portfolio_api.py` | Create | API integration tests for all 6 endpoints |
| `static/index.html` | Modify | Portfolio tab nav button + full tab pane HTML (config bar, charts, recommendation, holdings table, add/edit modal) |
| `static/js/app.js` | Modify | `loadPortfolio`, render functions, chart functions, CRUD functions, config save |
| `static/css/styles.css` | Modify | Portfolio-specific styles |

---

## Task 1: DB schema — add `holdings` and `portfolio_config` tables

**Files:**
- Modify: `backend/database.py`

- [ ] **Step 1: Read `backend/database.py`** to understand current `init_db` structure (lines 7-50), then add the two new tables.

- [ ] **Step 2: Add the new tables to `init_db()`**

In `backend/database.py`, add the following block **inside** `init_db()`, immediately after the existing `conn.execute("CREATE INDEX IF NOT EXISTS ...")` line (currently the last statement inside the `with get_conn() as conn:` block):

```python
        conn.execute("""
            CREATE TABLE IF NOT EXISTS holdings (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                bucket      TEXT NOT NULL,
                label       TEXT NOT NULL,
                kind        TEXT NOT NULL,
                symbol      TEXT,
                quantity    REAL,
                value_nis   REAL,
                sort_order  INTEGER DEFAULT 0
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS portfolio_config (
                id              INTEGER PRIMARY KEY CHECK(id = 1),
                target_indexes  REAL NOT NULL DEFAULT 40,
                target_stocks   REAL NOT NULL DEFAULT 55,
                target_crypto   REAL NOT NULL DEFAULT 5,
                monthly_budget  REAL NOT NULL DEFAULT 7000,
                fx_usd_nis      REAL NOT NULL DEFAULT 2.9439
            )
        """)
        conn.execute("""
            INSERT OR IGNORE INTO portfolio_config
                (id, target_indexes, target_stocks, target_crypto, monthly_budget, fx_usd_nis)
            VALUES (1, 40, 55, 5, 7000, 2.9439)
        """)
```

- [ ] **Step 3: Verify the tables are created**

Run:
```
backend\.venv\Scripts\python.exe -c "
from database import init_db, get_conn
init_db()
with get_conn() as conn:
    tables = conn.execute(\"SELECT name FROM sqlite_master WHERE type='table'\").fetchall()
    print([t['name'] for t in tables])
"
```
Expected output includes: `['stocks', 'prices', 'holdings', 'portfolio_config']`

- [ ] **Step 4: Run full test suite to confirm no regressions**

Run: `backend\.venv\Scripts\python.exe -m pytest backend/tests -q`
Expected: `11 passed`

---

## Task 2: `portfolio_service.py` — valuation core (TDD)

**Files:**
- Create: `backend/tests/test_portfolio.py` (partial — valuation tests)
- Create: `backend/portfolio_service.py` (partial — `get_fx_usd_nis`, `get_live_quote`, `value_holding`)

- [ ] **Step 1: Write the failing valuation unit tests**

Create `backend/tests/test_portfolio.py`:

```python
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `backend\.venv\Scripts\python.exe -m pytest backend/tests/test_portfolio.py -q`
Expected: FAIL — `ModuleNotFoundError: No module named 'portfolio_service'`

- [ ] **Step 3: Create `backend/portfolio_service.py` with valuation core**

Create `backend/portfolio_service.py`:

```python
import yfinance as yf
from database import get_conn
from stock_service import tom_nash_recommendation, get_latest_price_info, get_year_high


def get_fx_usd_nis(override=None) -> float:
    """
    Return the USD→NIS exchange rate.
    Uses override if positive; else fetches live ILS=X; else falls back to
    the stored portfolio_config rate.
    """
    if override and override > 0:
        return float(override)
    try:
        hist = yf.Ticker("ILS=X").history(period="5d")
        return float(hist["Close"].dropna().iloc[-1])
    except Exception:
        with get_conn() as conn:
            row = conn.execute(
                "SELECT fx_usd_nis FROM portfolio_config WHERE id=1"
            ).fetchone()
        return row["fx_usd_nis"] if row else 3.6


def get_live_quote(symbol: str):
    """Fetch latest spot price for an untracked symbol. Returns None on failure."""
    try:
        hist = yf.Ticker(symbol).history(period="5d")
        return float(hist["Close"].dropna().iloc[-1])
    except Exception:
        return None


def _is_usd(symbol: str) -> bool:
    """Return True if symbol is priced in USD (not ILS/.TA)."""
    return not symbol.upper().endswith(".TA")


def value_holding(h: dict, fx: float) -> dict:
    """
    Compute NIS value and Tom weight for a single holding row.

    kind='value'    → value_nis is fixed; symbol (optional) supplies Tom weight
                      if the symbol is tracked.
    kind='quantity' → shares × price × (fx if USD).
                      Tracked symbol: stored price + weight.
                      Untracked symbol: live quote, no weight.
    .TA symbols are treated as ILS; all others as USD.
    Returns: {value_nis, native_price, currency, tom_action, tom_weight, note}
    """
    kind   = h["kind"]
    symbol = h.get("symbol")
    tom_action, tom_weight, native_price, note = None, None, None, None

    if kind == "value":
        value_nis = float(h["value_nis"] or 0)
        currency  = "NIS"

        if symbol:
            with get_conn() as conn:
                tracked = conn.execute(
                    "SELECT 1 FROM stocks WHERE symbol=?", (symbol,)
                ).fetchone()
            if tracked:
                price_info = get_latest_price_info(symbol)
                year_high  = get_year_high(symbol)
                last_close = price_info["last_close"] if price_info else None
                rec = tom_nash_recommendation(last_close, year_high)
                tom_action, tom_weight = rec["action"], rec["weight"]

    else:   # kind == "quantity"
        if not symbol or h.get("quantity") is None:
            return {
                "value_nis": 0.0, "native_price": None, "currency": None,
                "tom_action": None, "tom_weight": None,
                "note": "Missing symbol or quantity",
            }

        quantity   = float(h["quantity"])
        is_usd     = _is_usd(symbol)
        currency   = "USD" if is_usd else "ILS"

        with get_conn() as conn:
            tracked = conn.execute(
                "SELECT 1 FROM stocks WHERE symbol=?", (symbol,)
            ).fetchone()

        if tracked:
            price_info = get_latest_price_info(symbol)
            year_high  = get_year_high(symbol)
            if price_info:
                last_close   = price_info["last_close"]
                native_price = last_close
                value_nis    = quantity * last_close * (fx if is_usd else 1.0)
                rec = tom_nash_recommendation(last_close, year_high)
                tom_action, tom_weight = rec["action"], rec["weight"]
            else:
                value_nis = 0.0
                note      = "No price data"
        else:
            native_price = get_live_quote(symbol)
            if native_price is not None:
                value_nis = quantity * native_price * (fx if is_usd else 1.0)
            else:
                value_nis = 0.0
                note      = "Price unavailable"

    return {
        "value_nis":    round(value_nis, 2),
        "native_price": round(native_price, 4) if native_price is not None else None,
        "currency":     currency,
        "tom_action":   tom_action,
        "tom_weight":   tom_weight,
        "note":         note,
    }
```

- [ ] **Step 4: Run valuation tests to verify they pass**

Run: `backend\.venv\Scripts\python.exe -m pytest backend/tests/test_portfolio.py -q`
Expected: `6 passed`

- [ ] **Step 5: Run full suite**

Run: `backend\.venv\Scripts\python.exe -m pytest backend/tests -q`
Expected: `17 passed`

---

## Task 3: `portfolio_service.py` — `portfolio_summary` and `buy_recommendation` (TDD)

**Files:**
- Modify: `backend/tests/test_portfolio.py` (append new tests)
- Modify: `backend/portfolio_service.py` (append two functions)

- [ ] **Step 1: Append summary and recommendation tests to `backend/tests/test_portfolio.py`**

Append to the end of `backend/tests/test_portfolio.py`:

```python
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
        {"id": 1, "bucket": "indexes", "label": "QQQ", "tom_weight": 1.0, "tom_action": "DCA"},
        {"id": 2, "bucket": "stocks",  "label": "TSLA","tom_weight": 2.0, "tom_action": "2xDCA"},
        {"id": 3, "bucket": "crypto",  "label": "IBIT","tom_weight": None,"tom_action": None},
    ]
    targets = {"indexes": 40, "stocks": 55, "crypto": 5}
    result = buy_recommendation(7000, targets, holdings, fx=3.6)
    assert result["by_bucket"]["indexes"]["budget"] == 2800.0
    assert result["by_bucket"]["stocks"]["budget"]  == 3850.0
    assert result["by_bucket"]["crypto"]["budget"]  == 350.0
```

- [ ] **Step 2: Run to verify the new tests fail**

Run: `backend\.venv\Scripts\python.exe -m pytest backend/tests/test_portfolio.py -q`
Expected: FAIL — `ImportError: cannot import name 'portfolio_summary'`

- [ ] **Step 3: Append `portfolio_summary` and `buy_recommendation` to `backend/portfolio_service.py`**

Append to the end of `backend/portfolio_service.py`:

```python

def portfolio_summary(fx: float) -> dict:
    """
    Value all holdings, compute per-bucket totals/percentages/gaps vs targets,
    and return the grand total. fx = USD→NIS rate.
    """
    with get_conn() as conn:
        rows   = [dict(r) for r in conn.execute(
            "SELECT * FROM holdings ORDER BY bucket, sort_order"
        ).fetchall()]
        config = dict(conn.execute(
            "SELECT * FROM portfolio_config WHERE id=1"
        ).fetchone() or {})

    targets = {
        "indexes": config.get("target_indexes", 40),
        "stocks":  config.get("target_stocks",  55),
        "crypto":  config.get("target_crypto",   5),
    }

    bucket_totals = {b: 0.0 for b in targets}
    valued = []
    for h in rows:
        v = value_holding(h, fx)
        h.update(v)
        valued.append(h)
        b = h["bucket"]
        if b in bucket_totals:
            bucket_totals[b] += h["value_nis"]

    grand_total = sum(bucket_totals.values())

    buckets = {}
    for b, target_pct in targets.items():
        val = bucket_totals[b]
        current_pct = (val / grand_total * 100) if grand_total > 0 else 0.0
        gap_pct     = current_pct - target_pct
        gap_nis     = val - (grand_total * target_pct / 100) if grand_total > 0 else 0.0
        buckets[b] = {
            "value_nis":   round(val, 2),
            "current_pct": round(current_pct, 2),
            "target_pct":  float(target_pct),
            "gap_pct":     round(gap_pct, 2),
            "gap_nis":     round(gap_nis, 2),
        }

    return {
        "holdings":    valued,
        "buckets":     buckets,
        "grand_total": round(grand_total, 2),
        "fx":          fx,
        "config":      config,
    }


def buy_recommendation(budget: float, targets: dict, holdings_valued: list, fx: float) -> dict:
    """
    Distribute budget across buckets by target %, then within each bucket
    by Tom weight (missing weight treated as 1.0, flagged with used_baseline=True).
    """
    by_bucket = {b: [] for b in targets}
    for h in holdings_valued:
        b = h.get("bucket")
        if b in by_bucket:
            by_bucket[b].append(h)

    result = {}
    for bucket, target_pct in targets.items():
        bucket_budget = round(budget * target_pct / 100, 2)
        holdings_in   = by_bucket[bucket]

        if not holdings_in:
            result[bucket] = {"budget": bucket_budget, "holdings": []}
            continue

        weights    = [h.get("tom_weight") or 1.0 for h in holdings_in]
        weight_sum = sum(weights)

        recs = []
        for h, w in zip(holdings_in, weights):
            amount = (bucket_budget * w / weight_sum) if weight_sum > 0 else (bucket_budget / len(holdings_in))
            recs.append({
                "id":           h["id"],
                "label":        h["label"],
                "tom_action":   h.get("tom_action"),
                "tom_weight":   h.get("tom_weight"),
                "used_baseline": h.get("tom_weight") is None,
                "amount_nis":   round(amount, 2),
            })

        result[bucket] = {"budget": bucket_budget, "holdings": recs}

    return {"total_budget": budget, "by_bucket": result}
```

- [ ] **Step 4: Run all portfolio unit tests**

Run: `backend\.venv\Scripts\python.exe -m pytest backend/tests/test_portfolio.py -q`
Expected: `12 passed`

- [ ] **Step 5: Run full suite**

Run: `backend\.venv\Scripts\python.exe -m pytest backend/tests -q`
Expected: `23 passed`

---

## Task 4: `portfolio_service.py` — seed data

**Files:**
- Modify: `backend/portfolio_service.py` (append `seed_portfolio_data`)
- Modify: `backend/main.py` (startup event)

- [ ] **Step 1: Append `seed_portfolio_data` to `backend/portfolio_service.py`**

Append to the end of `backend/portfolio_service.py`:

```python

def seed_portfolio_data():
    """Insert the user's initial holdings and config if the holdings table is empty."""
    with get_conn() as conn:
        if conn.execute("SELECT COUNT(*) FROM holdings").fetchone()[0] > 0:
            return   # already seeded or user has entered data

        holdings = [
            # bucket,    label,       kind,       symbol,        qty,   val_nis, order
            ("indexes", "Nasdaq",    "value",    "QQQ",         None,  71800.0, 0),
            ("indexes", "S&P 500",   "value",    "VOO",         None,  53750.0, 1),
            ("indexes", "TA-125",    "value",    "^TA125.TA",   None,  27850.0, 2),
            ("stocks",  "TSLA",      "quantity", "TSLA",        28.0,  None,    0),
            ("stocks",  "AMD",       "quantity", "AMD",         21.0,  None,    1),
            ("stocks",  "PLTR",      "quantity", "PLTR",        40.0,  None,    2),
            ("stocks",  "NVDA",      "quantity", "NVDA",        17.0,  None,    3),
            ("stocks",  "VRT",       "quantity", "VRT",          2.0,  None,    4),
            ("stocks",  "ANET",      "quantity", "ANET",         3.0,  None,    5),
            ("crypto",  "IBIT",      "quantity", "IBIT",        88.0,  None,    0),
            ("crypto",  "ETHA",      "quantity", "ETHA",        41.0,  None,    1),
            ("crypto",  "BMNR",      "quantity", "BMNR",        13.0,  None,    2),
        ]
        conn.executemany(
            """INSERT INTO holdings
               (bucket, label, kind, symbol, quantity, value_nis, sort_order)
               VALUES (?,?,?,?,?,?,?)""",
            holdings,
        )
        conn.execute(
            """UPDATE portfolio_config
               SET target_indexes=40, target_stocks=55, target_crypto=5,
                   monthly_budget=7000, fx_usd_nis=2.9439
               WHERE id=1"""
        )
```

- [ ] **Step 2: Update the startup event in `backend/main.py`**

In `backend/main.py`, replace the existing startup handler:
```python
@app.on_event("startup")
async def startup():
    init_db()
```
with:
```python
@app.on_event("startup")
async def startup():
    init_db()
    import portfolio_service as _ps
    _ps.seed_portfolio_data()
```

- [ ] **Step 3: Verify seed runs on a fresh DB**

Run:
```
backend\.venv\Scripts\python.exe -c "
import os, database, portfolio_service
# Use a throw-away DB to test seeding
database.DB_PATH = 'data/test_seed.db'
database.init_db()
portfolio_service.seed_portfolio_data()
with database.get_conn() as conn:
    n = conn.execute('SELECT COUNT(*) FROM holdings').fetchone()[0]
    cfg = dict(conn.execute('SELECT * FROM portfolio_config WHERE id=1').fetchone())
print('holdings seeded:', n)
print('config:', cfg)
import os; os.remove('data/test_seed.db')
"
```
Expected: `holdings seeded: 12` and config with `target_stocks: 55, monthly_budget: 7000`.

- [ ] **Step 4: Run full suite**

Run: `backend\.venv\Scripts\python.exe -m pytest backend/tests -q`
Expected: `23 passed`

---

## Task 5: API endpoints + integration tests (TDD)

**Files:**
- Create: `backend/tests/test_portfolio_api.py`
- Modify: `backend/main.py`

- [ ] **Step 1: Write the failing integration tests**

Create `backend/tests/test_portfolio_api.py`:

```python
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
```

- [ ] **Step 2: Run to verify tests fail**

Run: `backend\.venv\Scripts\python.exe -m pytest backend/tests/test_portfolio_api.py -q`
Expected: FAIL — `404 Not Found` (endpoints don't exist yet).

- [ ] **Step 3: Add Pydantic models and portfolio endpoints to `backend/main.py`**

In `backend/main.py`, add `import portfolio_service` right after the existing `from database import init_db, get_conn` line:
```python
import portfolio_service
```

After the existing `class ReorderRequest(BaseModel):` block (around line 62), add:
```python

class HoldingRequest(BaseModel):
    bucket: str
    label: str
    kind: str
    symbol: Optional[str] = None
    quantity: Optional[float] = None
    value_nis: Optional[float] = None


class ConfigRequest(BaseModel):
    target_indexes: float
    target_stocks: float
    target_crypto: float
    monthly_budget: float
    fx_usd_nis: Optional[float] = None
```

At the **end** of `backend/main.py`, before the `if __name__ == "__main__":` block, add:

```python

# ── Portfolio endpoints ────────────────────────────────────────────────────────

@app.get("/api/portfolio")
async def get_portfolio(fx: Optional[float] = None):
    fx_rate = portfolio_service.get_fx_usd_nis(fx)
    return portfolio_service.portfolio_summary(fx_rate)


@app.get("/api/portfolio/recommendation")
async def get_portfolio_recommendation(budget: Optional[float] = None, fx: Optional[float] = None):
    with get_conn() as conn:
        config = dict(conn.execute(
            "SELECT * FROM portfolio_config WHERE id=1"
        ).fetchone() or {})
    fx_rate  = portfolio_service.get_fx_usd_nis(fx)
    b        = budget if budget is not None else config.get("monthly_budget", 7000)
    targets  = {
        "indexes": config.get("target_indexes", 40),
        "stocks":  config.get("target_stocks",  55),
        "crypto":  config.get("target_crypto",   5),
    }
    summary = portfolio_service.portfolio_summary(fx_rate)
    return portfolio_service.buy_recommendation(b, targets, summary["holdings"], fx_rate)


@app.post("/api/holdings")
async def add_holding(req: HoldingRequest):
    if req.bucket not in ("indexes", "stocks", "crypto"):
        raise HTTPException(status_code=400, detail="bucket must be indexes, stocks, or crypto")
    if req.kind not in ("quantity", "value"):
        raise HTTPException(status_code=400, detail="kind must be quantity or value")
    if req.kind == "quantity" and (not req.symbol or req.quantity is None):
        raise HTTPException(status_code=400, detail="quantity holdings require symbol and quantity")
    if req.kind == "value" and req.value_nis is None:
        raise HTTPException(status_code=400, detail="value holdings require value_nis")

    with get_conn() as conn:
        max_order = conn.execute(
            "SELECT COALESCE(MAX(sort_order), -1) FROM holdings WHERE bucket=?",
            (req.bucket,)
        ).fetchone()[0]
        conn.execute(
            """INSERT INTO holdings
               (bucket, label, kind, symbol, quantity, value_nis, sort_order)
               VALUES (?,?,?,?,?,?,?)""",
            (req.bucket, req.label, req.kind, req.symbol,
             req.quantity, req.value_nis, max_order + 1),
        )
        hid = conn.execute("SELECT last_insert_rowid() AS id").fetchone()["id"]
    return {"status": "ok", "id": hid}


@app.put("/api/holdings/{holding_id}")
async def update_holding(holding_id: int, req: HoldingRequest):
    if req.bucket not in ("indexes", "stocks", "crypto"):
        raise HTTPException(status_code=400, detail="bucket must be indexes, stocks, or crypto")
    if req.kind not in ("quantity", "value"):
        raise HTTPException(status_code=400, detail="kind must be quantity or value")
    if req.kind == "quantity" and (not req.symbol or req.quantity is None):
        raise HTTPException(status_code=400, detail="quantity holdings require symbol and quantity")
    if req.kind == "value" and req.value_nis is None:
        raise HTTPException(status_code=400, detail="value holdings require value_nis")

    with get_conn() as conn:
        if not conn.execute("SELECT 1 FROM holdings WHERE id=?", (holding_id,)).fetchone():
            raise HTTPException(status_code=404, detail=f"Holding {holding_id} not found")
        conn.execute(
            """UPDATE holdings
               SET bucket=?, label=?, kind=?, symbol=?, quantity=?, value_nis=?
               WHERE id=?""",
            (req.bucket, req.label, req.kind, req.symbol,
             req.quantity, req.value_nis, holding_id),
        )
    return {"status": "ok"}


@app.delete("/api/holdings/{holding_id}")
async def delete_holding(holding_id: int):
    with get_conn() as conn:
        conn.execute("DELETE FROM holdings WHERE id=?", (holding_id,))
    return {"status": "ok"}


@app.put("/api/portfolio/config")
async def update_portfolio_config(req: ConfigRequest):
    with get_conn() as conn:
        if req.fx_usd_nis is not None:
            conn.execute(
                """UPDATE portfolio_config
                   SET target_indexes=?, target_stocks=?, target_crypto=?,
                       monthly_budget=?, fx_usd_nis=?
                   WHERE id=1""",
                (req.target_indexes, req.target_stocks, req.target_crypto,
                 req.monthly_budget, req.fx_usd_nis),
            )
        else:
            conn.execute(
                """UPDATE portfolio_config
                   SET target_indexes=?, target_stocks=?, target_crypto=?,
                       monthly_budget=?
                   WHERE id=1""",
                (req.target_indexes, req.target_stocks, req.target_crypto,
                 req.monthly_budget),
            )
    return {"status": "ok"}
```

- [ ] **Step 4: Run integration tests**

Run: `backend\.venv\Scripts\python.exe -m pytest backend/tests/test_portfolio_api.py -q`
Expected: `6 passed`

- [ ] **Step 5: Run full suite**

Run: `backend\.venv\Scripts\python.exe -m pytest backend/tests -q`
Expected: `29 passed`

---

## Task 6: Frontend HTML — Portfolio tab

**Files:**
- Modify: `static/index.html`

- [ ] **Step 1: Add Portfolio tab nav button**

In `static/index.html`, find the existing `<li>` for the Manage Stocks tab (around line 44):
```html
    <li class="nav-item">
      <button class="nav-link" data-tab="manage">
        <i class="bi bi-sliders me-1"></i>Manage Stocks
      </button>
    </li>
```
Insert a new `<li>` IMMEDIATELY AFTER it:
```html
    <li class="nav-item">
      <button class="nav-link" data-tab="portfolio">
        <i class="bi bi-pie-chart-fill me-1"></i>Portfolio
      </button>
    </li>
```

- [ ] **Step 2: Add the Portfolio tab pane**

In `static/index.html`, find the comment `<!-- Toast container -->` (near the end, before the `<script>` tags) and insert the entire Portfolio tab pane HTML **before** it:

```html
<!-- Portfolio Tab -->
<div id="tab-portfolio" class="tab-pane container-fluid px-3 pt-3 d-none">

  <!-- Config bar -->
  <div class="card mb-3">
    <div class="card-header fw-semibold d-flex justify-content-between align-items-center">
      <span><i class="bi bi-sliders me-1"></i>Portfolio Settings</span>
      <div class="d-flex gap-2">
        <div id="cfg-sum-warning" class="text-warning small d-none align-self-center">
          <i class="bi bi-exclamation-triangle me-1"></i>Targets must sum to 100
        </div>
        <button class="btn btn-sm btn-outline-success" id="btn-save-config">Save</button>
      </div>
    </div>
    <div class="card-body py-2">
      <div class="row g-2 align-items-end flex-wrap">
        <div class="col-auto">
          <label class="form-label small fw-semibold mb-1">Indexes %</label>
          <input type="number" class="form-control form-control-sm" id="cfg-indexes" style="width:80px" min="0" max="100">
        </div>
        <div class="col-auto">
          <label class="form-label small fw-semibold mb-1">Stocks %</label>
          <input type="number" class="form-control form-control-sm" id="cfg-stocks" style="width:80px" min="0" max="100">
        </div>
        <div class="col-auto">
          <label class="form-label small fw-semibold mb-1">Crypto %</label>
          <input type="number" class="form-control form-control-sm" id="cfg-crypto" style="width:80px" min="0" max="100">
        </div>
        <div class="col-auto">
          <label class="form-label small fw-semibold mb-1">Monthly Budget (NIS)</label>
          <input type="number" class="form-control form-control-sm" id="cfg-budget" style="width:130px">
        </div>
        <div class="col-auto">
          <label class="form-label small fw-semibold mb-1">
            USD→NIS <span class="text-muted small" id="fx-live-label"></span>
          </label>
          <input type="number" class="form-control form-control-sm" id="cfg-fx"
                 step="0.001" style="width:110px" placeholder="override">
        </div>
      </div>
    </div>
  </div>

  <!-- Loading -->
  <div id="portfolio-loading" class="text-center py-5 text-muted">
    <div class="spinner-border spinner-border-sm me-2"></div>Loading portfolio…
  </div>

  <!-- Main content -->
  <div id="portfolio-content" class="d-none">

    <!-- Charts row -->
    <div class="row g-3 mb-3">
      <div class="col-lg-8">
        <div class="card h-100">
          <div class="card-header fw-semibold">
            <i class="bi bi-bar-chart-fill me-1"></i>Allocation vs Target
          </div>
          <div class="card-body p-2">
            <canvas id="chart-allocation" height="90"></canvas>
          </div>
        </div>
      </div>
      <div class="col-lg-4">
        <div class="card h-100">
          <div class="card-header fw-semibold">
            <i class="bi bi-pie-chart-fill me-1"></i>Current Split
          </div>
          <div class="card-body p-2 d-flex align-items-center justify-content-center">
            <canvas id="chart-donut" style="max-height:220px;max-width:220px"></canvas>
          </div>
        </div>
      </div>
    </div>

    <!-- Bucket summary cards -->
    <div class="row g-3 mb-3" id="bucket-cards"></div>

    <!-- Buy recommendation -->
    <div class="card mb-3">
      <div class="card-header fw-semibold d-flex justify-content-between align-items-center">
        <span><i class="bi bi-cash-coin me-1"></i>Monthly Buy Recommendation</span>
        <div class="d-flex align-items-center gap-2">
          <label class="small fw-semibold mb-0">Budget (NIS)</label>
          <input type="number" class="form-control form-control-sm" id="rec-budget" style="width:120px">
          <button class="btn btn-sm btn-outline-primary" id="btn-calc-rec">Calculate</button>
        </div>
      </div>
      <div class="card-body p-0" id="rec-body"></div>
    </div>

    <!-- Holdings detail -->
    <div class="card mb-3">
      <div class="card-header fw-semibold d-flex justify-content-between align-items-center">
        <span><i class="bi bi-table me-1"></i>Holdings Detail</span>
        <button class="btn btn-sm btn-success" id="btn-add-holding">
          <i class="bi bi-plus-circle me-1"></i>Add
        </button>
      </div>
      <div class="table-responsive">
        <table class="table table-hover align-middle mb-0 small" id="holdings-table">
          <thead class="table-dark">
            <tr>
              <th>Bucket</th><th>Label</th><th>Kind</th>
              <th>Qty / NIS</th><th>Price</th><th>Value (NIS)</th>
              <th>% Bucket</th><th>% Total</th>
              <th>Tom</th><th>Weight</th><th></th>
            </tr>
          </thead>
          <tbody id="holdings-tbody"></tbody>
        </table>
      </div>
    </div>

  </div><!-- /portfolio-content -->
</div><!-- /tab-portfolio -->

<!-- Add / Edit holding modal -->
<div class="modal fade" id="holdingModal" tabindex="-1">
  <div class="modal-dialog">
    <div class="modal-content">
      <div class="modal-header">
        <h5 class="modal-title" id="holdingModalTitle">Add Holding</h5>
        <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
      </div>
      <div class="modal-body">
        <input type="hidden" id="modal-holding-id">
        <div class="mb-3">
          <label class="form-label small fw-semibold">Bucket</label>
          <select class="form-select" id="modal-bucket">
            <option value="indexes">Indexes</option>
            <option value="stocks">Stocks</option>
            <option value="crypto">Crypto</option>
          </select>
        </div>
        <div class="mb-3">
          <label class="form-label small fw-semibold">Label</label>
          <input type="text" class="form-control" id="modal-label" placeholder="e.g. TSLA, Nasdaq">
        </div>
        <div class="mb-3">
          <label class="form-label small fw-semibold">Kind</label>
          <select class="form-select" id="modal-kind">
            <option value="quantity">Quantity (auto-valued from price)</option>
            <option value="value">Value (fixed NIS amount)</option>
          </select>
        </div>
        <div class="mb-3">
          <label class="form-label small fw-semibold">
            Symbol <span class="text-muted">(required for Quantity; optional for Value → supplies Tom weight)</span>
          </label>
          <input type="text" class="form-control text-uppercase" id="modal-symbol" placeholder="e.g. TSLA, QQQ">
        </div>
        <div id="modal-qty-group" class="mb-3">
          <label class="form-label small fw-semibold">Quantity (shares/units)</label>
          <input type="number" class="form-control" id="modal-quantity" step="any" min="0">
        </div>
        <div id="modal-val-group" class="mb-3 d-none">
          <label class="form-label small fw-semibold">Value (NIS)</label>
          <input type="number" class="form-control" id="modal-value-nis" step="any" min="0">
        </div>
        <div id="modal-error" class="alert alert-danger py-2 small d-none"></div>
      </div>
      <div class="modal-footer">
        <button class="btn btn-secondary" data-bs-dismiss="modal">Cancel</button>
        <button class="btn btn-success" id="btn-save-holding">Save</button>
      </div>
    </div>
  </div>
</div>
```

- [ ] **Step 3: Checkpoint — open the browser, confirm the Portfolio tab appears in the nav and clicking it shows the loading spinner (no JS yet).**

---

## Task 7: Frontend JS — Portfolio tab logic

**Files:**
- Modify: `static/js/app.js`

### Step 1 — Wire up the tab switch

- [ ] In `switchTab` (around line 47-49), add:
```javascript
  if (tab === 'portfolio') loadPortfolio();
```
immediately after `if (tab === 'dashboard') loadDashboard();`

### Step 2 — Append all portfolio functions after the existing `showToast` function (end of file)

- [ ] Append the following to the **end** of `static/js/app.js`:

```javascript

// ── Portfolio ─────────────────────────────────────────────────────────────────

let portfolioChartAlloc = null;
let portfolioChartDonut = null;
let portfolioData = null;   // last loaded summary

async function loadPortfolio() {
  show('portfolio-loading');
  hide('portfolio-content');
  try {
    const fxOverride = parseFloat(document.getElementById('cfg-fx').value) || undefined;
    const url = fxOverride ? `/api/portfolio?fx=${fxOverride}` : '/api/portfolio';
    portfolioData = await apiFetch(url);
    renderPortfolioConfig(portfolioData.config, portfolioData.fx);
    renderBucketCards(portfolioData.buckets, portfolioData.grand_total);
    renderAllocationChart(portfolioData.buckets);
    renderDonutChart(portfolioData.buckets);
    renderHoldingsTable(portfolioData.holdings, portfolioData.buckets, portfolioData.grand_total);
    // Load recommendation with config budget as default
    document.getElementById('rec-budget').value = portfolioData.config.monthly_budget || 7000;
    await loadRecommendation();
    hide('portfolio-loading');
    show('portfolio-content');
  } catch (e) {
    showToast('Failed to load portfolio: ' + e.message, 'danger');
    hide('portfolio-loading');
  }
}

function renderPortfolioConfig(cfg, liveFx) {
  document.getElementById('cfg-indexes').value = cfg.target_indexes ?? 40;
  document.getElementById('cfg-stocks').value  = cfg.target_stocks  ?? 55;
  document.getElementById('cfg-crypto').value  = cfg.target_crypto  ?? 5;
  document.getElementById('cfg-budget').value  = cfg.monthly_budget ?? 7000;
  document.getElementById('fx-live-label').textContent = `(live: ${Number(liveFx).toFixed(4)})`;
  // Show stored override only if it differs from live
  if (cfg.fx_usd_nis && Math.abs(cfg.fx_usd_nis - liveFx) > 0.0001) {
    document.getElementById('cfg-fx').value = cfg.fx_usd_nis;
  }
}

function renderBucketCards(buckets, grandTotal) {
  const labels = { indexes: 'Indexes', stocks: 'Stocks', crypto: 'Crypto' };
  const icons  = { indexes: 'bi-bar-chart-steps', stocks: 'bi-graph-up-arrow', crypto: 'bi-currency-bitcoin' };
  const wrap   = document.getElementById('bucket-cards');
  wrap.innerHTML = Object.entries(buckets).map(([key, b]) => {
    const gapCls  = b.gap_pct > 0 ? 'text-success' : b.gap_pct < 0 ? 'text-danger' : 'text-muted';
    const gapSign = b.gap_pct > 0 ? '+' : '';
    const gapNisSgn = b.gap_nis > 0 ? '+' : '';
    return `
      <div class="col-md-4">
        <div class="card h-100 portfolio-bucket-card">
          <div class="card-body">
            <div class="d-flex align-items-center gap-2 mb-2">
              <i class="bi ${icons[key]} fs-5 text-muted"></i>
              <span class="fw-bold">${labels[key]}</span>
            </div>
            <div class="fs-4 fw-bold">₪${Number(b.value_nis).toLocaleString(undefined,{maximumFractionDigits:0})}</div>
            <div class="small text-muted mb-1">${b.current_pct.toFixed(1)}% of portfolio · target ${b.target_pct}%</div>
            <div class="small ${gapCls} fw-semibold">
              Gap: ${gapSign}${b.gap_pct.toFixed(1)}pp
              (${gapNisSgn}₪${Math.abs(b.gap_nis).toLocaleString(undefined,{maximumFractionDigits:0})})
            </div>
          </div>
        </div>
      </div>`;
  }).join('');
}

function renderAllocationChart(buckets) {
  const ctx = document.getElementById('chart-allocation').getContext('2d');
  if (portfolioChartAlloc) { portfolioChartAlloc.destroy(); portfolioChartAlloc = null; }
  const labels  = ['Indexes', 'Stocks', 'Crypto'];
  const current = Object.values(buckets).map(b => b.current_pct);
  const target  = Object.values(buckets).map(b => b.target_pct);
  portfolioChartAlloc = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        { label: 'Current %', data: current, backgroundColor: 'rgba(13,110,253,0.7)', borderRadius: 4 },
        { label: 'Target %',  data: target,  backgroundColor: 'rgba(108,117,125,0.4)', borderRadius: 4 },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: true,
      plugins: { legend: { position: 'top' } },
      scales: {
        y: { beginAtZero: true, max: 100, ticks: { callback: v => v + '%' } },
      },
    },
  });
}

function renderDonutChart(buckets) {
  const ctx = document.getElementById('chart-donut').getContext('2d');
  if (portfolioChartDonut) { portfolioChartDonut.destroy(); portfolioChartDonut = null; }
  const labels = ['Indexes', 'Stocks', 'Crypto'];
  const values = Object.values(buckets).map(b => b.value_nis);
  portfolioChartDonut = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels,
      datasets: [{
        data: values,
        backgroundColor: ['rgba(13,110,253,0.8)', 'rgba(25,135,84,0.8)', 'rgba(255,193,7,0.85)'],
        borderWidth: 2,
      }],
    },
    options: {
      responsive: true, maintainAspectRatio: true,
      plugins: {
        legend: { position: 'bottom', labels: { font: { size: 12 } } },
        tooltip: {
          callbacks: {
            label: ctx => {
              const val = ctx.parsed;
              const total = ctx.dataset.data.reduce((a, b) => a + b, 0);
              const pct = total > 0 ? (val / total * 100).toFixed(1) : 0;
              return ` ₪${Number(val).toLocaleString(undefined,{maximumFractionDigits:0})} (${pct}%)`;
            },
          },
        },
      },
    },
  });
}

async function loadRecommendation() {
  const budget = parseFloat(document.getElementById('rec-budget').value) || 7000;
  const fxOverride = parseFloat(document.getElementById('cfg-fx').value) || undefined;
  const url = `/api/portfolio/recommendation?budget=${budget}` + (fxOverride ? `&fx=${fxOverride}` : '');
  try {
    const data = await apiFetch(url);
    renderRecommendation(data);
  } catch (e) {
    document.getElementById('rec-body').innerHTML =
      `<div class="p-3 text-danger small">Failed to load recommendation: ${e.message}</div>`;
  }
}

function renderRecommendation(data) {
  const bucketLabels = { indexes: 'Indexes', stocks: 'Stocks', crypto: 'Crypto' };
  const body = document.getElementById('rec-body');
  body.innerHTML = `
    <table class="table table-sm align-middle mb-0 small">
      <thead class="table-secondary">
        <tr><th>Bucket / Holding</th><th>Tom</th><th>Weight</th><th class="text-end">NIS</th></tr>
      </thead>
      <tbody>
        ${Object.entries(data.by_bucket).map(([key, bkt]) => {
          const rows = (bkt.holdings || []).map(h => `
            <tr>
              <td class="ps-4 text-muted">${h.label}${h.used_baseline ? ' <span class="badge bg-secondary ms-1" title="No Tom weight; using baseline 1×">1×*</span>' : ''}</td>
              <td>${h.tom_action ? tomNashCell(h.tom_action) : '<span class="text-muted">—</span>'}</td>
              <td>${h.tom_weight != null ? h.tom_weight.toFixed(1) : '<span class="text-muted">—</span>'}</td>
              <td class="text-end fw-semibold">₪${Number(h.amount_nis).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})}</td>
            </tr>`).join('');
          return `
            <tr class="table-light">
              <td class="fw-bold">${bucketLabels[key] || key}</td>
              <td colspan="2" class="text-muted small">Budget: ₪${Number(bkt.budget).toLocaleString(undefined,{maximumFractionDigits:0})}</td>
              <td class="text-end fw-bold">₪${Number(bkt.budget).toLocaleString(undefined,{maximumFractionDigits:0})}</td>
            </tr>${rows}`;
        }).join('')}
      </tbody>
      <tfoot class="table-dark">
        <tr>
          <td colspan="3" class="fw-bold">Total</td>
          <td class="text-end fw-bold">₪${Number(data.total_budget).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})}</td>
        </tr>
      </tfoot>
    </table>`;
}

function renderHoldingsTable(holdings, buckets, grandTotal) {
  const bucketTotals = {};
  Object.entries(buckets).forEach(([k, b]) => { bucketTotals[k] = b.value_nis; });
  const bucketLabels = { indexes: 'Indexes', stocks: 'Stocks', crypto: 'Crypto' };

  const tbody = document.getElementById('holdings-tbody');
  tbody.innerHTML = holdings.map(h => {
    const bucketTotal = bucketTotals[h.bucket] || 1;
    const pctBucket   = bucketTotal > 0 ? (h.value_nis / bucketTotal * 100) : 0;
    const pctTotal    = grandTotal   > 0 ? (h.value_nis / grandTotal   * 100) : 0;
    const qtyOrVal    = h.kind === 'quantity'
      ? (h.quantity != null ? `${h.quantity} units` : '—')
      : `₪${Number(h.value_nis).toLocaleString(undefined,{maximumFractionDigits:0})}`;
    const price = h.native_price != null
      ? `${currencySymbol(h.currency)}${Number(h.native_price).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:4})}`
      : '—';
    const noteHtml = h.note ? ` <span class="badge bg-warning text-dark ms-1" title="${h.note}">!</span>` : '';

    return `<tr>
      <td><span class="badge bg-secondary">${bucketLabels[h.bucket] || h.bucket}</span></td>
      <td class="fw-semibold">${h.label}${noteHtml}</td>
      <td class="text-muted small">${h.kind}</td>
      <td class="small">${qtyOrVal}</td>
      <td class="small text-muted">${price}</td>
      <td class="fw-semibold">₪${Number(h.value_nis).toLocaleString(undefined,{minimumFractionDigits:0,maximumFractionDigits:0})}</td>
      <td class="small">${pctBucket.toFixed(1)}%</td>
      <td class="small">${pctTotal.toFixed(1)}%</td>
      <td>${h.tom_action ? tomNashCell(h.tom_action) : '<span class="text-muted small">—</span>'}</td>
      <td>${h.tom_weight != null ? `<span class="dca-weight ${h.tom_weight >= 2 ? 'dca-weight-high' : h.tom_weight <= 0.5 ? 'dca-weight-low' : 'dca-weight-mid'}">${h.tom_weight.toFixed(1)}</span>` : '<span class="text-muted small">—</span>'}</td>
      <td class="text-end">
        <button class="btn btn-sm btn-outline-secondary me-1" onclick="openEditHolding(${h.id})" title="Edit">
          <i class="bi bi-pencil"></i>
        </button>
        <button class="btn btn-sm btn-outline-danger" onclick="deleteHolding(${h.id})" title="Delete">
          <i class="bi bi-trash3"></i>
        </button>
      </td>
    </tr>`;
  }).join('');
}

// ── Config save ───────────────────────────────────────────────────────────────

async function savePortfolioConfig() {
  const idx    = parseFloat(document.getElementById('cfg-indexes').value);
  const stk    = parseFloat(document.getElementById('cfg-stocks').value);
  const cry    = parseFloat(document.getElementById('cfg-crypto').value);
  const budget = parseFloat(document.getElementById('cfg-budget').value);
  const fxRaw  = document.getElementById('cfg-fx').value.trim();
  const fx     = fxRaw ? parseFloat(fxRaw) : null;

  const warn = document.getElementById('cfg-sum-warning');
  if (Math.abs(idx + stk + cry - 100) > 0.01) {
    warn.classList.remove('d-none');
    return;
  }
  warn.classList.add('d-none');

  try {
    await apiFetch('/api/portfolio/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target_indexes: idx, target_stocks: stk, target_crypto: cry,
        monthly_budget: budget, fx_usd_nis: fx,
      }),
    });
    showToast('Settings saved.', 'success');
    loadPortfolio();
  } catch (e) {
    showToast('Failed to save settings: ' + e.message, 'danger');
  }
}

// ── Holdings CRUD ─────────────────────────────────────────────────────────────

function openAddHolding() {
  document.getElementById('holdingModalTitle').textContent = 'Add Holding';
  document.getElementById('modal-holding-id').value = '';
  document.getElementById('modal-bucket').value   = 'stocks';
  document.getElementById('modal-label').value    = '';
  document.getElementById('modal-kind').value     = 'quantity';
  document.getElementById('modal-symbol').value   = '';
  document.getElementById('modal-quantity').value = '';
  document.getElementById('modal-value-nis').value = '';
  document.getElementById('modal-error').classList.add('d-none');
  updateModalKindFields();
  new bootstrap.Modal(document.getElementById('holdingModal')).show();
}

function openEditHolding(holdingId) {
  if (!portfolioData) return;
  const h = portfolioData.holdings.find(x => x.id === holdingId);
  if (!h) return;
  document.getElementById('holdingModalTitle').textContent = 'Edit Holding';
  document.getElementById('modal-holding-id').value  = h.id;
  document.getElementById('modal-bucket').value      = h.bucket;
  document.getElementById('modal-label').value       = h.label;
  document.getElementById('modal-kind').value        = h.kind;
  document.getElementById('modal-symbol').value      = h.symbol || '';
  document.getElementById('modal-quantity').value    = h.quantity ?? '';
  document.getElementById('modal-value-nis').value   = h.value_nis ?? '';
  document.getElementById('modal-error').classList.add('d-none');
  updateModalKindFields();
  new bootstrap.Modal(document.getElementById('holdingModal')).show();
}

function updateModalKindFields() {
  const isQty = document.getElementById('modal-kind').value === 'quantity';
  document.getElementById('modal-qty-group').classList.toggle('d-none', !isQty);
  document.getElementById('modal-val-group').classList.toggle('d-none',  isQty);
}

async function saveHolding() {
  const hid    = document.getElementById('modal-holding-id').value;
  const bucket = document.getElementById('modal-bucket').value;
  const label  = document.getElementById('modal-label').value.trim();
  const kind   = document.getElementById('modal-kind').value;
  const symbol = document.getElementById('modal-symbol').value.trim().toUpperCase() || null;
  const qty    = parseFloat(document.getElementById('modal-quantity').value) || null;
  const valNis = parseFloat(document.getElementById('modal-value-nis').value) || null;

  const errEl = document.getElementById('modal-error');
  errEl.classList.add('d-none');

  if (!label) { errEl.textContent = 'Label is required.'; errEl.classList.remove('d-none'); return; }

  const body = { bucket, label, kind, symbol, quantity: qty, value_nis: valNis };
  const url    = hid ? `/api/holdings/${hid}` : '/api/holdings';
  const method = hid ? 'PUT' : 'POST';

  try {
    await apiFetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    bootstrap.Modal.getInstance(document.getElementById('holdingModal'))?.hide();
    showToast(hid ? 'Holding updated.' : 'Holding added.', 'success');
    loadPortfolio();
  } catch (e) {
    errEl.textContent = e.message;
    errEl.classList.remove('d-none');
  }
}

async function deleteHolding(hid) {
  if (!confirm('Remove this holding?')) return;
  try {
    await apiFetch(`/api/holdings/${hid}`, { method: 'DELETE' });
    showToast('Holding removed.', 'secondary');
    loadPortfolio();
  } catch (e) {
    showToast('Failed to remove holding: ' + e.message, 'danger');
  }
}
```

### Step 3 — Wire up button event listeners

- [ ] In the `DOMContentLoaded` handler (around line 15-33 of `app.js`), append the following inside the existing handler body, after all existing `addEventListener` calls:

```javascript
  // Portfolio tab
  document.getElementById('btn-save-config')?.addEventListener('click', savePortfolioConfig);
  document.getElementById('btn-calc-rec')?.addEventListener('click', loadRecommendation);
  document.getElementById('btn-add-holding')?.addEventListener('click', openAddHolding);
  document.getElementById('btn-save-holding')?.addEventListener('click', saveHolding);
  document.getElementById('modal-kind')?.addEventListener('change', updateModalKindFields);
```

- [ ] **Step 4: Checkpoint** — run the full backend suite to confirm no imports broke.

Run: `backend\.venv\Scripts\python.exe -m pytest backend/tests -q`
Expected: `29 passed`

---

## Task 8: Frontend CSS

**Files:**
- Modify: `static/css/styles.css`

- [ ] **Step 1: Append portfolio styles**

Append to the end of `static/css/styles.css`:

```css
/* ── Portfolio tab ─────────────────────────────────────────────── */
.portfolio-bucket-card {
  border-left: 4px solid #0d6efd;
  transition: box-shadow 0.15s;
}
.portfolio-bucket-card:hover {
  box-shadow: 0 2px 8px rgba(0,0,0,0.12);
}
#holdings-table td, #holdings-table th { white-space: nowrap; }
#rec-body table td, #rec-body table th { padding: 0.35rem 0.6rem; }
```

---

## Task 9: E2E verification + documentation

**Files:**
- Modify: `CHANGELOG.md`
- Modify: project memory

### E2E steps

- [ ] **Step 1: Start the app**

Run (background): `backend\.venv\Scripts\python.exe backend\main.py`

- [ ] **Step 2: Open the browser and navigate to `http://localhost:8088`**

Confirm:
- **Portfolio** tab appears in the nav alongside Dashboard and Manage Stocks.
- Clicking Portfolio loads the holdings and shows all three sections (config bar, charts, buy recommendation, holdings table).
- The seeded 12 holdings appear in the Holdings Detail table.
- Allocation chart shows three bars: Indexes/Stocks/Crypto current vs target.
- Donut shows proportional slices.
- Buy recommendation shows per-bucket and per-ticker NIS amounts using live Tom weights.
- **Add** button opens the modal; adding a value holding reloads the tab with the new row.
- **Edit** pencil opens the modal pre-filled; saving updates the row.
- **Delete** removes the row after confirmation.
- Config bar: changing budgets and hitting Save reloads with new numbers.
- FX override field: entering a rate and reloading uses that rate.

- [ ] **Step 3: Verify the API directly**

Run:
```
backend\.venv\Scripts\python.exe -c "
import urllib.request, json
data = json.load(urllib.request.urlopen('http://localhost:8088/api/portfolio'))
print('grand_total:', data['grand_total'])
print('buckets:', {k: v['current_pct'] for k,v in data['buckets'].items()})
"
```
Expected: grand_total is non-zero; three buckets with current_pct values.

- [ ] **Step 4: Run the full test suite one final time**

Run: `backend\.venv\Scripts\python.exe -m pytest backend/tests -q`
Expected: `29 passed`

- [ ] **Step 5: Update `CHANGELOG.md`**

In `CHANGELOG.md`, prepend to the `## [Unreleased]` section:

```markdown
### Added (Portfolio tab)
- **Portfolio tab** — third app tab for current holdings. Holdings are stored as
  either quantity rows (auto-valued via stored price × FX) or fixed-NIS value rows.
  Three buckets: Indexes, Stocks, Crypto.
- **Allocation vs Target** — grouped bar chart and donut showing current split vs
  40/55/5 targets; per-bucket cards with gap in pp and NIS.
- **Buy recommendation** — monthly budget distributed by bucket targets then within
  each bucket by live Tom weights (missing weight → baseline 1×, flagged).
- **Holdings detail** — sortable table; add/edit/delete via modal.
- **Config bar** — editable target %, monthly budget, USD→NIS FX with live fetch
  and override.
- Seeded initial holdings: Nasdaq 71,800 / S&P 53,750 / TA-125 27,850 (NIS);
  TSLA 28 / AMD 21 / PLTR 40 / NVDA 17 / VRT 2 / ANET 3 (qty);
  IBIT 88 / ETHA 41 / BMNR 13 (qty, hybrid live-quote).
- New backend: `backend/portfolio_service.py` (`value_holding`, `portfolio_summary`,
  `buy_recommendation`, `seed_portfolio_data`).
- 6 new API endpoints: `GET /api/portfolio`, `GET /api/portfolio/recommendation`,
  `POST/PUT/DELETE /api/holdings/{id}`, `PUT /api/portfolio/config`.
- 18 new tests in `backend/tests/test_portfolio.py` + `test_portfolio_api.py`.

### Notes
- Transaction journal/ledger and over-time trend charts are deferred (next phase).
```

- [ ] **Step 6: Update project memory `project_stock_analyzer.md`**

Add under "Features built":
```
- Portfolio tab: current holdings (quantity=live-priced, value=fixed NIS), 3 buckets (indexes/stocks/crypto), allocation vs 40/55/5 targets with charts, monthly buy recommendation using live Tom weights, per-holding CRUD. `backend/portfolio_service.py`; 6 new endpoints. Seeded with user's initial holdings. Future: transaction journal, over-time trends.
```

---

## Self-Review

**Spec coverage:**
- §3 Valuation rules → Task 2 (`value_holding`, `_is_usd`, hybrid paths)
- §4 DB model → Task 1 (exact columns, `CHECK(id=1)`, INSERT OR IGNORE)
- §5 portfolio_service functions → Tasks 2, 3, 4
- §6 API endpoints (6 routes, Pydantic validation, 400/404 errors) → Task 5
- §7 Frontend (config bar, allocation+drift, recommendation, holdings detail, modal) → Tasks 6, 7, 8
- §8 Seed data (12 holdings + config) → Task 4
- §9 Edge handling (quote failure→note, FX fallback, missing weight→1.0) → Task 2 (value_holding note field), Task 3 (buy_recommendation baseline)
- §10 Testing (unit + API integration, temp DB, monkeypatched network) → Tasks 2, 3, 5
- §11 Docs → Task 9

**Placeholder scan:** None found — all code blocks are complete and runnable.

**Type consistency:** `value_holding` returns `{value_nis, native_price, currency, tom_action, tom_weight, note}` in Task 2; `portfolio_summary` calls it and spreads the result into each holding dict in Task 3; `renderHoldingsTable` reads `h.tom_action`, `h.tom_weight`, `h.value_nis`, `h.native_price`, `h.currency`, `h.note` in Task 7 — all consistent. `buy_recommendation` returns `{total_budget, by_bucket: {budget, holdings: [{id,label,tom_action,tom_weight,used_baseline,amount_nis}]}}` in Task 3; `renderRecommendation` reads same fields in Task 7 — consistent.
