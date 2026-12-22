import json
import logging

from config import LANG_VARIETY
from database import get_db
from llm import generate_json

log = logging.getLogger("course")

REQUIRED_KEYS = ("summary", "sections", "examples", "mistakes")


def build_theory_prompt(lang_name, level, topic_title, topic_desc, native_lang, variety=None):
    variety_block = f"\nLANGUAGE VARIETY: {variety}\n" if variety else ""
    return f"""You are a professional {lang_name} grammar teacher writing a comprehensive reference lesson for a {level} student.

Language being taught: {lang_name}
Student's native language: {native_lang}
Topic: {topic_title}
Description: {topic_desc}
{variety_block}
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


async def get_or_generate_theory(lang, lang_name, level, topic_id, topic_title,
                                  topic_desc, native_lang, model, force=False):
    log.info("[theory] request lang=%s topic=%s level=%s native=%s model=%s force=%s",
             lang, topic_id, level, native_lang, model, force)

    # ── Cache check (skipped when force-regenerating) ─────────────────────────
    if not force:
        with get_db() as conn:
            row = conn.execute(
                "SELECT content FROM theory WHERE lang=? AND topic_id=? AND native_lang=?",
                (lang, topic_id, native_lang),
            ).fetchone()
        if row:
            log.info("[theory] cache hit for %s/%s (%s)", lang, topic_id, native_lang)
            return {"source": "cache", **json.loads(row["content"])}

    log.info("[theory] generating (force=%s)", force)

    # ── Build prompt ──────────────────────────────────────────────────────────
    prompt = build_theory_prompt(lang_name, level, topic_title, topic_desc, native_lang,
                                 variety=LANG_VARIETY.get(lang))
    log.debug("[theory] prompt length=%d chars", len(prompt))

    # ── Generate + parse (unlimited tokens; generate_json retries the whole
    #    cycle — including missing/empty required keys — before raising) ───────
    data = await generate_json(prompt, model, num_predict=-1, required_keys=REQUIRED_KEYS)

    log.info("[theory] parsed OK — summary=%r sections=%d examples=%d mistakes=%d",
             data.get("summary", "")[:60],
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
