import asyncio
import logging

import httpx

import config
from config import OLLAMA_URL, OLLAMA_TIMEOUT, OLLAMA_RETRIES

log = logging.getLogger("course")

_pool_locks: dict[str, asyncio.Lock] = {}


def _pool_lock(lang: str, topic_id: str) -> asyncio.Lock:
    key = f"{lang}:{topic_id}"
    if key not in _pool_locks:
        _pool_locks[key] = asyncio.Lock()
    return _pool_locks[key]


async def call_ollama(prompt: str, model: str, system: str = None,
                      timeout: float = OLLAMA_TIMEOUT, retries: int = OLLAMA_RETRIES,
                      num_predict: int = None) -> str:
    if system is None:
        system = (
            "You are a professional language teaching assistant. "
            "Respond ONLY with a valid JSON object. No markdown fences, no text outside the JSON."
        )
    if config.LLM_BACKEND == "mlx":
        from mlx_client import call_mlx   # lazy: never imported on the ollama path
        return await call_mlx(prompt, model, system=system, num_predict=num_predict)
    log.debug("[ollama] → model=%s url=%s prompt_chars=%d timeout=%.0fs",
              model, OLLAMA_URL, len(prompt), timeout)

    body: dict = {
        "model": model,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user",   "content": prompt},
        ],
        "stream": False,
    }
    if num_predict is not None:
        body["options"] = {"num_predict": num_predict}

    last_exc = None
    for attempt in range(1, retries + 2):   # retries=2 → up to 3 attempts
        try:
            async with httpx.AsyncClient(timeout=timeout) as client:
                resp = await client.post(OLLAMA_URL, json=body)
                log.debug("[ollama] ← status=%d (attempt %d)", resp.status_code, attempt)
                resp.raise_for_status()
                body = resp.json()
                content = body["message"]["content"]
                log.debug("[ollama] ← response_chars=%d first_100=%r", len(content), content[:100])
                return content

        except httpx.ReadTimeout:
            log.warning("[ollama] ReadTimeout on attempt %d/%d (%.0fs limit)",
                        attempt, retries + 1, timeout)
            last_exc = httpx.ReadTimeout(f"Timed out after {timeout}s")
            if attempt <= retries:
                wait = attempt * 3
                log.info("[ollama] Retrying in %ds…", wait)
                await asyncio.sleep(wait)

        except httpx.ConnectError:
            log.error("[ollama] Connection refused — is Ollama running at %s?", OLLAMA_URL)
            raise

        except httpx.HTTPStatusError as exc:
            log.error("[ollama] HTTP %d: %s", exc.response.status_code, exc.response.text[:300])
            raise

        except KeyError as exc:
            log.error("[ollama] Unexpected response shape, missing key %s", exc)
            raise

    log.error("[ollama] All %d attempts timed out", retries + 1)
    raise last_exc