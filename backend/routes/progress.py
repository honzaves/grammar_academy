from datetime import datetime
from fastapi import APIRouter
import store
from database import get_db
from models import ProgressUpdate, XpUpdate

router = APIRouter()


@router.get("/api/progress")
def get_progress():
    with get_db() as conn:
        return store.read_progress(conn)


@router.post("/api/progress")
def update_progress(req: ProgressUpdate):
    with get_db() as conn:
        store.record_attempt(conn, req.lang, req.topic_id, req.correct, req.streak,
                             datetime.now().isoformat())
    return {"ok": True}


@router.get("/api/xp")
def get_xp():
    with get_db() as conn:
        return store.read_xp(conn)


@router.post("/api/xp")
def add_xp(req: XpUpdate):
    with get_db() as conn:
        store.add_xp(conn, req.lang, req.amount)
    return {"ok": True}
