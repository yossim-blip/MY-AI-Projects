# DCA Recommendation Columns Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a numeric `WEIGHT` column (2.0 / 1.0 / 0.5) and a clearer `2× (buy) / 1× / ½×` action display to the dashboard, driven by the existing 52-week-high DCA tier logic, computed only from stored closing prices.

**Architecture:** A single backend source of truth (`tom_nash_recommendation`) returns both the action string and a numeric weight from `(last_close, year_high)`. `tom_nash_signal` becomes a thin wrapper (preserves existing behavior). `/api/stocks` adds a `dca_weight` field. The frontend adds one sortable column reading that field and refines the existing `TOM NASH` cell's display labels. No schema changes, no new endpoints, no external fetch.

**Tech Stack:** Python 3 / FastAPI (backend), vanilla JS + Bootstrap 5 (frontend), pytest + FastAPI TestClient (tests). venv at `backend/.venv`.

---

## Notes for the implementer

- **This project is NOT a git repository.** Ignore `git commit` steps from the parent skill; instead each task ends with a **Checkpoint** (run tests / eyeball output). If you want history, run `git init` first — optional, not required.
- **Always use the project venv** for Python commands: `backend\.venv\Scripts\python.exe`. On the PowerShell shell, paths use backslashes.
- The pure recommendation functions touch **no** database and **no** network, so unit tests are fast and offline.

---

## File Structure

| File | Responsibility | Action |
|------|----------------|--------|
| `backend/stock_service.py` | DCA tier → `{action, weight}` source of truth; `tom_nash_signal` wrapper | Modify (`tom_nash_signal` at lines 166-190) |
| `backend/main.py` | Serialize `dca_weight` into `/api/stocks` rows | Modify (`list_stocks`, line 108) |
| `backend/tests/conftest.py` | Put `backend/` on `sys.path` for imports | Create |
| `backend/tests/test_dca.py` | Unit tests for `tom_nash_recommendation` + regression for `tom_nash_signal` | Create |
| `backend/tests/test_api_stocks.py` | Integration: `/api/stocks` exposes `dca_weight` matching the rule | Create |
| `backend/requirements.txt` | Add `pytest`, `httpx` (TestClient dep) | Modify |
| `static/index.html` | Add `WEIGHT` column header | Modify (thead, after line 72) |
| `static/js/app.js` | Render `WEIGHT` cell + refine `tomNashCell` labels | Modify (`renderTableBody` ~line 207, `tomNashCell` lines 273-282) |
| `static/css/styles.css` | Style for the weight cell | Modify (append) |
| `CHANGELOG.md` | Record the change | Create |
| project memory `project_stock_analyzer.md` | Note new columns + future budget phase | Modify |

---

## Task 1: Set up pytest in the venv

**Files:**
- Modify: `backend/requirements.txt`
- Create: `backend/tests/conftest.py`

- [ ] **Step 1: Add test deps to requirements**

Append these two lines to `backend/requirements.txt`:

```
pytest
httpx
```

- [ ] **Step 2: Install them into the venv**

Run (PowerShell):
```
backend\.venv\Scripts\python.exe -m pip install pytest httpx
```
Expected: `Successfully installed ... pytest-... httpx-...` (or "Requirement already satisfied").

- [ ] **Step 3: Create the conftest so tests can import backend modules**

Create `backend/tests/conftest.py`:
```python
"""Make backend/ importable from tests (so `import stock_service` works)."""
import os
import sys

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)
```

- [ ] **Step 4: Checkpoint — confirm pytest runs (collects 0 tests)**

Run:
```
backend\.venv\Scripts\python.exe -m pytest backend/tests -q
```
Expected: `no tests ran` (exit code 5 is fine) — confirms pytest and the conftest load without import errors.

---

## Task 2: Backend recommendation source of truth (TDD)

**Files:**
- Create: `backend/tests/test_dca.py`
- Modify: `backend/stock_service.py` (lines 166-190)

