"""
Test configuration: temporary per-test SQLite file + Ollama mock.
All tests import `client` from here via fixture injection.
"""
import atexit
import json
import os
import shutil
import tempfile

# Before any app import: config reads these once. Without them, tests that import main
# outside the client fixture would run init_db() on the real course.db, and a local
# frontend build would be mounted into the app under test.
_TMP = tempfile.mkdtemp(prefix="grammar-tests-")
atexit.register(shutil.rmtree, _TMP, ignore_errors=True)
os.environ["DB_PATH"] = os.path.join(_TMP, "course.db")
os.environ["UI_DIST"] = os.path.join(_TMP, "no-dist")
os.environ.pop("GENERATE_BUTTONS", None)     # the default is what is tested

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
            "llm", "ollama_client", "theory", "exercises", "models", "ui", "serve",
            "routes", "routes.cache", "routes.db_viewer",
            "routes.progress", "routes.settings", "routes.exercises",
            "routes.theory", "store", "routes.offline", "access",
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

    # theory.py and exercises.py both use llm.generate_json (returns a parsed
    # dict); patch it in each module that imported it.
    async def _fake_generate_json(prompt, model, **kwargs):
        return _theory_or_exercise(prompt)

    monkeypatch.setattr(theory_mod,    "generate_json", _fake_generate_json)
    monkeypatch.setattr(exercises_mod, "generate_json", _fake_generate_json)

    return TestClient(app_module.app, base_url="http://localhost")    # other hosts get little


@pytest.fixture()
def generate_buttons_on(client, monkeypatch):
    """Switch the generate buttons on in the app that `client` calls."""
    import config
    monkeypatch.setattr(config, "GENERATE_BUTTONS", True)
