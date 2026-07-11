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
