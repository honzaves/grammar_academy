#!/usr/bin/env python3
"""Load (upsert) a generated seed .sql file into the application database.

The target DB is config.DB_PATH (honouring the DB_PATH env var, exactly like the
running app). The .sql is idempotent, so this is safe to re-run.

Usage:
    python seed_loader.py sql/seed_es_a1.sql
    DB_PATH=/path/to/course.db python seed_loader.py sql/seed_es_a1.sql
"""
import argparse
import os
import sys

SEED_DIR = os.path.dirname(os.path.abspath(__file__))
BACKEND_DIR = os.path.dirname(SEED_DIR)
sys.path.insert(0, BACKEND_DIR)

import config  # noqa: E402
from database import get_db, init_db  # noqa: E402


def _counts(conn):
    t = conn.execute("SELECT COUNT(*) AS c FROM theory").fetchone()["c"]
    e = conn.execute("SELECT COUNT(*) AS c FROM exercises").fetchone()["c"]
    return t, e


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("sql_file", help="path to a generated seed .sql file")
    args = ap.parse_args()

    with open(args.sql_file, encoding="utf-8") as f:
        script = f.read()

    init_db()
    with get_db() as conn:
        t0, e0 = _counts(conn)
        conn.executescript(script)
    with get_db() as conn:
        t1, e1 = _counts(conn)

    print(f"DB:        {config.DB_PATH}")
    print(f"loaded:    {args.sql_file}")
    print(f"theory:    {t0} -> {t1}  (+{t1 - t0})")
    print(f"exercises: {e0} -> {e1}  (+{e1 - e0})")


if __name__ == "__main__":
    main()
