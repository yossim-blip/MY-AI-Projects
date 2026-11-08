import os
import sys

# Allow imports from backend/ directory
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from typing import Optional, List
from datetime import datetime

from database import init_db, get_conn
import portfolio_service
from stock_service import (
    get_ticker_info,
    fetch_and_store_prices,
    get_latest_price_info,
    get_price_history,
    calculate_sma,
    get_year_high,
    tom_nash_recommendation,
)

STATIC_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "static")

app = FastAPI(title="Stock Analyzer API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
async def startup():
    init_db()
    import portfolio_service as _ps
    _ps.seed_portfolio_data()


# ── Static files ──────────────────────────────────────────────────────────────

app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/")
async def root():
    return FileResponse(os.path.join(STATIC_DIR, "index.html"))


# ── Models ────────────────────────────────────────────────────────────────────

class AddStockRequest(BaseModel):
    symbol: str
    market: Optional[str] = None
    currency: Optional[str] = None


class ReorderRequest(BaseModel):
    symbols: List[str]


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


# ── Endpoints ─────────────────────────────────────────────────────────────────

@app.get("/api/stocks")
async def list_stocks():
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM stocks ORDER BY sort_order ASC, symbol ASC").fetchall()

    result = []
    for row in rows:
        stock = dict(row)
        price_info = get_latest_price_info(stock["symbol"])
        if price_info:
            stock.update(price_info)
        else:
            stock.update({
                "last_date": None, "last_close": None,
                "prev_close": None, "change": None,
                "change_pct": None, "trend": None,
            })
        sma_150   = calculate_sma(stock["symbol"], 150)
        year_high = get_year_high(stock["symbol"])
        last_close = stock.get("last_close")

        # SMA Distance: ratio and gap between last close and SMA-150
        if sma_150 and last_close is not None:
            sma_gap = round(last_close - sma_150, 4)
            sma_dist_pct = round((sma_gap / sma_150) * 100, 2)
        else:
            sma_gap = sma_dist_pct = None

        # Distance from 1-Year High: ratio and gap between last close and year high
        if year_high and last_close is not None:
            high_gap = round(last_close - year_high, 4)
            high_dist_pct = round((high_gap / year_high) * 100, 2)
        else:
            high_gap = high_dist_pct = None

        stock["sma_150"]       = sma_150
        stock["year_high"]     = year_high
        stock["sma_gap"]       = sma_gap
        stock["sma_dist_pct"]  = sma_dist_pct
        stock["high_gap"]      = high_gap
        stock["high_dist_pct"] = high_dist_pct
        rec = tom_nash_recommendation(last_close, year_high)
        stock["tom_nash"]      = rec["action"]
        stock["dca_weight"]    = rec["weight"]
        result.append(stock)
    return result


@app.get("/api/stocks/lookup")
async def lookup_stock(symbol: str):
    """Look up a ticker symbol on Yahoo Finance and return its name, market and currency."""
    symbol = symbol.upper().strip()
    if not symbol:
        raise HTTPException(status_code=400, detail="Symbol is required.")
    try:
        info = get_ticker_info(symbol)
        if not info.get("name") or info["name"] == symbol:
            raise HTTPException(status_code=404, detail=f"Could not find a stock for symbol '{symbol}'. Please check the ticker.")
        return {"symbol": symbol, "name": info.get("name"), "market": info.get("market", ""), "currency": info.get("currency", "USD")}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=404, detail=f"Could not find '{symbol}': {str(e)}")


