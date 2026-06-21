# Spanish Curriculum Seed Data — Design

**Date:** 2026-06-21
**Status:** Approved (design); implementation pending, user-gated by step.

## Goal

Pre-bake the entire Spanish curriculum (theory + exercises) as loadable SQL so the
app can serve grammar lessons and practice exercises instantly, without requiring
Ollama to generate them at runtime.

- **Coverage:** all 47 Spanish topics across A1–C2 (from `frontend/src/topics.js`).
- **Volume:** 15 exercises per topic → **47 theory lessons + 705 exercises**.
- **Native language:** English (fixed for this batch).
- **Delivery:** one `.sql` file per CEFR level, produced in user-gated steps.

## Why a generator, not hand-written SQL

The dominant failure mode for a batch this size is SQL string escaping. Theory
`content` is a JSON blob and exercise `question`/`correct_answer`/`explanation` are
free text full of apostrophes (`it's`, `doesn't`, `the verb's stem`). A single
missed `'`→`''` doubling breaks `executescript()` for an entire file, or corrupts
silently.

**Resolution:** author content as **structured JSON**, then emit `.sql`
programmatically so escaping is always correct. The deliverable is still real
per-level `.sql` files; the JSON is the authoring intermediate (kept in-repo so the
SQL can be regenerated).

## Artifacts / layout

```
backend/seed/
  data/   es_a1.json … es_c2.json          ← authored content (intermediate, in-repo)
  sql/    seed_es_a1.sql … seed_es_c2.sql   ← generated deliverable
  generate_sql.py                           ← data/<level>.json → sql/seed_es_<level>.sql
  seed_loader.py                            ← takes a .sql filepath, upserts into the DB
```

### JSON authoring format (per level file)

```jsonc
{
  "lang": "es",
  "level": "A1",
  "native_lang": "English",
  "topics": [
    {
      "topic_id": "es_a1_1",
      "theory": {
        "summary": "…",
        "sections": [{ "title": "…", "body": "…" }],
        "examples": [{ "target": "…", "translation": "…", "note": "…" }],
        "mistakes": [{ "wrong": "…", "right": "…", "why": "…" }]
      },
      "exercises": [
        {
          "type": "multiple_choice",
          "question": "…",
          "options": ["A) …", "B) …", "C) …", "D) …"],
          "correct_answer": "B",
          "explanation": "…"
        },
        {
          "type": "fill_blank",
          "question": "… ___ …",
          "options": [],
          "correct_answer": "…",
          "explanation": "…"
        }
        // … 15 total
      ]
    }
  ]
}
```

## Content contract (field fidelity)

Verified against the actual frontend consumers (`TheoryPanel.jsx`,
`SessionView.jsx`, `utils/fuzzyGrade.js`) and backend storage (`exercises.py`,
`theory.py`), not just the generation prompts.

### Theory (`theory` table, `content` column = JSON string)
Shape rendered by `TheoryPanel.jsx`:
- `summary`: string
- `sections`: `[{ title, body }]` — 2–3 sections
- `examples`: `[{ target, translation, note }]` — 4–6 examples (`note` may be `""`)
- `mistakes`: `[{ wrong, right, why }]` — 2–3 mistakes

`target`/`wrong`/`right` are Spanish; all explanatory prose
(`summary`/`body`/`translation`/`note`/`why`) is English.

### Exercises (`exercises` table)
Columns: `lang, level, topic_id, type, question, options, correct_answer,
explanation, native_lang`.

- `lang` = `'es'`
- `topic_id` = exact id from `topics.js` (e.g. `es_a1_1`)
- `level` = the topic's CEFR level (e.g. `'A1'`)
- `native_lang` = `'English'`
- `type` ∈ `{ multiple_choice, fill_blank, correction, translation }` (exact strings)
- `options` = JSON array string:
  - **multiple_choice:** `["A) …", "B) …", "C) …", "D) …"]`
  - **all other types:** `[]`
- `correct_answer`:
  - **multiple_choice:** the bare letter, e.g. `"B"` (frontend matches by `charAt(0)`)
  - **fill_blank:** the exact Spanish word(s) completing the sentence
  - **correction:** the fully corrected Spanish sentence (self-graded)
  - **translation:** the correct Spanish translation (self-graded)
- `explanation` = English, explains why the answer is correct

### Per-topic exercise mix
15 exercises, distinct from one another: ~4 multiple_choice, ~4 fill_blank,
~4 correction, ~3 translation. Direct inserts bypass the runtime 85% near-duplicate
check, so variety is the author's responsibility; identical `question` text within a
topic collides on the `UNIQUE(lang, topic_id, question)` index.

## SQL / upsert semantics

Generated SQL uses `ON CONFLICT` upserts so re-running a file is idempotent:

- **theory:** `ON CONFLICT(lang, topic_id, native_lang) DO UPDATE SET content=excluded.content`
- **exercises:** `ON CONFLICT(lang, topic_id, question) DO UPDATE SET
  level=excluded.level, type=excluded.type, options=excluded.options,
  correct_answer=excluded.correct_answer, explanation=excluded.explanation,
  native_lang=excluded.native_lang`

All string literals are escaped programmatically (`'`→`''`); UTF-8 (Spanish accents,
¿¡) is written directly.

**Caveat (documented in each file header):** re-running updates matching rows but
does not delete stale rows. If a topic's questions are later changed/removed,
obsolete exercises remain until manually cleared (e.g. `DELETE /api/cache/es/{topic_id}`).

## Loader (`seed_loader.py`)

```
python seed_loader.py <path-to.sql>
```

- Ensures schema exists via `database.init_db()`.
- Executes the file against `config.DB_PATH` (respects the `DB_PATH` env var, read
  lazily per the project's existing convention).
- Prints theory/exercise row counts before and after.
- Idempotent (SQL is upsert-based).

## Verification harness

A small check (used in Step 0 and after every level step): load a generated `.sql`
into a **throwaway temp SQLite DB** and assert:
1. zero SQL errors during `executescript`;
2. theory rows == number of topics in the file;
3. exercise rows == 15 × number of topics;
4. spot-check: MC rows have non-empty `options` + single-letter `correct_answer`;
   non-MC rows have `options == '[]'`.

This catches escaping bugs and constraint violations at creation time, not steps later.

## Step plan (user-gated: "continue" / "pause" between steps)

- **Step 0** — Build `generate_sql.py`, `seed_loader.py`, and the verification
  harness. Validate end-to-end on **one sample topic** (`es_a1_1`): author JSON →
  generate SQL → load into temp DB → assert counts. Confirms the whole pipeline
  before any bulk authoring.
- **Step 1** — A1: 10 topics → 10 theory + 150 exercises.
- **Step 2** — A2: 13 topics → 13 theory + 195 exercises.
- **Step 3** — B1: 9 topics → 9 theory + 135 exercises.
- **Step 4** — B2: 7 topics → 7 theory + 105 exercises.
- **Step 5** — C1: 5 topics → 5 theory + 75 exercises.
- **Step 6** — C2: 3 topics → 3 theory + 45 exercises.

Each level step: author JSON → generate SQL → load into temp DB and assert row
counts before the step is declared done. Content quality (correct Spanish,
level-appropriate difficulty, varied scenarios) is the primary bar and is the
author's responsibility.

## Out of scope

- Other languages (only Spanish, `es`).
- Native languages other than English.
- Modifying app runtime behavior, routes, or the pool/dedup logic.
- Deleting or migrating existing DB content.

## Notes

- The repo is **not** a git repository, so the design doc is written but not committed.