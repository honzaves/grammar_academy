# Spanish curriculum seed data

Theory lessons and exercises for the full Spanish curriculum (81 topics, A1–C2), so the
app can serve content instantly without generating anything. The Spanish is the Spanish of
Spain: vosotros, the present perfect for today, coche, ordenador, móvil.

**Totals:** 81 theory lessons, 2,430 exercises (30 per topic: 8 multiple choice, 8 fill in the
blank, 7 correction, 7 translation), `native_lang = English`.

The topics are the `es` part of `frontend/src/topics.js`; the topic ids must be the same there
and here.

| Level | Topics | Theory | Exercises |
|-------|-------:|-------:|----------:|
| A1 | 17 | 17 | 510 |
| A2 | 18 | 18 | 540 |
| B1 | 16 | 16 | 480 |
| B2 | 15 | 15 | 450 |
| C1 |  9 |  9 | 270 |
| C2 |  6 |  6 | 180 |
| **Total** | **81** | **81** | **2,430** |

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
python3 verify_seed.py  sql/seed_es_a1.sql --expect-topics 17 --per-topic 30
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
