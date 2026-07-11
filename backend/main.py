import asyncio
import json
import logging
import random
import re
import sqlite3
import traceback
from contextlib import asynccontextmanager, contextmanager
from datetime import datetime
from typing import List, Optional

from fastapi import BackgroundTasks, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

# ── Logging ───────────────────────────────────────────────────────────────────

logging.basicConfig(
    level=logging.DEBUG,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%H:%M:%S",
)
log = logging.getLogger("course")

# ── Config ────────────────────────────────────────────────────────────────────

import config
from config import OLLAMA_URL, DEFAULT_MODEL, POOL_TARGET
from llm import generate_json, _pool_lock

# ── Backend readiness (hard fail at startup) ──────────────────────────────────

async def _validate_backend_at_startup() -> None:
    """Verify the selected LLM backend is available; raise to abort boot if not."""
    backend = config.LLM_BACKEND
    if backend == "mlx":
        log.info("[startup] LLM_BACKEND=mlx — loading %s (this may take a few seconds)…",
                 config.MLX_MODEL)
        import mlx_client
        try:
            await mlx_client.preload()
        except Exception as exc:
            raise RuntimeError(f"mlx backend unavailable at startup: {exc}") from exc
        log.info("[startup] mlx model loaded — backend ready")
    elif backend == "ollama":
        base = OLLAMA_URL.split("/api/")[0]
        log.info("[startup] LLM_BACKEND=ollama — checking server at %s …", base)
        import httpx
        try:
            async with httpx.AsyncClient(timeout=5) as client:
                (await client.get(base)).raise_for_status()
        except Exception as exc:
            raise RuntimeError(f"ollama backend unreachable at {base}: {exc}") from exc
        log.info("[startup] ollama reachable — backend ready")
    else:
        raise RuntimeError(f"Invalid LLM_BACKEND={backend!r} — expected 'mlx' or 'ollama'")


@asynccontextmanager
async def lifespan(app: "FastAPI"):
    await _validate_backend_at_startup()
    yield


# ── App ───────────────────────────────────────────────────────────────────────

