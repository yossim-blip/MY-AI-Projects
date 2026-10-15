from database import get_conn
from stock_service import tom_nash_recommendation, get_latest_price_info, get_year_high, ticker


def get_fx_usd_nis(override=None) -> float:
    """
    Return the USD→NIS exchange rate.
    Uses override if positive; else fetches live ILS=X; else falls back to
    the stored portfolio_config rate.
    """
    if override and override > 0:
        return float(override)
    try:
        hist = ticker("ILS=X").history(period="5d")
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
        hist = ticker(symbol).history(period="5d")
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
