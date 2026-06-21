"""
Test configuration: temporary per-test SQLite file + Ollama mock.
All tests import `client` from here via fixture injection.
"""
import os
import json
import pytest
from fastapi.testclient import TestClient


# ── helpers ───────────────────────────────────────────────────────────────────

def _make_exercise_json(ex_type="fill_blank"):
    return json.dumps({
        "type": ex_type,
        "question": "Er ___ Deutsch.",
        "options": [],
        "correct_answer": "spricht",
        "explanation": "spricht is the third-person singular of sprechen.",
    })


# ── fixtures ──────────────────────────────────────────────────────────────────

@pytest.fixture()
def client(monkeypatch, tmp_path):
    """
    Fresh TestClient for every test.
    • Uses a temp SQLite file so tests never share state.
    • Monkeypatches DB_PATH on the config module so database.py picks it up
      (database.py reads config.DB_PATH lazily, not at import time).
    • Patches call_ollama everywhere it is imported to avoid real HTTP calls.
    """
    import sys

    # ── wipe cached modules so every fixture gets a clean slate ──────────────
    for mod_name in list(sys.modules.keys()):
        if mod_name in (
            "main", "config", "database", "duplicate",
            "ollama_client", "theory", "exercises", "models",
            "routes", "routes.cache", "routes.db_viewer",
            "routes.progress", "routes.settings", "routes.exercises",
        ):
            del sys.modules[mod_name]

    # ── point DB at a throw-away file BEFORE any module runs init_db() ───────
    monkeypatch.setenv("DB_PATH", str(tmp_path / "test.db"))

    # ── import config first so we can monkeypatch its attribute directly ──────
    import config as cfg
    monkeypatch.setattr(cfg, "DB_PATH", str(tmp_path / "test.db"))

    # ── now import the rest ───────────────────────────────────────────────────
    import theory as theory_mod
    import exercises as exercises_mod
    import main as app_module

    # ── fake Ollama that never hits the network ───────────────────────────────
    async def _fake_ollama(prompt, model, **kwargs):
        # theory prompts describe grammar lessons
        if "grammar teacher" in prompt.lower() or "native language" in prompt.lower():
            return json.dumps({
                "summary": "Test summary.",
                "sections": [{"title": "Sec", "body": "Body text."}],
                "examples": [{"target": "Ich bin.", "translation": "I am.", "note": ""}],
                "mistakes": [{"wrong": "X", "right": "Y", "why": "Because."}],
            })
        return _make_exercise_json()

    monkeypatch.setattr(app_module,    "call_ollama", _fake_ollama)
    monkeypatch.setattr(theory_mod,    "call_ollama", _fake_ollama)
    monkeypatch.setattr(exercises_mod, "call_ollama", _fake_ollama)

    return TestClient(app_module.app)
