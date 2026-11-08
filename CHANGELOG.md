# Changelog

## [Unreleased]

### Fixed (refresh failures were invisible)
- **Refresh All reported success even when every symbol failed.** The dashboard
  now shows a red toast listing failed symbols and the first error; the server
  also logs each failure.
- **Refresh endpoints blocked the whole server.** `/api/refresh-all` and
  `/api/stocks/{symbol}/refresh` are now sync handlers run in a worker thread.
- **`start.bat` left an orphaned uvicorn worker holding port 8088**, so requests
  could hit a stale server. It now kills the whole process tree (`taskkill /T`).

### Fixed (stale prices)
- **Prices stopped updating behind the corporate TLS-inspecting proxy.** yfinance
  uses curl_cffi, which ignores the Windows certificate store, so every Yahoo
  request failed and refreshes silently added 0 rows. All Yahoo calls now go
  through `stock_service.ticker()`, a shared session whose CA bundle combines
  certifi with the Windows ROOT/CA stores (TLS verification stays on).
- **Latest close could stay frozen at an intraday value.** Refresh now re-fetches
  the latest stored day and upserts it, so the final close replaces a partial one.
- Portfolio FX rate and live quotes use the same session (previously fell back
  to the stored FX rate).

### Added (Last Updated column)
- `stocks.last_updated` (auto-migrated), stamped with local time on each
  successful refresh; exposed by `GET /api/stocks` and shown as a sortable
  **Last Updated** column next to **Last Date** on the dashboard.
- Tests: `backend/tests/test_price_refresh.py`.

### Added (Portfolio tab)
- **Portfolio tab** — third app tab for current holdings. Holdings stored as
  quantity rows (auto-valued via stored price × FX) or fixed-NIS value rows.
  Three buckets: Indexes, Stocks, Crypto.
- **Allocation vs Target** — grouped bar chart and donut showing current split
  vs 40/55/5 targets; per-bucket cards with gap in pp and NIS.
- **Buy recommendation** — monthly budget distributed by bucket targets then
  within each bucket by live Tom weights (missing weight → baseline 1×, flagged).
- **Holdings detail** — full table with add/edit/delete via modal.
- **Config bar** — editable target %, monthly budget, USD→NIS FX with live
  fetch and override.
- Seeded initial holdings: Nasdaq 71,800 / S&P 53,750 / TA-125 27,850 NIS;
  TSLA 28 / AMD 21 / PLTR 40 / NVDA 17 / VRT 2 / ANET 3 (qty);
  IBIT 88 / ETHA 41 / BMNR 13 (qty, hybrid live-quote).
- New backend: `backend/portfolio_service.py` (`value_holding`,
  `portfolio_summary`, `buy_recommendation`, `seed_portfolio_data`).
- 6 new API endpoints: `GET /api/portfolio`, `GET /api/portfolio/recommendation`,
  `POST/PUT/DELETE /api/holdings/{id}`, `PUT /api/portfolio/config`.
- 17 new tests in `backend/tests/test_portfolio.py` + `test_portfolio_api.py`.

### Notes
- Transaction journal/ledger and over-time trend charts are deferred (next phase).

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
- pytest test suite under `backend/tests/` (unit + API integration), run via
  `backend\.venv\Scripts\python.exe -m pytest backend/tests`.

### Notes
- Weight is a unitless multiplier. A future phase will let the user enter a
  monthly budget and distribute it across the watchlist using these weights.
