# One Command + Offline Phone App: Design

**Date:** 2026-12-22
**Status:** Approved

## Why

- Running the project takes two processes (uvicorn and Vite). Jan wants one.
- Jan wants to practise on an iPhone while travelling, over Tailscale, the way
  the workout builder (`/fit`) and the recipe app (`/cook`) already work.

## Goals

1. `./run.sh` starts everything on the Mac: one process, one address.
2. The phone app installs to the home screen, keeps its own copy of all
   exercises and lessons, and works with no connection to the Mac.
3. Results recorded on the phone reach the Mac, once each, without being lost.
4. The model is in memory only while it is being used.

## Non-goals

- Generating anything on the phone, online or offline.
- A native window, a login, or starting the server at login.
- Resuming a half-finished session after iOS closes the app. Results already
  recorded are kept; the session itself starts over.

It has failed if a phone session ever loads the model, if a result is lost or
counted twice, or if the phone needs the Mac for anything except syncing.

## Decisions

**Jan's**

- Serve the built web app from FastAPI (not a PySide6 client, not a window).
- Load the model on demand.
- The phone uses existing exercises only.
- The phone keeps a copy of the data, like `/fit` and `/cook`.

**Proposed here, for Jan to check**

| # | Proposal | Reason |
|---|---|---|
| 1 | Own Tailscale port, `:8444`, instead of `/grammar` | `/fit`'s service worker deletes every cache on its address when it updates (`workout-builder/web/sw.js:25`), which would break Grammar offline. A separate port has separate storage, and no URLs need to change. Not 8443: `/cook`'s setup guide already uses it. |
| 2 | On the Mac, starting a session no longer queues 15 extra exercises | Today every session does, however full the pool is, so every session would load the 26 GB model. The existing top-up below 15 (`POOL_TARGET`) stays. |
| 3 | New "Generate missing" button on the Mac | The phone can only use what exists: today 7 of 47 Spanish topics, and no other language. The only bulk option, "Reset & Generate All", deletes everything first. |
| 4 | The phone always works from its own copy, even online | `/cook` asks the Mac first. Here that would add waiting and a way to trigger generation (see Approaches). |
| 5 | Fix the question counter | Self-graded questions (translation, correction) count twice, so a 10-question session can end after 5. Affects the Mac today and would carry over to the phone. |
| 6 | Phone settings stay on the phone | Same as `/fit`. Avoids the two devices overwriting each other. |
| 7 | Release the model after 15 idle minutes | Configurable. |

## Approaches considered

**Running it**

- **Built UI served by FastAPI, in a browser (picked).** Smallest change, and
  the only option that also covers the phone.
- **The same in a pywebview window.** Nicer on the Mac, no help on the phone.
  Can be added later on top of this.
- **PySide6 client.** Removes JavaScript, but rewrites about 1,250 lines of UI
  and cannot run on the phone.

**Phone data**

- **The phone always works from its own copy (picked).** Behaves the same
  online and offline, and never calls the generating endpoints.
- **Mac first, copy as fallback (what `/cook` does).** Suits 33,000 recipes
  with server-side search. Here it adds waiting, two code paths per screen, and
  a way to trigger generation from the phone.

## How it works

### 1. One command on the Mac

- `run.sh` in the repo root runs `backend/serve.py` with `backend/venv`'s
  Python (3.13, not the root `.venv`), under `caffeinate -i` so the Mac doesn't
  sleep while it runs. On battery it otherwise sleeps after a minute.
- `serve.py`:
  - runs `npm run build` when `frontend/dist` is missing or older than the
    frontend sources, config or `package.json`; if the build fails, it stops
    with the error rather than serving an old UI;
  - runs uvicorn on `127.0.0.1:8001` (8000 and 8080 belong to the other apps;
    override with `PORT`);
  - opens `http://localhost:8001` once the server is up, unless `--no-browser`;
  - on quit, allows 3 seconds, then forces the process to exit. Without this,
    quitting waits for the running generation to finish (tested: a fake 15 s
    generation held the process for 15 s). Each exercise is saved in its own
    transaction, so only the one in progress is lost.
- `frontend/dist` goes into `.gitignore` (which has no final newline today, so
  a plain append would damage its last entry).
