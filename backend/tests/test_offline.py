"""
The two endpoints the phone calls: POST /api/offline/sync and GET /api/offline/content.

App modules are imported inside the tests: the `client` fixture reloads them per test.
"""
import json
import logging
import sqlite3
import time
from pathlib import Path

import pytest

CASES = json.loads((Path(__file__).parent / "attempt_cases.json").read_text())


# ── helpers ───────────────────────────────────────────────────────────────────

def _query(sql, params=()):
    from database import get_db
    with get_db() as conn:
        return [dict(r) for r in conn.execute(sql, params).fetchall()]


def _execute(sql, params=()):
    from database import get_db
    with get_db() as conn:
        return conn.execute(sql, params).lastrowid


def _add_exercise(question="Er ___ Deutsch.", options="[]"):
    return _execute(
        """INSERT INTO exercises
               (lang, level, topic_id, type, question, options, correct_answer, explanation)
           VALUES ('de','A1','de_a1_1','fill_blank',?,?,'spricht','Third person.')""",
        (question, options),
    )


def _add_theory(topic_id="de_a1_1", summary="Summary."):
    _execute(
        "INSERT OR REPLACE INTO theory (lang, topic_id, content) VALUES ('de',?,?)",
        (topic_id, json.dumps({"summary": summary})),
    )


def _result(id="r1", **changes):
    return {"id": id, "lang": "de", "topic_id": "de_a1_1", "exercise_id": None,
            "correct": True, "streak": 1, "xp": 10, "at": "2026-12-22T10:00:00Z", **changes}


def _sync(client, *results):
    response = client.post("/api/offline/sync", json={"results": list(results)})
    assert response.status_code == 200, response.text
    return response.json()


def _progress_row():
    rows = _query("SELECT * FROM progress WHERE lang='de' AND topic_id='de_a1_1'")
    return rows[0] if rows else None


def _applied_ids():
    return sorted(r["id"] for r in _query("SELECT id FROM applied_results"))


@pytest.fixture()
def timezone(monkeypatch):
    """Call with a TZ name to make it the process's local zone for one test."""
    def use(name):
        monkeypatch.setenv("TZ", name)
        time.tzset()
    yield use
    monkeypatch.undo()
    time.tzset()


# ── attempts ──────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_attempt_cases(client, case):
    import store
    from database import get_db
    before = case["before"]
    if before:
        _execute(
            "INSERT INTO progress (lang,topic_id,attempts,correct_count,best_streak) VALUES ('de','de_a1_1',?,?,?)",
            (before["attempts"], before["correct"], before["best_streak"]),
        )
    with get_db() as conn:
        for attempt in case["attempts"]:
            store.record_attempt(conn, "de", "de_a1_1", attempt["correct"],
                                 attempt["streak"], "2026-12-22T10:00:00")
    row = _progress_row()
    assert {"attempts": row["attempts"], "correct": row["correct_count"],
            "best_streak": row["best_streak"]} == case["after"]
    assert row["last_played"] == "2026-12-22T10:00:00"


# ── sync ──────────────────────────────────────────────────────────────────────

def test_same_result_twice_counts_once(client):
    ex = _add_exercise()
    first = _sync(client, _result(exercise_id=ex))
    second = _sync(client, _result(exercise_id=ex))

    assert first["applied"] == second["applied"] == ["r1"]
    assert second["rejected"] == []
    assert _progress_row()["attempts"] == 1
    assert _progress_row()["correct_count"] == 1
    assert _query("SELECT total FROM xp") == [{"total": 10}]
    assert _query("SELECT used_count FROM exercises") == [{"used_count": 1}]
    assert _applied_ids() == ["r1"]
    assert second["xp"] == {"de": 10}
    assert second["uses"] == {str(ex): 1}
    assert second["progress"] == client.get("/api/progress").json()


def test_same_result_twice_in_one_batch(client):
    ex = _add_exercise()
    body = _sync(client, _result(exercise_id=ex), _result(exercise_id=ex))

    assert set(body["applied"]) == {"r1"}
    assert _progress_row()["attempts"] == 1
    assert body["xp"] == {"de": 10}
    assert body["uses"] == {str(ex): 1}


def test_bad_result_does_not_block_good_ones(client, caplog):
    missing_topic = _result("no-topic")
    del missing_topic["topic_id"]
    bad = [missing_topic, _result("bad-lang", lang="xx"), _result("bad-xp", xp=-5), "junk"]

    with caplog.at_level(logging.WARNING, logger="course"):
        body = _sync(client, _result("good-1"), *bad, _result("good-2"))

    assert body["applied"] == ["good-1", "good-2"]
    assert body["rejected"] == ["no-topic", "bad-lang", "bad-xp"]
    assert _progress_row()["attempts"] == 2
    assert body["xp"] == {"de": 20}
    assert _applied_ids() == ["good-1", "good-2"]
    logged = [r.getMessage() for r in caplog.records if r.levelno == logging.WARNING]
    assert len(logged) == 4
    for item, message in zip(bad, logged):
        assert repr(item) in message


