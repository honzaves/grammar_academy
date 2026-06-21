# Grammar Academy

AI-powered grammar practice app. Generates exercises and theory lessons on demand via a locally-running Ollama LLM, caches everything in SQLite, and tracks progress and XP per language.

Eight languages (Spanish, French, German, Portuguese, Chinese, Japanese, Korean, Russian) across all six CEFR levels (A1–C2).

## Architecture

```
frontend/   React + Vite         (port 5173)
backend/    FastAPI + SQLite      (port 8000)
course.db   auto-created on first run
```

### Backend modules

```
backend/
├── main.py              Entry point — wires app together, health + theory routes
├── config.py            Env vars and language name map
├── database.py          SQLite context manager and schema init
├── duplicate.py         Near-duplicate exercise detection (Levenshtein)
├── ollama_client.py     Ollama HTTP helper and per-topic async locks
├── theory.py            Theory prompt builder and cache-or-generate (with retry)
├── exercises.py         Exercise prompt builder, generator, and pool filler
├── models.py            Pydantic request/response models
└── routes/
    ├── cache.py         Cache stats and clear endpoints
    ├── db_viewer.py     Read-only DB viewer and safe delete endpoints
    ├── exercises.py     POST /api/exercise and POST /api/pregenerate
    ├── progress.py      Progress and XP endpoints
    └── settings.py      Settings endpoints
```

### Frontend modules

```
frontend/src/
├── App.jsx              Root component — state and routing only
├── api.js               fetch wrapper (get / post / del)
├── constants.js         DEFAULT_MODEL, LEVELS, LANGS, ALL_TYPES, SELF_GRADE_TYPES, etc.
├── topics.js            Full CEFR curriculum data and getTopics() helper
├── styles.js            Global CSS string
├── components/
│   ├── Spinner.jsx
│   ├── XpBar.jsx
│   ├── TopicRing.jsx    SVG accuracy ring
│   ├── SourceBadge.jsx  "⚡ cached" / "✦ live" pill
│   └── TheoryPanel.jsx  Full-screen theory overlay
├── views/
│   ├── HomeView.jsx     Language selection grid
│   ├── CurriculumView.jsx  Level tabs and topic rows
│   ├── SessionView.jsx  Exercise card and feedback states
│   ├── ResultsView.jsx  End-of-session grade and stats
│   └── SettingsView.jsx Model, language, exercise types, cache table
└── utils/
    └── fuzzyGrade.js    levenshtein / norm / fuzzyGrade
```

### Exercise flow

1. Frontend requests an exercise via `POST /api/exercise`
2. Backend checks SQLite cache — serves instantly if available
3. If pool is below `POOL_TARGET`, background task tops it up via Ollama
4. If pool is empty, generates live, caches the result, and returns it

Near-duplicate detection (Levenshtein similarity ≥ 85%) prevents the model from repeating semantically identical questions.

## Setup

### 1. Ollama

```bash
ollama serve
ollama pull gemma4:31b   # or whichever model you prefer
```

### 2. Backend

```bash
cd backend
python -m venv venv
source venv/bin/activate        # Windows: venv\Scripts\activate
pip install -r requirements-dev.txt   # use requirements.txt for production
uvicorn main:app --reload
```

API: http://localhost:8000  
Interactive docs: http://localhost:8000/docs

### 3. Frontend

```bash
cd frontend
npm install
npm run dev
```

App: http://localhost:5173

The Vite dev server proxies all `/api/*` requests to `localhost:8000`.

## Running tests

Tests are fully self-contained — Ollama does not need to be running.

```bash
# Backend (61 tests)
cd backend
python -m pytest tests/ -v

# Frontend (49 tests)
cd frontend
npm test
```

## Environment variables (backend)

| Variable | Default | Description |
|---|---|---|
| `OLLAMA_URL` | `http://localhost:11434/api/chat` | Ollama endpoint |
| `OLLAMA_MODEL` | `gemma4:31b` | Default model (also set in `frontend/src/constants.js`) |
| `DB_PATH` | `course.db` | SQLite file path |
| `POOL_TARGET` | `15` | Exercises to cache per topic |

```bash
OLLAMA_MODEL=llama3.1:8b uvicorn main:app --reload
```

## API endpoints

| Method | Path | Description |
|---|---|---|
| GET | `/api/health` | Liveness check |
| POST | `/api/theory` | Get or generate a theory lesson |
| POST | `/api/exercise` | Get next exercise (cache or live) |
| POST | `/api/pregenerate` | Queue background exercise generation |
| GET | `/api/progress` | All progress keyed by lang → topic |
| POST | `/api/progress` | Record a single attempt result |
| GET | `/api/xp` | XP totals per language |
| POST | `/api/xp` | Add XP |
| GET | `/api/settings` | Load persisted settings |
| POST | `/api/settings` | Save settings |
| GET | `/api/cache/stats` | Per-topic exercise counts |
| DELETE | `/api/cache/{lang}/{topic_id}` | Clear exercise cache for a topic |
| DELETE | `/api/theory/{lang}/{topic_id}` | Clear theory cache for a topic |
| GET | `/api/db/overview` | Row counts and duplicate summary |
| GET | `/api/db/exercises` | Paginated exercise rows |
| GET | `/api/db/theory` | Theory rows with content preview |
| GET | `/api/db/progress` | Raw progress table |
| DELETE | `/api/db/exercises/duplicates` | Remove exact duplicate exercises |
| DELETE | `/api/db/exercises/{id}` | Delete a single exercise |

## Notes

- All data (progress, XP, exercises, theory, settings) lives in `course.db` — survives restarts and browser clears
- Cached exercises are marked ⚡ cached in the UI; live-generated ones show ✦ live
- Theory generation retries up to 3 times and handles malformed/truncated model output gracefully
- The DB viewer page (`/db-viewer.html`) lets you inspect and clean the database without SQL
- To refresh stale exercises for a topic: `DELETE /api/cache/{lang}/{topic_id}`
