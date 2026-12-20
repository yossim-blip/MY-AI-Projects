# Portfolio (Holdings) Tab — Design Spec

**Date:** 2026-06-07
**Author:** Yossi Medina (with Claude)
**Status:** Approved for planning
**Builds on:** the DCA recommendation feature (`tom_nash_recommendation`, `dca_weight`)

---

## 1. Goal

Add a third app tab, **Portfolio**, that stores the user's current holdings, values them
in NIS, and analyzes the portfolio against a target allocation — all **current-state only**
(no time-series/history in this phase). It automates the manual budget-distribution we did by
hand: split a monthly budget across buckets, then within each bucket by live Tom weights.

## 2. Scope

**In scope (v1):**
- Persist holdings (per-row: a live-valued *quantity* or a fixed *NIS value*), grouped into
  three buckets: `indexes`, `stocks`, `crypto`.
- Editable portfolio config: target % per bucket, monthly budget, USD→NIS FX override.
- Three analysis views: current allocation + drift vs target; buy recommendation; per-holding detail.
- Seed the user's provided holdings + config as initial data.

**Out of scope (future phases):**
- Transaction **journal/ledger** and all over-time trend charts (await user-provided transaction history).
- Currencies other than USD and ILS.

## 3. Valuation rules (Hybrid)

A holding's NIS value and Tom weight are resolved as follows:

| Holding | Valuation | Tom weight |
|---------|-----------|------------|
| `quantity` row, symbol **is tracked** (in `stocks`) | `quantity × last_close × fx_if_USD` | `tom_nash_recommendation(last_close, year_high)` |
| `quantity` row, symbol **not tracked** | `quantity × live_quote × fx_if_USD` (price-only) | `None` (N/A) |
| `value` row | `value_nis` as given (price ignored) | from `symbol` if set & tracked, else `None` |

- FX applies only to USD-priced symbols. Symbols ending `.TA` (and `value` rows) are treated as
  NIS/ILS already → FX factor 1. Any other currency → flag as unsupported, FX factor 1, surface a note.
- `value` rows may carry an optional `symbol` used **only** to look up a Tom weight for the buy
  recommendation (its NIS value is still the fixed amount). This is how index holdings entered as NIS
  amounts still get a ½×/1× tilt via QQQ / VOO / ^TA125.TA.

## 4. Data model (new SQLite tables, in `database.py`)

### `holdings`
| column | type | notes |
|--------|------|-------|
| `id` | INTEGER PK AUTOINCREMENT | |
| `bucket` | TEXT NOT NULL | one of `indexes`, `stocks`, `crypto` |
| `label` | TEXT NOT NULL | display name |
| `kind` | TEXT NOT NULL | `quantity` or `value` |
| `symbol` | TEXT | nullable; ticker for valuation (quantity) and/or weight |
| `quantity` | REAL | nullable; for `quantity` rows |
| `value_nis` | REAL | nullable; for `value` rows |
| `sort_order` | INTEGER DEFAULT 0 | display order |

### `portfolio_config` (single row, `id` fixed = 1)
| column | type | default |
|--------|------|---------|
| `id` | INTEGER PK CHECK(id=1) | 1 |
| `target_indexes` | REAL | 40 |
| `target_stocks` | REAL | 55 |
| `target_crypto` | REAL | 5 |
| `monthly_budget` | REAL | 7000 |
| `fx_usd_nis` | REAL | 2.9439 |

`init_db()` creates both tables (idempotent) and inserts the default `portfolio_config` row if absent.
No changes to the existing `stocks`/`prices` tables.

## 5. Backend — `backend/portfolio_service.py` (new module)

Functions (pure where possible; network isolated for test monkeypatching):
- `get_fx_usd_nis(override: float | None) -> float` — return `override` if given/positive; else fetch
  live `ILS=X`; on failure fall back to the stored `portfolio_config.fx_usd_nis`.
- `get_live_quote(symbol: str) -> float | None` — latest spot price for an untracked symbol via
  yfinance; `None` on failure.
- `value_holding(h: dict, fx: float) -> dict` — returns
  `{"value_nis", "native_price", "currency", "tom_action", "tom_weight", "note"}`.
- `portfolio_summary(fx: float) -> dict` — every holding valued, plus per-bucket
  `{value_nis, current_pct, target_pct, gap_pct, gap_nis}`, grand total, and the `fx` used.
- `buy_recommendation(budget: float, targets: dict, holdings_valued: list, fx: float) -> dict` —
  per-bucket NIS = `budget × target_pct/100`; within each bucket, NIS per holding =
  `bucket_nis × weight / Σweights` where `weight = tom_weight or 1.0` (missing weight → baseline 1.0,
  flagged). Returns per-bucket and per-holding amounts.

