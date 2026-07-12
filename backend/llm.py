"""Backend-agnostic LLM entry point: retry + dispatch to mlx or Ollama.

`generate()` returns the model's raw string; `generate_json()` additionally
extracts and parses a JSON object, retrying the whole generate+parse cycle on
failure — malformed JSON is a transient model behaviour, not a permanent error.
The selected backend is config.LLM_BACKEND ("mlx" in-process or "ollama" HTTP).

Per-topic pool locks live here too: they serialise the background fill tasks
that call generate(), so they belong with the generation entry point rather than
with either concrete backend.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
from typing import Any

import config
from config import OLLAMA_TIMEOUT

log = logging.getLogger("course")

_DEFAULT_SYSTEM = (
    "You are a professional language teaching assistant. "
    "Respond ONLY with a valid JSON object. No markdown fences, no text outside the JSON."
)

# ── per-topic pool locks (serialise concurrent fill tasks for one topic) ──────
_pool_locks: dict[str, asyncio.Lock] = {}


def _pool_lock(lang: str, topic_id: str) -> asyncio.Lock:
    key = f"{lang}:{topic_id}"
    if key not in _pool_locks:
        _pool_locks[key] = asyncio.Lock()
    return _pool_locks[key]


async def _generate_once(prompt: str, model: str, system: str, num_predict: int | None) -> str:
    """One generation attempt on the selected backend. Raises on any failure."""
    if config.LLM_BACKEND == "mlx":
        from mlx_client import call_mlx   # lazy: never imported on the ollama path
        return await call_mlx(prompt, model, system=system, num_predict=num_predict)
    from ollama_client import call_ollama_http
    return await call_ollama_http(prompt, model, system, OLLAMA_TIMEOUT, num_predict)


async def _retrying(attempt, *, label: str) -> Any:
    """Run async no-arg `attempt` up to LLM_RETRIES+1 times; raise the last error."""
    retries = config.LLM_RETRIES
    backend = config.LLM_BACKEND
    last_exc = None
    for n in range(1, retries + 2):   # retries=2 → up to 3 attempts
        try:
            return await attempt()
        except Exception as exc:
            last_exc = exc
            log.warning("[llm:%s] %s attempt %d/%d failed: %s", backend, label, n, retries + 1, exc)
            if n <= retries:
                await asyncio.sleep(n * 3)
    log.error("[llm:%s] %s: all %d attempts failed: %s", backend, label, retries + 1, last_exc)
    raise last_exc


async def generate(prompt: str, model: str, *, system: str = None,
                   num_predict: int = None) -> str:
    """Raw-string generation from the selected backend, retried on failure."""
    system = system or _DEFAULT_SYSTEM
    return await _retrying(lambda: _generate_once(prompt, model, system, num_predict),
                           label="generate")


def _extract_json(raw: str) -> Any:
    """Pull a JSON object out of `raw` and parse it. Raises ValueError on failure.

    Three strategies, in order: greedy outermost {...} match, markdown fence
    stripping, and backwards scanning for the longest valid prefix of the
    greedy match (handles truncated model output).
    """
    match = re.search(r"\{[\s\S]*\}", raw)
    if match:
        try:
            return json.loads(match.group())
        except json.JSONDecodeError:
            pass

    fence = re.search(r"```(?:json)?\s*(\{[\s\S]*?\})\s*```", raw)
    if fence:
        try:
            return json.loads(fence.group(1))
        except json.JSONDecodeError:
            pass

    if match:
        text = match.group()
        for end in range(len(text), 0, -1):
            try:
                return json.loads(text[:end])
            except json.JSONDecodeError:
                continue

    raise ValueError(f"no JSON object in model output: {raw[:300]!r}")


async def generate_json(prompt: str, model: str, *, system: str = None,
                        num_predict: int = None,
                        required_keys: tuple[str, ...] = ()) -> Any:
    """Generate and parse a JSON object, retrying the whole cycle on failure.

    A missing or empty `required_keys` entry counts as a failure and is
    retried like malformed JSON.
    """
    system = system or _DEFAULT_SYSTEM

    async def attempt():
        raw = await _generate_once(prompt, model, system, num_predict)
        data = _extract_json(raw)
        missing = [k for k in required_keys if not data.get(k)]
        if missing:
            raise ValueError(f"JSON missing or empty required keys: {missing}")
        return data

    return await _retrying(attempt, label="generate_json")