@pytest.mark.parametrize("changes", [
    {"id": ""}, {"id": 7}, {"topic_id": ""}, {"streak": -1}, {"streak": 2**63},
    {"xp": 2**63}, {"exercise_id": 2**63}, {"exercise_id": -2**63 - 1},
    {"at": "2026-12-22T10:00:00"}, {"at": "yesterday"}, {"correct": None},
], ids=repr)
def test_invalid_values_are_rejected(client, changes):
    item = {**_result("bad"), **changes}
    body = _sync(client, item, _result("good"))

    assert body["applied"] == ["good"]
    expected = [item["id"]] if isinstance(item["id"], str) else []
    assert body["rejected"] == expected
    assert _progress_row()["attempts"] == 1
    assert _applied_ids() == ["good"]


@pytest.mark.parametrize("zone, at", [
    ("America/New_York", "0001-01-01T00:00:00Z"),
    ("Asia/Tokyo", "9999-12-31T23:59:00Z"),
])
def test_time_outside_local_range_is_rejected(client, timezone, zone, at):
    timezone(zone)
    body = _sync(client, _result("bad", at=at), _result("good"))

    assert body["rejected"] == ["bad"]
    assert body["applied"] == ["good"]
    assert _applied_ids() == ["good"]


@pytest.mark.parametrize("field", ["id", "topic_id"])
def test_unencodable_text_is_rejected(client, field):
    """JSON can carry a lone surrogate that neither SQLite nor the reply can take."""
    bad = {**_result("bad"), field: "\ud800"}
    raw = json.dumps({"results": [bad, _result("good")]}).encode("ascii")

    response = client.post("/api/offline/sync", content=raw,
                           headers={"Content-Type": "application/json"})

    assert response.status_code == 200
    assert response.json()["applied"] == ["good"]
    assert response.json()["rejected"] == ([] if field == "id" else ["bad"])
    assert _applied_ids() == ["good"]


def test_database_error_fails_the_request_and_resend_counts_once(client, monkeypatch):
    import store
    ex = _add_exercise()
    real = store.add_xp
    calls = []

    def locked_on_second(conn, lang, amount):
        calls.append(amount)
        if len(calls) == 2:
            raise sqlite3.OperationalError("database is locked")
        real(conn, lang, amount)

    batch = [_result("r1", exercise_id=ex), _result("r2", exercise_id=ex)]
    monkeypatch.setattr(store, "add_xp", locked_on_second)
    with pytest.raises(sqlite3.OperationalError):
        client.post("/api/offline/sync", json={"results": batch})

    # The first is committed; nothing of the second is.
    assert _applied_ids() == ["r1"]
    assert _progress_row()["attempts"] == 1
    assert _query("SELECT used_count FROM exercises") == [{"used_count": 1}]

    monkeypatch.setattr(store, "add_xp", real)
    body = _sync(client, *batch)
    assert body["applied"] == ["r1", "r2"]
    assert _progress_row()["attempts"] == 2
    assert body["xp"] == {"de": 20}
    assert body["uses"] == {str(ex): 2}


def test_deleted_exercise_still_counts(client):
    body = _sync(client, _result(exercise_id=999))

    assert body["applied"] == ["r1"]
    assert _progress_row()["attempts"] == 1
    assert body["xp"] == {"de": 10}
    assert body["uses"] == {}


def test_last_played_keeps_the_later_time(client, timezone):
    timezone("UTC")
    ex = _add_exercise()
    _sync(client, _result("new", exercise_id=ex, at="2026-12-22T10:00:00Z"))
    _sync(client, _result("old", exercise_id=ex, at="2026-12-20T10:00:00Z"))

    assert _progress_row()["last_played"] == "2026-12-22T10:00:00"
    assert _query("SELECT used_count, last_used FROM exercises") == [
        {"used_count": 2, "last_used": "2026-12-22T10:00:00"}]


def test_missing_last_played_takes_the_new_time(client, timezone):
    timezone("UTC")
    _execute("INSERT INTO progress (lang,topic_id,attempts,last_played) VALUES ('de','de_a1_1',1,NULL)")
    _sync(client, _result())

    assert _progress_row()["last_played"] == "2026-12-22T10:00:00"


def test_utc_time_is_stored_as_local(client, timezone):
    timezone("Asia/Kolkata")          # UTC+05:30, no daylight saving
    ex = _add_exercise()
    _sync(client, _result(exercise_id=ex, at="2026-12-22T10:00:00Z"))

    assert _progress_row()["last_played"] == "2026-12-22T15:30:00"
    assert _query("SELECT last_used FROM exercises") == [{"last_used": "2026-12-22T15:30:00"}]


def test_empty_sync_returns_state(client):
    body = _sync(client)

    version = body.pop("content_version")
    assert body == {"applied": [], "rejected": [], "progress": {}, "xp": {},
                    "settings": {}, "uses": {}}
    assert version == client.get("/api/offline/content").json()["version"]


def test_sync_returns_saved_settings(client):
    client.post("/api/settings", json={"data": {"native_lang": "Czech", "types": ["fill_blank"]}})

    assert _sync(client)["settings"] == {"native_lang": "Czech", "types": ["fill_blank"]}