- [ ] **Step 1: Write the failing tests**

Create `backend/tests/test_dca.py`:
```python
from stock_service import tom_nash_recommendation, tom_nash_signal


def test_deep_dip_is_double():
    # 25% below high -> buy double
    rec = tom_nash_recommendation(last_close=75.0, year_high=100.0)
    assert rec == {"action": "2xDCA", "weight": 2.0}


def test_exactly_minus_20_is_double():
    # boundary: -20% is inclusive of 2x
    rec = tom_nash_recommendation(last_close=80.0, year_high=100.0)
    assert rec == {"action": "2xDCA", "weight": 2.0}


def test_mid_range_is_baseline():
    # -12% -> 1x
    rec = tom_nash_recommendation(last_close=88.0, year_high=100.0)
    assert rec == {"action": "DCA", "weight": 1.0}


def test_exactly_minus_5_is_half():
    # boundary: -5% is inclusive of half
    rec = tom_nash_recommendation(last_close=95.0, year_high=100.0)
    assert rec == {"action": "1/2 DCA", "weight": 0.5}


def test_near_high_is_half():
    # -2% -> half
    rec = tom_nash_recommendation(last_close=98.0, year_high=100.0)
    assert rec == {"action": "1/2 DCA", "weight": 0.5}


def test_none_close_is_unknown():
    assert tom_nash_recommendation(last_close=None, year_high=100.0) == {
        "action": None, "weight": None}


def test_none_high_is_unknown():
    assert tom_nash_recommendation(last_close=50.0, year_high=None) == {
        "action": None, "weight": None}


def test_zero_high_is_unknown():
    assert tom_nash_recommendation(last_close=50.0, year_high=0) == {
        "action": None, "weight": None}


def test_signal_wrapper_preserves_strings():
    # regression: tom_nash_signal must still return the original strings
    assert tom_nash_signal(75.0, 100.0) == "2xDCA"
    assert tom_nash_signal(88.0, 100.0) == "DCA"
    assert tom_nash_signal(98.0, 100.0) == "1/2 DCA"
    assert tom_nash_signal(None, 100.0) is None
```

- [ ] **Step 2: Run tests to verify they fail**

Run:
```
backend\.venv\Scripts\python.exe -m pytest backend/tests/test_dca.py -q
```
Expected: FAIL — `ImportError: cannot import name 'tom_nash_recommendation'`.

- [ ] **Step 3: Implement the source of truth**

In `backend/stock_service.py`, **replace** the entire current `tom_nash_signal` function (lines 166-190) with:
```python
def tom_nash_recommendation(last_close: float, year_high: float) -> dict:
    """
    Tom Nash DCA recommendation based on distance from the 52-week high.

    Single source of truth for both the action label and the numeric weight
    (the multiplier a future budget feature applies per stock).

    Thresholds (distance of last close from the rolling 52-week high):
      <= -20%  -> "2xDCA",   weight 2.0   (price 20%+ below high -> buy double)
      >=  -5%  -> "1/2 DCA", weight 0.5   (within 5% of high     -> buy half)
      between  -> "DCA",     weight 1.0   (normal baseline)

    Returns {"action": <str|None>, "weight": <float|None>}.
    Action/weight are None when data is missing or year_high is 0.
    """
    DOUBLE_DCA_THRESHOLD = -20   # % below year high -> buy double
    HALF_DCA_THRESHOLD   = -5    # % below year high -> buy half

    if last_close is None or year_high is None or year_high == 0:
        return {"action": None, "weight": None}

    dist_pct = (last_close - year_high) / year_high * 100   # always <= 0

    if dist_pct <= DOUBLE_DCA_THRESHOLD:
        return {"action": "2xDCA", "weight": 2.0}
    elif dist_pct >= HALF_DCA_THRESHOLD:
        return {"action": "1/2 DCA", "weight": 0.5}
    else:
        return {"action": "DCA", "weight": 1.0}


def tom_nash_signal(last_close: float, year_high: float) -> str | None:
    """Backward-compatible wrapper: returns just the action string."""
    return tom_nash_recommendation(last_close, year_high)["action"]
```

