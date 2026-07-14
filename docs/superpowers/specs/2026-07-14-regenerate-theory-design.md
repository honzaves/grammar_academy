# Regenerate Theory Button — Design

**Date:** 2026-07-14
**Status:** Approved

## Goal

When viewing an already generated theory lesson, the user can click a
"Regenerate" button to discard the cached lesson and generate a fresh one.

## Decisions

- **Failure mode:** the old cached lesson is kept if regeneration fails.
  Implemented via a `force` flag on `POST /api/theory` that skips the cache
  read but only overwrites the cache after a successful generation (the
  existing `INSERT OR REPLACE` after generation already does this).
- **Loading UX:** regeneration reuses the existing full-panel
  "Generating lesson…" spinner state.
- **Error UX:** if regeneration fails, the previously displayed lesson is
  restored in the panel with the error banner shown above it.

## Backend changes

1. `models.py` — `TheoryRequest` gains `force: bool = False`.
2. `theory.py` — `get_or_generate_theory(..., force=False)`; when `force`
   is true, skip the cache-read block and go straight to generation.
   No change to the write path: success overwrites via `INSERT OR REPLACE`,
   failure raises before any write, leaving the old row intact.
3. `routes/theory.py` — pass `req.force` through.

## Frontend changes (`frontend/src/components/TheoryPanel.jsx`)

1. Extract the fetch into a `load(force)` helper; the mount `useEffect`
   calls `load(false)`. Request body includes `force`.
2. Add a "↻ Regenerate" ghost button in the panel header next to ✕,
   rendered only when a lesson is displayed (`data && !loading`).
3. Clicking it calls `load(true)`: panel shows the standard loading state.
   On success, the new lesson replaces the old. On failure, the previous
   lesson (held in a local variable before clearing) is restored and the
   error banner renders above it.

## Tests

Backend (`backend/tests/test_api.py`):
- Cached row + `force: true` → mocked `generate_json` result returned with
  `source: "live"`, DB row overwritten.
- Cached row + `force: true` + mocked generation failure → HTTP 500, old DB
  row unchanged.
- Cached row + no `force` → served from cache (existing behavior guarded).

Frontend:
- Render `TheoryPanel` with mocked fetch: Regenerate button appears after
  load; clicking it issues a second POST with `force: true`; spinner shows
  while pending; new content renders on success.

## Out of scope

- No changes to DELETE cache endpoints, exercise pool, or other routes.
- No confirmation dialog before regenerating.
