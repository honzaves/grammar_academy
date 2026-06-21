import json
from fastapi import APIRouter
from database import get_db
from models import SettingsPayload

router = APIRouter()


@router.get("/api/settings")
def get_settings():
    with get_db() as conn:
        rows = conn.execute("SELECT key, value FROM settings").fetchall()
    result = {}
    for r in rows:
        try:
            result[r["key"]] = json.loads(r["value"])
        except Exception:
            result[r["key"]] = r["value"]
    return result


@router.post("/api/settings")
def save_settings(payload: SettingsPayload):
    with get_db() as conn:
        for key, value in payload.data.items():
            conn.execute(
                "INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                (key, json.dumps(value)),
            )
    return {"ok": True}