- [ ] **Step 4: Run tests to verify they pass**

Run:
```
backend\.venv\Scripts\python.exe -m pytest backend/tests/test_dca.py -q
```
Expected: PASS — 9 passed.

- [ ] **Step 5: Checkpoint** — all unit tests green; `tom_nash_signal` regression included.

---

## Task 3: Expose `dca_weight` in the API (TDD via TestClient)

**Files:**
- Create: `backend/tests/test_api_stocks.py`
- Modify: `backend/main.py` (imports at lines 16-24; `list_stocks` line 108)

- [ ] **Step 1: Write the failing integration test**

Create `backend/tests/test_api_stocks.py`:
```python
"""Integration: /api/stocks must expose dca_weight matching the DCA rule.

Seeds two synthetic price rows for a throwaway symbol directly via the app's
own DB connection (no network), then asserts the serialized row.
"""
from fastapi.testclient import TestClient

import database
from main import app
from stock_service import tom_nash_recommendation

TEST_SYMBOL = "__DCATEST__"


def _seed():
    database.init_db()
    with database.get_conn() as conn:
        conn.execute("DELETE FROM stocks WHERE symbol = ?", (TEST_SYMBOL,))
        conn.execute("DELETE FROM prices WHERE symbol = ?", (TEST_SYMBOL,))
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


def _cleanup():
    with database.get_conn() as conn:
        conn.execute("DELETE FROM stocks WHERE symbol = ?", (TEST_SYMBOL,))
        conn.execute("DELETE FROM prices WHERE symbol = ?", (TEST_SYMBOL,))


def test_api_stocks_exposes_dca_weight():
    _seed()
    try:
        client = TestClient(app)
        rows = client.get("/api/stocks").json()
        row = next(r for r in rows if r["symbol"] == TEST_SYMBOL)
        assert "dca_weight" in row
        expected = tom_nash_recommendation(row["last_close"], row["year_high"])
        assert row["dca_weight"] == expected["weight"]
        assert row["tom_nash"] == expected["action"]
        assert row["dca_weight"] == 2.0
    finally:
        _cleanup()
```

- [ ] **Step 2: Run it to verify it fails**

Run:
```
backend\.venv\Scripts\python.exe -m pytest backend/tests/test_api_stocks.py -q
```
Expected: FAIL — `KeyError: 'dca_weight'` (or assertion that key is missing).

- [ ] **Step 3: Update the import in `main.py`**

In `backend/main.py`, in the `from stock_service import (...)` block (lines 16-24), add `tom_nash_recommendation` to the imports (keep `tom_nash_signal` import too — harmless):
```python
from stock_service import (
    get_ticker_info,
    fetch_and_store_prices,
    get_latest_price_info,
    get_price_history,
    calculate_sma,
    get_year_high,
    tom_nash_signal,
    tom_nash_recommendation,
)
```

- [ ] **Step 4: Set `tom_nash` + `dca_weight` from the single source**

In `backend/main.py`, **replace** line 108:
```python
        stock["tom_nash"]      = tom_nash_signal(last_close, year_high)
```
with:
```python
        rec = tom_nash_recommendation(last_close, year_high)
        stock["tom_nash"]      = rec["action"]
        stock["dca_weight"]    = rec["weight"]
```

- [ ] **Step 5: Run the integration test to verify it passes**

Run:
```
backend\.venv\Scripts\python.exe -m pytest backend/tests/test_api_stocks.py -q
```
Expected: PASS — 1 passed.

- [ ] **Step 6: Run the whole suite**

Run:
```
backend\.venv\Scripts\python.exe -m pytest backend/tests -q
```
Expected: PASS — 10 passed.

- [ ] **Step 7: Checkpoint** — API now serves `dca_weight`; full suite green.

