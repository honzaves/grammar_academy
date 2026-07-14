# Regenerate Theory Button Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a "↻ Regenerate" button to the theory panel that forces a fresh generation of an already-cached lesson, keeping the old lesson if generation fails.

**Architecture:** `POST /api/theory` gains an optional `force` flag that skips the cache read and goes straight to generation; the existing `INSERT OR REPLACE` after a successful generation overwrites the cached row, and a failed generation raises before any write, so the old row survives. The frontend `TheoryPanel` extracts its fetch into a `load(force)` helper and adds a header button that calls `load(true)`, restoring the previously displayed lesson if the request fails.

**Tech Stack:** FastAPI + Pydantic + SQLite (backend), React + Vitest + Testing Library (frontend).

**Spec:** `docs/superpowers/specs/2026-07-14-regenerate-theory-design.md`

## Global Constraints

- All existing tests must keep passing: 90 backend, 49 frontend before this plan.
- Backend tests run from `backend/` with the project venv: `venv/bin/python -m pytest tests/ -v`.
- Frontend tests run from `frontend/`: `npx vitest run`.
- Backend tests never call a real LLM — `conftest.py` patches `theory.generate_json`; tests that need different LLM behavior re-patch `theory.generate_json` via `monkeypatch` inside the test.
- Frontend tests never hit the network — `global.fetch` is mocked with `vi.fn()`.
- Button label is exactly `↻ Regenerate`.

---

### Task 1: Backend `force` flag on POST /api/theory

**Files:**
- Modify: `backend/models.py:17-24` (`TheoryRequest`)
- Modify: `backend/theory.py:59-72` (`get_or_generate_theory`)
- Modify: `backend/routes/theory.py:22-26` (pass-through)
- Test: `backend/tests/test_api.py` (append after `test_post_theory_cached_on_second_call`, line 265)

**Interfaces:**
- Consumes: existing `get_or_generate_theory(lang, lang_name, level, topic_id, topic_title, topic_desc, native_lang, model)` and the conftest `client` fixture.
- Produces: `TheoryRequest.force: bool = False`; `get_or_generate_theory(..., force=False)` keyword parameter. `POST /api/theory` with `"force": true` always returns `source: "live"` on success and leaves the cached row untouched on failure.

- [ ] **Step 1: Write the failing tests**

Append to `backend/tests/test_api.py` (after `test_post_theory_cached_on_second_call`):

```python
def _theory_payload(**overrides):
    payload = {
        "lang": "de",
        "level": "A1",
        "topic_id": "de_a1_1",
        "topic_title": "Der/Die/Das",
        "topic_desc": "Three grammatical genders",
        "native_lang": "English",
    }
    payload.update(overrides)
    return payload


def test_post_theory_force_regenerates(client, monkeypatch):
    """force=true skips the cache, returns fresh content, and overwrites the row."""
    import theory as theory_mod

    # Seed the cache with the conftest fake ("Test summary.")
    r1 = client.post("/api/theory", json=_theory_payload())
    assert r1.status_code == 200
    assert r1.json()["summary"] == "Test summary."

    # New fake returns different content
    async def _regen(prompt, model, **kwargs):
        return {
            "summary": "Regenerated summary.",
            "sections": [{"title": "Sec", "body": "New body."}],
            "examples": [{"target": "Du bist.", "translation": "You are.", "note": ""}],
            "mistakes": [{"wrong": "A", "right": "B", "why": "Because."}],
        }
    monkeypatch.setattr(theory_mod, "generate_json", _regen)

    r2 = client.post("/api/theory", json=_theory_payload(force=True))
    assert r2.status_code == 200
    assert r2.json()["source"] == "live"
    assert r2.json()["summary"] == "Regenerated summary."

    # Cache row was overwritten: a normal request now serves the new content
    r3 = client.post("/api/theory", json=_theory_payload())
    assert r3.json()["source"] == "cache"
    assert r3.json()["summary"] == "Regenerated summary."


def test_post_theory_force_failure_keeps_old_cache(client, monkeypatch):
    """A failed forced regeneration returns 500 and leaves the old row intact."""
    import theory as theory_mod

    r1 = client.post("/api/theory", json=_theory_payload())
    assert r1.status_code == 200

    async def _boom(prompt, model, **kwargs):
        raise RuntimeError("model exploded")
    monkeypatch.setattr(theory_mod, "generate_json", _boom)

    r2 = client.post("/api/theory", json=_theory_payload(force=True))
    assert r2.status_code == 500

    # Old lesson still served from cache (generate_json is still broken,
    # so this passing proves the cache row survived)
    r3 = client.post("/api/theory", json=_theory_payload())
    assert r3.status_code == 200
    assert r3.json()["source"] == "cache"
    assert r3.json()["summary"] == "Test summary."


def test_post_theory_without_force_serves_cache(client):
    """Omitting force (default False) keeps the existing cache behavior."""
    r1 = client.post("/api/theory", json=_theory_payload())
    r2 = client.post("/api/theory", json=_theory_payload())
    assert r1.status_code == 200
    assert r2.json()["source"] == "cache"
```

