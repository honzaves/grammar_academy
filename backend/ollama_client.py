"""Ollama HTTP backend: a single chat round-trip. Dispatch, retry, and JSON
parsing live in llm.py; this module only knows how to talk to Ollama."""
import logging

import httpx

from config import OLLAMA_URL

log = logging.getLogger("course")


async def call_ollama_http(prompt: str, model: str, system: str,
                           timeout: float, num_predict: int | None) -> str:
    """One HTTP round-trip to the Ollama chat endpoint.

    Raises on any transport / HTTP / response-shape error so llm._retrying can
    retry it. Returns the raw assistant message content.
    """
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

    log.debug("[ollama] → model=%s url=%s prompt_chars=%d timeout=%.0fs",
              model, OLLAMA_URL, len(prompt), timeout)
    async with httpx.AsyncClient(timeout=timeout) as client:
        resp = await client.post(OLLAMA_URL, json=body)
        resp.raise_for_status()
        content = resp.json()["message"]["content"]
        log.debug("[ollama] ← response_chars=%d first_100=%r", len(content), content[:100])
        return content
