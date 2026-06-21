import json
import re

from database import get_db
from ollama_client import call_ollama

MAX_RETRIES = 3          # how many times to ask the model before giving up
REQUIRED_KEYS = {"summary", "sections", "examples", "mistakes"}


def build_theory_prompt(lang_name, level, topic_title, topic_desc, native_lang):
    return f"""You are a professional {lang_name} grammar teacher writing a lesson for a {level} student.

Language being taught: {lang_name}
Student's native language: {native_lang}
Topic: {topic_title}
Description: {topic_desc}

Return ONLY a valid JSON object (no markdown, no text outside JSON):
{{
  "summary": "One clear sentence overview in {native_lang}",
  "sections": [
    {{
      "title": "Section title in {native_lang}",
      "body": "Explanation in {native_lang}. Use {lang_name} examples inline with translations in parentheses."
    }}
  ],
  "examples": [
    {{
      "target": "Sentence in {lang_name}",
      "translation": "Translation in {native_lang}",
      "note": "Short grammatical note in {native_lang}, or empty string"
    }}
  ],
  "mistakes": [
    {{
      "wrong": "Incorrect {lang_name} example",
      "right": "Correct {lang_name} example",
      "why": "Why it is wrong, in {native_lang}"
    }}
  ]
}}

Rules:
- sections: 2-3 sections. Cover what the rule is, when to use it, and key patterns.
- examples: 4-6 examples showing different scenarios for this grammar point.
- mistakes: 2-3 typical errors made by learners at {level} level.
- All explanatory prose (summary, body, translation, note, why) must be in {native_lang}.
- All {lang_name} content (target, wrong, right) must be in {lang_name}.
"""


def _extract_json(raw: str) -> dict | None:
    """
    Try several strategies to pull a valid JSON object out of `raw`.
    Returns the parsed dict, or None if nothing works.
    """
    # Strategy 1: greedy match of the outermost { ... }
    match = re.search(r"\{[\s\S]*\}", raw)
    if match:
        try:
            return json.loads(match.group())
        except json.JSONDecodeError:
            pass

    # Strategy 2: the model sometimes wraps in ```json ... ``` fences
    fence = re.search(r"```(?:json)?\s*(\{[\s\S]*?\})\s*```", raw)
    if fence:
        try:
            return json.loads(fence.group(1))
        except json.JSONDecodeError:
            pass

    # Strategy 3: scan for the longest prefix of the greedy match that is valid JSON
    # (handles truncated responses)
    if match:
        text = match.group()
        for end in range(len(text), 0, -1):
            try:
                return json.loads(text[:end])
            except json.JSONDecodeError:
                continue

    return None


def _validate(data: dict) -> bool:
    """Return True if all required top-level keys are present and non-empty."""
    return all(data.get(k) for k in REQUIRED_KEYS)


async def get_or_generate_theory(lang, lang_name, level, topic_id, topic_title,
                                  topic_desc, native_lang, model):
    # ── cache hit ─────────────────────────────────────────────────────────────
    with get_db() as conn:
        row = conn.execute(
            "SELECT content FROM theory WHERE lang=? AND topic_id=? AND native_lang=?",
            (lang, topic_id, native_lang),
        ).fetchone()
    if row:
        return {"source": "cache", **json.loads(row["content"])}

    # ── generate with retries ─────────────────────────────────────────────────
    prompt = build_theory_prompt(lang_name, level, topic_title, topic_desc, native_lang)
    last_error = None

    for attempt in range(1, MAX_RETRIES + 1):
        try:
            raw = await call_ollama(prompt, model)
        except Exception as exc:
            last_error = f"Ollama request failed (attempt {attempt}): {exc}"
            print(f"[theory] {last_error}")
            continue

        data = _extract_json(raw)
        if data is None:
            last_error = f"No JSON found in model output (attempt {attempt}). Raw: {raw[:200]}"
            print(f"[theory] {last_error}")
            continue

        if not _validate(data):
            missing = REQUIRED_KEYS - set(data.keys())
            last_error = f"JSON missing keys {missing} (attempt {attempt})"
            print(f"[theory] {last_error}")
            continue

        # ── success: persist and return ───────────────────────────────────────
        with get_db() as conn:
            conn.execute(
                "INSERT OR REPLACE INTO theory (lang, topic_id, native_lang, content) VALUES (?,?,?,?)",
                (lang, topic_id, native_lang, json.dumps(data)),
            )
        return {"source": "live", **data}

    raise ValueError(f"Theory generation failed after {MAX_RETRIES} attempts. Last error: {last_error}")
