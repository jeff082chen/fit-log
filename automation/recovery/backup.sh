#!/bin/bash
set -euo pipefail
umask 077
export PATH=/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin TZ=Asia/Taipei
cd "$HOME/.local/share/webmaster"
# Hold the same advisory lock as release.py for the whole backup.
exec 9>>stage/.release.lock
/usr/bin/python3 -c 'import fcntl; fcntl.flock(9,fcntl.LOCK_EX)'
key=$PWD/ops/backup.key
pub=$(age-keygen -y "$key")
when=$(date +%Y%m%d-%H%M%S)
if [[ ${1:-} == --due ]]; then
  target=$(date +%Y%m%d)
  if [[ $(date +%H) < 03 ]]; then target=$(date -v-1d +%Y%m%d); fi
  for prev in backups/"$target"-*/runtime.tar.age; do
    if [[ -f "$prev" ]] && /usr/bin/python3 ops/vault.py verify "${prev%/*}"; then exit 0; fi
  done
fi
work=$(mktemp -d "$PWD/backups/.incomplete.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
for app in vocab fit; do
  db=webmaster-${app}db-1
  docker exec "$db" pg_dump -U postgres -Fc postgres | age -r "$pub" -o "$work/$app.dump.age"
  docker exec "$db" pg_dumpall -U postgres --roles-only | age -r "$pub" -o "$work/$app.roles.age"
  age -d -i "$key" "$work/$app.dump.age" | docker exec -i "$db" pg_restore --file=/dev/null
  age -d -i "$key" "$work/$app.roles.age" | grep 'CREATE ROLE authenticated;' >/dev/null
done
sites=(stage/.env stage/compose.yaml stage/*.Caddyfile stage/build.sh stage/web)
if [[ -d stage/rollback ]]; then sites+=(stage/rollback); fi
COPYFILE_DISABLE=1 tar -cf - "${sites[@]}" | age -r "$pub" -o "$work/sites.tar.age"
age -d -i "$key" "$work/sites.tar.age" | tar -tf - >/dev/null
"/Applications/Hermes Agent.app/Contents/Resources/agent-payload/venv/bin/python3" ops/vault.py pack "$work/runtime.tar"
age -r "$pub" -o "$work/runtime.tar.age" "$work/runtime.tar"
rm -f "$work/runtime.tar"
(cd "$work"; shasum -a 256 *.age >CHECKSUMS; shasum -a 256 -c CHECKSUMS)
/usr/bin/python3 ops/vault.py test "$work"
test ! -e "backups/$when"
mv "$work" "backups/$when"
trap - EXIT
/usr/bin/python3 - <<'PY'
import pathlib,re,shutil
p=pathlib.Path('backups')
dated=sorted(x for x in p.iterdir() if re.fullmatch(r'[0-9]{8}-[0-9]{6}',x.name) and not x.is_symlink() and (x/'CHECKSUMS').is_file())
for old in dated[:-30]:shutil.rmtree(old)
PY
printf 'Verified backup %s\n' "$when"