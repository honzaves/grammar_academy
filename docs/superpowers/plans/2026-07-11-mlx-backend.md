# mlx-lm Backend Switch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Generate theory and exercises in-process via mlx-lm on Apple silicon, keeping the Ollama path switchable via `LLM_BACKEND`, with the mlx model configurable and user-selectable between two pre-downloaded models.

**Architecture:** A new `backend/mlx_client.py` runs all MLX load+generate work on one dedicated thread, returns a raw string (same contract as `call_ollama`), and reloads on model change. `call_ollama` dispatches to it when `LLM_BACKEND=mlx`, so no call sites or test mocks change. The frontend Settings model field becomes a dropdown of the two mlx models.

**Tech Stack:** Python 3.12, FastAPI, mlx-lm ≥0.31 / mlx-vlm ≥0.6.1 (Apple silicon only), React + Vitest, pytest.

## Global Constraints

- Backend dispatch must keep the **raw-string** contract: `call_mlx` returns the model's raw text; callers extract `{…}` JSON themselves. Never parse JSON in the client.
- MLX load + generate must run on **one** `ThreadPoolExecutor(max_workers=1)`; bridge to async with `await loop.run_in_executor(...)` — never a blocking `.result()` on the event loop.
- One model resident at a time (**reload-on-change**); never hold both models.
- `mlx_lm` / `mlx_vlm` imported **only inside** the runtime constructors so the module imports without the extra and tests patch `_load_runtime`.
- Read `config.LLM_BACKEND` / `config.MLX_MODEL` / `config.MLX_MAX_TOKENS` via the `config` **module reference** (not `from config import …`) so tests can monkeypatch them.
- Default model: `mlx-community/gemma-4-26B-A4B-it-qat-mxfp8`. Second choice: `mlx-community/gemma-4-31B-it-qat-8bit`. `LLM_BACKEND` default `mlx`.
- `num_predict` mapping: `None` or negative → `MLX_MAX_TOKENS`; positive passes through as `max_tokens`.
- All backend tests run from `backend/`. mlx is NOT installed in CI — every mlx test fakes `_load_runtime`.

---

### Task 1: Backend config + mlx dependency file

**Files:**
- Modify: `backend/config.py`
- Create: `backend/requirements-mlx.txt`
- Test: `backend/tests/test_config_mlx.py`

**Interfaces:**
- Produces: `config.LLM_BACKEND: str`, `config.MLX_MODEL: str`, `config.MLX_MAX_TOKENS: int`.

- [ ] **Step 1: Write the failing test**

Create `backend/tests/test_config_mlx.py`:

```python
import importlib


def test_mlx_config_defaults(monkeypatch):
    monkeypatch.delenv("LLM_BACKEND", raising=False)
    monkeypatch.delenv("MLX_MODEL", raising=False)
    monkeypatch.delenv("MLX_MAX_TOKENS", raising=False)
    import config
    importlib.reload(config)
    assert config.LLM_BACKEND == "mlx"
    assert config.MLX_MODEL == "mlx-community/gemma-4-26B-A4B-it-qat-mxfp8"
    assert config.MLX_MAX_TOKENS == 8000


def test_mlx_config_env_override(monkeypatch):
    monkeypatch.setenv("LLM_BACKEND", "ollama")
    monkeypatch.setenv("MLX_MODEL", "mlx-community/gemma-4-31B-it-qat-8bit")
    monkeypatch.setenv("MLX_MAX_TOKENS", "1234")
    import config
    importlib.reload(config)
    assert config.LLM_BACKEND == "ollama"
    assert config.MLX_MODEL == "mlx-community/gemma-4-31B-it-qat-8bit"
    assert config.MLX_MAX_TOKENS == 1234
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && python -m pytest tests/test_config_mlx.py -v`
Expected: FAIL with `AttributeError: module 'config' has no attribute 'LLM_BACKEND'`

