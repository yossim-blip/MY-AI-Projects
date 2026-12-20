import sqlite3
import os
from contextlib import contextmanager

DB_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "stocks.db")

def init_db():
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    with get_conn() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS stocks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                symbol TEXT NOT NULL UNIQUE,
                market TEXT,
                currency TEXT,
                name TEXT,
                added_date TEXT NOT NULL,
                sort_order INTEGER DEFAULT 0
            )
        """)
        # Migration: add sort_order to existing databases that don't have it yet
        try:
            conn.execute("ALTER TABLE stocks ADD COLUMN sort_order INTEGER DEFAULT 0")
        except Exception:
            pass  # column already exists
        # Seed sort_order from id for any rows that still have 0 (freshly migrated)
        conn.execute("""
            UPDATE stocks SET sort_order = id
            WHERE sort_order = 0 OR sort_order IS NULL
        """)
        # Migration: group separator flag
        try:
            conn.execute("ALTER TABLE stocks ADD COLUMN group_after INTEGER DEFAULT 0")
        except Exception:
            pass  # column already exists
        # Migration: local timestamp of the last successful Yahoo refresh
        try:
            conn.execute("ALTER TABLE stocks ADD COLUMN last_updated TEXT")
        except Exception:
            pass  # column already exists
        conn.execute("""
            CREATE TABLE IF NOT EXISTS prices (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                symbol TEXT NOT NULL,
                date TEXT NOT NULL,
                open REAL,
                high REAL,
                low REAL,
                close REAL,
                volume INTEGER,
                UNIQUE(symbol, date)
            )
        """)
        conn.execute("CREATE INDEX IF NOT EXISTS idx_prices_symbol_date ON prices(symbol, date)")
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

@contextmanager
def get_conn():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
