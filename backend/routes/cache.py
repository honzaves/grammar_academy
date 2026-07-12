from fastapi import APIRouter
from database import get_db

router = APIRouter()


@router.get("/api/cache/stats")
def cache_stats():
    with get_db() as conn:
        rows = conn.execute(
            """SELECT lang, level, topic_id, COUNT(*) AS cached,
                      SUM(used_count) AS total_serves, MAX(created_at) AS last_generated
               FROM exercises GROUP BY lang, topic_id ORDER BY lang, level, topic_id"""
        ).fetchall()
    return [dict(r) for r in rows]


@router.delete("/api/cache/{lang}")
def clear_lang_cache(lang: str):
    with get_db() as conn:
        conn.execute("DELETE FROM exercises WHERE lang=?", (lang,))
    return {"ok": True}


@router.delete("/api/cache/{lang}/{topic_id}")
def clear_topic_cache(lang: str, topic_id: str):
    with get_db() as conn:
        conn.execute("DELETE FROM exercises WHERE lang=? AND topic_id=?", (lang, topic_id))
    return {"ok": True}


@router.delete("/api/theory/{lang}")
def clear_lang_theory(lang: str):
    with get_db() as conn:
        conn.execute("DELETE FROM theory WHERE lang=?", (lang,))
    return {"ok": True}


@router.delete("/api/theory/{lang}/{topic_id}")
def clear_theory_cache(lang: str, topic_id: str):
    with get_db() as conn:
        conn.execute("DELETE FROM theory WHERE lang=? AND topic_id=?", (lang, topic_id))
    return {"ok": True}