- [ ] **Step 3: Add the config constants**

In `backend/config.py`, after the `OLLAMA_RETRIES` line, add:

```python
LLM_BACKEND    = os.getenv("LLM_BACKEND", "mlx")   # "mlx" (in-process) or "ollama"
MLX_MODEL      = os.getenv("MLX_MODEL", "mlx-community/gemma-4-26B-A4B-it-qat-mxfp8")
MLX_MAX_TOKENS = int(os.getenv("MLX_MAX_TOKENS", "8000"))
```

- [ ] **Step 4: Create the mlx requirements file**

Create `backend/requirements-mlx.txt`:

```
# Apple-silicon only. Install on top of requirements.txt for LLM_BACKEND=mlx:
#   pip install -r requirements-mlx.txt
mlx-lm>=0.31
mlx-vlm>=0.6.1
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd backend && python -m pytest tests/test_config_mlx.py -v`
Expected: PASS (2 passed)

- [ ] **Step 6: Commit**

```bash
git add backend/config.py backend/requirements-mlx.txt backend/tests/test_config_mlx.py
git commit -m "Add mlx backend config + requirements-mlx.txt"
```

---

### Task 2: `mlx_client.py` — in-process MLX client

**Files:**
- Create: `backend/mlx_client.py`
- Test: `backend/tests/test_mlx_client.py`

**Interfaces:**
- Consumes: `config.MLX_MODEL`, `config.MLX_MAX_TOKENS` (Task 1).
- Produces:
  - `async def call_mlx(prompt: str, model: str | None, system: str | None = None, num_predict: int | None = None) -> str`
  - `def _load_runtime(repo_id: str)` → object with `.generate_text(system, user, max_tokens) -> str` (patched by tests)
  - `def reset() -> None` (drops cached runtime)
  - `class MlxError(RuntimeError)`

- [ ] **Step 1: Write the failing tests**

Create `backend/tests/test_mlx_client.py`:

```python
import asyncio
import threading

import pytest

import mlx_client


class FakeRuntime:
    """Records the thread it loaded/generated on and echoes call args."""
    def __init__(self, repo_id):
        self.repo_id = repo_id
        self.load_thread = threading.current_thread().name
        self.calls = []

    def generate_text(self, system, user, max_tokens):
        self.calls.append((system, user, max_tokens))
        self.gen_thread = threading.current_thread().name
        return f"<channel|>{{\"ok\": true, \"repo\": \"{self.repo_id}\"}}"


@pytest.fixture(autouse=True)
def _reset():
    mlx_client.reset()
    yield
    mlx_client.reset()


def _patch_loader(monkeypatch, record=None):
    made = record if record is not None else []
    def fake_load(repo_id):
        rt = FakeRuntime(repo_id)
        made.append(rt)
        return rt
    monkeypatch.setattr(mlx_client, "_load_runtime", fake_load)
    return made


def test_returns_raw_string_with_thinking_stripped(monkeypatch):
    _patch_loader(monkeypatch)
    out = asyncio.run(mlx_client.call_mlx("hi", "mlx-community/a"))
    # everything up to and including the last <channel|> marker is removed
    assert out == '{"ok": true, "repo": "mlx-community/a"}'


def test_default_system_and_repo_fallback(monkeypatch):
    made = _patch_loader(monkeypatch)
    monkeypatch.setattr(mlx_client.config, "MLX_MODEL", "mlx-community/default")
    # a bare Ollama-style tag (no "/") falls back to MLX_MODEL
    asyncio.run(mlx_client.call_mlx("hi", "gemma4:31b"))
    assert made[0].repo_id == "mlx-community/default"
    system, user, _ = made[0].calls[0]
    assert "JSON" in system  # default system prompt applied


def test_num_predict_maps_to_max_tokens(monkeypatch):
    made = _patch_loader(monkeypatch)
    monkeypatch.setattr(mlx_client.config, "MLX_MAX_TOKENS", 777)
    asyncio.run(mlx_client.call_mlx("hi", "mlx-community/a", num_predict=-1))
    asyncio.run(mlx_client.call_mlx("hi", "mlx-community/a", num_predict=None))
    asyncio.run(mlx_client.call_mlx("hi", "mlx-community/a", num_predict=42))
    tokens = [c[2] for c in made[0].calls]
    assert tokens == [777, 777, 42]


def test_reload_on_model_change(monkeypatch):
    made = _patch_loader(monkeypatch)
    asyncio.run(mlx_client.call_mlx("hi", "mlx-community/a"))
    asyncio.run(mlx_client.call_mlx("hi", "mlx-community/a"))  # same → no reload
    assert len(made) == 1
    asyncio.run(mlx_client.call_mlx("hi", "mlx-community/b"))  # different → reload
    assert len(made) == 2
    assert made[1].repo_id == "mlx-community/b"


def test_load_and_generate_on_one_non_caller_thread(monkeypatch):
    made = _patch_loader(monkeypatch)
    asyncio.run(mlx_client.call_mlx("hi", "mlx-community/a"))
    rt = made[0]
    assert rt.load_thread == rt.gen_thread             # same thread loads + generates
    assert rt.load_thread != threading.current_thread().name  # not the caller thread
    assert rt.load_thread.startswith("mlx")


def test_empty_response_raises_mlxerror(monkeypatch):
    def fake_load(repo_id):
        rt = FakeRuntime(repo_id)
        rt.generate_text = lambda system, user, max_tokens: "   "
        return rt
    monkeypatch.setattr(mlx_client, "_load_runtime", fake_load)
    with pytest.raises(mlx_client.MlxError):
        asyncio.run(mlx_client.call_mlx("hi", "mlx-community/a"))


def test_loader_failure_normalized_to_mlxerror(monkeypatch):
    def boom(repo_id):
        raise mlx_client.MlxError("no mlx here")
    monkeypatch.setattr(mlx_client, "_load_runtime", boom)
    with pytest.raises(mlx_client.MlxError):
        asyncio.run(mlx_client.call_mlx("hi", "mlx-community/a"))
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && python -m pytest tests/test_mlx_client.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'mlx_client'`

- [ ] **Step 3: Write the implementation**

Create `backend/mlx_client.py`:

```python
"""In-process MLX backend (mlx-lm / mlx-vlm), selected via LLM_BACKEND=mlx.

The model is loaded lazily on first use and cached for the process lifetime,
one model resident at a time (reload-on-change). MLX has no grammar-constrained
decoding, so JSON is produced by prompting; this client returns the RAW model
string and callers extract the JSON object themselves — the same contract as
ollama_client.call_ollama.

mlx_lm / mlx_vlm are imported ONLY inside the runtime constructors — never at
module level — so this module imports without the mlx extra and tests can patch
_load_runtime.
"""
from __future__ import annotations

import asyncio
import logging
import time
from concurrent.futures import ThreadPoolExecutor

import config

log = logging.getLogger("course")

# MLX binds its GPU stream to the loading thread; generating from another thread
# crashes with "There is no Stream(gpu, N) in current thread". Confine ALL load
# + generate work to this one thread. max_workers=1 also serializes access —
# MLX generation is not thread-safe.
_MLX_THREAD = ThreadPoolExecutor(max_workers=1, thread_name_prefix="mlx")

_TEMPERATURE = 0.1

_DEFAULT_SYSTEM = (
    "You are a professional language teaching assistant. "
    "Respond ONLY with a valid JSON object. No markdown fences, no text outside the JSON."
)

_INSTALL_HINT = (
    "LLM_BACKEND=mlx but the MLX runtime is unavailable: {reason} — "
    "install: pip install -r requirements-mlx.txt  (or set LLM_BACKEND=ollama)"
)


class MlxError(RuntimeError):
    """Any MLX import/load/generate failure, normalized for callers."""


_runtime = None
_loaded_repo_id: str | None = None


def _template(tokenizer, messages) -> str:
    """apply_chat_template with thinking disabled, tolerating the missing kwarg."""
    try:
        return tokenizer.apply_chat_template(
            messages, add_generation_prompt=True, tokenize=False, enable_thinking=False
        )
    except TypeError:
        log.warning("apply_chat_template lacks enable_thinking; thinking may leak into output")
        return tokenizer.apply_chat_template(
            messages, add_generation_prompt=True, tokenize=False
        )


def _apply_template(tokenizer, system: str | None, user: str) -> str:
    messages = ([{"role": "system", "content": system}] if system else []) + [
        {"role": "user", "content": user}
    ]
    try:
        return _template(tokenizer, messages)
    except Exception:  # system role rejected by this template → fold into user turn
        merged = [{"role": "user", "content": f"{system}\n\n{user}" if system else user}]
        return _template(tokenizer, merged)


class _MlxLmRuntime:
    """Text-only architectures (e.g. the gemma-4 MoE) via mlx-lm."""

    def __init__(self, repo_id: str):
        from mlx_lm import generate, load
        from mlx_lm.sample_utils import make_sampler

        self._model, self._tokenizer = load(repo_id)
        self._gen = generate
        self._sampler = make_sampler(temp=_TEMPERATURE)

    def generate_text(self, system: str | None, user: str, max_tokens: int) -> str:
        prompt = _apply_template(self._tokenizer, system, user)
        return self._gen(
            self._model, self._tokenizer, prompt=prompt,
            max_tokens=max_tokens, sampler=self._sampler, verbose=False,
        )


class _MlxVlmRuntime:
    """Multimodal 'unified' architectures via mlx-vlm >= 0.6.1."""

    def __init__(self, repo_id: str):
        from mlx_vlm import generate, load
        from mlx_vlm.prompt_utils import apply_chat_template
        from mlx_vlm.utils import load_config

        self._model, self._processor = load(repo_id)
        self._config = load_config(repo_id)
        self._gen = generate
        self._apply = apply_chat_template

    def generate_text(self, system: str | None, user: str, max_tokens: int) -> str:
        merged = f"{system}\n\n{user}" if system else user
        try:
            prompt = self._apply(
                self._processor, self._config, merged, num_images=0, enable_thinking=False
            )
        except TypeError:
            log.warning("mlx-vlm apply_chat_template lacks enable_thinking; thinking may leak")
            prompt = self._apply(self._processor, self._config, merged, num_images=0)
        out = self._gen(
            self._model, self._processor, prompt,
            max_tokens=max_tokens, temperature=_TEMPERATURE, verbose=False,
        )
        return out.text if hasattr(out, "text") else out


def _load_runtime(repo_id: str):
    """Load `repo_id`, trying mlx-lm then falling back to mlx-vlm.

    Isolated so tests patch it and never load real weights. Every failure
    surfaces as MlxError (the module contract).
    """
    try:
        return _MlxLmRuntime(repo_id)
    except (ValueError, ModuleNotFoundError) as e:
        msg = str(e)
        if "not supported" not in msg and "No module named" not in msg:
            raise MlxError(_INSTALL_HINT.format(reason=msg)) from e
    except Exception as e:
        raise MlxError(_INSTALL_HINT.format(reason=str(e))) from e
    try:
        return _MlxVlmRuntime(repo_id)
    except Exception as e:
        raise MlxError(_INSTALL_HINT.format(reason=str(e))) from e


def reset() -> None:
    """Drop the cached runtime (used by tests)."""
    global _runtime, _loaded_repo_id
    _runtime = None
    _loaded_repo_id = None


def _get_runtime(repo_id: str):
    """Return the resident runtime, reloading if a different repo is requested.

    Only ever called on the _MLX_THREAD worker, so no lock is needed.
    """
    global _runtime, _loaded_repo_id
    if _runtime is None or _loaded_repo_id != repo_id:
        if _runtime is not None:
            log.info("[mlx] reloading %s → %s", _loaded_repo_id, repo_id)
        else:
            log.info("[mlx] loading model %s …", repo_id)
        _runtime = None            # drop old runtime first to free its RAM
        _loaded_repo_id = None
        _runtime = _load_runtime(repo_id)
        _loaded_repo_id = repo_id
    return _runtime


def _strip_thinking(text: str) -> str:
    """Keep only what follows the last thinking-channel close marker."""
    if "<channel|>" in text:
        return text.rsplit("<channel|>", 1)[1]
    return text


def _generate_on_mlx_thread(repo_id: str, system: str | None, prompt: str, max_tokens: int) -> str:
    """Body of call_mlx; runs ONLY on the _MLX_THREAD worker."""
    runtime = _get_runtime(repo_id)
    t0 = time.monotonic()
    text = runtime.generate_text(system, prompt, max_tokens)
    log.info("[mlx] ← %s response=%d chars elapsed=%.1fs",
             repo_id, len(text or ""), time.monotonic() - t0)
    if not text or not text.strip():
        raise MlxError("MLX returned an empty response")
    return _strip_thinking(text)


async def call_mlx(prompt: str, model: str | None, system: str | None = None,
                   num_predict: int | None = None) -> str:
    """mlx flavor of ollama_client.call_ollama — same raw-string contract.

    `model` selects the resident repo id; a bare Ollama-style tag (no "/")
    falls back to config.MLX_MODEL. All MLX work runs on the dedicated mlx
    thread; the event loop stays free via run_in_executor.
    """
    repo_id = model if (model and "/" in model) else config.MLX_MODEL
    if system is None:
        system = _DEFAULT_SYSTEM
    max_tokens = config.MLX_MAX_TOKENS if (num_predict is None or num_predict < 0) else num_predict
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(
        _MLX_THREAD, _generate_on_mlx_thread, repo_id, system, prompt, max_tokens
    )
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd backend && python -m pytest tests/test_mlx_client.py -v`
Expected: PASS (7 passed)

