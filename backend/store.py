"""
SQL for progress, XP, settings and the phone's offline copy.

The Mac's own routes and the phone sync both write through these functions, so the two
can't drift apart. Each takes an open connection; the caller owns the transaction.
`at` is local time without an offset (datetime.isoformat()), which sorts as text.
"""
import json
import sqlite3


# ── progress, XP, settings ────────────────────────────────────────────────────

def record_attempt(conn: sqlite3.Connection, lang: str, topic_id: str,
                   correct: bool, streak: int, at: str) -> None:
    hit = 1 if correct else 0
    # A first attempt that is wrong stores no streak; a later one counts it either way.
    conn.execute(
        """INSERT INTO progress (lang,topic_id,attempts,correct_count,best_streak,last_played)
           VALUES (?,?,1,?,?,?)
           ON CONFLICT(lang,topic_id) DO UPDATE SET
               attempts=attempts+1,
               correct_count=correct_count+excluded.correct_count,
               best_streak=MAX(best_streak,?),
               last_played=MAX(COALESCE(last_played,''), excluded.last_played)""",
        (lang, topic_id, hit, streak if correct else 0, at, streak),
    )


def add_xp(conn: sqlite3.Connection, lang: str, amount: int) -> None:
    conn.execute(
        "INSERT INTO xp (lang,total) VALUES (?,?) ON CONFLICT(lang) DO UPDATE SET total=total+excluded.total",
        (lang, amount),
    )


def read_progress(conn: sqlite3.Connection) -> dict:
    result: dict = {}
    for r in conn.execute("SELECT * FROM progress").fetchall():
        result.setdefault(r["lang"], {})[r["topic_id"]] = {
            "attempts": r["attempts"], "correct": r["correct_count"],
            "best_streak": r["best_streak"], "last_played": r["last_played"],
        }
    return result


def read_xp(conn: sqlite3.Connection) -> dict:
    return {r["lang"]: r["total"] for r in conn.execute("SELECT * FROM xp").fetchall()}


def read_settings(conn: sqlite3.Connection) -> dict:
    result = {}
    for r in conn.execute("SELECT key, value FROM settings").fetchall():
        try:
            result[r["key"]] = json.loads(r["value"])
        except Exception:
            result[r["key"]] = r["value"]
    return result


def save_settings(conn: sqlite3.Connection, data: dict) -> None:
    for key, value in data.items():
        conn.execute(
            "INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (key, json.dumps(value)),
        )


# ── offline sync ──────────────────────────────────────────────────────────────

def claim_result(conn: sqlite3.Connection, result_id: str, applied_at: str) -> bool:
    """Note that a phone result is being applied. False if it already was."""
    cursor = conn.execute(
        "INSERT OR IGNORE INTO applied_results (id, applied_at) VALUES (?,?)",
        (result_id, applied_at),
    )
    return cursor.rowcount == 1


def mark_used(conn: sqlite3.Connection, exercise_id: int, at: str) -> None:
    """Count one use. Does nothing if the exercise has been deleted."""
    conn.execute(
        """UPDATE exercises SET used_count=used_count+1,
                  last_used=MAX(COALESCE(last_used,''), ?)
           WHERE id=?""",
        (at, exercise_id),
    )


def read_uses(conn: sqlite3.Connection) -> dict:
    rows = conn.execute("SELECT id, used_count FROM exercises").fetchall()
    return {str(r["id"]): r["used_count"] for r in rows}


def _sendable(value):
    """`value` with every character UTF-8 can't encode (a lone surrogate) replaced by "?".

    Model output can hold half an emoji. Left in, one such row fails the whole download.
    """
    if isinstance(value, str):
        return value.encode("utf-8", "replace").decode("utf-8")
    if isinstance(value, list):
        return [_sendable(v) for v in value]
    if isinstance(value, dict):
        return {_sendable(k): _sendable(v) for k, v in value.items()}
    return value


def _options(stored: str) -> list[str]:
    """The model writes this column, and it is not always the list it was asked for."""
    value = json.loads(stored or "[]")
    return [_sendable(str(v)) for v in value] if isinstance(value, list) else []


def read_content(conn: sqlite3.Connection) -> dict:
    """Every exercise and lesson, in an order that doesn't depend on how rows were written."""
    exercises = [
        {**dict(r), "options": _options(r["options"])}
        for r in conn.execute(
            """SELECT id, lang, level, topic_id, type, question, options,
                      correct_answer, explanation
               FROM exercises ORDER BY id""",
        ).fetchall()
    ]
    theory = [
        {**dict(r), "content": _sendable(json.loads(r["content"]))}
        for r in conn.execute(
            """SELECT lang, topic_id, native_lang, content FROM theory
               ORDER BY lang, topic_id, native_lang""",
        ).fetchall()
    ]
    return {"exercises": exercises, "theory": theory}
