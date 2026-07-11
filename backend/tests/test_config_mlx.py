import importlib


def test_mlx_config_defaults(monkeypatch):
    monkeypatch.delenv("LLM_BACKEND", raising=False)
    monkeypatch.delenv("MLX_MODEL", raising=False)
    monkeypatch.delenv("MLX_MAX_TOKENS", raising=False)
    import config
    importlib.reload(config)
    assert config.LLM_BACKEND == "mlx"
    assert config.MLX_MODEL == "mlx-community/gemma-4-26B-A4B-it-qat-mxfp8"
    assert config.MLX_MAX_TOKENS == 24000


def test_mlx_config_env_override(monkeypatch):
    monkeypatch.setenv("LLM_BACKEND", "ollama")
    monkeypatch.setenv("MLX_MODEL", "mlx-community/gemma-4-31B-it-qat-8bit")
    monkeypatch.setenv("MLX_MAX_TOKENS", "1234")
    import config
    importlib.reload(config)
    assert config.LLM_BACKEND == "ollama"
    assert config.MLX_MODEL == "mlx-community/gemma-4-31B-it-qat-8bit"
    assert config.MLX_MAX_TOKENS == 1234
