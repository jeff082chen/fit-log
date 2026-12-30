#!/bin/sh
# Operator-only entry point. Keep the Python environment separate from system Python.
set -eu
umask 077
ulimit -c 0
PY='/Applications/Hermes Agent.app/Contents/Resources/agent-payload/venv/bin/python3'
if ! "$PY" -I -B -c 'import jwt, httpx, dotenv' 2>/dev/null; then
    echo '請檢查本機管理工具的 Python、PyJWT、httpx 與 python-dotenv。' >&2
    exit 1
fi
exec "$PY" -I -B "$HOME/.local/share/webmaster/ops/family_account.py" "$@"
