#!/bin/bash
set -eu
umask 077
export PATH="$HOME/.local/bin:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin"
cd "$HOME/.local/share/webmaster/garmin-runtime"
if ! "$HOME/.local/share/webmaster/envs/garmin/bin/python" -B garmin_local.py --apply; then
  /usr/bin/osascript -e 'display notification "請檢查 Docker、Garmin Connect 同步及金鑰狀態。" with title "Fit Log：Garmin 同步未完成"' || true
  exit 1
fi
