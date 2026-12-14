#!/bin/sh
# Start OpenShark's voice program (your own voice for the coach crab). Leave this window open while you use it.
# Set-up, once: see voice/README.md
VENV="${OPENSHARK_VOICE_VENV:-$HOME/.local/share/openshark-voice/venv}"
exec "$VENV/bin/python" "$(dirname "$0")/server.py" "$@"
