from datetime import datetime
from fastapi import APIRouter
from database import get_db
from models import ProgressUpdate, XpUpdate

router = APIRouter()


@router.get("/api/progress")
def get_progress():
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM progress").fetchall()
    result: dict = {}
    for r in rows:
        result.setdefault(r["lang"], {})[r["topic_id"]] = {
            "attempts": r["attempts"], "correct": r["correct_count"],
            "best_streak": r["best_streak"], "last_played": r["last_played"],
        }
    return result


@router.post("/api/progress")
def update_progress(req: ProgressUpdate):
    with get_db() as conn:
        existing = conn.execute(
            "SELECT * FROM progress WHERE lang=? AND topic_id=?",
            (req.lang, req.topic_id),
        ).fetchone()
        if existing:
            conn.execute(
                """UPDATE progress SET
                       attempts=attempts+1, correct_count=correct_count+?,
                       best_streak=MAX(best_streak,?), last_played=?
                   WHERE lang=? AND topic_id=?""",
                (1 if req.correct else 0, req.streak,
                 datetime.now().isoformat(), req.lang, req.topic_id),
            )
        else:
            conn.execute(
                "INSERT INTO progress (lang,topic_id,attempts,correct_count,best_streak,last_played) VALUES (?,?,1,?,?,?)",
                (req.lang, req.topic_id, 1 if req.correct else 0,
                 req.streak if req.correct else 0, datetime.now().isoformat()),
            )
    return {"ok": True}


@router.get("/api/xp")
def get_xp():
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM xp").fetchall()
    return {r["lang"]: r["total"] for r in rows}


@router.post("/api/xp")
def add_xp(req: XpUpdate):
    with get_db() as conn:
        conn.execute(
            "INSERT INTO xp (lang,total) VALUES (?,?) ON CONFLICT(lang) DO UPDATE SET total=total+excluded.total",
            (req.lang, req.amount),
        )
    return {"ok": True}
