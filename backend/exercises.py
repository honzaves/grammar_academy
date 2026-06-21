import asyncio
import json
import re

from database import get_db
from duplicate import is_near_duplicate
from ollama_client import call_ollama, _pool_lock


def build_exercise_prompt(lang_name, level, topic_title, topic_desc, ex_type, native_lang,
                           existing_questions: list[str] = None):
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
        sampled = existing_questions[-40:]
        lines = "\n".join(f"  - {q}" for q in sampled)
        avoid_block = f"""
IMPORTANT — DO NOT REPEAT these already-existing questions.
Your new question must test a DIFFERENT sentence, word, or scenario:
{lines}
"""

    return f"""You are a professional {lang_name} teacher creating a grammar exercise.

CONTEXT:
- Language being learned: {lang_name}
- Student level: {level}
- Grammar topic: {topic_title}
- Topic detail: {topic_desc}
- Student's language for explanations: {native_lang}
{avoid_block}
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
                             existing_questions: list[str] = None):
    prompt = build_exercise_prompt(
        lang_name, level, topic_title, topic_desc, ex_type, native_lang,
        existing_questions=existing_questions,
    )
    try:
        raw = await call_ollama(prompt, model)
        match = re.search(r"\{[\s\S]*\}", raw)
        if not match:
            print(f"[exercise] No JSON in output: {raw[:200]}")
            return None
        data = json.loads(match.group())
        if not data.get("question") or not data.get("correct_answer"):
            print(f"[exercise] Missing fields: {list(data.keys())}")
            return None

        if existing_questions and is_near_duplicate(data["question"], existing_questions):
            print(f"[exercise] Near-duplicate detected, skipping: {data['question'][:80]}")
            return None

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
                print(f"[exercise] Exact duplicate ignored: {data['question'][:80]}")
                return None
            data["id"] = cursor.lastrowid
        return data
    except Exception as exc:
        print(f"[exercise] Error: {exc}")
        return None


async def fill_pool(lang, lang_name, level, topic_id, topic_title, topic_desc,
                    ex_types, native_lang, model, target):
    """
    Generate exercises until `target` unique ones exist for this topic.
    A per-topic lock prevents concurrent races that caused duplicates.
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
        print(f"[fill_pool] {lang}/{topic_id}: have {len(current_qs)}, generating {needed} (target={target})")

        consecutive_failures = 0
        i = 0
        while i < needed:
            ex_type = ex_types[i % len(ex_types)]
            result = await generate_exercise(
                lang, lang_name, level, topic_id, topic_title, topic_desc,
                ex_type, native_lang, model,
                existing_questions=current_qs,
            )
            if result:
                current_qs.append(result["question"])
                consecutive_failures = 0
                i += 1
            else:
                consecutive_failures += 1
                if consecutive_failures >= 5:
                    print(f"[fill_pool] {lang}/{topic_id}: too many consecutive failures, stopping")
                    break
            await asyncio.sleep(0.5)
