# Switch LLM backend to mlx-lm — Design

**Date:** 2026-07-11
**Status:** Approved (design), pending implementation plan

## Goal

Run grammar-exercise and theory generation in-process via [mlx-lm](https://github.com/ml-explore/mlx-lm)
on Apple silicon instead of calling an external Ollama server, while keeping the
Ollama path switchable for rollback and non-Apple-silicon hosts. Make the mlx model
configurable, and let the user choose between two pre-downloaded models at runtime.

Reference: `mlx-lm-handover.md` (empirical migration notes). The staged root-level
`mlx_client.py` is the recipe-extractor reference client and does **not** drop in —
it uses a different (`generate_json`/parsed-JSON) contract and imports symbols
(`settings`, `OllamaError`, `_check_repetition`) that do not exist in this project.
It is a lessons source, not code to copy verbatim.

## Key constraints (from the handover + this codebase)

- **Raw-string contract.** `call_ollama(prompt, model, system=None, timeout=…, retries=…, num_predict=None) -> str`
  returns a raw string; every caller (theory.py, exercises.py, main.py ×2) parses JSON
  itself. The mlx path MUST return a raw string too — do **not** parse JSON in the client.
- **Live code is the `main.py` monolith** (831 lines) plus the module files
  (`theory.py`, `exercises.py`). The `routes/` package exists but is **not** wired up
  (no `include_router`). Theory/exercise generation logic is duplicated across
  `main.py` and the module files; both copies call `call_ollama`.
- **Do not block the event loop.** `call_ollama` is `async`; MLX generate is sync and
  must run on one dedicated thread. Bridge with `await loop.run_in_executor(...)`, not
  a blocking `.result()` — theory uses `num_predict=-1` and can take minutes at 5–8 tok/s.
- **Thread affinity (handover §2.1).** MLX binds its GPU stream to the loading thread.
  All load + generate work must run on a single `ThreadPoolExecutor(max_workers=1)`.
- **One model per process (handover §3/§4).** Never hold both models resident at once.
- **`num_predict` mapping.** `-1` (Ollama "unlimited") and `None` map to a concrete
  `MLX_MAX_TOKENS`; positive values pass through as `max_tokens`.
- **Test guard.** `mlx_lm` / `mlx_vlm` are not installed in CI. Import them only inside
  the runtime constructors; tests patch `_load_runtime` and never load real weights.
- **Tests mock `call_ollama`** in `main`, `theory`, `exercises` (conftest). Keeping the
  `call_ollama` name and dispatching inside it means zero call-site and zero conftest edits.

## Decisions (locked with user)

| Decision | Choice |
|---|---|
| Ollama replaced or switchable | **Switchable** via `LLM_BACKEND=mlx\|ollama`; `mlx` is the default. Ollama path untouched. |
| Per-request model on mlx | Model still flows per-request; on mlx, **reload-on-change** between the two known models (one resident at a time). |
| Default model | `mlx-community/gemma-4-26B-A4B-it-qat-mxfp8` (MoE, throughput pick). |
| Second choice | `mlx-community/gemma-4-31B-it-qat-8bit` (dense, quality). |
| Model selection UI | Settings free-text input → **dropdown** of exactly the two models. |

Both models are already downloaded locally, so a switch is a ~7s reload with no download.

## Architecture

### Backend

**`config.py`** — add:
- `LLM_BACKEND = os.getenv("LLM_BACKEND", "mlx")`
- `MLX_MODEL   = os.getenv("MLX_MODEL", "mlx-community/gemma-4-26B-A4B-it-qat-mxfp8")`
- `MLX_MAX_TOKENS = int(os.getenv("MLX_MAX_TOKENS", "8000"))`
- `DEFAULT_MODEL` (Ollama tag) unchanged.

**New `backend/mlx_client.py`:**
- `async def call_mlx(prompt, model, system=None, num_predict=None) -> str` — raw-string
  contract, mirroring `call_ollama`'s default system prompt.
- Module-level `_MLX_THREAD = ThreadPoolExecutor(max_workers=1, thread_name_prefix="mlx")`.
  `call_mlx` runs the sync body via `await loop.run_in_executor(_MLX_THREAD, body)`.
- **Reload-on-change:** cache `(runtime, loaded_repo_id)`; if the requested repo id
  differs, drop the old runtime and load the new one (on the mlx thread).
- **Loader (`_load_runtime(repo_id)`):** try `mlx_lm.load`; on unsupported-arch /
  missing-module errors (string match on "not supported" / "No module named") fall
  through to `mlx_vlm.load`. `mlx_lm` / `mlx_vlm` imported inside the runtime
  constructors only.
- **Prompting:** `apply_chat_template(..., enable_thinking=False)` with a `TypeError`
  fallback that retries without the kwarg and logs a warning (handover §2.3); system-role
  rejection folds system into the user turn (§2.5).
- **`num_predict`:** `None` or `-1` → `MLX_MAX_TOKENS`; otherwise the given value.
- **Output cleanup:** strip everything up to the last `<channel|>` marker (thinking-channel
  safety net) before returning; still returns a raw string (callers do the `{…}` extraction).
- **Errors:** any import/load/generate failure raised as a plain error carrying an install
  hint (`pip install -r requirements-mlx.txt` / `set LLM_BACKEND=ollama`). Callers already
  `except Exception`.
- `reset()` helper to drop the cached runtime (tests).

**`ollama_client.call_ollama`** — dispatch at the top:
```python
import config  # module ref so tests can monkeypatch LLM_BACKEND
...
if config.LLM_BACKEND == "mlx":
    from mlx_client import call_mlx           # lazy: not imported on the ollama path
    return await call_mlx(prompt, model, system=system, num_predict=num_predict)
# …existing Ollama HTTP path unchanged…
```

**`/api/health`** — return `{"status": "ok", "backend": config.LLM_BACKEND,
"model": <MLX_MODEL if mlx else DEFAULT_MODEL>, "ollama": OLLAMA_URL}`.

### Frontend

- **`constants.js`** — `export const MLX_MODELS = ["mlx-community/gemma-4-26B-A4B-it-qat-mxfp8",
  "mlx-community/gemma-4-31B-it-qat-8bit"]`; set `DEFAULT_MODEL` to the 26B mlx id.
- **`SettingsView.jsx`** — replace the free-text model `<input>` with a `<select>` over
  `MLX_MODELS`; update helper text ("Model for the mlx-lm backend").

## Data flow (unchanged shape)

frontend request (`model`) → endpoint (`req.model or DEFAULT_MODEL`) →
`get_or_generate_theory` / `generate_exercise` → `call_ollama(prompt, model, …)` →
**dispatch**: Ollama HTTP *or* `call_mlx` → raw string → caller extracts `{…}` JSON.

## Error handling

- All mlx failures normalize to one raised error type with an actionable hint; existing
  `try/except Exception` blocks and theory retry loop handle them unchanged.
- Empty response → error; thinking-channel leak mitigated by `enable_thinking=False`
  plus the `<channel|>` strip.

## Testing

**Backend — new `tests/test_mlx_client.py`** (faked runtime; never loads real weights):
- Raw-string contract: `call_mlx` returns the model's raw text.
- Dispatch: with `config.LLM_BACKEND="mlx"`, `call_ollama` routes to `call_mlx`
  (monkeypatched); with `"ollama"`, it takes the HTTP path.
- Reload-on-change: requesting the other model id triggers a fresh `_load_runtime`;
  requesting the same id reuses the cached runtime.
- `num_predict`: `-1` and `None` → `MLX_MAX_TOKENS`; a positive value passes through.
- Thinking-channel strip: text after the last `<channel|>` is what's returned.
- Single-thread confinement: load + generate observed on one non-caller thread
  (regression test per handover §2.1).
- Error normalization: a loader that raises surfaces as the client's error type.

**Existing suites stay green:** 61 backend / 49 frontend. Update the frontend constants
test for the new `DEFAULT_MODEL`. mlx modules never import during existing backend tests
(dispatch is bypassed by the `call_ollama` mock; lazy import otherwise).

## Dependencies & docs

- **`backend/requirements-mlx.txt`** (Apple-silicon only): `mlx-lm>=0.31`,
  `mlx-vlm>=0.6.1`. Base `requirements.txt` unchanged so non-Apple hosts still install.
- **`CLAUDE.md`**: add `LLM_BACKEND`, `MLX_MODEL`, `MLX_MAX_TOKENS` to the env-var table;
  note the mlx backend, the one-model-per-process / reload-on-change behavior, and the
  `requirements-mlx.txt` install step.

## Out of scope

- Wiring up the dormant `routes/` package or de-duplicating the main.py/module logic.
- Redesigning Settings beyond the model dropdown.
- Running `mlx_lm.server` as a shared daemon (single-process in-model is sufficient here).
- Benchmarking / model-quality evaluation (handover §4 is advisory only).
