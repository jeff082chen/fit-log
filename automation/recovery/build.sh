#!/bin/bash
set -euo pipefail
w="$HOME/.local/share/webmaster"
export PATH="$HOME/.pyenv/versions/3.12.9/bin:/opt/homebrew/opt/node/bin:$PATH"
exec "$HOME/.pyenv/versions/3.12.9/bin/python3.12" -I -B "$w/ops/release.py" "$@"
