# Spanish curriculum seed data

Pre-baked theory lessons and exercises for the full Spanish curriculum (47 topics,
A1–C2), so the app can serve content instantly without calling Ollama.

**Totals:** 47 theory lessons, 705 exercises (15 per topic), `native_lang = English`.

| Level | Topics | Theory | Exercises |
|-------|-------:|-------:|----------:|
| A1 | 10 | 10 | 150 |
| A2 | 13 | 13 | 195 |
| B1 |  9 |  9 | 135 |
| B2 |  7 |  7 | 105 |
| C1 |  5 |  5 |  75 |
| C2 |  3 |  3 |  45 |
| **Total** | **47** | **47** | **705** |

## Layout

```
seed/
  data/   es_a1.json … es_c2.json       authored content (edit these)
  sql/    seed_es_a1.sql … seed_es_c2.sql  generated, loadable (do not hand-edit)
  generate_sql.py   data/<level>.json -> sql/seed_es_<level>.sql
  seed_loader.py    loads (upserts) a .sql file into the app DB
  verify_seed.py    loads a .sql into a throwaway temp DB and asserts integrity
```

Content is authored as JSON (where escaping is reliable) and the `.sql` is emitted
programmatically, so quote-escaping is always correct.

## Loading into the database

`seed_loader.py` upserts a generated `.sql` file into `config.DB_PATH` (honouring the
`DB_PATH` env var, exactly like the running app). It is idempotent.

```bash
cd backend/seed

# load one level
python3 seed_loader.py sql/seed_es_a1.sql

# load the whole curriculum
for lvl in a1 a2 b1 b2 c1 c2; do python3 seed_loader.py sql/seed_es_$lvl.sql; done

# target a specific database file
DB_PATH=/path/to/course.db python3 seed_loader.py sql/seed_es_a1.sql
```

## Regenerating after editing content

```bash
python3 generate_sql.py data/es_a1.json          # -> sql/seed_es_a1.sql
python3 verify_seed.py  sql/seed_es_a1.sql --expect-topics 10 --per-topic 15
```

`verify_seed.py` checks: zero SQL errors, the per-row content contract
(MC has 4 options + a single-letter answer; non-MC has empty options; theory has all
required nested fields), upsert idempotency, and (optionally) row counts.

## Upsert semantics & caveat

The generated SQL uses `ON CONFLICT` upserts:

- theory → `ON CONFLICT(lang, topic_id, native_lang) DO UPDATE`
- exercises → `ON CONFLICT(lang, topic_id, question) DO UPDATE`

Re-running updates matching rows but **does not delete stale rows**. If a question is
later changed or removed, the old row remains until cleared manually
(`DELETE /api/cache/es/{topic_id}` or the DB viewer).
