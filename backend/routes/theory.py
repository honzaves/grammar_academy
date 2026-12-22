import logging
import traceback

from fastapi import APIRouter, HTTPException

from access import require_generate_buttons
from config import DEFAULT_MODEL, LANG_NAMES
from models import TheoryRequest
from theory import get_or_generate_theory

log = logging.getLogger("course")

router = APIRouter()


@router.post("/api/theory")
async def get_theory(req: TheoryRequest):
    if req.force:
        require_generate_buttons()
    log.info("[/api/theory] lang=%s topic_id=%s level=%s native=%s model=%s",
             req.lang, req.topic_id, req.level, req.native_lang, req.model or DEFAULT_MODEL)
    model = req.model or DEFAULT_MODEL
    lang_name = LANG_NAMES.get(req.lang, req.lang.title())
    try:
        result = await get_or_generate_theory(
            req.lang, lang_name, req.level,
            req.topic_id, req.topic_title, req.topic_desc,
            req.native_lang, model, force=req.force,
        )
        log.info("[/api/theory] success source=%s", result.get("source"))
        return result
    except Exception as exc:
        log.error("[/api/theory] FAILED: %s", exc)
        log.error("[/api/theory] Full traceback:\n%s", traceback.format_exc())
        raise HTTPException(500, detail={
            "error": str(exc),
            "traceback": traceback.format_exc(),
        })
