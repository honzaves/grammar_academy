"""
Unit tests for pure utility functions in main.py.

After the refactor these functions live in dedicated modules, but main.py
re-exports them so these imports remain stable.
"""
import sys
import importlib
import pytest


@pytest.fixture(autouse=True)
def _fresh_main(monkeypatch, tmp_path):
    """Ensure we get a fresh main module with a throw-away DB."""
    monkeypatch.setenv("DB_PATH", str(tmp_path / "u.db"))
    for k in list(sys.modules.keys()):
        if k == "main" or k.startswith("main."):
            del sys.modules[k]
    yield


def _main():
    import main  # noqa: PLC0415
    return main


# ─────────────────────────────────────────────────────────────────────────────
# _normalise
# ─────────────────────────────────────────────────────────────────────────────

def test_normalise_lowercases():
    m = _main()
    assert m._normalise("HELLO") == "hello"


def test_normalise_strips_punctuation():
    m = _main()
    assert m._normalise("hello, world!") == "hello world"


def test_normalise_collapses_whitespace():
    m = _main()
    assert m._normalise("  too   many   spaces  ") == "too many spaces"


def test_normalise_empty_string():
    m = _main()
    assert m._normalise("") == ""


# ─────────────────────────────────────────────────────────────────────────────
# _levenshtein
# ─────────────────────────────────────────────────────────────────────────────

def test_levenshtein_identical():
    m = _main()
    assert m._levenshtein("abc", "abc") == 0


def test_levenshtein_empty_vs_word():
    m = _main()
    assert m._levenshtein("", "abc") == 3
    assert m._levenshtein("abc", "") == 3


def test_levenshtein_single_substitution():
    m = _main()
    assert m._levenshtein("cat", "bat") == 1


def test_levenshtein_single_insertion():
    m = _main()
    assert m._levenshtein("cat", "cats") == 1


def test_levenshtein_single_deletion():
    m = _main()
    assert m._levenshtein("cats", "cat") == 1


def test_levenshtein_completely_different():
    m = _main()
    assert m._levenshtein("abc", "xyz") == 3


def test_levenshtein_symmetric():
    m = _main()
    assert m._levenshtein("kitten", "sitting") == m._levenshtein("sitting", "kitten")


# ─────────────────────────────────────────────────────────────────────────────
# _similarity
# ─────────────────────────────────────────────────────────────────────────────

def test_similarity_identical_strings():
    m = _main()
    assert m._similarity("hello", "hello") == 1.0


def test_similarity_completely_different():
    m = _main()
    sim = m._similarity("abc", "xyz")
    assert sim < 0.5


def test_similarity_returns_float_between_0_and_1():
    m = _main()
    sim = m._similarity("grammar", "grammer")
    assert 0.0 <= sim <= 1.0


def test_similarity_empty_strings():
    m = _main()
    # Both empty → both normalise to "" → returns 0.0 (guard clause)
    assert m._similarity("", "") == 0.0


# ─────────────────────────────────────────────────────────────────────────────
# is_near_duplicate
# ─────────────────────────────────────────────────────────────────────────────

def test_is_near_duplicate_identical():
    m = _main()
    assert m.is_near_duplicate("What is the correct form?", ["What is the correct form?"])


def test_is_near_duplicate_slight_variant():
    m = _main()
    assert m.is_near_duplicate(
        "What is the correct form of the verb?",
        ["What is the correct form of the verb!"],
    )


def test_is_near_duplicate_different():
    m = _main()
    assert not m.is_near_duplicate(
        "Translate: I love languages.",
        ["Choose the correct article for 'Haus'."],
    )


def test_is_near_duplicate_empty_existing():
    m = _main()
    assert not m.is_near_duplicate("Any question?", [])


def test_is_near_duplicate_custom_threshold():
    m = _main()
    # With a very low threshold everything is a duplicate
    assert m.is_near_duplicate("hello", ["world"], threshold=0.0)


# ─────────────────────────────────────────────────────────────────────────────
# build_theory_prompt
# ─────────────────────────────────────────────────────────────────────────────

def test_build_theory_prompt_contains_lang():
    m = _main()
    prompt = m.build_theory_prompt("German", "A1", "Articles", "article rules", "English")
    assert "German" in prompt


def test_build_theory_prompt_contains_level():
    m = _main()
    prompt = m.build_theory_prompt("French", "B1", "Subjunctive", "mood rules", "Spanish")
    assert "B1" in prompt


def test_build_theory_prompt_contains_topic():
    m = _main()
    prompt = m.build_theory_prompt("Spanish", "A2", "Preterite", "past tense", "English")
    assert "Preterite" in prompt


def test_build_theory_prompt_contains_native_lang():
    m = _main()
    prompt = m.build_theory_prompt("Japanese", "A1", "Hiragana", "script", "Korean")
    assert "Korean" in prompt


def test_build_theory_prompt_asks_for_json():
    m = _main()
    prompt = m.build_theory_prompt("Russian", "B2", "Participles", "verb forms", "English")
    assert "JSON" in prompt


# ─────────────────────────────────────────────────────────────────────────────
# build_exercise_prompt
# ─────────────────────────────────────────────────────────────────────────────

def test_build_exercise_prompt_fill_blank():
    m = _main()
    prompt = m.build_exercise_prompt("German", "A1", "Articles", "gender rules", "fill_blank", "English")
    assert "fill_blank" in prompt
    assert "German" in prompt


def test_build_exercise_prompt_multiple_choice():
    m = _main()
    prompt = m.build_exercise_prompt("Spanish", "A1", "Ser vs Estar", "two be verbs", "multiple_choice", "English")
    assert "multiple_choice" in prompt
    assert "A, B, C, D" in prompt


def test_build_exercise_prompt_correction():
    m = _main()
    prompt = m.build_exercise_prompt("French", "B1", "Subjunctive", "mood", "correction", "English")
    assert "correction" in prompt


def test_build_exercise_prompt_translation():
    m = _main()
    prompt = m.build_exercise_prompt("Japanese", "A2", "て-Form", "connecting", "translation", "English")
    assert "translation" in prompt


def test_build_exercise_prompt_avoid_block_included():
    m = _main()
    existing = ["What is the article for Haus?", "Translate: I am tired."]
    prompt = m.build_exercise_prompt(
        "German", "A1", "Articles", "gender", "fill_blank", "English",
        existing_questions=existing,
    )
    assert "DO NOT REPEAT" in prompt
    assert "What is the article for Haus?" in prompt


def test_build_exercise_prompt_no_avoid_block_when_empty():
    m = _main()
    prompt = m.build_exercise_prompt("German", "A1", "Articles", "gender", "fill_blank", "English")
    assert "DO NOT REPEAT" not in prompt