@app.post("/api/stocks")
async def add_stock(req: AddStockRequest):
    symbol = req.symbol.upper().strip()

    with get_conn() as conn:
        existing = conn.execute(
            "SELECT id FROM stocks WHERE symbol = ?", (symbol,)
        ).fetchone()
        if existing:
            raise HTTPException(status_code=400, detail=f"Stock {symbol} is already being tracked.")

    # Try to fetch ticker info from Yahoo Finance
    try:
        info = get_ticker_info(symbol)
    except Exception:
        info = {"name": symbol, "currency": "USD", "market": ""}

    market = req.market or info.get("market", "")
    currency = req.currency or info.get("currency", "USD")
    name = info.get("name", symbol)

    with get_conn() as conn:
        max_order = conn.execute("SELECT COALESCE(MAX(sort_order), -1) FROM stocks").fetchone()[0]
        conn.execute(
            "INSERT INTO stocks (symbol, market, currency, name, added_date, sort_order) VALUES (?, ?, ?, ?, ?, ?)",
            (symbol, market, currency, name, datetime.now().strftime("%Y-%m-%d"), max_order + 1),
        )

    # Fetch 1 year of history in the background (sync here for simplicity)
    try:
        new_records = fetch_and_store_prices(symbol)
    except Exception as e:
        new_records = 0
        print(f"Warning: Could not fetch prices for {symbol}: {e}")

    return {
        "status": "ok",
        "symbol": symbol,
        "name": name,
        "market": market,
        "currency": currency,
        "new_records": new_records,
    }


@app.delete("/api/stocks/{symbol}")
async def remove_stock(symbol: str):
    symbol = symbol.upper()
    with get_conn() as conn:
        conn.execute("DELETE FROM stocks WHERE symbol = ?", (symbol,))
        conn.execute("DELETE FROM prices WHERE symbol = ?", (symbol,))
    return {"status": "ok", "symbol": symbol}


# Refresh endpoints are plain `def` so FastAPI runs their blocking Yahoo calls in a
# worker thread instead of freezing the event loop (and every other request).
@app.post("/api/stocks/{symbol}/refresh")
def refresh_stock(symbol: str):
    symbol = symbol.upper()
    with get_conn() as conn:
        row = conn.execute("SELECT id FROM stocks WHERE symbol = ?", (symbol,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail=f"Stock {symbol} not found.")
    try:
        new_records = fetch_and_store_prices(symbol)
        price_info = get_latest_price_info(symbol)
        return {"status": "ok", "symbol": symbol, "new_records": new_records, "price": price_info}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/refresh-all")
def refresh_all():
    """Refresh every tracked stock. Returns {symbol: {status, new_records|error}};
    a failure for one symbol is reported (and logged) without aborting the rest."""
    with get_conn() as conn:
        rows = conn.execute("SELECT symbol FROM stocks").fetchall()

    results = {}
    for row in rows:
        symbol = row["symbol"]
        try:
            new_records = fetch_and_store_prices(symbol)
            results[symbol] = {"status": "ok", "new_records": new_records}
        except Exception as e:
            print(f"Refresh failed for {symbol}: {e}")
            results[symbol] = {"status": "error", "error": str(e)}

    return results


@app.patch("/api/stocks/{symbol}/separator")
async def toggle_separator(symbol: str):
    symbol = symbol.upper()
    with get_conn() as conn:
        row = conn.execute("SELECT group_after FROM stocks WHERE symbol = ?", (symbol,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail=f"Stock {symbol} not found.")
        new_val = 0 if row["group_after"] else 1
        conn.execute("UPDATE stocks SET group_after = ? WHERE symbol = ?", (new_val, symbol))
    return {"status": "ok", "symbol": symbol, "group_after": new_val}


@app.put("/api/stocks/reorder")
async def reorder_stocks(req: ReorderRequest):
    with get_conn() as conn:
        for i, symbol in enumerate(req.symbols):
            conn.execute(
                "UPDATE stocks SET sort_order = ? WHERE symbol = ?",
                (i, symbol.upper()),
            )
    return {"status": "ok"}


@app.get("/api/stocks/{symbol}/history")
async def get_history(symbol: str, days: int = 365):
    symbol = symbol.upper()
    with get_conn() as conn:
        row = conn.execute("SELECT id FROM stocks WHERE symbol = ?", (symbol,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail=f"Stock {symbol} not found.")
    history = get_price_history(symbol, days)
    return history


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
    fx_rate = portfolio_service.get_fx_usd_nis(fx)
    b       = budget if budget is not None else config.get("monthly_budget", 7000)
    targets = {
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


if __name__ == "__main__":
    import uvicorn
    port = int(os.environ.get("STOCK_PORT", 8088))
    uvicorn.run("main:app", host="0.0.0.0", port=port, reload=True)
