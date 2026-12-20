# DCA Recommendation Columns — Design Spec

**Date:** 2026-06-07
**Author:** Yossi Medina (with Claude)
**Status:** Approved for planning
**Source methodology:** Tom Nash — Dollar-Cost Averaging + Double-Down strategy

---

## 1. Goal

Surface Tom Nash's DCA recommendation per tracked stock/index directly on the
dashboard, computed **only** from the daily closing-price history already stored
in the `prices` table. No fundamentals, no new external data source, no dollar
amounts.

Each stock gets a clear **action** (½× / 1× / 2×) and a numeric **weight**
(0.5 / 1.0 / 2.0). The weight is the multiplier the user will later apply to a
monthly budget to distribute contributions across the list (that budget feature
is a **future phase**, explicitly out of scope here).

## 2. Methodology (as implemented)

The recommendation is driven by the latest close vs the **rolling 52-week high**
(`get_year_high`, already point-in-time as of the latest stored close). Three
tiers — keeping the app's existing thresholds:

| Condition (distance from 52-week high) | Action label | Weight |
|----------------------------------------|--------------|--------|
| ≤ −20% (≥20% below high)               | `2× (buy)`   | 2.0    |
| between −20% and −5%                    | `1×`         | 1.0    |
| ≥ −5% (within 5% of high)              | `½×`         | 0.5    |
| no/insufficient data, or year_high = 0  | `—`          | `null` |

**Boundary rule:** `dist_pct ≤ -20` → 2×; `dist_pct ≥ -5` → ½×; strictly between
→ 1×. (Matches the existing `tom_nash_signal` thresholds exactly.)

Because the 52-week high is recomputed on every refresh, the guide's
"revert to baseline once the price recovers" behavior happens automatically —
there is no persisted strategy state.

## 3. Components & changes

### 3.1 Backend — `backend/stock_service.py`
- Introduce a **single source of truth** that returns both the action label and
  the numeric weight from `(last_close, year_high)`, so the dashboard and any
  future budget feature read identical values. Proposed:
  `tom_nash_recommendation(last_close, year_high) -> {"action", "weight"} | {"action": None, "weight": None}`.
- `tom_nash_signal()` is refactored to delegate to the new function (or kept as a
  thin wrapper) so existing behavior/payload key `tom_nash` is preserved.
- The label strings change to the clearer `2× (buy)` / `1×` / `½×` form; the
  `tom_nash` field continues to carry the action string.

### 3.2 Backend — `backend/main.py`
- In `list_stocks`, add `stock["dca_weight"]` (float or null) to each row's
  payload alongside the existing `tom_nash` field.

### 3.3 Frontend — `static/index.html`
- Keep the `TOM NASH` column header (per decision); its cell now renders the
  refined `2× (buy) / 1× / ½×` display.
- Add **one new sortable column `WEIGHT`** immediately after `TOM NASH`,
  rendering `dca_weight` (2.0 / 1.0 / 0.5 / —).
- Add a header tooltip on `WEIGHT` (and/or `TOM NASH`) explaining the rule.

### 3.4 Frontend — `static/js/app.js`
- Render the new `WEIGHT` cell and the refined action display.
- Add `weight` (`dca_weight`) to the sortable-column handling and any numeric
  sort/format helpers, consistent with existing columns.
- Apply existing color conventions (e.g. 2× = green/buy, ½× = muted/red) to the
  refined action display.

## 4. Data flow

`prices` table → `get_latest_price_info` + `get_year_high` (existing) →
`tom_nash_recommendation(last_close, year_high)` → `{action, weight}` →
serialized in `/api/stocks` as `tom_nash` + `dca_weight` → rendered as the
`TOM NASH` and `WEIGHT` columns.

No schema changes. No new endpoints. No migrations.

## 5. Error / edge handling

- Missing `last_close` or `year_high` (new ticker, crypto without enough
  history, or `year_high == 0`) → `action = —`, `weight = null`; cell shows `—`.
- Sorting by `WEIGHT` places `null` rows consistently (treated as lowest /
  end of list, matching how other null-valued numeric columns sort today).

## 6. Testing (mandatory per project guidelines)

- Set up **pytest** (no framework exists yet); add `backend/requirements` dev
  entry as needed.
- `backend/tests/test_dca.py` covering `tom_nash_recommendation`:
  - −25% below high → `2× (buy)`, weight 2.0
  - exactly −20% → 2× (boundary inclusive)
  - −12% (mid) → `1×`, weight 1.0
  - exactly −5% → `½×` (boundary inclusive)
  - −2% (near high) → `½×`, weight 0.5
  - `last_close=None` → `—`, weight None
  - `year_high=None` and `year_high=0` → `—`, weight None
- Confirm `tom_nash_signal` still returns its original strings (regression),
  or that its single caller is updated consistently.

## 7. Documentation

- Add a `CHANGELOG.md` entry describing the new DCA recommendation columns.
- Docstring on `tom_nash_recommendation` (rule + return shape).
- Update project memory (`project_stock_analyzer.md`) to note the DCA
  recommendation columns and the future budget-distribution phase.

## 8. Out of scope (future phase)

- Entering a monthly budget and distributing it across the watchlist using the
  weights.
- Fundamental-strength gating, position/cost-basis tracking, journaling,
  historical backtest outcomes — all deferred per scoping decisions.

## 9. Open assumptions

- The app is **not** a git repository, so the "commit the spec" step is skipped;
  the spec lives at `docs/superpowers/specs/`.
- Frequency/dollar amounts are intentionally absent in this phase — the weight is
  a unitless multiplier.