- [ ] **Step 5: Commit**

```bash
git add backend/mlx_client.py backend/tests/test_mlx_client.py
git commit -m "Add in-process mlx_client with reload-on-change and thread confinement"
```

---

### Task 3: Dispatch `call_ollama` → mlx + health reports backend

**Files:**
- Modify: `backend/ollama_client.py:1-52`
- Modify: `backend/main.py:506-508`
- Test: `backend/tests/test_mlx_client.py` (append dispatch + health tests)

**Interfaces:**
- Consumes: `call_mlx` (Task 2), `config.LLM_BACKEND` / `config.MLX_MODEL` (Task 1).
- Produces: `call_ollama` routing to mlx when `config.LLM_BACKEND == "mlx"`; `/api/health` returns `backend` + active `model`.

- [ ] **Step 1: Write the failing tests**

Append to `backend/tests/test_mlx_client.py`:

```python
def test_call_ollama_dispatches_to_mlx(monkeypatch):
    import config as cfg
    import ollama_client
    monkeypatch.setattr(cfg, "LLM_BACKEND", "mlx")

    captured = {}
    async def fake_call_mlx(prompt, model, system=None, num_predict=None):
        captured["args"] = (prompt, model, system, num_predict)
        return "MLX-RESULT"
    monkeypatch.setattr(mlx_client, "call_mlx", fake_call_mlx)

    out = asyncio.run(ollama_client.call_ollama("p", "mlx-community/a", num_predict=-1))
    assert out == "MLX-RESULT"
    # dispatch passes through the resolved system prompt + num_predict
    assert captured["args"][0] == "p"
    assert captured["args"][1] == "mlx-community/a"
    assert "JSON" in captured["args"][2]
    assert captured["args"][3] == -1


def test_health_reports_backend_and_model(client, monkeypatch):
    import config as cfg
    monkeypatch.setattr(cfg, "LLM_BACKEND", "mlx")
    monkeypatch.setattr(cfg, "MLX_MODEL", "mlx-community/gemma-4-26B-A4B-it-qat-mxfp8")
    body = client.get("/api/health").json()
    assert body["backend"] == "mlx"
    assert body["model"] == "mlx-community/gemma-4-26B-A4B-it-qat-mxfp8"
```

