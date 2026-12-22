import json
import random
from datetime import datetime

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException

import config
import store
from access import require_generate_buttons
from config import DEFAULT_MODEL, LANG_NAMES, POOL_TARGET
from database import get_db
from exercises import (
    fill_pool, fill_queued, fill_running, generate_exercise, tracked_fill_pool,
)
from models import ExerciseRequest, PregenRequest

router = APIRouter()


@router.post("/api/exercise")
async def get_exercise(req: ExerciseRequest, background_tasks: BackgroundTasks):
    model = req.model or DEFAULT_MODEL
    lang_name = LANG_NAMES.get(req.lang, req.lang.title())

    with get_db() as conn:
        pool_size = conn.execute(
            "SELECT COUNT(*) AS c FROM exercises WHERE lang=? AND topic_id=?",
            (req.lang, req.topic_id),
        ).fetchone()["c"]

        if req.exclude_ids:
            ph = ",".join("?" * len(req.exclude_ids))
            candidates = conn.execute(
                f"""SELECT * FROM exercises
                    WHERE lang=? AND topic_id=? AND id NOT IN ({ph})
                    ORDER BY used_count ASC, RANDOM() LIMIT 20""",
                [req.lang, req.topic_id] + req.exclude_ids,
            ).fetchall()
        else:
            candidates = conn.execute(
                """SELECT * FROM exercises
                   WHERE lang=? AND topic_id=?
                   ORDER BY used_count ASC, RANDOM() LIMIT 20""",
                (req.lang, req.topic_id),
            ).fetchall()

    if pool_size < POOL_TARGET:
        background_tasks.add_task(
            fill_pool, req.lang, lang_name, req.level, req.topic_id,
            req.topic_title, req.topic_desc,
            req.exercise_types, req.native_lang, model, POOL_TARGET,
        )

    if candidates:
        row = random.choice(candidates)
        with get_db() as conn:
            store.mark_used(conn, row["id"], datetime.now().isoformat())
        return {
            "source": "cache", "exercise_id": row["id"], "pool_size": pool_size,
            "type": row["type"], "question": row["question"],
            "options": json.loads(row["options"]),
            "correct_answer": row["correct_answer"], "explanation": row["explanation"],
        }

    with get_db() as conn:
        existing_questions = [
            r["question"] for r in conn.execute(
                "SELECT question FROM exercises WHERE lang=? AND topic_id=? ORDER BY id",
                (req.lang, req.topic_id),
            ).fetchall()
        ]
    ex_type = random.choice(req.exercise_types)
    data = await generate_exercise(
        req.lang, lang_name, req.level, req.topic_id,
        req.topic_title, req.topic_desc,
        ex_type, req.native_lang, model,
        existing_questions=existing_questions,
    )
    if not data:
        raise HTTPException(500, f"The {config.LLM_BACKEND} backend failed to produce a valid exercise.")
    return {"source": "live", "pool_size": pool_size, **data}


@router.post("/api/pregenerate", dependencies=[Depends(require_generate_buttons)])
async def pregenerate(req: PregenRequest, background_tasks: BackgroundTasks):
    """Add `count` NEW exercises on top of whatever already exists."""
    model = req.model or DEFAULT_MODEL
    lang_name = LANG_NAMES.get(req.lang, req.lang.title())
    with get_db() as conn:
        current = conn.execute(
            "SELECT COUNT(*) AS c FROM exercises WHERE lang=? AND topic_id=?",
            (req.lang, req.topic_id),
        ).fetchone()["c"]
    new_target = current + req.count
    fill_queued(req.lang, req.topic_id)
    background_tasks.add_task(
        tracked_fill_pool, req.lang, lang_name, req.level, req.topic_id,
        req.topic_title, req.topic_desc,
        req.exercise_types, req.native_lang, model, new_target,
    )
    return {"ok": True, "current": current, "generating": req.count, "new_target": new_target}


@router.get("/api/pregenerate/{lang}/{topic_id}")
async def pregenerate_status(lang: str, topic_id: str):
    """Whether a queued fill is still going, and how many exercises exist."""
    # Read `running` first: the other order can report "finished" with a stale count.
    running = fill_running(lang, topic_id)
    with get_db() as conn:
        cached = conn.execute(
            "SELECT COUNT(*) AS c FROM exercises WHERE lang=? AND topic_id=?",
            (lang, topic_id),
        ).fetchone()["c"]
    return {"running": running, "cached": cached}
