from fastapi import APIRouter
import store
from database import get_db
from models import SettingsPayload

router = APIRouter()


@router.get("/api/settings")
def get_settings():
    with get_db() as conn:
        return store.read_settings(conn)


@router.post("/api/settings")
def save_settings(payload: SettingsPayload):
    with get_db() as conn:
        store.save_settings(conn, payload.data)
    return {"ok": True}
