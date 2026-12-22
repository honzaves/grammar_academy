#!/usr/bin/env bash
# Start Grammar Academy (UI and API, one process). Options: --no-browser; PORT=8001
set -euo pipefail
cd "$(dirname "$0")"

command=(backend/venv/bin/python backend/serve.py "$@")

# Keep the Mac awake while the app is running.
if command -v caffeinate >/dev/null; then
  exec caffeinate -i "${command[@]}"
fi
exec "${command[@]}"
