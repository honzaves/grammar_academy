import os
from pathlib import Path

_BACKEND = Path(__file__).resolve().parent

OLLAMA_URL    = os.getenv("OLLAMA_URL",    "http://localhost:11434/api/chat")
DEFAULT_MODEL = os.getenv("OLLAMA_MODEL",  "gemma4:31b")
DB_PATH       = os.getenv("DB_PATH",       str(_BACKEND / "course.db"))
UI_DIST       = os.getenv("UI_DIST",       str(_BACKEND.parent / "frontend" / "dist"))
POOL_TARGET    = int(os.getenv("POOL_TARGET",    "15"))
OLLAMA_TIMEOUT = float(os.getenv("OLLAMA_TIMEOUT", "3000"))
OLLAMA_RETRIES = int(os.getenv("OLLAMA_RETRIES",   "2"))
LLM_BACKEND    = os.getenv("LLM_BACKEND", "mlx")
LLM_RETRIES    = int(os.getenv("LLM_RETRIES", "2"))
MLX_MODEL      = os.getenv("MLX_MODEL", "mlx-community/gemma-4-26B-A4B-it-qat-mxfp8")
MLX_MAX_TOKENS = int(os.getenv("MLX_MAX_TOKENS", "24000"))
MLX_IDLE_UNLOAD = int(os.getenv("MLX_IDLE_UNLOAD", "900"))  # seconds; 0 = never release

# The buttons that generate content with the model: Generate missing, Reset & Generate All,
# Generate more and a lesson's Regenerate. "0": hidden, and the server refuses what they do.
# "1": shown. Opening a topic without content generates it either way.
GENERATE_BUTTONS = os.getenv("GENERATE_BUTTONS", "0") == "1"

LANG_NAMES = {
    "es": "Spanish",
    "fr": "French",
    "de": "German",
    "zh": "Chinese (Simplified)",
    "ja": "Japanese",
    "ko": "Korean",
    "pt": "Portuguese",
    "ru": "Russian",
}

# Which variety of a language the model must write, where it matters. Added to both prompts.
LANG_VARIETY = {
    "es": (
        "Use only the Spanish of Spain. Address several people informally as vosotros "
        "(ustedes is only formal) and one person as tú, never vos. Use the present perfect for "
        "what has happened today (Hoy he comido tarde). Use the words of Spain: coche, ordenador, "
        "móvil, piso, zumo, patata, coger, conducir. Never use words or forms that are "
        "only used in Latin America."
    ),
}