`tom_nash_recommendation`, `get_latest_price_info`, `get_year_high` are reused from `stock_service.py`.

## 6. API endpoints (`backend/main.py`)

| method | path | purpose |
|--------|------|---------|
| GET | `/api/portfolio?fx=` | full summary (holdings valued + bucket analysis + fx + config) |
| GET | `/api/portfolio/recommendation?budget=&fx=` | buy plan; budget defaults to config |
| POST | `/api/holdings` | add a holding |
| PUT | `/api/holdings/{id}` | edit a holding |
| DELETE | `/api/holdings/{id}` | remove a holding |
| PUT | `/api/portfolio/config` | update targets / budget / fx override |

Request bodies validated with Pydantic models (`HoldingRequest`, `ConfigRequest`). `bucket` and `kind`
constrained to their allowed values; reject `quantity` rows without `symbol`+`quantity` and `value`
rows without `value_nis`.

## 7. Frontend (`static/index.html`, `static/js/app.js`, `static/css/styles.css`)

New `Portfolio` tab (button in `#mainTabs`, pane `#tab-portfolio`). Reuses existing Chart.js (already
loaded) and Bootstrap patterns. Sections:

1. **Config bar** — inputs for target % (indexes/stocks/crypto), monthly budget, and FX (live value
   shown with an override input). A non-blocking warning if targets don't sum to 100.
2. **Allocation + drift** — per-bucket cards/table: NIS value, current %, target %, gap (pp and NIS,
   color-coded over/under). A Chart.js doughnut (current split) and a current-vs-target grouped bar.
3. **Buy recommendation** — editable budget (defaults to config); renders per-bucket and per-ticker
   NIS amounts from live weights; flags holdings using the baseline (no Tom weight).
4. **Per-holding detail** — table: label, bucket, qty, native price, NIS value, % of bucket, % of
   total, Tom action/weight; with add / edit / delete controls.

JS helpers follow existing conventions (`apiFetch`, `fmtPrice`, `currencySymbol`, `showToast`).

## 8. Seed data (initial rows)

Inserted only if `holdings` is empty (so re-runs don't duplicate):

- **stocks** (quantity, tracked symbols): TSLA 28, AMD 21, PLTR 40, NVDA 17, VRT 2, ANET 3
- **crypto** (quantity, hybrid/untracked): IBIT 88, ETHA 41, BMNR 13
- **indexes** (value NIS, weight-mapped symbols): Nasdaq 71,800 → QQQ; S&P 500 53,750 → VOO;
  TA-125 27,850 → ^TA125.TA
- **config:** targets 40/55/5, monthly_budget 7000, fx_usd_nis 2.9439

## 9. Error / edge handling

- Untracked-symbol quote failure → holding shown with price/value `N/A` and a note; summary still renders
  (that holding contributes 0 to totals, clearly flagged).
- FX fetch failure → fall back to stored `fx_usd_nis`; surface which rate was used.
- Targets not summing to 100 → non-blocking warning; math still uses the entered values.
- Unsupported currency (not USD/ILS) → FX factor 1 + a note on the holding.
- Bucket with zero total weight in the recommendation → equal split among its holdings.

## 10. Testing

- **pytest units** (`backend/tests/test_portfolio.py`), no network:
  - `value_holding`: tracked quantity (USD → FX applied, weight present), untracked quantity
    (live quote monkeypatched, weight None), value row (fixed NIS, optional weight via symbol),
    `.TA` symbol (no FX).
  - `portfolio_summary`: bucket totals, current %, gap vs target, grand total.
  - `buy_recommendation`: weight-proportional within bucket; missing-weight baseline 1.0; zero-weight
    bucket equal split; bucket budget = budget × target%/100.
- **API integration** (`backend/tests/test_portfolio_api.py`) on a temp DB (monkeypatch `database.DB_PATH`,
  `get_live_quote`, and `get_fx_usd_nis`): seed a tracked stock + holdings, assert `/api/portfolio`
  bucket math and `/api/portfolio/recommendation` amounts; assert holdings CRUD round-trips.

## 11. Documentation

- `CHANGELOG.md` entry for the Portfolio tab.
- Docstrings on all `portfolio_service.py` functions and new endpoints.
- Update project memory with the tab, data model, and the deferred journal/trends phase.

## 12. Open assumptions

- Not a git repo → no commit steps; spec/plan live under `docs/superpowers/`.
- "Tracked" = symbol exists in the `stocks` table. Index `value` rows intentionally keep their symbols
  *untracked-for-valuation* (value is fixed) while still resolving a weight if that symbol is tracked.
- FX pair `ILS=X` returns NIS per 1 USD.