Note: `client` is the conftest fixture; it already wipes and re-imports `config`, so monkeypatching `cfg` after the fixture runs affects the live module.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && python -m pytest tests/test_mlx_client.py -k "dispatch or health" -v`
Expected: FAIL — dispatch returns the Ollama path (network/KeyError) not "MLX-RESULT"; health body has no `backend` key.

- [ ] **Step 3: Add the dispatch branch**

In `backend/ollama_client.py`, change the imports at the top (line 6) from:

```python
from config import OLLAMA_URL, OLLAMA_TIMEOUT, OLLAMA_RETRIES
```

to:

```python
import config
from config import OLLAMA_URL, OLLAMA_TIMEOUT, OLLAMA_RETRIES
```

Then inside `call_ollama`, immediately AFTER the `if system is None:` default-prompt block (i.e. right before the `log.debug("[ollama] → …")` line), insert:

```python
    if config.LLM_BACKEND == "mlx":
        from mlx_client import call_mlx   # lazy: never imported on the ollama path
        return await call_mlx(prompt, model, system=system, num_predict=num_predict)
```

- [ ] **Step 4: Update the health endpoint**

In `backend/main.py`, replace the body of `health()` (lines 506-508):

```python
@app.get("/api/health")
def health():
    active_model = config.MLX_MODEL if config.LLM_BACKEND == "mlx" else DEFAULT_MODEL
    return {"status": "ok", "backend": config.LLM_BACKEND,
            "model": active_model, "ollama": OLLAMA_URL}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd backend && python -m pytest tests/test_mlx_client.py -v`
Expected: PASS (9 passed)

- [ ] **Step 6: Run the full backend suite (no regressions)**

Run: `cd backend && python -m pytest tests/ -v`
Expected: PASS — 61 prior + new tests (dispatch is bypassed by the conftest `call_ollama` mock, so existing tests are unaffected).

- [ ] **Step 7: Commit**

```bash
git add backend/ollama_client.py backend/main.py backend/tests/test_mlx_client.py
git commit -m "Dispatch call_ollama to mlx backend; health reports backend + model"
```

---

### Task 4: Frontend model dropdown

**Files:**
- Modify: `frontend/src/constants.js:1`
- Modify: `frontend/src/views/SettingsView.jsx:17-22`
- Modify: `frontend/src/__tests__/App.test.jsx:145-148`

**Interfaces:**
- Consumes: nothing new from backend.
- Produces: `MLX_MODELS` array; Settings renders a `<select>` of those ids; `DEFAULT_MODEL` is the 26B mlx id.

- [ ] **Step 1: Update the failing frontend test**

In `frontend/src/__tests__/App.test.jsx`, replace the `shows model input field` test (lines 145-148) with:

```javascript
  it("shows model dropdown with the mlx models", async () => {
    await openSettings();
    expect(screen.getByRole("option", { name: /gemma-4-26B-A4B-it-qat-mxfp8/i })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /gemma-4-31B-it-qat-8bit/i })).toBeInTheDocument();
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd frontend && npx vitest run src/__tests__/App.test.jsx -t "model dropdown"`
Expected: FAIL — no `<option>` elements found (still an `<input>`).

- [ ] **Step 3: Add `MLX_MODELS` and update the default**

In `frontend/src/constants.js`, replace line 1:

```javascript
export const DEFAULT_MODEL = "gemma4:31b";
```

with:

```javascript
export const MLX_MODELS = [
  "mlx-community/gemma-4-26B-A4B-it-qat-mxfp8",
  "mlx-community/gemma-4-31B-it-qat-8bit",
];
export const DEFAULT_MODEL = MLX_MODELS[0];
```

- [ ] **Step 4: Turn the model input into a dropdown**

In `frontend/src/views/SettingsView.jsx`, first ensure `MLX_MODELS` is imported — add it to the existing `constants` import (find the line importing from `"../constants"` and add `MLX_MODELS`). Then replace the model `<input>` block (the `<input value={draft.model} …>` and its helper `<p>`):

```jsx
          <select value={draft.model} onChange={e => setDraft(d => ({ ...d, model: e.target.value }))}>
            {MLX_MODELS.map(m => (<option key={m} value={m}>{m}</option>))}
          </select>
          <p style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>Model for the mlx-lm backend (switching reloads the model).</p>
