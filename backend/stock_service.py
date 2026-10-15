import os
import ssl
import tempfile
from functools import lru_cache

import certifi
import yfinance as yf
from curl_cffi import requests as curl_requests
from datetime import datetime, timedelta, date
from database import get_conn

CA_BUNDLE_PATH = os.path.join(tempfile.gettempdir(), "stock-analyzer-ca-bundle.pem")


def build_ca_bundle(path: str = CA_BUNDLE_PATH) -> str:
    """
    Write a PEM bundle of certifi's CAs plus the Windows ROOT/CA certificate stores.

    yfinance talks to Yahoo through curl_cffi, which verifies TLS against its own
    bundle and ignores the OS store. Behind a TLS-inspecting corporate proxy that
    makes every request fail (self-signed cert in chain) and prices silently stop
    updating. Adding the OS-trusted roots fixes it without disabling verification.
    """
    with open(certifi.where(), encoding="utf-8") as f:
        pems = [f.read()]
    if hasattr(ssl, "enum_certificates"):  # Windows only
        for store in ("ROOT", "CA"):
            for der, encoding, _trust in ssl.enum_certificates(store):
                if encoding == "x509_asn":
                    pems.append(ssl.DER_cert_to_PEM_cert(der))
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(pems))
    return path


@lru_cache(maxsize=1)
def yf_session() -> curl_requests.Session:
    """Shared curl_cffi session for yfinance that trusts the OS certificate store."""
    return curl_requests.Session(impersonate="chrome", verify=build_ca_bundle())


def ticker(symbol: str) -> yf.Ticker:
    """yf.Ticker bound to the shared session. Use this for every Yahoo call."""
    return yf.Ticker(symbol, session=yf_session())


def get_ticker_info(symbol: str) -> dict:
    try:
        info = ticker(symbol).info
        return {
            "name": info.get("longName") or info.get("shortName") or symbol,
            "currency": info.get("currency", "USD"),
            "market": info.get("exchange", ""),
        }
    except Exception:
        return {"name": symbol, "currency": "USD", "market": ""}


def fetch_and_store_prices(symbol: str) -> int:
    """
    Fetch and store price history for a symbol.
    Keeps 2 years of daily closing data (730 calendar days).
    Handles two cases on every call:
      1. Backfill  — if the earliest stored date is more recent than 2 years ago,
                     fetch the missing older data going back to the 2-year mark.
      2. Forward   — re-fetch the last stored date (it may have been saved mid-session
                     with an intraday price) plus any new trading days up to today.
    Rows are upserted, so re-running is always safe and refreshes the latest close.
    On success stamps stocks.last_updated with the current local time.
    Returns the number of newly added trading days.
    """
    today         = date.today()
    two_years_ago = today - timedelta(days=730)

    with get_conn() as conn:
        row = conn.execute(
            "SELECT MIN(date) AS earliest, MAX(date) AS latest FROM prices WHERE symbol = ?",
            (symbol,),
        ).fetchone()
        earliest_str = row["earliest"]
        latest_str   = row["latest"]

    # Build list of (start, end) date ranges that need fetching
    ranges = []

    if earliest_str is None:
        # No data at all — fetch full 2 years in one go
        ranges.append((two_years_ago, today + timedelta(days=1)))
    else:
        earliest_dt = datetime.strptime(earliest_str, "%Y-%m-%d").date()
        latest_dt   = datetime.strptime(latest_str,   "%Y-%m-%d").date()

        # 1. Backfill older history if needed
        if earliest_dt > two_years_ago:
            ranges.append((two_years_ago, earliest_dt))

        # 2. Forward-fill: always include the latest stored day so a partial
        #    (intraday) close gets replaced by the final one.
        ranges.append((latest_dt, today + timedelta(days=1)))

    ticker_     = ticker(symbol)
    new_records = 0

    for start, end in ranges:
        df = ticker_.history(
            start=start.strftime("%Y-%m-%d"),
            end=end.strftime("%Y-%m-%d"),
            auto_adjust=True,
        )
        if df.empty:
            continue
        if df.index.tz is not None:
            df.index = df.index.tz_convert(None)

        with get_conn() as conn:
            for dt, r in df.iterrows():
                day = dt.strftime("%Y-%m-%d")
                try:
                    result = conn.execute(
                        """INSERT INTO prices
                               (symbol, date, open, high, low, close, volume)
                           VALUES (?, ?, ?, ?, ?, ?, ?)
                           ON CONFLICT(symbol, date) DO UPDATE SET
                               open = excluded.open, high = excluded.high,
                               low = excluded.low, close = excluded.close,
                               volume = excluded.volume""",
                        (
                            symbol, day,
                            float(r["Open"]),  float(r["High"]),
                            float(r["Low"]),   float(r["Close"]),
                            int(r.get("Volume", 0)),
                        ),
                    )
                    if result.rowcount > 0 and day != latest_str:
                        new_records += 1
                except Exception:
                    pass

    with get_conn() as conn:
        conn.execute(
            "UPDATE stocks SET last_updated = ? WHERE symbol = ?",
            (datetime.now().strftime("%Y-%m-%d %H:%M"), symbol),
        )

    return new_records


