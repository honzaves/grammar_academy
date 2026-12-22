# Grammar Academy

AI-powered grammar practice app. Generates exercises and theory lessons on demand via a locally-running LLM — in-process [mlx-lm](https://github.com/ml-explore/mlx-lm) on Apple silicon (default) or an Ollama server — caches everything in SQLite, and tracks progress and XP per language.

Eight languages (Spanish, French, German, Portuguese, Chinese, Japanese, Korean, Russian) across all six CEFR levels (A1–C2).

Start it with `./run.sh` (after the [setup](#setup) below). It also works on an iPhone: the phone keeps its own copy, practises without the Mac and syncs when it can reach it. See [docs/iphone.md](docs/iphone.md).

## Architecture

```
run.sh      starts everything as one process on http://localhost:8001
frontend/   React + Vite          (built into frontend/dist, served by the backend)
backend/    FastAPI + SQLite
tools/      phone_check.py: the phone flow, checked in a real browser
backend/course.db   auto-created on first run
```

### Backend modules

```
backend/
├── serve.py             What run.sh runs: build the UI if stale, serve it with the API, open the browser
├── main.py              FastAPI app — thin orchestrator: startup checks, routers, /api/health, built UI
├── ui.py                Serves frontend/dist at /
├── access.py            Hosts other than localhost get only the UI and the phone's two endpoints
├── config.py            Env vars and language name map
├── database.py          SQLite context manager and schema init
├── duplicate.py         Near-duplicate exercise detection (Levenshtein)
├── llm.py               Backend-agnostic generate()/generate_json() — retry, dispatch,
│                        JSON extraction, per-topic async pool locks
├── mlx_client.py        In-process mlx backend (mlx-lm, mlx-vlm fallback)
├── ollama_client.py     Ollama HTTP backend (one round-trip)
├── theory.py            Theory prompt builder and cache-or-generate
├── exercises.py         Exercise prompt builder, generator, scenario rotation, pool filler
├── models.py            Pydantic request/response models
├── store.py             SQL for progress, XP, settings and the phone's offline copy
└── routes/
    ├── cache.py         Cache stats and clear endpoints (per-topic and per-language)
    ├── db_viewer.py     Read-only DB viewer and safe delete endpoints
    ├── exercises.py     POST /api/exercise and POST /api/pregenerate
    ├── offline.py       The phone's two endpoints: result sync and content download
    ├── progress.py      Progress and XP endpoints
    ├── settings.py      Settings endpoints
    └── theory.py        POST /api/theory
```

### Frontend modules

```
frontend/src/
├── App.jsx              Root component — state and routing only
├── api.js               fetch wrapper (get / post / del)
├── pwa.js               Registers the phone app's service worker
├── fonts.css            The two fonts, built into the app
├── constants.js         DEFAULT_MODEL, LEVELS, LANGS, ALL_TYPES, SELF_GRADE_TYPES, etc.
├── topics.js            Full CEFR curriculum data and getTopics() helper
├── styles.js            Not imported; the app's CSS is in App.jsx
├── components/
│   ├── Spinner.jsx
│   ├── XpBar.jsx
│   ├── TopicRing.jsx    SVG accuracy ring
│   ├── BulkProgress.jsx Progress list of a bulk generation run
│   ├── SourceBadge.jsx  "⚡ cached" / "✦ live" pill
│   ├── SaveError.jsx    "A result could not be saved."
│   └── TheoryPanel.jsx  Full-screen theory overlay
├── views/
│   ├── HomeView.jsx     Language selection grid
│   ├── CurriculumView.jsx  Level tabs and topic rows
│   ├── SessionView.jsx  Exercise card and feedback states
│   ├── ResultsView.jsx  End-of-session grade and stats
│   └── SettingsView.jsx Model, language, exercise types, cache table
├── data/                One interface to the app's data
│   ├── index.js         getData(): picks the Mac's or the phone's implementation
│   ├── mode.js          Phone mode: any address but localhost, or ?phone=1
│   ├── server.js        The Mac's: API calls
│   ├── phone.js         The phone's: its own copy, results waiting to be sent, sync
│   ├── db.js            IndexedDB storage for phone.js
│   └── rules.js         Exercise choice, progress and status text on the phone
└── utils/
    ├── bulkGenerate.js  Bulk generation loop; waits for backend fill tasks
    └── fuzzyGrade.js    levenshtein / norm / fuzzyGrade

frontend/sw/             The phone app's service worker; plugin.js writes dist/sw.js on build
frontend/public/         Web app manifest and icons
```

### Exercise flow

1. Frontend requests an exercise via `POST /api/exercise`
2. Backend checks SQLite cache — serves instantly if available
3. If pool is below `POOL_TARGET`, a background task tops it up via the LLM backend, rotating through 18 scenario themes for variety
4. If pool is empty, generates live, caches the result, and returns it

Near-duplicate detection (Levenshtein similarity ≥ 85%) prevents the model from repeating semantically identical questions.

## Setup

Once:

```bash
cd backend
python -m venv venv             # run.sh uses backend/venv
source venv/bin/activate
pip install -r requirements-dev.txt   # use requirements.txt for production
pip install -r requirements-mlx.txt   # mlx backend (default, Apple silicon only)
```

Node 18+ is needed to build the UI.

## Running

```bash
./run.sh                 # from the repo root
```

This starts one process on http://localhost:8001 and opens it in the browser. Quit with Ctrl+C.

- The UI is built first (`npm run build`, plus `npm ci` if `node_modules` is missing or older than `package-lock.json`) when `frontend/dist` is missing or older than the frontend sources. If the build fails, nothing starts.
- `./run.sh --no-browser` skips opening the browser; `PORT=9000 ./run.sh` uses another port.
- The server listens on `127.0.0.1` only, and the Mac is kept awake (`caffeinate`) while it runs.

The default backend is `mlx`: the model (`MLX_MODEL`) runs in-process. It is loaded on the first generation, not at startup, so the first answer takes about 15 seconds. It holds ~26 GB of memory while loaded (default model). After 15 minutes without a generation (`MLX_IDLE_UNLOAD`) it is released, and the next generation loads it again. Startup **hard-fails** if the selected backend isn't available (mlx: the packages aren't installed; Ollama: the server can't be reached).

To use Ollama instead (any platform, no mlx install needed):

```bash
ollama serve
ollama pull gemma4:31b            # or whichever model you prefer
LLM_BACKEND=ollama ./run.sh
```

Interactive API docs: http://localhost:8001/docs

## Filling up content

Spanish comes complete with the app (see `backend/seed`). The buttons that let the model generate content are switched off: they are hidden, and the server refuses what they do. To use them, start the app with

```bash
GENERATE_BUTTONS=1 ./run.sh
```

or change the default of `GENERATE_BUTTONS` in `backend/config.py`. Opening a topic without content generates it either way.

Besides **⟳ Generate more** on each topic (10 exercises) and **↻ Regenerate** in each lesson (replaces it), the curriculum page of a language then has two bulk buttons:

- **＋ Generate missing** keeps everything, adds a lesson to each topic that has none, and tops each topic up to 50 exercises. Script topics get a lesson only. Running it again continues where it stopped.
- **⟳ Reset & Generate All** deletes the language's exercises and lessons first, then generates them again (script topics are left alone).

Either can take hours, and the tab must stay open. A topic that fails (including one that gained no exercises) is marked in the progress list and the run goes on; the summary also counts topics that ended below 50. Only one run can be active at a time. Going to another page does not stop it: the progress list is on every language's curriculum page until you close it, and Cancel works from there. Reloading or closing the tab ends the run.

## Development

Two processes, with hot reload:

```bash
# from backend/ (venv active)
uvicorn main:app --reload --port 8001

# from frontend/
npm install
npm run dev
```

App: http://localhost:5173. The Vite dev server proxies all `/api/*` requests to `localhost:8001` (or `$PORT`). Note that `uvicorn --reload` restarts the process on every code change, so the next generation loads the model again.

## Running tests

Tests are fully self-contained — no LLM backend needs to be running or installed.

```bash
# Backend (213 tests)
cd backend
python -m pytest tests/ -v

# Frontend (301 tests)
cd frontend
npm test
```

The whole phone flow (copy, offline session, sync, lost reply, screen widths) runs in headless Chrome against a temporary database, without a model. From the repo root, with Google Chrome, [uv](https://docs.astral.sh/uv/) and `backend/venv`:

```bash
uv run --no-project --with playwright python tools/phone_check.py
```

## Environment variables (backend)

| Variable | Default | Description |
|---|---|---|
| `LLM_BACKEND` | `mlx` | LLM backend: `mlx` (in-process, Apple silicon) or `ollama` (HTTP) |
| `LLM_RETRIES` | `2` | Generation retries on failure (both backends → up to 3 attempts) |
| `MLX_MODEL` | `mlx-community/gemma-4-26B-A4B-it-qat-mxfp8` | Resident mlx model (mlx backend only) |
| `MLX_MAX_TOKENS` | `24000` | Token cap for mlx generation (maps Ollama's `num_predict`) |
| `MLX_IDLE_UNLOAD` | `900` | Idle seconds before the mlx model is released (`0` = never) |
| `GENERATE_BUTTONS` | `0` | `1` shows the generate buttons; otherwise they are hidden and the server refuses what they do |
| `OLLAMA_URL` | `http://localhost:11434/api/chat` | Ollama endpoint (ollama backend only) |
| `OLLAMA_MODEL` | `gemma4:31b` | Default model (also set in `frontend/src/constants.js`) |
| `DB_PATH` | `backend/course.db` | SQLite file path |
| `PORT` | `8001` | Port for `./run.sh` (and the dev proxy target) |
| `UI_DIST` | `frontend/dist` | Built UI served at `/`, if the folder exists |
| `POOL_TARGET` | `15` | Exercises to cache per topic |

```bash
LLM_BACKEND=ollama OLLAMA_MODEL=llama3.1:8b ./run.sh
```

## API endpoints

| Method | Path | Description |
|---|---|---|
| GET | `/api/health` | Liveness check |
| POST | `/api/theory` | Get or generate a theory lesson |
| POST | `/api/exercise` | Get next exercise (cache or live) |
| POST | `/api/pregenerate` | Queue background exercise generation |
| GET | `/api/pregenerate/{lang}/{topic_id}` | Whether that generation is still running, and the exercise count |
| GET | `/api/progress` | All progress keyed by lang → topic |
| POST | `/api/progress` | Record a single attempt result |
| GET | `/api/xp` | XP totals per language |
| POST | `/api/xp` | Add XP |
| GET | `/api/settings` | Load persisted settings |
| POST | `/api/settings` | Save settings |
| POST | `/api/offline/sync` | Take the phone's practice results (each counted once), return the current state |
| GET | `/api/offline/content` | All exercises and lessons with their version, for the phone's offline copy |
| GET | `/api/cache/stats` | Per-topic exercise counts |
| DELETE | `/api/cache/{lang}` | Clear exercise cache for a whole language |
| DELETE | `/api/cache/{lang}/{topic_id}` | Clear exercise cache for a topic |
| DELETE | `/api/theory/{lang}` | Clear theory cache for a whole language |
| DELETE | `/api/theory/{lang}/{topic_id}` | Clear theory cache for a topic |
| GET | `/api/db/overview` | Row counts and duplicate summary |
| GET | `/api/db/exercises` | Paginated exercise rows |
| GET | `/api/db/theory` | Theory rows with content preview |
| GET | `/api/db/progress` | Raw progress table |
| DELETE | `/api/db/exercises/duplicates` | Remove exact duplicate exercises |
| DELETE | `/api/db/exercises/{id}` | Delete a single exercise |

## Notes

- On the Mac all data (progress, XP, exercises, theory, settings) lives in `backend/course.db` — survives restarts and browser clears. The phone keeps a copy and its unsent results in the browser (IndexedDB)
- Cached exercises are marked ⚡ cached in the UI; live-generated ones show ✦ live
- All generation is retried up to 3 times (`LLM_RETRIES`) and handles malformed, fenced, or truncated model output gracefully; theory lessons are only cached once all required sections are present
- The DB viewer page (`/db-viewer.html`) lets you inspect and clean the database without SQL
- To refresh stale exercises for a topic: `DELETE /api/cache/{lang}/{topic_id}` (needs `GENERATE_BUTTONS=1`)