- [ ] **Step 2: Run the new tests to verify they fail**

Run (from `backend/`): `venv/bin/python -m pytest tests/test_api.py -k "force or without_force" -v`

Expected: `test_post_theory_force_regenerates` FAILS (`source` is `"cache"`, summary is `"Test summary."` — the `force` field is ignored by Pydantic since it's not on the model). `test_post_theory_force_failure_keeps_old_cache` FAILS (r2 returns 200 from cache instead of 500). `test_post_theory_without_force_serves_cache` PASSES (guards existing behavior).

- [ ] **Step 3: Implement the backend changes**

In `backend/models.py`, add `force` to `TheoryRequest`:

```python
class TheoryRequest(BaseModel):
    lang: str
    level: str
    topic_id: str
    topic_title: str
    topic_desc: str
    native_lang: str = "English"
    model: Optional[str] = None
    force: bool = False
```

In `backend/theory.py`, add the `force` parameter and skip the cache read when set. Replace the signature and cache-check block:

```python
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
```

(The rest of the function — prompt build, `generate_json`, `INSERT OR REPLACE`, return — is unchanged.)

In `backend/routes/theory.py`, pass the flag through in the `get_or_generate_theory` call:

```python
        result = await get_or_generate_theory(
            req.lang, lang_name, req.level,
            req.topic_id, req.topic_title, req.topic_desc,
            req.native_lang, model, force=req.force,
        )
```

- [ ] **Step 4: Run the new tests to verify they pass**

Run (from `backend/`): `venv/bin/python -m pytest tests/test_api.py -k "force or without_force" -v`

Expected: all 3 PASS.

- [ ] **Step 5: Run the full backend suite**

Run (from `backend/`): `venv/bin/python -m pytest tests/ -v`

Expected: 93 passed (90 existing + 3 new), 0 failed.

- [ ] **Step 6: Commit**

```bash
git add backend/models.py backend/theory.py backend/routes/theory.py backend/tests/test_api.py
git commit -m "feat: force flag on POST /api/theory to regenerate cached lessons"
```

---

### Task 2: Frontend Regenerate button in TheoryPanel

**Files:**
- Modify: `frontend/src/components/TheoryPanel.jsx`
- Test: `frontend/src/__tests__/TheoryPanel.test.jsx` (create)

**Interfaces:**
- Consumes: `POST /api/theory` accepting `force: bool` (Task 1); existing `api.post(path, body, timeoutMs)` from `frontend/src/api.js` (throws `Error(statusText)` on non-ok); `THEORY_TIMEOUT` from `frontend/src/constants.js`.
- Produces: `TheoryPanel` renders a `↻ Regenerate` button when a lesson is displayed; every `/api/theory` request body now includes `force` (false on mount, true on regenerate).

- [ ] **Step 1: Write the failing tests**

Create `frontend/src/__tests__/TheoryPanel.test.jsx`:

```jsx
/**
 * Unit tests for the TheoryPanel regenerate button.
 * Fetch is globally mocked so no real network calls are made.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import TheoryPanel from "../components/TheoryPanel";

const TOPIC = { id: "de_a1_1", title: "Der/Die/Das", desc: "Three grammatical genders" };

const OLD_THEORY = {
  source: "cache",
  summary: "Old summary.",
  sections: [{ title: "Sec", body: "Body text.", bullets: [] }],
  examples: [],
  mistakes: [],
};

const NEW_THEORY = { ...OLD_THEORY, source: "live", summary: "New summary." };

const ok  = (body) => Promise.resolve({ ok: true,  statusText: "OK",    json: () => Promise.resolve(body) });
const err = ()     => Promise.resolve({ ok: false, statusText: "Boom",  json: () => Promise.resolve({}) });

function renderPanel() {
  return render(
    <TheoryPanel lang="de" level="A1" topic={TOPIC} nativeLang="en" model="test-model" onClose={() => {}} />
  );
}

beforeEach(() => {
  global.fetch = vi.fn(() => ok(OLD_THEORY));
});

describe("TheoryPanel regenerate", () => {
  it("shows the Regenerate button once the lesson has loaded", async () => {
    renderPanel();
    expect(screen.queryByText(/Regenerate/)).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Old summary.")).toBeInTheDocument());
    expect(screen.getByText(/Regenerate/)).toBeInTheDocument();
  });

  it("sends force:false on mount and force:true on regenerate, then shows the new lesson", async () => {
    global.fetch = vi.fn()
      .mockImplementationOnce(() => ok(OLD_THEORY))
      .mockImplementationOnce(() => ok(NEW_THEORY));
    renderPanel();
    await waitFor(() => expect(screen.getByText("Old summary.")).toBeInTheDocument());

    fireEvent.click(screen.getByText(/Regenerate/));
    await waitFor(() => expect(screen.getByText("New summary.")).toBeInTheDocument());

    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(global.fetch.mock.calls[0][1].body).force).toBe(false);
    expect(JSON.parse(global.fetch.mock.calls[1][1].body).force).toBe(true);
  });

  it("shows the loading spinner while regenerating", async () => {
    let resolveSecond;
    global.fetch = vi.fn()
      .mockImplementationOnce(() => ok(OLD_THEORY))
      .mockImplementationOnce(() => new Promise((res) => { resolveSecond = res; }));
    renderPanel();
    await waitFor(() => expect(screen.getByText("Old summary.")).toBeInTheDocument());

    fireEvent.click(screen.getByText(/Regenerate/));
    await waitFor(() => expect(screen.getByText(/Generating lesson/)).toBeInTheDocument());
    expect(screen.queryByText("Old summary.")).not.toBeInTheDocument();

    resolveSecond({ ok: true, statusText: "OK", json: () => Promise.resolve(NEW_THEORY) });
    await waitFor(() => expect(screen.getByText("New summary.")).toBeInTheDocument());
  });

  it("restores the old lesson with an error banner when regeneration fails", async () => {
    global.fetch = vi.fn()
      .mockImplementationOnce(() => ok(OLD_THEORY))
      .mockImplementationOnce(() => err());
    renderPanel();
    await waitFor(() => expect(screen.getByText("Old summary.")).toBeInTheDocument());

    fireEvent.click(screen.getByText(/Regenerate/));
    await waitFor(() => expect(screen.getByText(/Could not load theory/)).toBeInTheDocument());
    expect(screen.getByText("Old summary.")).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run the new tests to verify they fail**

Run (from `frontend/`): `npx vitest run src/__tests__/TheoryPanel.test.jsx`

Expected: all 4 FAIL — no element matches `/Regenerate/` (and the mount request body has no `force` field).

- [ ] **Step 3: Implement the TheoryPanel changes**

In `frontend/src/components/TheoryPanel.jsx`, replace the `useEffect` block (lines 11–17) with a `load` helper:

```jsx
  const load = (force) => {
    const prev = data;
    setLoading(true); setError(null); setData(null);
    api.post("/api/theory", {
      lang, level, topic_id: topic.id, topic_title: topic.title, topic_desc: topic.desc,
      native_lang: NATIVE_LANGS[nativeLang] || "English", model, force,
    }, THEORY_TIMEOUT)
      .then(setData)
      .catch(e => { setError(e.message); if (force) setData(prev); })
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(false); }, [topic.id]);
```

In the header, add the button between the title `<div>` and the ✕ button (after line 38's closing `</div>`):

```jsx
          {data && !loading && (
            <button className="btn btn-ghost" onClick={() => load(true)}
                    style={{ fontSize: 13, padding: "6px 12px", whiteSpace: "nowrap" }}>
              ↻ Regenerate
            </button>
          )}