---

## Task 4: Add the `WEIGHT` column header

**Files:**
- Modify: `static/index.html` (thead, after line 72)

- [ ] **Step 1: Insert the header cell**

In `static/index.html`, the `TOM NASH` header is at line 72:
```html
            <th class="sortable" data-col="tom_nash">TOM NASH <i class="bi bi-arrow-down-up sort-icon"></i></th>
```
Insert a new `<th>` immediately **after** that line:
```html
            <th class="sortable" data-col="dca_weight" title="DCA multiplier: 2.0 when ≥20% below the 52-week high (buy double), 0.5 when within 5% of the high (buy half), 1.0 otherwise. Multiply by your monthly budget.">WEIGHT <i class="bi bi-arrow-down-up sort-icon"></i></th>
```

- [ ] **Step 2: Checkpoint** — header order is now `… TOM NASH | WEIGHT | Last Date | Market`. (Body cell added in Task 5; column will be empty until then.)

---

## Task 5: Render the `WEIGHT` cell and refine the action display

**Files:**
- Modify: `static/js/app.js` (`renderTableBody` line 207; `tomNashCell` lines 273-282)

- [ ] **Step 1: Add the weight `<td>` to the row template**

In `static/js/app.js`, the row template has this line (line 207):
```javascript
      <td>${tomNashCell(s.tom_nash)}</td>
```
Insert a new cell immediately **after** it:
```javascript
      <td>${weightCell(s.dca_weight)}</td>
```

- [ ] **Step 2: Refine `tomNashCell` to show the clearer labels**

Replace the `tomNashCell` function (lines 273-282) with:
```javascript
function tomNashCell(signal) {
  if (!signal) return '<span class="text-muted small">N/A</span>';
  const cfg = {
    '2xDCA':   { cls: 'tom-nash-2x',   icon: 'bi-arrow-up-circle-fill',   label: '2× (buy)' },
    'DCA':     { cls: 'tom-nash-dca',  icon: 'bi-circle-fill',            label: '1×'       },
    '1/2 DCA': { cls: 'tom-nash-half', icon: 'bi-arrow-down-circle-fill', label: '½×'       },
  };
  const { cls, icon, label } = cfg[signal] || { cls: '', icon: 'bi-circle', label: signal };
  return `<span class="tom-nash-badge ${cls}"><i class="bi ${icon} me-1"></i>${label}</span>`;
}
```

- [ ] **Step 3: Add the `weightCell` helper**

Immediately **after** the `tomNashCell` function, add:
```javascript
function weightCell(weight) {
  if (weight == null) return '<span class="text-muted small">N/A</span>';
  const cls = weight >= 2 ? 'dca-weight-high'
            : weight <= 0.5 ? 'dca-weight-low'
            : 'dca-weight-mid';
  return `<span class="dca-weight ${cls}">${weight.toFixed(1)}</span>`;
}
```

- [ ] **Step 4: Checkpoint** — sorting works for free: `data-col="dca_weight"` is picked up by `setupSortHeaders`, and the generic numeric sort in `renderTableBody` (lines 181-190) already pushes `null` to the end. No sort code changes needed.

---

## Task 6: Style the weight cell

**Files:**
- Modify: `static/css/styles.css` (append)

- [ ] **Step 1: Append styles**

Add to the end of `static/css/styles.css`:
```css
/* ── DCA weight column ─────────────────────────────────────────── */
.dca-weight {
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.dca-weight-high { color: #198754; }   /* 2.0 — buy double (green)  */
.dca-weight-mid  { color: #6c757d; }   /* 1.0 — baseline   (grey)   */
.dca-weight-low  { color: #dc3545; }   /* 0.5 — buy half   (red)    */
```

- [ ] **Step 2: Checkpoint** — colors match the existing `tom-nash-*` badge conventions (green = buy more, red = buy less).

---

## Task 7: Manual end-to-end verification in the running app

