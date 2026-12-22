"""
The two endpoints the phone calls. It resends every result it gets no answer for and
drops those listed in `applied` or `rejected`, so each one is counted exactly once.

Both handlers are plain `def`: they run in a worker thread, beside a generation.
"""
import hashlib
import json
import logging
from datetime import datetime
from typing import Any

from fastapi import APIRouter
from pydantic import ValidationError

import store
from database import get_db
from models import OfflineResult, OfflineSync

log = logging.getLogger("course")

router = APIRouter()

# Raise this whenever the shape of the content changes, so that phones download it again.
OFFLINE_FORMAT = 1


def _version(content: dict) -> str:
    digest = hashlib.sha256(json.dumps(content, sort_keys=True).encode()).hexdigest()
    return f"{OFFLINE_FORMAT}-{digest[:16]}"


def _usable_id(item: Any) -> str | None:
    """The item's id, if it can be sent back to the phone."""
    value = item.get("id") if isinstance(item, dict) else None
    if not isinstance(value, str):
        return None
    try:
        value.encode()
    except UnicodeEncodeError:
        return None
    return value


def _apply(result: OfflineResult) -> None:
    """One result, one transaction: all of it is stored, or none of it."""
    at = result.at.isoformat()
    with get_db() as conn:
        if not store.claim_result(conn, result.id, datetime.now().isoformat()):
            return
        store.record_attempt(conn, result.lang, result.topic_id,
                             result.correct, result.streak, at)
        store.add_xp(conn, result.lang, result.xp)
        if result.exercise_id is not None:
            store.mark_used(conn, result.exercise_id, at)


@router.post("/api/offline/sync")
def sync(req: OfflineSync):
    applied, rejected = [], []
    for item in req.results:
        try:
            result = OfflineResult.model_validate(item)
        except ValidationError as exc:
            log.warning("[sync] rejected result %r: %s", item, exc)
            if (result_id := _usable_id(item)) is not None:
                rejected.append(result_id)
            continue
        # A database error is not a rejection: it fails the request and the phone resends.
        _apply(result)
        applied.append(result.id)

    with get_db() as conn:
        return {
            "applied": applied,
            "rejected": rejected,
            "progress": store.read_progress(conn),
            "xp": store.read_xp(conn),
            "settings": store.read_settings(conn),
            "uses": store.read_uses(conn),
            "content_version": _version(store.read_content(conn)),
        }


@router.get("/api/offline/content")
def content():
    with get_db() as conn:
        data = store.read_content(conn)
    return {"version": _version(data), **data}