```

Also change the error banner condition so it renders alongside restored data (line 50): replace `{error && !loading && (` with the same expression — no change needed to the condition itself, since `error && !loading` is true when the old lesson is restored; just verify the banner block stays ABOVE the `{data && !loading && (` block in JSX order so it appears above the lesson.

- [ ] **Step 4: Run the new tests to verify they pass**

Run (from `frontend/`): `npx vitest run src/__tests__/TheoryPanel.test.jsx`

Expected: 4 passed.

- [ ] **Step 5: Run the full frontend suite**

Run (from `frontend/`): `npx vitest run`

Expected: 53 passed (49 existing + 4 new), 0 failed.

- [ ] **Step 6: Commit**

```bash
git add frontend/src/components/TheoryPanel.jsx frontend/src/__tests__/TheoryPanel.test.jsx
git commit -m "feat: regenerate button in TheoryPanel"
```

---

### Task 3: Update docs

**Files:**
- Modify: `CLAUDE.md` (test counts line + API reference row for `/api/theory`)

**Interfaces:**
- Consumes: final test counts from Tasks 1–2.
- Produces: accurate CLAUDE.md.

- [ ] **Step 1: Update test counts and API note**

In `CLAUDE.md`, change:

```markdown
**Current test counts: 90 backend, 49 frontend (139 total). All must pass before merging.**
```

to:

```markdown
**Current test counts: 93 backend, 53 frontend (146 total). All must pass before merging.**
```

and change the API reference row:

```markdown
| POST | `/api/theory` | Get or generate a theory lesson |
```

to:

```markdown
| POST | `/api/theory` | Get or generate a theory lesson (`force: true` regenerates) |
```

- [ ] **Step 2: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: update test counts and /api/theory force flag"
```
