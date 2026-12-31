#!/bin/bash
set -eu
umask 077
export PATH="$HOME/.local/bin:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin"
cd "$HOME/.local/share/webmaster/garmin-runtime"
rc=0
"$HOME/.local/share/webmaster/envs/garmin/bin/python" -B garmin_local.py --apply || rc=$?
if [ "$rc" = 3 ]; then
  /usr/bin/osascript -e 'display notification "昨天的活動、睡眠或 HRV 不完整。請同步 Garmin Connect，下輪會重查。" with title "Fit Log：Garmin 來源缺資料"' || true
  exit 3
elif [ "$rc" != 0 ]; then
  /usr/bin/osascript -e 'display notification "請檢查 Docker、Garmin Connect 同步及金鑰狀態。" with title "Fit Log：Garmin 同步未完成"' || true
  exit 1
fi
