import asyncio
import threading

import pytest

import mlx_client


class FakeRuntime:
    """Records the thread it loaded/generated on and echoes call args."""
    def __init__(self, repo_id):
        self.repo_id = repo_id
        self.load_thread = threading.current_thread().name
        self.calls = []

    def generate_text(self, system, user, max_tokens):
        self.calls.append((system, user, max_tokens))
        self.gen_thread = threading.current_thread().name
        return f"<channel|>{{\"ok\": true, \"repo\": \"{self.repo_id}\"}}"


@pytest.fixture(autouse=True)
def _reset():
    mlx_client.reset()
    yield
    mlx_client.reset()


def _patch_loader(monkeypatch, record=None):
    made = record if record is not None else []
    def fake_load(repo_id):
        rt = FakeRuntime(repo_id)
        made.append(rt)
        return rt
    monkeypatch.setattr(mlx_client, "_load_runtime", fake_load)
    return made


def test_returns_raw_string_with_thinking_stripped(monkeypatch):
    _patch_loader(monkeypatch)
    out = asyncio.run(mlx_client.call_mlx("hi", "mlx-community/a"))
    # everything up to and including the last <channel|> marker is removed
    assert out == '{"ok": true, "repo": "mlx-community/a"}'


def test_default_system_and_repo_fallback(monkeypatch):
    made = _patch_loader(monkeypatch)
    monkeypatch.setattr(mlx_client.config, "MLX_MODEL", "mlx-community/default")
    # a bare Ollama-style tag (no "/") falls back to MLX_MODEL
    asyncio.run(mlx_client.call_mlx("hi", "gemma4:31b"))
    assert made[0].repo_id == "mlx-community/default"
    system, user, _ = made[0].calls[0]
    assert "JSON" in system  # default system prompt applied


def test_num_predict_maps_to_max_tokens(monkeypatch):
    made = _patch_loader(monkeypatch)
    monkeypatch.setattr(mlx_client.config, "MLX_MAX_TOKENS", 777)
    asyncio.run(mlx_client.call_mlx("hi", "mlx-community/a", num_predict=-1))
    asyncio.run(mlx_client.call_mlx("hi", "mlx-community/a", num_predict=None))
    asyncio.run(mlx_client.call_mlx("hi", "mlx-community/a", num_predict=42))
    tokens = [c[2] for c in made[0].calls]
    assert tokens == [777, 777, 42]


def test_reload_on_model_change(monkeypatch):
    made = _patch_loader(monkeypatch)
    asyncio.run(mlx_client.call_mlx("hi", "mlx-community/a"))
    asyncio.run(mlx_client.call_mlx("hi", "mlx-community/a"))  # same → no reload
    assert len(made) == 1
    asyncio.run(mlx_client.call_mlx("hi", "mlx-community/b"))  # different → reload
    assert len(made) == 2
    assert made[1].repo_id == "mlx-community/b"


def test_load_and_generate_on_one_non_caller_thread(monkeypatch):
    made = _patch_loader(monkeypatch)
    asyncio.run(mlx_client.call_mlx("hi", "mlx-community/a"))
    rt = made[0]
    assert rt.load_thread == rt.gen_thread             # same thread loads + generates
    assert rt.load_thread != threading.current_thread().name  # not the caller thread
    assert rt.load_thread.startswith("mlx")


def test_empty_response_raises_mlxerror(monkeypatch):
    def fake_load(repo_id):
        rt = FakeRuntime(repo_id)
        rt.generate_text = lambda system, user, max_tokens: "   "
        return rt
    monkeypatch.setattr(mlx_client, "_load_runtime", fake_load)
    with pytest.raises(mlx_client.MlxError):
        asyncio.run(mlx_client.call_mlx("hi", "mlx-community/a"))


def test_loader_failure_normalized_to_mlxerror(monkeypatch):
    def boom(repo_id):
        raise mlx_client.MlxError("no mlx here")
    monkeypatch.setattr(mlx_client, "_load_runtime", boom)
    with pytest.raises(mlx_client.MlxError):
        asyncio.run(mlx_client.call_mlx("hi", "mlx-community/a"))


def test_generate_dispatches_to_mlx(monkeypatch):
    import config as cfg
    import llm
    monkeypatch.setattr(cfg, "LLM_BACKEND", "mlx")

    captured = {}
    async def fake_call_mlx(prompt, model, system=None, num_predict=None):
        captured["args"] = (prompt, model, system, num_predict)
        return "MLX-RESULT"
    monkeypatch.setattr(mlx_client, "call_mlx", fake_call_mlx)

    out = asyncio.run(llm.generate("p", "mlx-community/a", num_predict=-1))
    assert out == "MLX-RESULT"
    # dispatch passes through the resolved system prompt + num_predict
    assert captured["args"][0] == "p"
    assert captured["args"][1] == "mlx-community/a"
    assert "JSON" in captured["args"][2]
    assert captured["args"][3] == -1


