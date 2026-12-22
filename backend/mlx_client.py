"""In-process MLX backend (mlx-lm / mlx-vlm), selected via LLM_BACKEND=mlx.

The model is loaded on first use and stays resident until it has been idle long
enough for unload_loop to release it; the next generation loads it again. One
model is resident at a time (reload-on-change). MLX has no grammar-constrained
decoding, so JSON is produced by prompting; this client returns the RAW model
string and callers extract the JSON object themselves — the same contract as
ollama_client.call_ollama.

mlx_lm / mlx_vlm are imported ONLY inside the runtime constructors — never at
module level — so this module imports without the mlx extra and tests can patch
_load_runtime.
"""
from __future__ import annotations

import asyncio
import gc
import importlib.util
import logging
import time
from concurrent.futures import ThreadPoolExecutor

import config

log = logging.getLogger("course")

# MLX binds its GPU stream to the loading thread; generating from another thread
# crashes with "There is no Stream(gpu, N) in current thread". Confine ALL load
# + generate + release work to this one thread. max_workers=1 also serializes access —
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
_last_used = 0.0   # monotonic time of the last load or generation end; set on the mlx thread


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


def check_installed() -> None:
    """Raise MlxError if an mlx package is missing, without importing or loading."""
    for name in ("mlx_lm", "mlx_vlm"):
        if importlib.util.find_spec(name) is None:
            raise MlxError(_INSTALL_HINT.format(reason=f"No module named {name!r}"))


def reset() -> None:
    """Drop the cached runtime."""
    global _runtime, _loaded_repo_id
    _runtime = None
    _loaded_repo_id = None


def _clear_metal_cache() -> None:
    """Return the Metal buffers MLX keeps for reuse to the system."""
    import mlx.core as mx

    mx.clear_cache()


def _release() -> None:
    """Drop the loaded model and give its memory back. Runs ONLY on _MLX_THREAD."""
    reset()
    gc.collect()
    _clear_metal_cache()


def _get_runtime(repo_id: str):
    """Return the resident runtime, reloading if a different repo is requested.

    Only ever called on the _MLX_THREAD worker, so no lock is needed.
    """
    global _runtime, _loaded_repo_id, _last_used
    if _runtime is None or _loaded_repo_id != repo_id:
        if _runtime is not None:
            log.info("[mlx] reloading %s → %s", _loaded_repo_id, repo_id)
            _release()             # free the old model before loading the new one
        else:
            log.info("[mlx] loading model %s …", repo_id)
        _runtime = _load_runtime(repo_id)
        _loaded_repo_id = repo_id
        _last_used = time.monotonic()
    return _runtime


def _strip_thinking(text: str) -> str:
    """Keep only what follows the last thinking-channel close marker."""
    if "<channel|>" in text:
        return text.rsplit("<channel|>", 1)[1]
    return text


def _generate_on_mlx_thread(repo_id: str, system: str | None, prompt: str, max_tokens: int) -> str:
    """Body of call_mlx; runs ONLY on the _MLX_THREAD worker."""
    global _last_used
    runtime = _get_runtime(repo_id)
    t0 = time.monotonic()
    try:
        text = runtime.generate_text(system, prompt, max_tokens)
    finally:
        _last_used = time.monotonic()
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
    max_tokens = config.MLX_MAX_TOKENS if (num_predict is None or num_predict <= 0) else num_predict
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(
        _MLX_THREAD, _generate_on_mlx_thread, repo_id, system, prompt, max_tokens
    )


def _unload_if_idle_on_mlx_thread(max_idle: float) -> bool:
    """Body of unload_if_idle; runs ONLY on the _MLX_THREAD worker."""
    if _runtime is None or time.monotonic() - _last_used < max_idle:
        return False
    log.info("[mlx] releasing %s after %.0fs idle", _loaded_repo_id, time.monotonic() - _last_used)
    _release()
    return True


async def unload_if_idle(max_idle: float) -> bool:
    """Release the model if no generation ended in the last `max_idle` seconds.

    Queued on the mlx thread, so it runs after any generation already waiting
    there and judges idleness then. True if the model was released.
    """
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(_MLX_THREAD, _unload_if_idle_on_mlx_thread, max_idle)


async def unload_loop(max_idle: float, interval: float = 60.0) -> None:
    """Every `interval` seconds, release the model if idle. Runs until cancelled."""
    while True:
        await asyncio.sleep(interval)
        try:
            await unload_if_idle(max_idle)
        except Exception:
            log.exception("[mlx] releasing the idle model failed")