# ── content ───────────────────────────────────────────────────────────────────

def test_version_changes_with_content_not_with_uses(client):
    _add_exercise()
    _add_theory()
    first = _sync(client)["content_version"]

    _execute("UPDATE exercises SET used_count=used_count+1, last_used='2026-12-22T10:00:00'")
    assert _sync(client)["content_version"] == first

    _add_exercise("Ich ___ Deutsch.")
    second = _sync(client)["content_version"]
    assert second != first

    _add_theory(summary="Edited.")
    third = _sync(client)["content_version"]
    assert third != second
    assert client.get("/api/offline/content").json()["version"] == third


def test_version_ignores_row_order(client):
    _add_theory("de_a1_1")
    _add_theory("de_a1_2")
    first = _sync(client)["content_version"]

    _execute("DELETE FROM theory")
    _add_theory("de_a1_2")
    _add_theory("de_a1_1")
    assert _sync(client)["content_version"] == first


def test_version_has_format_prefix(client, monkeypatch):
    from routes import offline
    first = _sync(client)["content_version"]
    assert first.startswith(f"{offline.OFFLINE_FORMAT}-")
    assert len(first.split("-")[1]) == 16

    monkeypatch.setattr(offline, "OFFLINE_FORMAT", offline.OFFLINE_FORMAT + 1)
    assert _sync(client)["content_version"] != first


def test_content_matches_database(client):
    ex = _add_exercise(options='["A) al", "B) del"]')
    _add_theory()
    body = client.get("/api/offline/content").json()

    assert body["exercises"] == [{
        "id": ex, "lang": "de", "level": "A1", "topic_id": "de_a1_1", "type": "fill_blank",
        "question": "Er ___ Deutsch.", "options": ["A) al", "B) del"],
        "correct_answer": "spricht", "explanation": "Third person.",
    }]
    assert body["theory"] == [{"lang": "de", "topic_id": "de_a1_1", "native_lang": "English",
                               "content": {"summary": "Summary."}}]
    assert set(body) == {"version", "exercises", "theory"}


@pytest.mark.parametrize("stored, sent", [
    ("null", []), ('{"a": "b"}', []), ("[1, 2]", ["1", "2"]),
])
def test_content_options_are_always_strings(client, stored, sent):
    """The model writes this column, and it is not always the list it was asked for."""
    _add_exercise(options=stored)

    assert client.get("/api/offline/content").json()["exercises"][0]["options"] == sent


def test_content_is_gzipped(client):
    _add_theory(summary="long " * 500)
    response = client.get("/api/offline/content", headers={"Accept-Encoding": "gzip"})

    assert response.headers["content-encoding"] == "gzip"
    assert response.json()["theory"][0]["content"]["summary"].startswith("long ")


def test_result_without_exercise_id_still_counts(client):
    """JSON.stringify drops undefined keys, and a rejected result is deleted by the phone."""
    item = _result()
    del item["exercise_id"]
    body = _sync(client, item)

    assert body["applied"] == ["r1"]
    assert body["rejected"] == []
    assert _progress_row()["attempts"] == 1
    assert body["xp"] == {"de": 10}


def test_lone_surrogates_do_not_block_the_content(client):
    """Model output can hold half an emoji: stored as ASCII JSON, it can't be sent as it is."""
    bad_ex = _add_exercise(options=json.dumps(["A) \ud83d", "B) del"]))
    good_ex = _add_exercise("Ich ___ Deutsch.", options='["C) \U0001f600"]')
    _execute(
        "INSERT INTO theory (lang, topic_id, content) VALUES ('de','de_a1_1',?)",
        (json.dumps({"summary": "S \ud83d", "sections": [{"bullets": ["b \ude00"], "\ud83d": 1}]}),),
    )
    _add_theory("de_a1_2", summary="Good.")

    response = client.get("/api/offline/content")

    assert response.status_code == 200
    body = response.json()
    assert [(e["id"], e["options"]) for e in body["exercises"]] == [
        (bad_ex, ["A) ?", "B) del"]), (good_ex, ["C) \U0001f600"])]
    assert [t["content"] for t in body["theory"]] == [
        {"summary": "S ?", "sections": [{"bullets": ["b ?"], "?": 1}]},
        {"summary": "Good."}]
    assert body["version"] == _sync(client)["content_version"]

    from routes import offline
    sent = {"exercises": body["exercises"], "theory": body["theory"]}
    assert body["version"] == offline._version(sent)


def test_serving_an_exercise_does_not_move_last_used_back(client, monkeypatch):
    from routes import exercises
    monkeypatch.setattr(exercises, "POOL_TARGET", 0)     # no background fill
    _add_exercise()
    _execute("UPDATE exercises SET last_used='9999-01-01T00:00:00'")

    response = client.post("/api/exercise", json={
        "lang": "de", "level": "A1", "topic_id": "de_a1_1",
        "topic_title": "T", "topic_desc": "D"})

    assert response.json()["source"] == "cache"
    assert _query("SELECT used_count, last_used FROM exercises WHERE id=1") == [
        {"used_count": 1, "last_used": "9999-01-01T00:00:00"}]