```

- [ ] **Step 5: Run the frontend suite**

Run: `cd frontend && npm test`
Expected: PASS — all frontend tests (49 baseline, model test updated).

- [ ] **Step 6: Commit**

```bash
git add frontend/src/constants.js frontend/src/views/SettingsView.jsx frontend/src/__tests__/App.test.jsx
git commit -m "Frontend: model dropdown for the two mlx models"
```

---

### Task 5: Documentation

**Files:**
- Modify: `CLAUDE.md`

**Interfaces:** none (docs only).

- [ ] **Step 1: Update the env-var table**

In `CLAUDE.md`, in the "Environment variables (backend)" table, add rows:

```markdown
| `LLM_BACKEND` | `mlx` | LLM backend: `mlx` (in-process, Apple silicon) or `ollama` (HTTP) |
| `MLX_MODEL` | `mlx-community/gemma-4-26B-A4B-it-qat-mxfp8` | Resident mlx model (mlx backend only) |
| `MLX_MAX_TOKENS` | `8000` | Token cap for mlx generation (maps Ollama's `num_predict`) |
```

- [ ] **Step 2: Add an mlx backend note**

In `CLAUDE.md` under "Key design decisions", add a paragraph:

```markdown
**LLM backend.** `LLM_BACKEND` selects the generation backend. `ollama` uses the HTTP path in `ollama_client.py`. `mlx` (default) runs models in-process via `mlx_client.py` (mlx-lm, with an mlx-vlm fallback) on Apple silicon — install `backend/requirements-mlx.txt`. MLX holds one model resident per process and reloads when the requested model changes; the two selectable models are the mlx-community gemma-4 26B-A4B (mxfp8) and 31B (8bit) QAT conversions. `call_ollama` dispatches to `call_mlx` when `LLM_BACKEND=mlx`, so all callers and tests are unchanged; the mlx path returns the same raw string.
```

- [ ] **Step 3: Commit**

```bash
git add CLAUDE.md
git commit -m "Document mlx backend + env vars"
```

---

## Self-Review

- **Spec coverage:** config vars (Task 1) ✓; `mlx_client.py` raw-string / thread-confined / reload-on-change / lm→vlm / thinking-off / num_predict mapping / error normalization (Task 2) ✓; dispatch + health (Task 3) ✓; frontend dropdown + default (Task 4) ✓; requirements-mlx.txt (Task 1) ✓; CLAUDE.md (Task 5) ✓. Out-of-scope items (routes/ wiring, dedup, mlx_lm.server, benchmarking) intentionally omitted.
- **Placeholder scan:** none — every code/test step contains full content.
- **Type consistency:** `call_mlx(prompt, model, system, num_predict) -> str`, `_load_runtime(repo_id) -> runtime`, `runtime.generate_text(system, user, max_tokens) -> str`, `reset()`, `MlxError` used consistently across Tasks 2–3 and the tests.
