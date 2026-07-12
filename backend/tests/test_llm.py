"""
Unit tests for llm.py: JSON extraction strategies and required-key validation.

_extract_json must recover a JSON object from raw model output using three
strategies: greedy {...} match, markdown fence stripping, and backwards
scanning for the longest valid prefix (truncated output).
"""
import asyncio

import pytest

import llm


# ─────────────────────────────────────────────────────────────────────────────
# _extract_json — strategy 1: greedy {...}
# ─────────────────────────────────────────────────────────────────────────────

def test_extract_plain_json():
    assert llm._extract_json('{"a": 1}') == {"a": 1}


def test_extract_json_with_surrounding_text():
    raw = 'Here is your lesson:\n{"a": 1, "b": [2, 3]}\nHope that helps!'
    assert llm._extract_json(raw) == {"a": 1, "b": [2, 3]}


# ─────────────────────────────────────────────────────────────────────────────
# _extract_json — strategy 2: markdown fences
# ─────────────────────────────────────────────────────────────────────────────

def test_extract_json_in_markdown_fence():
    raw = '```json\n{"a": 1}\n```'
    assert llm._extract_json(raw) == {"a": 1}


def test_extract_json_in_bare_fence():
    raw = '```\n{"a": 1}\n```'
    assert llm._extract_json(raw) == {"a": 1}


def test_extract_fenced_json_after_invalid_greedy_match():
    # Greedy {...} spans from the first { to the last }, which here includes
    # trailing garbage with a stray brace — only the fenced block is valid.
    raw = 'Note: {broken\n```json\n{"a": 1}\n```\ntrailing }'
    assert llm._extract_json(raw) == {"a": 1}


# ─────────────────────────────────────────────────────────────────────────────
# _extract_json — strategy 3: truncated output
# ─────────────────────────────────────────────────────────────────────────────

def test_extract_truncated_json_recovers_valid_prefix():
    # Greedy match spans both objects and is invalid; the longest valid
    # prefix of it is the first complete object.
    raw = '{"a": 1}, {"b": 2}'
    assert llm._extract_json(raw) == {"a": 1}


def test_extract_no_json_raises():
    with pytest.raises(ValueError):
        llm._extract_json("Sorry, I cannot help with that.")


# ─────────────────────────────────────────────────────────────────────────────
# generate_json — required_keys validation triggers retry
# ─────────────────────────────────────────────────────────────────────────────

def test_generate_json_retries_until_required_keys_present(monkeypatch):
    import config
    monkeypatch.setattr(config, "LLM_RETRIES", 2)
    monkeypatch.setattr(llm.asyncio, "sleep", _instant_sleep)

    responses = iter([
        '{"summary": "s"}',                            # missing keys → retried
        '{"summary": "s", "sections": []}',            # empty value → retried
        '{"summary": "s", "sections": [1], "examples": [2], "mistakes": [3]}',
    ])

    async def fake_once(prompt, model, system, num_predict):
        return next(responses)

    monkeypatch.setattr(llm, "_generate_once", fake_once)

    data = asyncio.run(llm.generate_json(
        "p", "m", required_keys=("summary", "sections", "examples", "mistakes"),
    ))
    assert data["sections"] == [1]


def test_generate_json_fails_when_required_keys_never_appear(monkeypatch):
    import config
    monkeypatch.setattr(config, "LLM_RETRIES", 1)
    monkeypatch.setattr(llm.asyncio, "sleep", _instant_sleep)

    async def fake_once(prompt, model, system, num_predict):
        return '{"summary": "s"}'

    monkeypatch.setattr(llm, "_generate_once", fake_once)

    with pytest.raises(ValueError):
        asyncio.run(llm.generate_json("p", "m", required_keys=("summary", "sections")))


def test_generate_json_no_required_keys_accepts_any_object(monkeypatch):
    async def fake_once(prompt, model, system, num_predict):
        return '{"anything": true}'

    monkeypatch.setattr(llm, "_generate_once", fake_once)
    assert asyncio.run(llm.generate_json("p", "m")) == {"anything": True}


async def _instant_sleep(_secs):
    pass