def test_health_reports_backend_and_model(client, monkeypatch):
    import config as cfg
    monkeypatch.setattr(cfg, "LLM_BACKEND", "mlx")
    monkeypatch.setattr(cfg, "MLX_MODEL", "mlx-community/gemma-4-26B-A4B-it-qat-mxfp8")
    body = client.get("/api/health").json()
    assert body["backend"] == "mlx"
    assert body["model"] == "mlx-community/gemma-4-26B-A4B-it-qat-mxfp8"


# ── runtime retry (both backends flow through llm.generate / generate_json) ───

async def _no_sleep(*a, **k):
    pass


def test_generate_retries_then_succeeds(monkeypatch):
    import config as cfg
    import llm
    monkeypatch.setattr(cfg, "LLM_BACKEND", "mlx")
    monkeypatch.setattr(cfg, "LLM_RETRIES", 2)
    monkeypatch.setattr(llm.asyncio, "sleep", _no_sleep)

    n = {"calls": 0}
    async def flaky(prompt, model, system=None, num_predict=None):
        n["calls"] += 1
        if n["calls"] < 3:
            raise mlx_client.MlxError("transient")
        return "OK-AFTER-RETRY"
    monkeypatch.setattr(mlx_client, "call_mlx", flaky)

    out = asyncio.run(llm.generate("p", "mlx-community/a"))
    assert out == "OK-AFTER-RETRY"
    assert n["calls"] == 3   # failed twice, succeeded on the 3rd attempt


def test_generate_raises_after_exhausting_retries(monkeypatch):
    import config as cfg
    import llm
    monkeypatch.setattr(cfg, "LLM_BACKEND", "mlx")
    monkeypatch.setattr(cfg, "LLM_RETRIES", 1)
    monkeypatch.setattr(llm.asyncio, "sleep", _no_sleep)

    n = {"calls": 0}
    async def always_fail(prompt, model, system=None, num_predict=None):
        n["calls"] += 1
        raise mlx_client.MlxError("down")
    monkeypatch.setattr(mlx_client, "call_mlx", always_fail)

    with pytest.raises(mlx_client.MlxError):
        asyncio.run(llm.generate("p", "mlx-community/a"))
    assert n["calls"] == 2   # LLM_RETRIES=1 → 2 attempts total


def test_generate_json_retries_on_malformed_json_then_succeeds(monkeypatch):
    import config as cfg
    import llm
    monkeypatch.setattr(cfg, "LLM_BACKEND", "mlx")
    monkeypatch.setattr(cfg, "LLM_RETRIES", 2)
    monkeypatch.setattr(llm.asyncio, "sleep", _no_sleep)

    n = {"calls": 0}
    async def flaky_json(prompt, model, system=None, num_predict=None):
        n["calls"] += 1
        if n["calls"] == 1:
            return "sorry, here is your answer:"       # no JSON at all
        if n["calls"] == 2:
            return '{"question": "broken", '            # truncated → JSONDecodeError
        return '{"question": "ok", "correct_answer": "sí"}'
    monkeypatch.setattr(mlx_client, "call_mlx", flaky_json)

    out = asyncio.run(llm.generate_json("p", "mlx-community/a"))
    assert out == {"question": "ok", "correct_answer": "sí"}
    assert n["calls"] == 3   # parse failures were retried


def test_generate_json_raises_after_all_attempts_malformed(monkeypatch):
    import config as cfg
    import llm
    monkeypatch.setattr(cfg, "LLM_BACKEND", "mlx")
    monkeypatch.setattr(cfg, "LLM_RETRIES", 1)
    monkeypatch.setattr(llm.asyncio, "sleep", _no_sleep)

    async def always_bad(prompt, model, system=None, num_predict=None):
        return "no json here"
    monkeypatch.setattr(mlx_client, "call_mlx", always_bad)

    with pytest.raises(ValueError):
        asyncio.run(llm.generate_json("p", "mlx-community/a"))


# ── startup readiness (hard fail) ─────────────────────────────────────────────

def test_preload_loads_default_model(monkeypatch):
    made = _patch_loader(monkeypatch)
    monkeypatch.setattr(mlx_client.config, "MLX_MODEL", "mlx-community/preload")
    asyncio.run(mlx_client.preload())
    assert made[0].repo_id == "mlx-community/preload"


def test_preload_propagates_load_failure(monkeypatch):
    def boom(repo_id):
        raise mlx_client.MlxError("no mlx_vlm")
    monkeypatch.setattr(mlx_client, "_load_runtime", boom)
    with pytest.raises(mlx_client.MlxError):
        asyncio.run(mlx_client.preload())


def test_startup_hardfails_when_mlx_unavailable(client, monkeypatch):
    import main
    import config as cfg
    monkeypatch.setattr(cfg, "LLM_BACKEND", "mlx")
    monkeypatch.setattr(mlx_client, "_load_runtime",
                        lambda repo_id: (_ for _ in ()).throw(mlx_client.MlxError("no mlx_vlm")))
    with pytest.raises(RuntimeError):
        asyncio.run(main._validate_backend_at_startup())


def test_startup_rejects_invalid_backend(client, monkeypatch):
    import main
    import config as cfg
    monkeypatch.setattr(cfg, "LLM_BACKEND", "bogus")
    with pytest.raises(RuntimeError):
        asyncio.run(main._validate_backend_at_startup())
