import asyncio
import json
import logging
import traceback

from config import LANG_VARIETY
from database import get_db
from duplicate import is_near_duplicate
from llm import generate_json, _pool_lock

log = logging.getLogger("course")

SCENARIOS = [
    "sports and fitness", "travel and tourism", "shopping and markets",
    "news and current events", "home and furniture", "cooking and restaurants",
    "school and education", "workplace and business", "family and relationships",
    "technology and computers", "health and medicine", "nature and outdoors",
    "entertainment and cinema", "personal finance", "public transport",
    "art and culture", "weather and seasons", "social media",
]


def build_exercise_prompt(lang_name, level, topic_title, topic_desc, ex_type, native_lang,
                           existing_questions: list[str] = None, scenario: str = None,
                           variety: str = None):
    type_rules = {
        "multiple_choice": f"""Exercise type: multiple_choice
- The question must be a {lang_name} grammar question (may be in {lang_name} or {native_lang})
- The 4 answer options A, B, C, D must each be a {lang_name} word or phrase
- correct_answer is ONLY the letter, e.g. "B"
- options array must be: ["A) word", "B) word", "C) word", "D) word"]""",

        "fill_blank": f"""Exercise type: fill_blank
- Write a {lang_name} sentence with ___ where a word is missing
- THE SENTENCE MUST BE IN {lang_name.upper()}, NOT IN {native_lang.upper()}
- correct_answer is the exact {lang_name} word(s) that complete the sentence
- options: []""",

        "correction": f"""Exercise type: correction
- Write a {lang_name} sentence that contains exactly ONE grammatical mistake
- THE SENTENCE MUST BE IN {lang_name.upper()}, NOT IN {native_lang.upper()}
- correct_answer is the fully corrected {lang_name} sentence
- options: []""",

        "translation": f"""Exercise type: translation
- Write a sentence in {native_lang} for the student to translate into {lang_name}
- correct_answer is the correct {lang_name} translation
- options: []""",
    }

    avoid_block = ""
    if existing_questions:
        sampled = existing_questions[-40:]   # last 40 is plenty of context
        lines = "\n".join(f"  - {q}" for q in sampled)
        avoid_block = f"""
IMPORTANT — DO NOT REPEAT these already-existing questions.
Your new question must test a DIFFERENT sentence, word, or scenario:
{lines}
"""

    scenario_block = (
        f"\nSCENARIO: Frame this exercise in the context of **{scenario}**. "
        f"Use vocabulary, situations, and characters related to {scenario}.\n"
    ) if scenario else ""

    variety_block = f"\nLANGUAGE VARIETY: {variety}\n" if variety else ""

    return f"""You are a professional {lang_name} teacher creating a grammar exercise.

CONTEXT:
- Language being learned: {lang_name}
- Student level: {level}
- Grammar topic: {topic_title}
- Topic detail: {topic_desc}
- Student's language for explanations: {native_lang}
{variety_block}{scenario_block}{avoid_block}
{type_rules.get(ex_type, type_rules['fill_blank'])}

EXPLANATION:
- The "explanation" field must be in {native_lang}
- Explain WHY the answer is correct using the grammar rule

VALIDATION (check before answering):
1. Is the sentence/question appropriate for {level} level?
2. For fill_blank/correction: is the sentence in {lang_name} and not in {native_lang}?
3. Is the correct_answer in {lang_name}?
4. Is the explanation in {native_lang}?
5. Is this question genuinely different from all the existing questions listed above?

Return ONLY a valid JSON object. No markdown. No text outside the JSON:
{{
  "type": "{ex_type}",
  "question": "...",
  "options": [],
  "correct_answer": "...",
  "explanation": "..."
}}\
"""