**Files:** none (verification only)

- [ ] **Step 1: Start the server**

Run (background):
```
backend\.venv\Scripts\python.exe backend\main.py
```
Then open `http://localhost:8088`.

- [ ] **Step 2: Verify the dashboard**

Confirm on the Dashboard tab:
- A `WEIGHT` column appears between `TOM NASH` and `Last Date`.
- Rows showing `2× (buy)` have weight `2.0` (green); `1×` → `1.0` (grey); `½×` → `0.5` (red).
- Crypto/short-history rows show `N/A` in both `TOM NASH` and `WEIGHT`.
- Clicking the `WEIGHT` header sorts ascending, then descending, then resets; `N/A` rows sink to the bottom.

- [ ] **Step 3: Verify the API directly**

Run:
```
backend\.venv\Scripts\python.exe -c "import urllib.request, json; print(json.dumps(json.load(urllib.request.urlopen('http://localhost:8088/api/stocks'))[:1], indent=2))"
```
Expected: the first row's JSON contains both `tom_nash` and `dca_weight`.

- [ ] **Step 4: Stop the server** and checkpoint.

---

## Task 8: Documentation

**Files:**
- Create: `CHANGELOG.md`
- Modify: project memory `project_stock_analyzer.md`

- [ ] **Step 1: Create `CHANGELOG.md`**

Create `CHANGELOG.md` at the project root:
```markdown
# Changelog

## [Unreleased]

### Added
- **DCA recommendation columns** on the dashboard. A new numeric `WEIGHT`
  column (2.0 / 1.0 / 0.5) sits beside `TOM NASH`, derived from the stock's
  distance from its rolling 52-week high using the existing 3-tier rule
  (≥20% below high → 2.0 buy double; within 5% of high → 0.5 buy half;
  otherwise 1.0). The `TOM NASH` cell now renders the clearer
  `2× (buy) / 1× / ½×` labels. Computed entirely from stored closing prices;
  no new data sources.
- Backend `tom_nash_recommendation()` as the single source of truth for the
  action label and weight; `tom_nash_signal()` retained as a wrapper.
- pytest test suite under `backend/tests/` (unit + API integration).

### Notes
- Weight is a unitless multiplier. A future phase will let the user enter a
  monthly budget and distribute it across the watchlist using these weights.
```

- [ ] **Step 2: Update the project memory**

In `C:\Users\ymedina\.claude\projects\C--Users-ymedina-AI-Projects-My-Stock-Anayzer\memory\project_stock_analyzer.md`, under "Features built", add a bullet:
```
- DCA recommendation: dashboard WEIGHT column (2.0/1.0/0.5) + refined TOM NASH labels (2×/1×/½×), from `tom_nash_recommendation()`; future phase = monthly-budget distribution using the weights. Tests in `backend/tests/` (pytest, run via `backend\.venv\Scripts\python.exe -m pytest backend/tests`).
```

- [ ] **Step 3: Final checkpoint — run the full suite once more**

Run:
```
backend\.venv\Scripts\python.exe -m pytest backend/tests -q
```
Expected: PASS — 10 passed.

---

## Self-Review (completed by plan author)

- **Spec coverage:** rule table → Task 2; `dca_weight` in API → Task 3; `WEIGHT` column + refined display → Tasks 4-5; tooltip → Task 4 Step 1; null/`year_high=0` handling → Task 2 tests + `weightCell` N/A; pytest setup → Task 1; CHANGELOG + memory → Task 8. All spec sections mapped.
- **Placeholder scan:** no TBDs; every code step shows full code and exact commands.
- **Type consistency:** `tom_nash_recommendation` returns `{"action", "weight"}` everywhere; field name `dca_weight` consistent across `main.py`, both tests, `index.html` (`data-col`), and `app.js` (`s.dca_weight`, `weightCell`). Action strings `2xDCA / DCA / 1/2 DCA` preserved on the backend; display-only relabel in `tomNashCell`.