def get_latest_price_info(symbol: str) -> dict | None:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT date, close FROM prices WHERE symbol = ? ORDER BY date DESC LIMIT 2",
            (symbol,),
        ).fetchall()

    if not rows:
        return None

    latest_date = rows[0]["date"]
    latest_close = rows[0]["close"]
    prev_close = rows[1]["close"] if len(rows) > 1 else None

    change = None
    change_pct = None
    trend = "flat"

    if prev_close:
        change = latest_close - prev_close
        change_pct = (change / prev_close) * 100
        trend = "up" if change > 0 else "down" if change < 0 else "flat"

    return {
        "last_date": latest_date,
        "last_close": round(latest_close, 4),
        "prev_close": round(prev_close, 4) if prev_close else None,
        "change": round(change, 4) if change is not None else None,
        "change_pct": round(change_pct, 2) if change_pct is not None else None,
        "trend": trend,
    }


def get_year_high(symbol: str) -> float | None:
    """Return the highest closing price over the past 365 calendar days."""
    cutoff = (date.today() - timedelta(days=365)).strftime("%Y-%m-%d")
    with get_conn() as conn:
        row = conn.execute(
            "SELECT MAX(close) AS year_high FROM prices WHERE symbol = ? AND date >= ?",
            (symbol, cutoff),
        ).fetchone()
    val = row["year_high"] if row else None
    return round(val, 4) if val is not None else None


def calculate_sma(symbol: str, period: int) -> float | None:
    """
    Calculate the Simple Moving Average for a given symbol and period.
    Uses the last `period` daily closing prices stored in the database.
    Returns None if there is not enough data.

    Examples:
        calculate_sma("AAPL", 50)   -> SMA-50
        calculate_sma("AAPL", 150)  -> SMA-150
        calculate_sma("AAPL", 200)  -> SMA-200
    """
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT close FROM prices WHERE symbol = ? ORDER BY date DESC LIMIT ?",
            (symbol, period),
        ).fetchall()

    if len(rows) < period:
        return None   # Not enough historical data for this period

    total = sum(r["close"] for r in rows)
    return round(total / period, 4)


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

    dist_pct = (last_close - year_high) / year_high * 100   # negative when below year high, 0 when equal

    if dist_pct <= DOUBLE_DCA_THRESHOLD:
        return {"action": "2xDCA", "weight": 2.0}
    elif dist_pct >= HALF_DCA_THRESHOLD:
        return {"action": "1/2 DCA", "weight": 0.5}
    else:
        return {"action": "DCA", "weight": 1.0}


def tom_nash_signal(last_close: float, year_high: float) -> str | None:
    """Backward-compatible wrapper: returns just the action string."""
    return tom_nash_recommendation(last_close, year_high)["action"]


def get_price_history(symbol: str, days: int = 365) -> list:
    cutoff = (date.today() - timedelta(days=days)).strftime("%Y-%m-%d")
    with get_conn() as conn:
        rows = conn.execute(
            """SELECT date, open, high, low, close, volume
               FROM prices WHERE symbol = ? AND date >= ?
               ORDER BY date ASC""",
            (symbol, cutoff),
        ).fetchall()
    return [dict(r) for r in rows]