async def generate_exercise(lang, lang_name, level, topic_id, topic_title, topic_desc,
                             ex_type, native_lang, model,
                             existing_questions: list[str] = None, scenario: str = None):
    log.debug("[exercise] generating lang=%s topic=%s type=%s pool_size=%d scenario=%s",
              lang, topic_id, ex_type, len(existing_questions or []), scenario)
    prompt = build_exercise_prompt(
        lang_name, level, topic_title, topic_desc, ex_type, native_lang,
        existing_questions=existing_questions, scenario=scenario,
        variety=LANG_VARIETY.get(lang),
    )
    try:
        data = await generate_json(prompt, model)

        if not data.get("question") or not data.get("correct_answer"):
            log.warning("[exercise] Missing required fields. Got keys: %s", list(data.keys()))
            return None

        # ── Near-duplicate check ─────────────────────────────────────────────
        if existing_questions and is_near_duplicate(data["question"], existing_questions):
            log.info("[exercise] Near-duplicate skipped: %r", data["question"][:80])
            return None

        # ── Insert OR IGNORE ─────────────────────────────────────────────────
        with get_db() as conn:
            cursor = conn.execute(
                """INSERT OR IGNORE INTO exercises
                       (lang, level, topic_id, type, question, options,
                        correct_answer, explanation, native_lang)
                   VALUES (?,?,?,?,?,?,?,?,?)""",
                (lang, level, topic_id,
                 data.get("type", ex_type), data["question"],
                 json.dumps(data.get("options") or []),
                 data["correct_answer"], data.get("explanation", ""), native_lang),
            )
            if cursor.lastrowid == 0:
                log.info("[exercise] Exact duplicate ignored: %r", data["question"][:80])
                return None
            data["id"] = cursor.lastrowid

        log.debug("[exercise] saved id=%d q=%r", data["id"], data["question"][:60])
        return data

    except Exception as exc:
        log.error("[exercise] Unexpected error: %s\n%s", exc, traceback.format_exc())
        return None


# (lang, topic_id) -> number of /api/pregenerate fills queued or running
_fills: dict[tuple[str, str], int] = {}


def fill_queued(lang, topic_id):
    """Count a fill from the moment it is queued. tracked_fill_pool uncounts it."""
    _fills[(lang, topic_id)] = _fills.get((lang, topic_id), 0) + 1


def fill_running(lang, topic_id) -> bool:
    return (lang, topic_id) in _fills


async def tracked_fill_pool(lang, lang_name, level, topic_id, topic_title, topic_desc,
                            ex_types, native_lang, model, target):
    """fill_pool for a fill announced with fill_queued."""
    try:
        await fill_pool(lang, lang_name, level, topic_id, topic_title, topic_desc,
                        ex_types, native_lang, model, target)
    finally:
        _fills[(lang, topic_id)] -= 1
        if not _fills[(lang, topic_id)]:
            del _fills[(lang, topic_id)]


async def fill_pool(lang, lang_name, level, topic_id, topic_title, topic_desc,
                    ex_types, native_lang, model, target):
    """
    Generate exercises until `target` unique ones exist for this topic.
    Per-topic lock prevents concurrent fill_pool calls from racing.
    """
    async with _pool_lock(lang, topic_id):
        with get_db() as conn:
            current_qs = [
                r["question"] for r in conn.execute(
                    "SELECT question FROM exercises WHERE lang=? AND topic_id=? ORDER BY id",
                    (lang, topic_id),
                ).fetchall()
            ]

        needed = max(0, target - len(current_qs))
        log.info("[fill_pool] %s/%s: have=%d target=%d generating=%d",
                 lang, topic_id, len(current_qs), target, needed)

        consecutive_failures = 0
        i = 0
        while i < needed:
            ex_type = ex_types[i % len(ex_types)]
            scenario = SCENARIOS[i % len(SCENARIOS)]
            result = await generate_exercise(
                lang, lang_name, level, topic_id, topic_title, topic_desc,
                ex_type, native_lang, model,
                existing_questions=current_qs, scenario=scenario,
            )
            if result:
                current_qs.append(result["question"])
                consecutive_failures = 0
                i += 1
                log.debug("[fill_pool] %s/%s: %d/%d done", lang, topic_id, i, needed)
            else:
                consecutive_failures += 1
                log.warning("[fill_pool] %s/%s: failure %d/10", lang, topic_id, consecutive_failures)
                if consecutive_failures >= 10:
                    log.error("[fill_pool] %s/%s: too many consecutive failures, stopping early at %d/%d",
                              lang, topic_id, i, needed)
                    break
            await asyncio.sleep(0.5)

        log.info("[fill_pool] %s/%s: done. Final pool size=%d", lang, topic_id, len(current_qs))