- `main.py` serves `frontend/dist` at `/`, after the API routes, only if the
  folder exists. `index.html` and `sw.js` are sent with `Cache-Control: no-cache`.
- `config.DB_PATH` defaults to `course.db` next to `config.py`, not the current
  folder. The `DB_PATH` variable still wins.
- `db-viewer.html` becomes part of the build and uses its own address instead
  of `http://localhost:8000`.
- The open CORS rule (`allow_origins=["*"]`) goes. Nothing needs it once the UI
  and API share an address, and it lets any website open in the Mac's browser
  call the delete endpoints.
- Development still works with two processes and hot reload. The Vite proxy
  target moves to 8001.

### 2. Model on demand

- Startup no longer loads the model. It still stops with a clear error if
  `LLM_BACKEND` is invalid or the mlx packages are not installed. The Ollama
  check is unchanged.
- The first generation loads the model (`mlx_client._get_runtime` already does
  this), about 7 seconds.
- A periodic check releases the model after `MLX_IDLE_UNLOAD` seconds without
  a generation (default 900, `0` = never). The release runs on the existing
  mlx thread, so it can't overlap a generation, checks idleness again there,
  and clears the Metal cache so the memory really returns to the system.
- `startSession` stops calling `/api/pregenerate` (proposal 2).

### 3. Phone mode

**When:** the app is opened from any address other than `localhost` or
`127.0.0.1`. So generation is only ever offered on the Mac itself. For testing
on the Mac, `?phone=1` switches to the phone's data and screens but does **not**
register the service worker. That needs `?sw=1` as well, because a worker left
behind on `localhost` would keep serving old builds in normal use.

**What changes on screen**

| Screen | On the phone |
|---|---|
| Home | Shows copy status instead of the backend warning, e.g. "279 exercises, 8 lessons · synced 22 Dec · 3 results waiting" |
| Curriculum | Shows each topic's exercise count. No "Generate more" or "Reset & Generate All". Start and Theory are disabled where there is nothing to open. |
| Session | Same as the Mac, including XP and streaks. No "generating in the background" note. |
| Theory | No "Regenerate" |
| Settings | Questions per session and explanation language only, starting from the Mac's values (or the app's defaults if none are saved, as today), plus a "Sync now" button |

- **Choosing an exercise** follows the Mac's rule: not yet seen this session,
  random among the 20 least used.
- **Running out:** a session lasts for the chosen number of questions or until
  the topic has no unseen exercises left, then shows the results.
- **Lessons** are looked up by the chosen explanation language. All current
  lessons are in English.
- **Before the first sync:** "Open this once with the Mac running to download
  your exercises."

**Code shape:** the views stop calling the API directly for exercises, theory,
progress, XP and settings. They go through one small data interface with two
implementations: the Mac's (today's API calls) and the phone's (IndexedDB).

### 4. The copy on the phone

IndexedDB database `grammar-offline`:

| Store | Holds |
|---|---|
| `content` | All exercises and lessons, as one versioned set |
| `state` | Progress, XP and use counts as of the last sync |
| `outbox` | Results not yet confirmed by the Mac |
| `settings` | This phone's settings |

The content is about 230 KB today. Full Spanish would be roughly 1.7 MB and all
languages roughly 7 MB, so it is always downloaded whole, in one gzipped
response, and swapped in with a single transaction. An interrupted download
leaves the previous copy in place. The app asks the browser to keep its storage
(`navigator.storage.persist()`), since the outbox may hold unsent results.

What the phone shows is always **last synced state + outbox**, so progress is
right straight away and nothing is counted twice after a sync.

### 5. Syncing

Two new endpoints in `routes/offline.py`:

**`POST /api/offline/sync`** sends the outbox and returns the current state.

- Each result: `id` (UUID made on the phone), `lang`, `topic_id`,
  `exercise_id`, `correct`, `streak`, `xp`, `at` (UTC).
- For each result, in one transaction, the Mac records the `id` in a new table
  `applied_results(id TEXT PRIMARY KEY, applied_at TEXT)`, updates progress and
  XP, and adds one to the exercise's use count. An `id` already in the table
  changes nothing, so sending again after a dropped connection is safe.
- `last_played` keeps the later of the two times; `at` is converted to the
  local-time format the table already uses.
- Results are checked one by one. A malformed one is rejected without blocking
  the rest, and logged in full on the Mac.
