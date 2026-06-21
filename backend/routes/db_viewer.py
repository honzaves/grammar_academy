from fastapi import APIRouter
from database import get_db

router = APIRouter()


@router.get("/api/db/overview")
def db_overview():
    """Row counts and duplicate summary for every table."""
    with get_db() as conn:
        tables = [r[0] for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
        ).fetchall()]
        counts = {t: conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in tables}

        dupes = conn.execute("""
            SELECT lang, topic_id, question, COUNT(*) AS cnt
            FROM exercises
            GROUP BY lang, topic_id, question
            HAVING cnt > 1
            ORDER BY cnt DESC
        """).fetchall()

        near_dupes = conn.execute("""
            SELECT lang, topic_id, SUBSTR(question,1,60) AS prefix, COUNT(*) AS cnt
            FROM exercises
            GROUP BY lang, topic_id, prefix
            HAVING cnt > 1
            ORDER BY cnt DESC
        """).fetchall()

    return {
        "tables": tables,
        "counts": counts,
        "exact_duplicates": [dict(r) for r in dupes],
        "near_duplicates":  [dict(r) for r in near_dupes],
    }


@router.get("/api/db/exercises")
def db_exercises(lang: str = None, topic_id: str = None, limit: int = 200, offset: int = 0):
    with get_db() as conn:
        where, params = [], []
        if lang:     where.append("lang=?");     params.append(lang)
        if topic_id: where.append("topic_id=?"); params.append(topic_id)
        clause = ("WHERE " + " AND ".join(where)) if where else ""
        rows = conn.execute(
            f"SELECT * FROM exercises {clause} ORDER BY lang, topic_id, id LIMIT ? OFFSET ?",
            params + [limit, offset],
        ).fetchall()
        total = conn.execute(f"SELECT COUNT(*) FROM exercises {clause}", params).fetchone()[0]
    return {"total": total, "rows": [dict(r) for r in rows]}


@router.get("/api/db/theory")
def db_theory(lang: str = None):
    with get_db() as conn:
        where, params = [], []
        if lang: where.append("lang=?"); params.append(lang)
        clause = ("WHERE " + " AND ".join(where)) if where else ""
        rows = conn.execute(
            f"SELECT id, lang, topic_id, native_lang, created_at, SUBSTR(content,1,120) AS preview FROM theory {clause} ORDER BY lang, topic_id",
            params,
        ).fetchall()
    return [dict(r) for r in rows]


@router.get("/api/db/progress")
def db_progress():
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM progress ORDER BY lang, topic_id").fetchall()
    return [dict(r) for r in rows]


@router.delete("/api/db/exercises/duplicates")
def delete_exact_duplicates():
    """Keep only the lowest-id copy of each exact duplicate question."""
    with get_db() as conn:
        conn.execute("""
            DELETE FROM exercises
            WHERE id NOT IN (
                SELECT MIN(id)
                FROM exercises
                GROUP BY lang, topic_id, question
            )
        """)
        deleted = conn.execute("SELECT changes()").fetchone()[0]
    return {"ok": True, "deleted": deleted}


@router.delete("/api/db/exercises/{exercise_id}")
def delete_exercise(exercise_id: int):
    with get_db() as conn:
        conn.execute("DELETE FROM exercises WHERE id=?", (exercise_id,))
    return {"ok": True}
