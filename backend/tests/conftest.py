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
    • Patches the llm generation entry points (generate_json / generate) so no
      real backend is ever called.
    """
    import sys

    # ── wipe cached modules so every fixture gets a clean slate ──────────────
    for mod_name in list(sys.modules.keys()):
        if mod_name in (
            "main", "config", "database", "duplicate",
            "llm", "ollama_client", "theory", "exercises", "models",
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

    # ── fakes that never hit a real backend ───────────────────────────────────
    def _theory_or_exercise(prompt):
        # theory prompts describe grammar lessons
        if "grammar teacher" in prompt.lower() or "native language" in prompt.lower():
            return {
                "summary": "Test summary.",
                "sections": [{"title": "Sec", "body": "Body text."}],
                "examples": [{"target": "Ich bin.", "translation": "I am.", "note": ""}],
                "mistakes": [{"wrong": "X", "right": "Y", "why": "Because."}],
            }
        return json.loads(_make_exercise_json())

    # main.py uses llm.generate_json (returns a parsed dict)
    async def _fake_generate_json(prompt, model, **kwargs):
        return _theory_or_exercise(prompt)

    # the dormant theory.py / exercises.py modules use llm.generate (raw string)
    async def _fake_generate(prompt, model, **kwargs):
        return json.dumps(_theory_or_exercise(prompt))

    monkeypatch.setattr(app_module,    "generate_json", _fake_generate_json)
    monkeypatch.setattr(theory_mod,    "generate",      _fake_generate)
    monkeypatch.setattr(exercises_mod, "generate",      _fake_generate)

    return TestClient(app_module.app)