- A result for an exercise that has since been deleted still counts towards
  progress and XP. Only the use count is skipped.
- Returns `applied` and `rejected` ids, `progress`, `xp`, `settings`, use
  counts, and `content_version`.
- On success the phone removes the applied and rejected ids from the outbox and stores the new
  state in one transaction. Results recorded meanwhile stay queued.

**`GET /api/offline/content`** returns all exercises and lessons with their
version: a format number plus a hash of the content, ignoring use counts. The
format number is raised whenever the stored shape changes, so phones download
again. The phone calls it only when `content_version` differs from its own.

**When:** at start, on returning to the app, at the end of a session, and on
"Sync now". It runs in the background and never blocks practice. The sync
request times out after 15 s; the content download gets longer. iOS doesn't sync closed web apps, so results from a trip arrive the
next time the app is open while the Mac is reachable.

The progress and XP updates move out of the route handlers into functions both
routes use, so the Mac and the phone can't drift apart.

### 6. Installable and offline

- Manifest, icons (gold on navy, from the existing palette) and a service
  worker, registered in phone mode only.
- The service worker stores only the app's files, never API answers. It always
  serves the stored version, so the app opens instantly with the Mac asleep. A
  new build is fetched in the background and used from the next launch.
- The build writes the file list and version into the worker, so no list has to
  be kept by hand.
- The two Google fonts become part of the build. Today they come from Google on
  every load and would be missing offline.
- Two phone fixes: 16px input text (iOS zooms in on anything smaller) and a
  "← Back" button that stays on one line.

### 7. "Generate missing" (Mac only)

Next to "Reset & Generate All" and using the same progress panel, but it deletes
nothing. For each topic in the language it generates the lesson if there is none
and tops the exercises up to 50. `/api/pregenerate` adds to what exists, so it
asks for 50 minus the current count. Running it again continues where it
stopped. As with the existing button, the tab has to stay open.

The existing panel treats 25 seconds without a new exercise as finished. A model
load plus a slow generation can exceed that, so both buttons should instead
follow whether the fill task is still running.

## Setup, once

1. `tailscale serve --bg --https=8444 http://localhost:8001`
2. On the iPhone, open `https://<mac-name>.<tailnet>.ts.net:8444/` in
   Safari, then Share → Add to Home Screen.
3. Open it from the home screen with the Mac running and wait for "synced".

Step 1 changes Jan's Tailscale setup, so it is run only with Jan's go-ahead.

## Testing

All existing tests keep passing, apart from any that assert behaviour changed
here.

- **Backend:** the same result sent twice counts once; a bad result doesn't
  block good ones; progress, XP, streak and last-played are right after a mixed
  batch; the version changes with content but not with use counts; startup
  doesn't load the model; an idle model is released and a busy one is not; the
  UI is served and API routes still win.
- **Quitting:** a real Ctrl+C during a fake slow generation exits within about
  4 seconds. Only an internal shutdown has been tried so far.
- **Test setup:** `conftest.py` clears a fixed list of modules between tests.
  New backend modules must be added, or tests will use an old database path.
- **Frontend:** a session of self-graded questions runs its full length; the phone's data code against a fake IndexedDB: exercise choice,
  running out, state + outbox, interrupted sync and interrupted download. One
  guard test runs a whole phone session and fails if anything other than the two
  offline endpoints is called.
- **In a real browser, at phone width:** sync, stop the server, reload, finish a
  session, restart the server, and check the results arrive exactly once.
- **With the real model:** memory drops after the idle release.
- **By Jan, on the iPhone:** install, airplane mode, one session, reconnect.

## Order of work

1. One command (section 1) and model on demand (section 2). Useful alone.
2. "Generate missing" (section 7), so there is content to take along.
3. Sync endpoints, then phone mode (sections 3 to 5).
4. Installable and offline (section 6), then setup on the iPhone.

`README.md` and `CLAUDE.md` are updated with each step.

## Left to the builder

File and function names beyond those above, the IndexedDB wrapper (`/cook`'s
`offline-db.js` is a good model), how the font files are bundled, icon details,
and exact wording on screen.

## Known and left alone

- `course.db` is tracked in git, so practising shows up as a changed file.
- The exercise types chosen in Settings affect what is generated, not which
  stored exercises are served. The phone behaves the same.
