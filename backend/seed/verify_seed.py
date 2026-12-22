#!/usr/bin/env python3
"""Load generated seed .sql files into a throwaway temp DB and assert its integrity.

Checks performed:
  1. executescript runs with zero SQL errors, file after file;
  2. every row satisfies the content contract (MC options/letter, non-MC empty options,
     theory content is valid JSON with all four required keys);
  3. running the script a second time is a no-op (upsert idempotency);
  4. optional row-count assertion: --expect-topics N => theory==N, exercises==N*per_topic.
     With several files this also shows that no question replaces one of an earlier file.

Exits non-zero if any check fails.

Usage:
    python verify_seed.py sql/seed_es_a1.sql --expect-topics 1
    python verify_seed.py sql/seed_es_a1.sql --expect-topics 17 --per-topic 30
    python verify_seed.py sql/seed_es_a1.sql sql/seed_es_a1_more.sql --expect-topics 17 --per-topic 60
"""
import argparse
import json
import os
import sys
import tempfile

SEED_DIR = os.path.dirname(os.path.abspath(__file__))
BACKEND_DIR = os.path.dirname(SEED_DIR)
sys.path.insert(0, BACKEND_DIR)

import config  # noqa: E402

THEORY_KEYS = ("summary", "sections", "examples", "mistakes")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("sql_files", nargs="+")
    ap.add_argument("--expect-topics", type=int, default=None)
    ap.add_argument("--per-topic", type=int, default=15)
    args = ap.parse_args()

    tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
    tmp.close()
    config.DB_PATH = tmp.name

    # imported only after DB_PATH is redirected to the temp file
    from database import get_db, init_db

    errors: list[str] = []
    scripts = []
    for path in args.sql_files:
        with open(path, encoding="utf-8") as f:
            scripts.append(f.read())

    try:
        init_db()
        with get_db() as conn:
            for script in scripts:
                conn.executescript(script)

        with get_db() as conn:
            n_theory = conn.execute("SELECT COUNT(*) AS c FROM theory").fetchone()["c"]
            n_ex = conn.execute("SELECT COUNT(*) AS c FROM exercises").fetchone()["c"]
            ex_rows = conn.execute(
                "SELECT id, topic_id, type, options, correct_answer FROM exercises"
            ).fetchall()
            th_rows = conn.execute("SELECT topic_id, content FROM theory").fetchall()

        # ── exercise contract ──────────────────────────────────────────────
        for r in ex_rows:
            try:
                opts = json.loads(r["options"])
            except json.JSONDecodeError:
                errors.append(f"ex {r['id']} ({r['topic_id']}): options is not valid JSON")
                continue
            if r["type"] == "multiple_choice":
                if len(opts) != 4:
                    errors.append(f"ex {r['id']} ({r['topic_id']}): MC has {len(opts)} options, expected 4")
                if len(str(r["correct_answer"]).strip()) != 1:
                    errors.append(
                        f"ex {r['id']} ({r['topic_id']}): MC correct_answer "
                        f"{r['correct_answer']!r} is not a single letter"
                    )
            else:
                if opts != []:
                    errors.append(f"ex {r['id']} ({r['topic_id']}): non-MC type has non-empty options")

        # ── theory contract (top-level + nested shape) ─────────────────────
        for tr in th_rows:
            tid = tr["topic_id"]
            try:
                content = json.loads(tr["content"])
            except json.JSONDecodeError:
                errors.append(f"theory {tid}: content is not valid JSON")
                continue
            for k in THEORY_KEYS:
                if not content.get(k):
                    errors.append(f"theory {tid}: missing/empty key {k!r}")

            # nested fields the frontend renders directly (TheoryPanel.jsx).
            # 'note' may be empty (guarded by `ex.note &&`), so it is not required.
            for i, s in enumerate(content.get("sections") or []):
                for k in ("title", "body"):
                    if not (isinstance(s, dict) and s.get(k)):
                        errors.append(f"theory {tid}: sections[{i}] missing/empty {k!r}")
            for i, ex in enumerate(content.get("examples") or []):
                for k in ("target", "translation"):
                    if not (isinstance(ex, dict) and ex.get(k)):
                        errors.append(f"theory {tid}: examples[{i}] missing/empty {k!r}")
            for i, m in enumerate(content.get("mistakes") or []):
                for k in ("wrong", "right", "why"):
                    if not (isinstance(m, dict) and m.get(k)):
                        errors.append(f"theory {tid}: mistakes[{i}] missing/empty {k!r}")

        # ── idempotency: second run must not change counts ──────────────────
        with get_db() as conn:
            for script in scripts:
                conn.executescript(script)
            n_theory2 = conn.execute("SELECT COUNT(*) AS c FROM theory").fetchone()["c"]
            n_ex2 = conn.execute("SELECT COUNT(*) AS c FROM exercises").fetchone()["c"]
        if (n_theory2, n_ex2) != (n_theory, n_ex):
            errors.append(
                f"not idempotent: counts changed on second run "
                f"(theory {n_theory}->{n_theory2}, exercises {n_ex}->{n_ex2})"
            )

        # ── optional count assertion ────────────────────────────────────────
        if args.expect_topics is not None:
            if n_theory != args.expect_topics:
                errors.append(f"theory count {n_theory} != expected {args.expect_topics}")
            expected_ex = args.expect_topics * args.per_topic
            if n_ex != expected_ex:
                errors.append(f"exercise count {n_ex} != expected {expected_ex}")

    finally:
        os.unlink(tmp.name)

    print(f"file:      {', '.join(args.sql_files)}")
    print(f"theory:    {n_theory}")
    print(f"exercises: {n_ex}")
    if errors:
        print(f"\nFAILED ({len(errors)} issue(s)):")
        for e in errors:
            print(f"  - {e}")
        sys.exit(1)
    print("\nOK — all checks passed.")


if __name__ == "__main__":
    main()
