#!/bin/bash
# Install once on a trusted Mac. Never replace an existing interpreter in place.
set -euo pipefail
umask 077
W="$HOME/.local/share/webmaster"
PY=${PYTHON312:-"$HOME/.pyenv/versions/3.12.9/bin/python3.12"}
UV=${UV_BIN:-"$HOME/.local/bin/uv"}
if [[ ! -x $UV && -z ${UV_BIN:-} ]]; then UV=/opt/homebrew/bin/uv; fi
"$PY" -I -c 'import sys,ssl,sqlite3; assert sys.version_info[:3]==(3,12,9)'
mkdir -p "$W/envs"
for job in garmin fsrs ai-usage; do
  dst="$W/envs/$job"
  if [[ ! -e $dst && ! -L $dst ]]; then
    "$PY" -I -m venv --without-pip "$dst"
    case $job in
      garmin) deps=('psycopg==3.3.10' 'psycopg-binary==3.3.10' 'typing-extensions==4.16.0');;
      fsrs) deps=('fsrs-rs-python==0.9.3');;
      ai-usage) deps=();;
    esac
    if [[ $job != ai-usage ]]; then
      "$UV" pip install --python "$dst/bin/python" --link-mode copy --no-deps --only-binary :all: "${deps[@]}"
    fi
  fi
  "$dst/bin/python" -I -B - "$job" "$dst" <<'PY'
import sys, sqlite3, pathlib, zoneinfo, importlib.metadata as md
assert sys.version_info[:3] == (3,12,9) and pathlib.Path(sys.prefix)==pathlib.Path(sys.argv[2])
zoneinfo.ZoneInfo('Asia/Taipei')
if sys.argv[1]=='garmin':
    import psycopg
    assert psycopg.pq.__impl__=='binary' and md.version('psycopg')==md.version('psycopg-binary')=='3.3.10' and md.version('typing-extensions')=='4.16.0'
elif sys.argv[1]=='fsrs':
    import fsrs_rs_python
    assert md.version('fsrs-rs-python')=='0.9.3'
print(sys.argv[1],sys.version.split()[0], 'OK')
PY
done
