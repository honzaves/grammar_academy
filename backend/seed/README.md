# Spanish curriculum seed data

Theory lessons and exercises for the full Spanish curriculum (81 topics, A1–C2), so the
app can serve content instantly without generating anything. The Spanish is the Spanish of
Spain: vosotros, the present perfect for today, coche, ordenador, móvil.

**Totals:** 81 theory lessons, 4,860 exercises (60 per topic: 16 multiple choice, 16 fill in the
blank, 14 correction, 14 translation), `native_lang = English`.

Each level has two files. `es_<level>.json` has the lessons and the first 30 exercises per topic;
`es_<level>_more.json` has 30 further exercises per topic and no lessons, so that you practise the
structure in new sentences instead of remembering the old ones.

The topics are the `es` part of `frontend/src/topics.js`; the topic ids must be the same there
and here.

| Level | Topics | Theory | Exercises |
|-------|-------:|-------:|----------:|
| A1 | 17 | 17 | 1,020 |
| A2 | 18 | 18 | 1,080 |
| B1 | 16 | 16 | 960 |
| B2 | 15 | 15 | 900 |
| C1 |  9 |  9 | 540 |
| C2 |  6 |  6 | 360 |
| **Total** | **81** | **81** | **4,860** |

## Layout

```
seed/
  data/   es_a1.json, es_a1_more.json …          authored content (edit these)
  sql/    seed_es_a1.sql, seed_es_a1_more.sql …  generated, loadable (do not hand-edit)
  generate_sql.py   data/<name>.json -> sql/seed_<name>.sql
  seed_loader.py    loads (upserts) a .sql file into the app DB
  verify_seed.py    loads .sql files into a throwaway temp DB and asserts integrity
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
for f in sql/seed_es_*.sql; do python3 seed_loader.py $f; done

# target a specific database file
DB_PATH=/path/to/course.db python3 seed_loader.py sql/seed_es_a1.sql
```

## Regenerating after editing content

```bash
python3 generate_sql.py data/es_a1.json          # -> sql/seed_es_a1.sql
python3 generate_sql.py data/es_a1_more.json     # -> sql/seed_es_a1_more.sql
python3 verify_seed.py  sql/seed_es_a1.sql sql/seed_es_a1_more.sql --expect-topics 17 --per-topic 60
```

Give `verify_seed.py` both files of a level: a question that is in both would replace the first
one when loaded, and only the count per topic (60) shows that.

`verify_seed.py` checks: zero SQL errors, the per-row content contract
(MC has 4 options + a single-letter answer; non-MC has empty options; theory has all
required nested fields), upsert idempotency, and (optionally) row counts.

## Upsert semantics & caveat

The generated SQL uses `ON CONFLICT` upserts:

- theory → `ON CONFLICT(lang, topic_id, native_lang) DO UPDATE`
- exercises → `ON CONFLICT(lang, topic_id, question) DO UPDATE`

Re-running updates matching rows but **does not delete stale rows**. If a question is
later changed or removed, the old row remains until cleared manually
(in the DB viewer, or `DELETE /api/cache/es/{topic_id}` with the server started with
`GENERATE_BUTTONS=1`).
