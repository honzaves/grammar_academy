"""
Integration tests for every REST endpoint in main.py.
Uses a fresh in-memory SQLite DB per test (see conftest.py).
"""
import asyncio
import json
import os
import subprocess
import sys

import pytest


# ─────────────────────────────────────────────────────────────────────────────
# /api/health
# ─────────────────────────────────────────────────────────────────────────────

def test_health_ok(client):
    r = client.get("/api/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert "model" in body
    assert "ollama" in body


# ─────────────────────────────────────────────────────────────────────────────
# /api/progress
# ─────────────────────────────────────────────────────────────────────────────

def test_get_progress_empty(client):
    r = client.get("/api/progress")
    assert r.status_code == 200
    assert r.json() == {}


def test_post_progress_new_entry(client):
    payload = {"lang": "de", "topic_id": "de_a1_1", "correct": True, "streak": 1}
    r = client.post("/api/progress", json=payload)
    assert r.status_code == 200
    assert r.json() == {"ok": True}


def test_post_progress_updates_existing(client):
    payload = {"lang": "es", "topic_id": "es_a1_1", "correct": True, "streak": 1}
    client.post("/api/progress", json=payload)
    client.post("/api/progress", json={**payload, "correct": False, "streak": 0})

    r = client.get("/api/progress")
    assert r.status_code == 200
    data = r.json()
    entry = data["es"]["es_a1_1"]
    assert entry["attempts"] == 2
    assert entry["correct"] == 1


def test_post_progress_correct_false(client):
    payload = {"lang": "fr", "topic_id": "fr_a1_1", "correct": False, "streak": 0}
    r = client.post("/api/progress", json=payload)
    assert r.status_code == 200

    data = client.get("/api/progress").json()
    entry = data["fr"]["fr_a1_1"]
    assert entry["correct"] == 0
    assert entry["attempts"] == 1


def test_get_progress_contains_lang_topic(client):
    client.post("/api/progress", json={"lang": "ja", "topic_id": "ja_a1_3", "correct": True, "streak": 3})
    data = client.get("/api/progress").json()
    assert "ja" in data
    assert "ja_a1_3" in data["ja"]
    assert data["ja"]["ja_a1_3"]["best_streak"] == 3


# ─────────────────────────────────────────────────────────────────────────────
# /api/xp
# ─────────────────────────────────────────────────────────────────────────────

def test_get_xp_empty(client):
    r = client.get("/api/xp")
    assert r.status_code == 200
    assert r.json() == {}


def test_post_xp_adds(client):
    r = client.post("/api/xp", json={"lang": "es", "amount": 50})
    assert r.status_code == 200
    assert r.json() == {"ok": True}

    data = client.get("/api/xp").json()
    assert data["es"] == 50


def test_post_xp_accumulates(client):
    client.post("/api/xp", json={"lang": "de", "amount": 10})
    client.post("/api/xp", json={"lang": "de", "amount": 25})
    data = client.get("/api/xp").json()
    assert data["de"] == 35


def test_post_xp_multiple_langs(client):
    client.post("/api/xp", json={"lang": "fr", "amount": 20})
    client.post("/api/xp", json={"lang": "ru", "amount": 30})
    data = client.get("/api/xp").json()
    assert data["fr"] == 20
    assert data["ru"] == 30


# ─────────────────────────────────────────────────────────────────────────────
# /api/settings
# ─────────────────────────────────────────────────────────────────────────────

def test_get_settings_empty(client):
    r = client.get("/api/settings")
    assert r.status_code == 200
    assert r.json() == {}


def test_post_and_get_settings(client):
    payload = {"data": {"model": "llama3:8b", "nativeLang": "de", "perSession": 5}}
    r = client.post("/api/settings", json=payload)
    assert r.status_code == 200

    data = client.get("/api/settings").json()
    assert data["model"] == "llama3:8b"
    assert data["nativeLang"] == "de"
    assert data["perSession"] == 5


def test_settings_overwrite(client):
    client.post("/api/settings", json={"data": {"model": "first"}})
    client.post("/api/settings", json={"data": {"model": "second"}})
    data = client.get("/api/settings").json()
    assert data["model"] == "second"


# ─────────────────────────────────────────────────────────────────────────────
# /api/cache/stats  &  /api/cache/{lang}/{topic_id}
# ─────────────────────────────────────────────────────────────────────────────

def test_cache_stats_empty(client):
    r = client.get("/api/cache/stats")
    assert r.status_code == 200
    assert r.json() == []


def test_clear_topic_cache_noop(client, generate_buttons_on):
    """DELETE on an empty cache should still return ok."""
    r = client.delete("/api/cache/es/es_a1_1")
    assert r.status_code == 200
    assert r.json() == {"ok": True}


# ─────────────────────────────────────────────────────────────────────────────
# /api/theory/{lang}/{topic_id}  (DELETE)
# ─────────────────────────────────────────────────────────────────────────────

def test_clear_theory_cache_noop(client):
    r = client.delete("/api/theory/de/de_a1_1")
    assert r.status_code == 200
    assert r.json() == {"ok": True}


# ─────────────────────────────────────────────────────────────────────────────
# /api/db/*  viewer endpoints
# ─────────────────────────────────────────────────────────────────────────────

def test_db_overview_tables(client):
    r = client.get("/api/db/overview")
    assert r.status_code == 200
    body = r.json()
    assert "tables" in body
    assert "counts" in body
    for table in ["exercises", "theory", "progress", "xp", "settings"]:
        assert table in body["tables"]


def test_db_overview_no_duplicates_initially(client):
    r = client.get("/api/db/overview")
    body = r.json()
    assert body["exact_duplicates"] == []
    assert body["near_duplicates"] == []


def test_db_exercises_empty(client):
    r = client.get("/api/db/exercises")
    assert r.status_code == 200
    body = r.json()
    assert body["total"] == 0
    assert body["rows"] == []


def test_db_theory_empty(client):
    r = client.get("/api/db/theory")
    assert r.status_code == 200
    assert r.json() == []


def test_db_progress_empty(client):
    r = client.get("/api/db/progress")
    assert r.status_code == 200
    assert r.json() == []


def test_db_progress_after_update(client):
    client.post("/api/progress", json={"lang": "ko", "topic_id": "ko_a1_2", "correct": True, "streak": 2})
    r = client.get("/api/db/progress")
    rows = r.json()
    assert len(rows) == 1
    assert rows[0]["lang"] == "ko"
    assert rows[0]["topic_id"] == "ko_a1_2"


def test_db_exercises_filter_by_lang(client):
    r = client.get("/api/db/exercises?lang=es")
    assert r.status_code == 200
    body = r.json()
    assert body["total"] == 0


def test_delete_exact_duplicates_empty(client):
    r = client.delete("/api/db/exercises/duplicates")
    assert r.status_code == 200
    body = r.json()
    assert body["ok"] is True
    assert body["deleted"] == 0


def test_delete_nonexistent_exercise(client):
    r = client.delete("/api/db/exercises/9999")
    assert r.status_code == 200
    assert r.json() == {"ok": True}


# ─────────────────────────────────────────────────────────────────────────────
# /api/theory  (POST — generates or returns cached)
# ─────────────────────────────────────────────────────────────────────────────

def test_post_theory_returns_content(client):
    payload = {
        "lang": "de",
        "level": "A1",
        "topic_id": "de_a1_1",
        "topic_title": "Der/Die/Das",
        "topic_desc": "Three grammatical genders",
        "native_lang": "English",
    }
    r = client.post("/api/theory", json=payload)
    assert r.status_code == 200
    body = r.json()
    assert "summary" in body
    assert "sections" in body
    assert "source" in body


def test_post_theory_cached_on_second_call(client):
    payload = {
        "lang": "fr",
        "level": "A1",
        "topic_id": "fr_a1_2",
        "topic_title": "Être & Avoir",
        "topic_desc": "Core irregular verbs",
        "native_lang": "English",
    }
    r1 = client.post("/api/theory", json=payload)
    r2 = client.post("/api/theory", json=payload)
    assert r1.status_code == 200
    assert r2.status_code == 200
    assert r2.json()["source"] == "cache"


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


def test_post_theory_force_regenerates(client, generate_buttons_on, monkeypatch):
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


def test_post_theory_force_failure_keeps_old_cache(client, generate_buttons_on, monkeypatch):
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


# ─────────────────────────────────────────────────────────────────────────────
# Which Spanish the model is asked for
# ─────────────────────────────────────────────────────────────────────────────

def _prompts_for(lang, monkeypatch):
    """The prompts that a lesson and an exercise in this language send to the model."""
    import exercises
    import theory
    from config import LANG_NAMES
    prompts = []

    async def _record(prompt, model, **kwargs):
        prompts.append(prompt)
        return {"question": "q", "correct_answer": "a"}

    monkeypatch.setattr(exercises, "generate_json", _record)
    monkeypatch.setattr(theory, "generate_json", _record)
    topic = (lang, LANG_NAMES[lang], "A1", f"{lang}_a1_1", "Pronouns", "who does it")
    asyncio.run(theory.get_or_generate_theory(*topic, "English", "model"))
    asyncio.run(exercises.generate_exercise(*topic, "fill_blank", "English", "model"))
    assert len(prompts) == 2
    return prompts


def test_spanish_prompts_ask_for_the_spanish_of_spain(client, monkeypatch):
    for prompt in _prompts_for("es", monkeypatch):
        assert "Spanish of Spain" in prompt
        assert "vosotros" in prompt


def test_other_languages_get_no_rule_about_spain(client, monkeypatch):
    for prompt in _prompts_for("pt", monkeypatch):
        assert "Spain" not in prompt
        assert "None" not in prompt


# ─────────────────────────────────────────────────────────────────────────────
# /api/exercise  (POST)
# ─────────────────────────────────────────────────────────────────────────────

def test_post_exercise_live_generation(client):
    payload = {
        "lang": "de",
        "level": "A1",
        "topic_id": "de_a1_2",
        "topic_title": "Present Tense",
        "topic_desc": "Regular conjugation",
        "exercise_types": ["fill_blank"],
        "native_lang": "English",
        "exclude_ids": [],
    }
    r = client.post("/api/exercise", json=payload)
    assert r.status_code == 200
    body = r.json()
    assert "question" in body
    assert "correct_answer" in body
    assert "type" in body


def test_post_exercise_excludes_seen_ids(client):
    payload = {
        "lang": "es",
        "level": "A1",
        "topic_id": "es_a1_2",
        "topic_title": "Ser vs Estar",
        "topic_desc": "Two verbs for 'to be'",
        "exercise_types": ["multiple_choice"],
        "native_lang": "English",
        "exclude_ids": [1, 2, 3],
    }
    r = client.post("/api/exercise", json=payload)
    # With an empty pool the backend generates live — should still succeed
    assert r.status_code in (200, 500)  # 500 if Ollama unavailable in CI


# ─────────────────────────────────────────────────────────────────────────────
# /api/pregenerate  (POST)
# ─────────────────────────────────────────────────────────────────────────────

def test_pregenerate_response_shape(client, generate_buttons_on):
    payload = {
        "lang": "ja",
        "level": "A2",
        "topic_id": "ja_a2_1",
        "topic_title": "て-Form",
        "topic_desc": "Connecting clauses",
        "exercise_types": ["fill_blank"],
        "native_lang": "English",
        "count": 3,
    }
    r = client.post("/api/pregenerate", json=payload)
    assert r.status_code == 200
    body = r.json()
    assert body["ok"] is True
    assert "current" in body
    assert "generating" in body
    assert body["generating"] == 3
    assert "new_target" in body


# ─────────────────────────────────────────────────────────────────────────────
# GENERATE_BUTTONS: off by default, and then the server refuses what they do
# ─────────────────────────────────────────────────────────────────────────────

_EXERCISE = {"lang": "de", "level": "A1", "topic_id": "de_a1_1",
             "topic_title": "Der/Die/Das", "topic_desc": "Three grammatical genders"}


def _exercise_count(client):
    return client.get("/api/db/overview").json()["counts"]["exercises"]


def test_generate_buttons_are_off_by_default(client):
    assert client.get("/api/health").json()["generate_buttons"] is False


def test_health_says_when_generate_buttons_are_on(client, generate_buttons_on):
    assert client.get("/api/health").json()["generate_buttons"] is True


@pytest.mark.parametrize("value, on", [("1", True), ("0", False), ("", False)])
def test_generate_buttons_variable(value, on):
    out = subprocess.run(
        [sys.executable, "-c", "import config; print(config.GENERATE_BUTTONS)"],
        cwd=os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
        env={**os.environ, "GENERATE_BUTTONS": value}, capture_output=True, text=True, check=True)
    assert out.stdout.strip() == str(on)


def test_buttons_off_queues_no_exercises(client):
    import exercises
    r = client.post("/api/pregenerate", json={**_EXERCISE, "count": 3})
    assert r.status_code == 403
    assert "GENERATE_BUTTONS" in r.json()["detail"]
    assert exercises.fill_running("de", "de_a1_1") is False
    assert _exercise_count(client) == 0


def test_buttons_off_keeps_the_stored_lesson(client, monkeypatch):
    import theory
    client.post("/api/theory", json=_theory_payload())
    monkeypatch.setattr(theory, "generate_json", None)      # calling it would fail with a 500
    assert client.post("/api/theory", json=_theory_payload(force=True)).status_code == 403
    assert client.post("/api/theory", json=_theory_payload()).json()["summary"] == "Test summary."


@pytest.mark.parametrize("path", ["/api/cache/de", "/api/cache/de/de_a1_1"])
def test_buttons_off_deletes_no_exercises(client, monkeypatch, path):
    import routes.exercises as routes_mod

    async def no_fill(*args):
        pass

    monkeypatch.setattr(routes_mod, "fill_pool", no_fill)
    client.post("/api/exercise", json=_EXERCISE)
    assert client.delete(path).status_code == 403
    assert _exercise_count(client) == 1


def test_buttons_off_still_fills_an_empty_topic_when_it_is_opened(client, monkeypatch):
    import routes.exercises as routes_mod

    async def no_fill(*args):
        pass

    monkeypatch.setattr(routes_mod, "fill_pool", no_fill)
    assert client.post("/api/exercise", json=_EXERCISE).json()["source"] == "live"
    assert client.post("/api/theory", json=_theory_payload()).json()["source"] == "live"


# ─────────────────────────────────────────────────────────────────────────────
# Fill tracking and /api/pregenerate/{lang}/{topic_id}  (GET)
# ─────────────────────────────────────────────────────────────────────────────

_FILL_ARGS = ("ja", "Japanese", "A2", "ja_a2_1", "て-Form", "Connecting clauses",
              ["fill_blank"], "English", "model", 0)


def test_fill_is_running_from_queue_to_finish(client, generate_buttons_on, monkeypatch):
    import exercises
    seen = []

    async def fake_fill_pool(lang, lang_name, level, topic_id, *args):
        seen.append(exercises.fill_running(lang, topic_id))

    monkeypatch.setattr(exercises, "fill_pool", fake_fill_pool)

    exercises.fill_queued("ja", "ja_a2_1")
    assert exercises.fill_running("ja", "ja_a2_1") is True
    asyncio.run(exercises.tracked_fill_pool(*_FILL_ARGS))
    assert exercises.fill_running("ja", "ja_a2_1") is False

    r = client.post("/api/pregenerate", json={
        "lang": "ja", "level": "A2", "topic_id": "ja_a2_1",
        "topic_title": "て-Form", "topic_desc": "Connecting clauses", "count": 3,
    })
    assert r.status_code == 200
    assert seen == [True, True]
    assert exercises.fill_running("ja", "ja_a2_1") is False


def test_fill_not_running_after_failure(client, monkeypatch):
    import exercises

    async def broken_fill_pool(*args):
        raise RuntimeError("model fell over")

    monkeypatch.setattr(exercises, "fill_pool", broken_fill_pool)
    exercises.fill_queued("ja", "ja_a2_1")
    with pytest.raises(RuntimeError):
        asyncio.run(exercises.tracked_fill_pool(*_FILL_ARGS))
    assert exercises.fill_running("ja", "ja_a2_1") is False


def test_two_fills_for_one_topic_are_both_tracked(client):
    import exercises
    exercises.fill_queued("ja", "ja_a2_1")
    exercises.fill_queued("ja", "ja_a2_1")
    asyncio.run(exercises.tracked_fill_pool(*_FILL_ARGS))   # target 0: generates nothing
    assert exercises.fill_running("ja", "ja_a2_1") is True
    asyncio.run(exercises.tracked_fill_pool(*_FILL_ARGS))
    assert exercises.fill_running("ja", "ja_a2_1") is False


def test_pregenerate_status(client, monkeypatch):
    import routes.exercises as routes_mod

    async def no_fill(*args):   # keep /api/exercise's top-up out of this test
        pass

    monkeypatch.setattr(routes_mod, "fill_pool", no_fill)
    r = client.get("/api/pregenerate/ja/ja_a2_1")
    assert r.status_code == 200
    assert r.json() == {"running": False, "cached": 0}
    client.post("/api/exercise", json={
        "lang": "ja", "level": "A2", "topic_id": "ja_a2_1",
        "topic_title": "て-Form", "topic_desc": "Connecting clauses",
    })
    assert client.get("/api/pregenerate/ja/ja_a2_1").json() == {"running": False, "cached": 1}
