# One Command + Offline Phone App Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Start Grammar Academy with one command on the Mac, and practise offline on an iPhone from a synced copy of its content.

**Architecture:** FastAPI serves the built React UI from one process and loads the model only when generating. The UI reads and writes through one data interface with two implementations: the Mac's (HTTP) and the phone's (IndexedDB plus an outbox). Two endpoints sync the phone; a service worker keeps the app's files on it.

**Tech Stack:** Python 3.13, FastAPI, SQLite, mlx; React 18, Vite 5, Vitest; IndexedDB, service worker; Playwright for the browser check.

**Spec:** `docs/superpowers/specs/2026-12-22-one-command-and-phone-design.md`

## Global Constraints

- Work directly on `main`; no branches or worktrees. Stage files by name: the tree has unrelated untracked files (`.DS_Store`, `*.bak`, `__pycache__`).
- Backend Python is `backend/venv` (3.13), never the root `.venv`.
- Port 8001 on `127.0.0.1`. Ports 8000 and 8080 belong to other running apps: never stop them.
- Tailscale port 8444. Not 443 (shared with `/fit` and `/cook`) or 8443 (used in `/cook`'s setup guide). It is part of the phone's storage address, so it must not change after installing.
- Never touch `backend/course.db` in tests or checks: use `DB_PATH` with a temporary file.
- Phone mode calls only `POST /api/offline/sync` and `GET /api/offline/content`.
- New runtime dependencies: none in Python; `@fontsource/cormorant-garamond` and `@fontsource-variable/dm-sans` (5.x) in npm. Dev only: `fake-indexeddb` (6.x).
- New backend modules go into the module list in `backend/tests/conftest.py`.
- Commit messages end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.
- **"Run all tests"** means this, in one call (baseline: 93 backend, 53 frontend):

```bash
cd /Users/jan/Projects/grammar_academy
(cd backend && venv/bin/python -m pytest tests/test_api.py -q) &
(cd backend && venv/bin/python -m pytest tests -q --ignore=tests/test_api.py) &
(cd frontend && npx vitest run) & wait
```

## Review Focus

1. The Mac is asleep or its server is stopped while Tailscale is up, so sync gets a 502 HTML page: results stay queued and practice continues. (Task 6)
2. A topic has fewer exercises than the session length, or every question is skipped: the session ends on the results page, not an error. (Task 7)
3. Content is regenerated on the Mac while the phone is mid-session: the open question can still be answered and its result counts. (Tasks 5, 6)
4. The phone cannot write to its storage: the user sees that the result was not saved. (Task 7)
5. `./run.sh` is started twice: the second one says the app is already running and exits. (Task 1)

## File Map

| File | Responsibility |
|---|---|
| `run.sh`, `backend/serve.py` | Build if stale, run the server, open the browser, exit promptly |
| `backend/ui.py` | Serve `frontend/dist` |
| `backend/store.py` | Progress, XP and settings reads and writes, shared by all routes |
| `backend/routes/offline.py` | The two phone endpoints |
| `frontend/src/data/` | `mode.js`, `index.js`, `server.js`, `phone.js`, `db.js`, `rules.js` |
| `frontend/src/utils/bulkGenerate.js`, `components/BulkProgress.jsx` | Bulk generation, moved out of `CurriculumView.jsx` |
| `frontend/sw/worker.js`, `frontend/sw/plugin.js` | Service worker and the build step that fills in its file list |
| `frontend/public/` | Manifest and icons |
| `tools/phone_check.py` | Browser check of the whole phone flow |

---

### Task 1: One command

**Files:**
- Create: `run.sh`, `backend/serve.py`, `backend/ui.py`, `backend/tests/test_serve.py`, `backend/tests/test_ui.py`
- Modify: `backend/config.py`, `backend/main.py`, `backend/tests/conftest.py`, `frontend/vite.config.js`, `frontend/db-viewer.html:153`, `frontend/src/views/HomeView.jsx`, `.gitignore`, `README.md`, `CLAUDE.md`

**Interfaces:**
- Produces:
  - `config.DB_PATH` (absolute default next to `config.py`), `config.UI_DIST: str` (env `UI_DIST`, default `<repo>/frontend/dist`)
  - `ui.mount_ui(app: FastAPI, dist: Path) -> bool`
  - `serve.ui_is_stale(frontend: Path) -> bool`, `serve.build_ui(frontend: Path) -> None`, `serve.serve(port: int, open_browser: bool) -> None` (ends the process)

- [ ] **Step 1: Write the failing tests**

`test_ui.py` (a bare `FastAPI()` with a `/api/health` route, and a `dist` in `tmp_path` holding `index.html`, `sw.js`, `assets/a.js`):

```python
def test_serves_ui_and_api_routes_win(...):
    assert mount_ui(app, dist) is True
    assert client.get("/").text == INDEX
    assert client.get("/").headers["cache-control"] == "no-cache"
    assert client.get("/sw.js").headers["cache-control"] == "no-cache"
    assert client.get("/assets/a.js").status_code == 200
    assert client.get("/api/health").json() == {"status": "ok"}

def test_no_build_means_no_ui(...):
    assert mount_ui(app, tmp_path / "missing") is False
    assert client.get("/").status_code == 404

def test_no_cors_header(client):   # conftest client
    r = client.get("/api/health", headers={"Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in r.headers

def test_db_path_does_not_depend_on_cwd(tmp_path):
    # in a subprocess (cwd=tmp_path, no DB_PATH): reloading config here would leave later tests on the real database
    assert printed_db_path == str(BACKEND / "course.db")
```

`test_serve.py`:

```python
def test_stale_when_missing_or_older(tmp_path)        # no dist → True; dist newer → False; touch src/App.jsx → True
def test_dotfiles_do_not_make_it_stale(tmp_path)      # newer src/.DS_Store → False
def test_failed_build_stops_with_error(monkeypatch)   # subprocess.run returncode 1 → SystemExit, code != 0
def test_missing_node_modules_installs_first(...)     # commands run: ["npm","ci"], then ["npm","run","build"]
def test_port_in_use_exits_1(tmp_path)                # subprocess; stderr contains "already running", returncode == 1
def test_restart_right_after_quitting(tmp_path)       # start, one request, Ctrl+C, start again at once: it starts
def test_ctrl_c_during_generation_exits_quickly(tmp_path)
```

The last one runs a helper script in a subprocess. It patches `mlx_client._load_runtime` with a runtime that sleeps 30 s, then calls `serve.serve(port, False)`. The test posts to `/api/pregenerate`, waits 1 s, sends `SIGINT`, and asserts the process ends within 6 s with code 0.

- [ ] **Step 2: Run them and see them fail**

Run: `cd backend && venv/bin/python -m pytest tests/test_ui.py tests/test_serve.py -q`
Expected: FAIL, `No module named 'ui'` / `'serve'`

- [ ] **Step 3: Implement `ui.py`, `config.py` and `main.py`**

`mount_ui` mounts a `StaticFiles(html=True)` subclass at `/` that adds `Cache-Control: no-cache` to everything outside `assets/`. In `main.py`, call it after all routes and remove `CORSMiddleware`. In `conftest.py`:

- At the very top, before any app import, set `os.environ["DB_PATH"]` to a file in a new temporary folder. Today the 31 tests in `test_utils.py` run `init_db()` on the real `course.db`: their fixture sets `DB_PATH` after `config` is already loaded. Harmless so far, but Task 5 would add a table to it.
- Set `UI_DIST` to a missing folder so a local build can't affect tests, and add `"ui"` to the module list.

- [ ] **Step 4: Implement `serve.py` and `run.sh`**

- Stale means `dist/index.html` is missing or older than any non-dotfile in `src/`, `public/`, `sw/`, or `index.html`, `db-viewer.html`, `vite.config.js`, `package.json`, `package-lock.json`.
- Bind the socket first, with `SO_REUSEADDR` so a quick restart works. If it is taken, print `Port 8001 is in use. Grammar Academy may be already running: http://localhost:8001` to stderr and exit 1.
- Import `main` only after the build, because it mounts `dist` on import.
- The exit path is fixed (checked with a real Ctrl+C: 3.2 s). uvicorn re-raises the signal, and only `os._exit` skips waiting for the mlx thread:

```python
server = uvicorn.Server(uvicorn.Config(main.app, timeout_graceful_shutdown=3))
try:
    server.run(sockets=[sock])
except KeyboardInterrupt:
    pass
finally:
    logging.shutdown()
    os._exit(0 if server.started else 3)
```

- Open the browser from a daemon thread once `server.started` is true. `PORT` overrides 8001; `--no-browser` skips opening.
- `run.sh` (executable) changes to the repo root and `exec`s `backend/venv/bin/python backend/serve.py "$@"`, under `caffeinate -i` when that command exists.

- [ ] **Step 5: Update the frontend configuration**

- `vite.config.js`: `build.rollupOptions.input` with `index.html` and `db-viewer.html`; proxy target `http://localhost:${process.env.PORT || 8001}`.
- `db-viewer.html:153`: `const API = '';`
- `HomeView.jsx` banner: `⚠ Cannot reach the backend. Start it with ./run.sh`
- `.gitignore`: end the last line with a newline, then add `frontend/dist`.

- [ ] **Step 6: Run all tests**

Expected: all pass, with 11 new backend tests, and `git status --short backend/course.db` prints nothing.

- [ ] **Step 7: Check it for real**

Run with `DB_PATH` set to a copy of `course.db` and `LLM_BACKEND=mlx`: `./run.sh --no-browser`. Check that `/`, `/db-viewer.html` and `/api/health` return 200 on 8001, then stop it with Ctrl+C. (Until Task 2, startup still loads the model.)

- [ ] **Step 8: Update docs and commit**

`README.md` and `CLAUDE.md`: `./run.sh` as the way to run; development stays `uvicorn main:app --reload --port 8001` plus `npm run dev`; new variables `PORT`, `UI_DIST`; test counts.

`git commit -m "feat: start the app with one command"`

---

### Task 2: Model on demand

**Files:**
- Modify: `backend/mlx_client.py`, `backend/main.py`, `backend/config.py`, `backend/tests/test_mlx_client.py:212-240`, `backend/tests/test_config_mlx.py`, `README.md`, `CLAUDE.md`

**Interfaces:**
- Produces: `config.MLX_IDLE_UNLOAD: int` (default 900); `mlx_client.check_installed() -> None` (raises `MlxError`); `async mlx_client.unload_if_idle(max_idle: float) -> bool`; `async mlx_client.unload_loop(max_idle: float, interval: float = 60.0) -> None`
- Removes: `mlx_client.preload`

- [ ] **Step 1: Write the failing tests** (replacing the two `preload` tests and `test_startup_hardfails_when_mlx_unavailable`)

```python
def test_check_installed_names_missing_package(monkeypatch)  # find_spec → None for mlx_vlm: MlxError matching "mlx_vlm"
def test_startup_fails_when_packages_missing(client, monkeypatch)   # RuntimeError from _validate_backend_at_startup
def test_startup_does_not_load_the_model(client, monkeypatch):
    # _load_runtime raises AssertionError, check_installed is a no-op
    with TestClient(main.app): pass
    assert mlx_client._runtime is None

def test_idle_model_is_released(monkeypatch):
    # generate once, set _last_used to monotonic() - 1000, _clear_metal_cache recorded
    assert asyncio.run(mlx_client.unload_if_idle(900)) is True
    assert mlx_client._runtime is None and cleared == [True]

def test_recent_model_is_kept(monkeypatch)          # returns False, _runtime still set
def test_model_in_use_is_not_released(monkeypatch)  # generation blocked on an Event, old _last_used; unload queued,
                                                    # then unblocked: returns False, _runtime still set
def test_model_reloads_after_release(monkeypatch)   # generate, release, generate: two loads, same repo id
def test_idle_unload_default_and_override(monkeypatch)   # 900, then env "0" → 0
```

- [ ] **Step 2: Run them and see them fail**

Run: `cd backend && venv/bin/python -m pytest tests/test_mlx_client.py tests/test_config_mlx.py -q`

- [ ] **Step 3: Implement**

- Set `_last_used = time.monotonic()` at the end of every load and generation, on the mlx thread.
- `unload_if_idle` submits its work to `_MLX_THREAD`, so it runs after any queued generation and re-checks idleness there. Releasing means `reset()`, `gc.collect()`, then `_clear_metal_cache()` (imports `mlx.core` inside and calls `mx.clear_cache()`).
- `main.py`: `_validate_backend_at_startup` calls `check_installed()` for mlx. `lifespan` runs `unload_loop(config.MLX_IDLE_UNLOAD, min(60, config.MLX_IDLE_UNLOAD))` as a task when the backend is mlx and the value is above 0, and cancels it on shutdown.

- [ ] **Step 4: Run all tests.** Expected: all pass.

- [ ] **Step 5: Check with the real model**

A scratch script (not committed), with `config.MLX_MODEL`: generate one short answer, print `mx.get_active_memory()`, set `_last_used` back 1000 s, call `unload_if_idle(900)`, print again. Run the prints on `_MLX_THREAD`.
Expected: about 16 GB before, under 1 GB after. If it doesn't drop, stop and find what still holds the model.

- [ ] **Step 6: Update docs** (`MLX_IDLE_UNLOAD`; startup no longer loads the model) **and commit**

`git commit -m "feat: load the model on demand and release it when idle"`

---

### Task 3: Session fixes

**Files:**
- Modify: `frontend/src/App.jsx:116-131` (`startSession`), `:163-168` (`handleSubmit`)
- Test: `frontend/src/__tests__/session.test.jsx` (new)

- [ ] **Step 1: Write the failing tests** (mock `fetch` as `App.test.jsx` does; `/api/exercise` returns a new `translation` exercise each time)

```jsx
it("starting a session does not queue extra exercises", ...)
  // open Spanish, click the first "Start →", wait for the question
  expect(fetch.mock.calls.some(([u]) => u === "/api/pregenerate")).toBe(false);

it("self-graded questions count once", ...)
  // settings {perSession: 3}; per question: type, "Reveal Answer →", "✓ Yes"
  // after question 2: "2/3" is shown and the button reads "Next Question →"
  // after question 3: the button reads "See Results →"
```

- [ ] **Step 2: Run them and see both fail**

Run: `cd frontend && npx vitest run src/__tests__/session.test.jsx`

- [ ] **Step 3: Implement**: delete the `/api/pregenerate` call from `startSession`, and the `setQuestionNum` call in `handleSubmit`'s self-grade branch (`recordResult` already counts).

- [ ] **Step 4: Run all tests, then commit**

`git commit -m "fix: count self-graded questions once and stop queueing extra exercises"`

---

### Task 4: "Generate missing"

**Files:**
- Create: `frontend/src/utils/bulkGenerate.js`, `frontend/src/components/BulkProgress.jsx`, `frontend/src/__tests__/bulkGenerate.test.js`, `frontend/src/__tests__/curriculumGenerate.test.jsx`
- Modify: `backend/exercises.py`, `backend/routes/exercises.py`, `backend/tests/test_api.py`, `frontend/src/views/CurriculumView.jsx`, `frontend/src/constants.js`, `README.md`, `CLAUDE.md`

**Interfaces:**
- Produces:
  - `exercises.fill_queued(lang, topic_id) -> None`, `exercises.fill_running(lang, topic_id) -> bool`, `async exercises.tracked_fill_pool(...)` (same parameters as `fill_pool`)
  - `GET /api/pregenerate/{lang}/{topic_id}` → `{"running": bool, "cached": int}`
  - `waitForFill({lang, topicId, onCount, cancelled, interval = 2000}) -> Promise<number>`
  - `runBulk({lang, topics, cfg, wipe, onUpdate, cancelled, interval}) -> Promise<void>`; `onUpdate(topicId, patch)` uses today's patch keys (`theoryStatus`, `exerciseStatus`, `exerciseCount`, `exerciseTarget`)

- [ ] **Step 1: Write the failing backend tests**

```python
def test_fill_is_running_from_queue_to_finish(client, monkeypatch)
    # fill_queued → True; inside a patched fill_pool → True; after tracked_fill_pool → False
def test_fill_not_running_after_failure(client, monkeypatch)      # fill_pool raises: False afterwards
def test_two_fills_for_one_topic_are_both_tracked(client)         # still True after the first finishes
def test_pregenerate_status(client)                               # {"running": False, "cached": 0}
```

- [ ] **Step 2: Implement the backend**

Keep a counter per `(lang, topic_id)`. `POST /api/pregenerate` calls `fill_queued` and queues `tracked_fill_pool`, which decrements in `finally`. `/api/exercise` keeps plain `fill_pool`: when it raises, its background task never runs, so tracking there would stay "running" forever.

- [ ] **Step 3: Write the failing frontend tests**

`bulkGenerate.test.js` (mocked `fetch`, `interval: 0`):

```js
it("generate missing deletes nothing and asks only for the shortfall")  // cached 12 → pregenerate count 38, no DELETE calls
it("skips generation for a full topic")                                 // cached 50 → no pregenerate, exerciseStatus "done"
it("script topics get a lesson and no exercises")                       // writing_system → theory call only, both "done"
it("reset deletes first, then asks for 50")                             // DELETE cache + theory before any POST
it("waits while the fill is running even if the count stands still")    // running ×20 with the same count, then done
it("marks the topic failed after 5 failed status checks in a row")      // exerciseStatus "error", next topic still attempted
it("cancel stops before the next topic")
```

`curriculumGenerate.test.jsx`:

```jsx
it("Generate more shows progress until the fill finishes")  // still shown while running: true, gone after running: false
it("Generate missing asks first and does nothing when declined")  // window.confirm → false: no POST
```

- [ ] **Step 4: Implement the frontend**

- Move the bulk loop from `CurriculumView.jsx:75-168` to `runBulk` and its panel to `BulkProgress.jsx`. Replace every count-watching loop, including the one in `handlePregen`, with `waitForFill`.
- Delete `PREGEN_TIMEOUT` and its `setTimeout`. The value overflows 32 bits, so browsers fire it at once and hide the progress bar. `THEORY_TIMEOUT` is the same number: set it to `3_600_000` (1 hour).
- A topic whose fill ends with 0 exercises is `"error"`; otherwise `"done"`, showing the real count.
- "Reset & Generate All" keeps skipping script topics, as today.
- New button `＋ Generate missing`, left of Reset, disabled while a bulk run is active. Its confirmation:

```
Generate missing content for ${name}?

• Keeps everything you have
• Adds a lesson where there is none
• Tops up each topic to 50 exercises

This can take hours. The tab must stay open.
```

- [ ] **Step 5: Run all tests, update docs, commit**

`git commit -m "feat: generate missing content without deleting anything"`

---

### Task 5: Sync endpoints

**Files:**
- Create: `backend/store.py`, `backend/routes/offline.py`, `backend/tests/test_offline.py`, `backend/tests/attempt_cases.json`
- Modify: `backend/database.py`, `backend/models.py`, `backend/routes/progress.py`, `backend/routes/settings.py`, `backend/main.py`, `backend/tests/conftest.py` (add `"store"`, `"routes.offline"`), `README.md`, `CLAUDE.md`

**Interfaces:**
- Produces:
  - `store.record_attempt(conn, lang: str, topic_id: str, correct: bool, streak: int, at: str) -> None`, `store.add_xp(conn, lang: str, amount: int) -> None`, `store.read_progress(conn) -> dict`, `store.read_xp(conn) -> dict`, `store.read_settings(conn) -> dict` (same shapes the GET routes return today)
  - `POST /api/offline/sync`, body `{"results": [{id, lang, topic_id, exercise_id, correct, streak, xp, at}]}` → `{applied: [id], rejected: [id], progress, xp, settings, uses: {"<exercise id>": int}, content_version: str}`
  - `GET /api/offline/content` → `{version, exercises: [{id, lang, level, topic_id, type, question, options: [str], correct_answer, explanation}], theory: [{lang, topic_id, native_lang, content: {…}}]}`
  - `attempt_cases.json`: `[{name, before, attempts: [{correct, streak}], after: {attempts, correct, best_streak}}]`, also used by Task 6

- [ ] **Step 1: Write the failing tests**

`attempt_cases.json`: first attempt correct; first attempt wrong; streak below the best; streak above the best; several mixed attempts on an existing record.

```python
def test_attempt_cases(client, case)                    # parametrized; via store.record_attempt
def test_same_result_twice_counts_once(client)          # attempts 1, xp once, use count +1; second reply still lists it in "applied"
def test_same_result_twice_in_one_batch(client)
def test_bad_result_does_not_block_good_ones(client)    # good, missing topic_id, unknown lang "xx", negative xp, "junk", good
                                                        # → 2 applied, 3 rejected ("junk" has no id), full payloads logged
def test_deleted_exercise_still_counts(client)          # exercise_id 999: progress and XP recorded
def test_last_played_keeps_the_later_time(client)       # older `at` after a newer one does not move it back
def test_utc_time_is_stored_as_local(client)            # "2026-12-22T10:00:00Z" == that instant in local time, no offset
def test_empty_sync_returns_state(client)               # settings {} when none are saved
def test_version_changes_with_content_not_with_uses(client)   # new exercise, edited theory: changes; used_count: same
def test_version_has_format_prefix(client)              # starts with f"{OFFLINE_FORMAT}-"; bumping it changes the version
def test_content_matches_database(client)               # options is a list, theory content is a dict
def test_content_is_gzipped(client)
```

- [ ] **Step 2: Run them and see them fail**

Run: `cd backend && venv/bin/python -m pytest tests/test_offline.py -q`

- [ ] **Step 3: Implement**

- `database.py`: `CREATE TABLE IF NOT EXISTS applied_results (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)`.
- Move the SQL out of `routes/progress.py` and `routes/settings.py` into `store.py`. `last_played` becomes the later of the stored and new values.
- `models.OfflineResult`: `id` (non-empty), `lang` (in `LANG_NAMES`), `topic_id` (non-empty), `exercise_id: int | None`, `correct: bool`, `streak >= 0`, `xp >= 0`, `at: AwareDatetime`. The request takes `results: list[Any]`; validate each item separately.
- One transaction per result, starting with `INSERT OR IGNORE INTO applied_results`. Zero rows inserted means it was applied before: change nothing, and still report it as applied.
- Both handlers are plain `def`, so they run beside a generation.
- `OFFLINE_FORMAT = 1`; version is `f"{OFFLINE_FORMAT}-{sha256 of the content JSON, first 16 hex}"`.
- `GZipMiddleware(minimum_size=1000)` in `main.py`.

- [ ] **Step 4: Run all tests, update docs (endpoints, table), commit**

`git commit -m "feat: add phone sync endpoints"`

---

### Task 6: The phone's data

**Files:**
- Create: `frontend/src/data/{mode,index,server,phone,db,rules}.js`, `frontend/src/__tests__/{rules,phoneData}.test.js`
- Modify: `frontend/package.json` (dev dependency `fake-indexeddb`)

**Interfaces:**
- Consumes: Task 5's endpoints and `attempt_cases.json`
- Produces:

```js
// mode.js
isLocalhost(loc = window.location) // localhost, 127.0.0.1, [::1]
isPhoneMode(loc = window.location) // !isLocalhost(loc) || ?phone=1

// index.js
getData()  // phoneData in phone mode, else serverData; decided on each call

// both serverData and phoneData
phone: boolean
start(): () => void                          // phone: sync now, on "online" and when visible again; returns stop
subscribe(fn): () => void                    // fn() after stored data changes
load(): Promise<{ok, progress, xp, settings, status}>   // status is null on the Mac
nextExercise({lang, level, topic, cfg, seenIds}): Promise<Exercise | null>   // null: none left (phone only)
theory({lang, level, topic, nativeLang, model, force}): Promise<Theory>      // nativeLang is the code, e.g. "en"
record({lang, topicId, exerciseId, correct, streak, xp}): Promise<void>      // rejects if it could not be saved
saveSettings(cfg): Promise<void>

// phoneData only
sync(): Promise<boolean>
counts({lang, nativeLang}): Promise<{[topicId]: {exercises: number, lesson: boolean}}>
// status: {exercises, lessons, syncedAt: number | null, waiting: number, reachable: boolean | null}

// rules.js (pure)
pickExercise(exercises, uses, seenIds, random = Math.random)  // → exercise | null
overlay(state, outbox)                                        // → {progress, xp}
describeCopy(status)                                          // → string
```

- [ ] **Step 1: Write the failing tests for `rules.js`**

```js
it("matches the Mac for every shared attempt case")       // reads ../../../backend/tests/attempt_cases.json
it("never picks a seen exercise")
it("picks among the 20 least used")                       // 25 exercises, uses 0..24: only ids with uses < 20
it("returns null when nothing is left")
it("describes the copy")
  // "279 exercises, 8 lessons · synced 22 Dec · 3 results waiting"
  // singular: "1 exercise", "1 lesson", "1 result waiting"; none waiting: that part is left out; reachable === false adds " · Mac not reachable"
  // syncedAt null: "Open this once with the Mac running to download your exercises."
```

- [ ] **Step 2: Write the failing tests for `phoneData`** (`fake-indexeddb/auto`, a fresh `IDBFactory` per test, mocked `fetch`)

```js
it("first sync downloads content, state and the Mac's settings")
it("uses the app's defaults when the Mac has no settings")
it("does not download content again when the version is the same")
it("keeps this phone's settings on later syncs")
it("progress is synced state plus outbox, and is not counted twice after a sync")
it("applied and rejected results both leave the outbox")
it.each(["network error", "502 HTML page", "200 with an unexpected body"])("keeps every result after a %s")
it("a result recorded during a sync stays queued and is sent next")
it("two sync calls at once send one request")
it("a failed content download keeps the old copy and is retried by the next sync")
it("content replaced mid-session: the open question's result is still recorded")
it("theory not on the phone rejects with \"This lesson isn't on this phone yet.\"")
it("record rejects when storage fails")
```

- [ ] **Step 3: Run them and see them fail**

Run: `cd frontend && npx vitest run src/__tests__/rules.test.js src/__tests__/phoneData.test.js`

- [ ] **Step 4: Implement**

- `db.js`: database `grammar-offline`, version 1. Stores `content`, `state` and `settings` hold one record each, under the key `"current"`; `outbox` has `keyPath: "id"`. Removing synced results and storing the new state is one transaction over both stores. Export `closeDb()` for the tests.
- `content` is stored as the single response object, so replacing it is atomic. Keep it in memory after the first read; drop that when it is replaced.
- `sync()`: if one is running, return it and run once more afterwards if a result was added meanwhile. Order: send the outbox, commit ids and state, save settings only if the phone has none, then fetch content if the version differs. Timeouts: 15 s for sync, 5 minutes for content.
- Treat anything but a 2xx JSON body with array `applied` and `rejected` as a failure.
- Stored lessons use the language's name (`"English"`), the interface its code (`"en"`): map through `NATIVE_LANGS`, falling back to English, in `theory` and `counts`.
- `nextExercise` adds one to the local use count and returns `{source: "cache", exercise_id, type, question, options, correct_answer, explanation}`, without `pool_size`.
- `server.js` wraps today's calls from `App.jsx` and `TheoryPanel.jsx` with the same URLs and bodies. `record` posts progress, and XP when it is above 0.
- On the first successful sync, call `navigator.storage?.persist?.()`.

- [ ] **Step 5: Run all tests, then commit**

`git commit -m "feat: add the phone's offline data"`

---

### Task 7: Phone screens

**Files:**
- Modify: `frontend/src/App.jsx`, `frontend/src/views/{HomeView,CurriculumView,SessionView,SettingsView}.jsx`, `frontend/src/components/TheoryPanel.jsx`, `CLAUDE.md`
- Test: `frontend/src/__tests__/phoneApp.test.jsx` (new)

**Interfaces:**
- Consumes: `getData()` and everything listed under it in Task 6; `describeCopy`

- [ ] **Step 1: Write the failing tests** (`history.pushState({}, "", "/?phone=1")`; `fetch` throws for any URL but the two offline endpoints; content holds 3 `fill_blank` exercises and a lesson for `es_a1_1`, nothing for `es_a1_2`)

```jsx
it("plays a whole session from the phone's copy")
  // sync answers the first call (at start) and fails afterwards, so the results stay queued
  // 10 questions chosen, 3 available: after the third, the results page shows 3/3
  // the outbox holds 3 results; fetch was only called with the two offline URLs
it("skipping every question ends on the results page")
it("home shows the copy status")                    // describeCopy text; no "Cannot reach the backend"
it("before the first sync it says how to download") // fetch rejects: "Open this once with the Mac running…"
it("topics without content cannot be opened")       // es_a1_2: Start and Theory disabled, "Not on this phone yet"
it("shows exercise counts")                         // es_a1_1: "3 exercises"
it("offers no generation")                          // no Generate more / Generate missing / Reset / Regenerate / "in the background"
it("settings show only questions and language")     // no Model, no Exercise Types; "Sync now" calls the sync endpoint
it("says so when a result cannot be saved")         // record rejects: "This result could not be saved."
it("the Mac still offers generation")               // without ?phone=1: buttons present
```

- [ ] **Step 2: Run them and see them fail**

Run: `cd frontend && npx vitest run src/__tests__/phoneApp.test.jsx`

- [ ] **Step 3: Implement**

- `App.jsx` gets its data once with `useMemo(getData, [])`. An effect calls `load()`, `subscribe(load)` and `start()`, and cleans up. Exercises, progress, XP and settings go through it; `/api/cache/stats` stays a direct, Mac-only call.
- When `nextExercise` returns `null`, show the results.
- A failed `record` shows the message above the exercise card, on the Mac too, instead of being ignored.
- Sync at the end of a session (when the results view opens).
- `TheoryPanel` uses `getData().theory` and hides Regenerate when `getData().phone`.
- `SettingsView` on the phone: the two settings, the status line and "Sync now".

- [ ] **Step 4: Run all tests.** The existing `App` and `TheoryPanel` tests must pass unchanged: they pin the Mac's behaviour.

- [ ] **Step 5: Update docs and commit**

`git commit -m "feat: add phone mode"`

---

### Task 8: Installable and offline

**Files:**
- Create: `frontend/sw/worker.js`, `frontend/sw/plugin.js`, `frontend/src/pwa.js`, `frontend/src/fonts.css`, `frontend/public/manifest.webmanifest`, `frontend/public/icons/{icon.svg,icon-192.png,icon-512.png,apple-touch-icon.png}`, `frontend/src/__tests__/{swPlugin.test.js,pwa.test.js}`
- Modify: `frontend/index.html`, `frontend/vite.config.js`, `frontend/src/main.jsx`, `frontend/src/App.jsx` (CSS), `frontend/src/views/CurriculumView.jsx` (Back button), `frontend/package.json`, `CLAUDE.md`

**Interfaces:**
- Produces: `buildWorker(dist: string, template: string) -> string` and default export `phoneWorker()` (Vite plugin) in `sw/plugin.js`; `registerWorker({loc, nav, prod}) -> Promise<boolean>` in `pwa.js`

- [ ] **Step 1: Write the failing tests**

```js
// swPlugin.test.js, on a temporary dist folder
it("lists the app's files")       // "/", "/assets/a.js", "/icons/icon-192.png", "/manifest.webmanifest"
it("leaves out index.html, sw.js and the DB viewer")
it("changes the version when any listed file changes")
it("leaves no placeholder behind")   // no "__VERSION__" or "__PRECACHE__"

// pwa.test.js
it.each([
  ["https://mac.ts.net:8444/", true, true],
  ["http://localhost:8001/", true, false],
  ["http://localhost:8001/?phone=1", true, false],
  ["http://localhost:8001/?phone=1&sw=1", true, true],
  ["https://mac.ts.net:8444/", false, false],   // development build
])("%s, production %s: registers %s")
```

- [ ] **Step 2: Implement the worker and its build step**

- The plugin runs in `writeBundle`: it walks the finished `dist` (public files included), hashes contents into the version, and writes `dist/sw.js`.
- Install: open cache `grammar-<version>`, `addAll` with `cache: "reload"`, `skipWaiting()`. Activate: delete only other caches starting with `grammar-`. Do not call `clients.claim()`.
- Fetch: ignore non-GET, other origins and `/api/`. Navigations to `/` or `/index.html` get the stored `/`. Listed files come from the cache, falling back to the network. Everything else goes to the network.

- [ ] **Step 3: Add fonts, manifest, icons and phone fixes**

- `fonts.css`: `@font-face` rules pointing at the packages' `woff2` files, keeping the family names `'Cormorant Garamond'` and `'DM Sans'` so no other style changes. Cormorant: latin, latin-ext, cyrillic, each in 400, 600 and 400 italic. DM Sans (`opsz` files, weight 100 to 1000): latin and latin-ext normal, latin italic. Copy each `unicode-range` from the package's CSS. Import it in `main.jsx` and delete the Google `@import` from `App.jsx`.
- Manifest: name `Grammar Academy`, short name `Grammar`, `start_url` and `scope` `/`, `display: standalone`, both colours `#070d1a`, 192 and 512 icons.
- Icon: a gold (`#e8c97a`) serif "G" on `#070d1a`, drawn as a path in `icon.svg`; PNGs from `rsvg-convert` (180 for the Apple icon).
- `index.html`: manifest, Apple icon, theme colour, `apple-mobile-web-app-title` `Grammar`.
- Inputs, text areas and selects at 16px; `white-space: nowrap` on the Back button.

- [ ] **Step 4: Run all tests, then build**

Run: `cd frontend && npm run build && head -c 600 dist/sw.js && grep -c 'fonts.googleapis' dist/assets/*.js dist/assets/*.css`
Expected: the worker lists real files; 0 Google references.

- [ ] **Step 5: Look at the icon and the app at phone width, update docs, commit**

`git commit -m "feat: make the phone app installable and offline"`

---

### Task 9: Whole-flow check and handover

**Files:**
- Create: `tools/phone_check.py`, `docs/iphone.md`
- Modify: `README.md`, `CLAUDE.md`

- [ ] **Step 1: Write `tools/phone_check.py`**

Run with `uv run --no-project --with playwright python tools/phone_check.py`. It uses installed Chrome (`channel="chrome"`), a 390 × 844 viewport, a free port, a temporary database with 4 exercises and 1 lesson for `es_a1_1`, and `backend/venv` to run `serve.py --no-browser`. It checks, in order, and exits non-zero at the first failure:

1. `/?phone=1&sw=1` shows "4 exercises, 1 lesson"; wait for the worker to be active.
2. Stop the server, reload: the app opens, and a session runs to the results page.
3. Home shows "4 results waiting".
4. Restart the server. Let the first sync reach it but drop the reply (`route.fetch()`, then `route.abort()`): results are still waiting. Assert that the route handler ran and the Mac has the 4 attempts. If the active worker keeps `route` from firing, run steps 4 and 5 in a second context with `?phone=1` only.
5. "Sync now": nothing waiting, and `GET /api/progress` shows 4 attempts. Reload and sync again: still 4.
6. No page is wider than the screen on home, curriculum, session, theory and settings; save a screenshot of each.
7. The server log never contains `[mlx] loading model`.

- [ ] **Step 2: Run it.** Expected: every check passes, in under a minute. Look at the five screenshots.

- [ ] **Step 3: Write `docs/iphone.md`** (setup, daily use, updating, what syncs when, troubleshooting) and finish `README.md` and `CLAUDE.md` (architecture, endpoints, final test counts).

- [ ] **Step 4: Run all tests, then commit**

`git commit -m "test: check the whole phone flow in a browser"`

- [ ] **Step 5: Ask Jan before changing Tailscale**, then run `tailscale serve --bg --https=8444 http://localhost:8001`. Check that `tailscale serve status` still lists `/fit` and `/cook`.

- [ ] **Step 6: Jan checks on the iPhone:** install from Safari, wait for "synced", airplane mode, one session, reconnect, reopen, and see the progress on the Mac.