app = FastAPI(title="Language Course API", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

# ── Database ──────────────────────────────────────────────────────────────────

@contextmanager
def get_db():
    conn = sqlite3.connect(config.DB_PATH)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()

def init_db():
    with get_db() as conn:
        conn.executescript("""
            CREATE TABLE IF NOT EXISTS exercises (
                id             INTEGER PRIMARY KEY AUTOINCREMENT,
                lang           TEXT NOT NULL,
                level          TEXT NOT NULL,
                topic_id       TEXT NOT NULL,
                type           TEXT NOT NULL,
                question       TEXT NOT NULL,
                options        TEXT DEFAULT '[]',
                correct_answer TEXT NOT NULL,
                explanation    TEXT NOT NULL,
                native_lang    TEXT DEFAULT 'English',
                created_at     TEXT DEFAULT CURRENT_TIMESTAMP,
                used_count     INTEGER DEFAULT 0,
                last_used      TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_ex_topic ON exercises(lang, topic_id);

            -- Hard uniqueness constraint: same question text cannot exist twice for same lang+topic
            CREATE UNIQUE INDEX IF NOT EXISTS idx_ex_unique_question
                ON exercises(lang, topic_id, question);

            CREATE TABLE IF NOT EXISTS theory (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                lang        TEXT NOT NULL,
                topic_id    TEXT NOT NULL,
                native_lang TEXT NOT NULL DEFAULT 'English',
                content     TEXT NOT NULL,
                created_at  TEXT DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(lang, topic_id, native_lang)
            );

            CREATE TABLE IF NOT EXISTS progress (
                lang          TEXT NOT NULL,
                topic_id      TEXT NOT NULL,
                attempts      INTEGER DEFAULT 0,
                correct_count INTEGER DEFAULT 0,
                best_streak   INTEGER DEFAULT 0,
                last_played   TEXT,
                PRIMARY KEY (lang, topic_id)
            );

            CREATE TABLE IF NOT EXISTS xp (
                lang  TEXT PRIMARY KEY,
                total INTEGER DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS settings (
                key   TEXT PRIMARY KEY,
                value TEXT
            );
        """)

init_db()



# ── Near-duplicate detection ──────────────────────────────────────────────────

def _normalise(s: str) -> str:
    """Lowercase, strip punctuation/whitespace for comparison."""
    return re.sub(r"[\s\W]+", " ", s.lower()).strip()

def _levenshtein(a: str, b: str) -> int:
    m, n = len(a), len(b)
    if m < n:
        a, b, m, n = b, a, n, m
    row = list(range(n + 1))
    for i in range(1, m + 1):
        prev = row[0]
        row[0] = i
        for j in range(1, n + 1):
            temp = row[j]
            row[j] = prev if a[i-1] == b[j-1] else 1 + min(row[j], row[j-1], prev)
            prev = temp
    return row[n]

def _similarity(a: str, b: str) -> float:
    a, b = _normalise(a), _normalise(b)
    if not a or not b:
        return 0.0
    dist = _levenshtein(a, b)
    return 1.0 - dist / max(len(a), len(b))

def is_near_duplicate(new_question: str, existing_questions: list[str],
                       threshold: float = 0.85) -> bool:
    """Return True if new_question is too similar to any existing one."""
    n = _normalise(new_question)
    for eq in existing_questions:
        if _similarity(n, _normalise(eq)) >= threshold:
            return True
    return False


# ── Language name lookup ──────────────────────────────────────────────────────

LANG_NAMES = {
    "es": "Spanish",
    "fr": "French",
    "de": "German",
    "zh": "Chinese (Simplified)",
    "ja": "Japanese",
    "ko": "Korean",
    "pt": "Portuguese",
    "ru": "Russian",
}

# ── Theory generation ─────────────────────────────────────────────────────────

def build_theory_prompt(lang_name, level, topic_title, topic_desc, native_lang):
    return f"""You are a professional {lang_name} grammar teacher writing a comprehensive reference lesson for a {level} student.

Language being taught: {lang_name}
Student's native language: {native_lang}
Topic: {topic_title}
Description: {topic_desc}

Write a LONG, DETAILED, THOROUGH lesson — aim for at least 2500 words total. Write like a chapter of a grammar textbook: never terse. Explain the reasoning behind every rule, spell out patterns step by step, and illustrate each point with {lang_name} examples. Whenever a point covers a SET of situations, uses, triggers, or exceptions, lay them out as a bulleted list rather than burying them in a paragraph.

Return ONLY a valid JSON object (no markdown, no text outside JSON):
{{
  "summary": "4-5 sentences in {native_lang}: what the rule is, why it matters, when it applies, and how it compares to {native_lang}",
  "sections": [
    {{
      "title": "Section title in {native_lang}",
      "body": "In-depth explanation (200+ words) in {native_lang}. Explain the rule fully — reasoning, patterns, exceptions, and nuances. Include {lang_name} examples inline with translations in (parentheses).",
      "bullets": ["A situation or case — short explanation with a {lang_name} example (translation in {native_lang})", "Another situation — ..."]
    }}
  ],
  "examples": [
    {{
      "target": "Sentence in {lang_name}",
      "translation": "Translation in {native_lang}",
      "note": "What this example illustrates — the grammatical rule or pattern, in {native_lang}"
    }}
  ],
  "mistakes": [
    {{
      "wrong": "Incorrect {lang_name} sentence",
      "right": "Correct {lang_name} sentence",
      "why": "Detailed explanation of the error and the correct rule, in {native_lang}"
    }}
  ]
}}

Requirements:
- sections: 6-9 sections, each with a substantial 200+ word body. Cover as many as are relevant: (1) what the rule is and why it exists, (2) formation / conjugation patterns, (3) when and how to use it, (4) common patterns and collocations, (5) exceptions and irregular cases, (6) comparison with similar structures, (7) register / formality notes, (8) comparison with {native_lang}, (9) advanced usage at {level} level.
- bullets: whenever a section enumerates a set of situations, uses, triggers, exceptions, or cases, ALSO provide them as a "bullets" array — one entry per situation, each a short point with a {lang_name} example and its ({native_lang}) translation. Prefer bullets over cramming such lists into the body. For purely narrative sections, use an empty array: "bullets": [].
- examples: 15-25 varied examples showing different contexts, registers, tenses, sentence positions, and edge cases.
- mistakes: 6-10 typical learner errors at {level} level with thorough, detailed explanations.
- All explanatory text (summary, body, bullets, translation, note, why) must be in {native_lang}, apart from the {lang_name} example fragments.
- All {lang_name} sentences (target, wrong, right, and inline examples) must be in {lang_name}.
- Be exhaustive and pedagogical — students use this as their primary grammar reference.
"""

async def get_or_generate_theory(lang, lang_name, level, topic_id, topic_title, topic_desc, native_lang, model):
    log.info("[theory] request lang=%s topic=%s level=%s native=%s model=%s",
             lang, topic_id, level, native_lang, model)

    # ── Cache check ───────────────────────────────────────────────────────────
    with get_db() as conn:
        row = conn.execute(
            "SELECT content FROM theory WHERE lang=? AND topic_id=? AND native_lang=?",
            (lang, topic_id, native_lang),
        ).fetchone()
    if row:
        log.info("[theory] cache hit for %s/%s (%s)", lang, topic_id, native_lang)
        return {"source": "cache", **json.loads(row["content"])}

    log.info("[theory] cache miss — generating via %s", config.LLM_BACKEND)

    # ── Build prompt ──────────────────────────────────────────────────────────
    prompt = build_theory_prompt(lang_name, level, topic_title, topic_desc, native_lang)
    log.debug("[theory] prompt length=%d chars", len(prompt))

    # ── Generate + parse (unlimited tokens; retried on failure by generate_json) ──
    data = await generate_json(prompt, model, num_predict=-1)

    # ── Validate expected keys ─────────────────────────────────────────────
    missing = [k for k in ("summary", "sections", "examples", "mistakes") if k not in data]
    if missing:
        log.warning("[theory] Response missing expected keys: %s. Got keys: %s", missing, list(data.keys()))

    log.info("[theory] parsed OK — summary=%r sections=%d examples=%d mistakes=%d",
             data.get("summary","")[:60],
             len(data.get("sections", [])),
             len(data.get("examples", [])),
             len(data.get("mistakes", [])))

    # ── Cache to DB ───────────────────────────────────────────────────────────
    try:
        with get_db() as conn:
            conn.execute(
                "INSERT OR REPLACE INTO theory (lang, topic_id, native_lang, content) VALUES (?,?,?,?)",
                (lang, topic_id, native_lang, json.dumps(data)),
            )
        log.info("[theory] cached to DB for %s/%s (%s)", lang, topic_id, native_lang)
    except Exception as exc:
        log.error("[theory] DB write failed: %s", exc)
        # Don't re-raise — return the data even if caching failed

    return {"source": "live", **data}

# ── Exercise generation ───────────────────────────────────────────────────────

SCENARIOS = [
    "sports and fitness", "travel and tourism", "shopping and markets",
    "news and current events", "home and furniture", "cooking and restaurants",
    "school and education", "workplace and business", "family and relationships",
    "technology and computers", "health and medicine", "nature and outdoors",
    "entertainment and cinema", "personal finance", "public transport",
    "art and culture", "weather and seasons", "social media",
]


def build_exercise_prompt(lang_name, level, topic_title, topic_desc, ex_type, native_lang,
                           existing_questions: list[str] = None, scenario: str = None):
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

    return f"""You are a professional {lang_name} teacher creating a grammar exercise.

CONTEXT:
- Language being learned: {lang_name}
- Student level: {level}
- Grammar topic: {topic_title}
- Topic detail: {topic_desc}
- Student's language for explanations: {native_lang}
{scenario_block}{avoid_block}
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

# ── Request/response models ───────────────────────────────────────────────────

class ExerciseRequest(BaseModel):
    lang: str
    level: str
    topic_id: str
    topic_title: str
    topic_desc: str
    exercise_types: List[str] = ["multiple_choice", "fill_blank", "correction", "translation"]
    native_lang: str = "English"
    model: Optional[str] = None
    exclude_ids: List[int] = []   # IDs already seen this session → avoids repeats

class TheoryRequest(BaseModel):
    lang: str
    level: str
    topic_id: str
    topic_title: str
    topic_desc: str
    native_lang: str = "English"
    model: Optional[str] = None

class ProgressUpdate(BaseModel):
    lang: str
    topic_id: str
    correct: bool
    streak: int

class XpUpdate(BaseModel):
    lang: str
    amount: int

class PregenRequest(BaseModel):
    lang: str
    level: str
    topic_id: str
    topic_title: str
    topic_desc: str
    exercise_types: List[str] = ["multiple_choice", "fill_blank", "correction", "translation"]
    native_lang: str = "English"
    count: int = 10   # NEW exercises to add on top of what already exists
    model: Optional[str] = None

class SettingsPayload(BaseModel):
    data: dict

# ── Routes ────────────────────────────────────────────────────────────────────

@app.get("/api/health")
def health():
    active_model = config.MLX_MODEL if config.LLM_BACKEND == "mlx" else DEFAULT_MODEL
    return {"status": "ok", "backend": config.LLM_BACKEND,
            "model": active_model, "ollama": OLLAMA_URL}


@app.post("/api/theory")
async def get_theory(req: TheoryRequest):
    log.info("[/api/theory] lang=%s topic_id=%s level=%s native=%s model=%s",
             req.lang, req.topic_id, req.level, req.native_lang, req.model or DEFAULT_MODEL)
    model = req.model or DEFAULT_MODEL
    lang_name = LANG_NAMES.get(req.lang, req.lang.title())
    try:
        result = await get_or_generate_theory(
            req.lang, lang_name, req.level,
            req.topic_id, req.topic_title, req.topic_desc,
            req.native_lang, model,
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


@app.post("/api/exercise")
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
            conn.execute(
                "UPDATE exercises SET used_count=used_count+1, last_used=? WHERE id=?",
                (datetime.now().isoformat(), row["id"]),
            )
        return {
            "source": "cache", "exercise_id": row["id"], "pool_size": pool_size,
            "type": row["type"], "question": row["question"],
            "options": json.loads(row["options"]),
            "correct_answer": row["correct_answer"], "explanation": row["explanation"],
        }

    # Nothing cached — generate live, passing all existing questions to avoid repeats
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


@app.get("/api/progress")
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


@app.post("/api/progress")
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


@app.get("/api/xp")
def get_xp():
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM xp").fetchall()
    return {r["lang"]: r["total"] for r in rows}


@app.post("/api/xp")
def add_xp(req: XpUpdate):
    with get_db() as conn:
        conn.execute(
            "INSERT INTO xp (lang,total) VALUES (?,?) ON CONFLICT(lang) DO UPDATE SET total=total+excluded.total",
            (req.lang, req.amount),
        )
    return {"ok": True}


@app.get("/api/settings")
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


@app.post("/api/settings")
def save_settings(payload: SettingsPayload):
    with get_db() as conn:
        for key, value in payload.data.items():
            conn.execute(
                "INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                (key, json.dumps(value)),
            )
    return {"ok": True}


@app.post("/api/pregenerate")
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
    background_tasks.add_task(
        fill_pool, req.lang, lang_name, req.level, req.topic_id,
        req.topic_title, req.topic_desc,
        req.exercise_types, req.native_lang, model, new_target,
    )
    return {"ok": True, "current": current, "generating": req.count, "new_target": new_target}


@app.get("/api/cache/stats")
def cache_stats():
    with get_db() as conn:
        rows = conn.execute(
            """SELECT lang, level, topic_id, COUNT(*) AS cached,
                      SUM(used_count) AS total_serves, MAX(created_at) AS last_generated
               FROM exercises GROUP BY lang, topic_id ORDER BY lang, level, topic_id"""
        ).fetchall()
    return [dict(r) for r in rows]


@app.delete("/api/cache/{lang}")
def clear_lang_cache(lang: str):
    with get_db() as conn:
        conn.execute("DELETE FROM exercises WHERE lang=?", (lang,))
    return {"ok": True}


@app.delete("/api/cache/{lang}/{topic_id}")
def clear_topic_cache(lang: str, topic_id: str):
    with get_db() as conn:
        conn.execute("DELETE FROM exercises WHERE lang=? AND topic_id=?", (lang, topic_id))
    return {"ok": True}


@app.delete("/api/theory/{lang}")
def clear_lang_theory(lang: str):
    with get_db() as conn:
        conn.execute("DELETE FROM theory WHERE lang=?", (lang,))
    return {"ok": True}


@app.delete("/api/theory/{lang}/{topic_id}")
def clear_theory_cache(lang: str, topic_id: str):
    with get_db() as conn:
        conn.execute("DELETE FROM theory WHERE lang=? AND topic_id=?", (lang, topic_id))
    return {"ok": True}


# ── DB viewer endpoints (read-only + safe deletes) ────────────────────────────

@app.get("/api/db/overview")
def db_overview():
    """Row counts and duplicate summary for every table."""
    with get_db() as conn:
        tables = [r[0] for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
        ).fetchall()]
        counts = {t: conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in tables}

        # Exact-duplicate questions (same question text within same topic)
        dupes = conn.execute("""
            SELECT lang, topic_id, question, COUNT(*) AS cnt
            FROM exercises
            GROUP BY lang, topic_id, question
            HAVING cnt > 1
            ORDER BY cnt DESC
        """).fetchall()

        # Near-duplicate check: same first 60 chars of question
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


@app.get("/api/db/exercises")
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


@app.get("/api/db/theory")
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


@app.get("/api/db/progress")
def db_progress():
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM progress ORDER BY lang, topic_id").fetchall()
    return [dict(r) for r in rows]


@app.delete("/api/db/exercises/duplicates")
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


@app.delete("/api/db/exercises/{exercise_id}")
def delete_exercise(exercise_id: int):
    with get_db() as conn:
        conn.execute("DELETE FROM exercises WHERE id=?", (exercise_id,))
    return {"ok": True}
