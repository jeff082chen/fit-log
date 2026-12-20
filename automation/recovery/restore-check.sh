#!/bin/bash
set -euo pipefail
umask 077
export PATH=/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin
cd "$HOME/.local/share/webmaster"
key="$PWD/ops/backup.key"
folder=${1:?backup timestamp needed}
if [[ "$folder" =~ ^[0-9]{8}-[0-9]{6}$ && -f "backups/$folder/runtime.tar.age" ]]; then
  /usr/bin/python3 ops/vault.py test "backups/$folder"
fi
[[ $folder =~ ^[0-9]{8}-[0-9]{6}$ ]]
cd "backups/$folder"
shasum -a 256 -c CHECKSUMS
id=''
cleanup(){ if [[ -n "$id" ]]; then docker rm -f "$id" >/dev/null; fi; }
trap cleanup EXIT
for app in vocab fit; do
  id=$(docker run --network none -d --rm --tmpfs /var/lib/postgresql/data:rw,size=512m -e POSTGRES_USER=postgres -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17.12-alpine -c listen_addresses='')
  for t in {1..40}; do docker exec "$id" test -e /var/lib/postgresql/data/postmaster.pid && docker exec "$id" sh -c 'test "$(head -1 /var/lib/postgresql/data/postmaster.pid)" = 1' && docker exec "$id" pg_isready -q -U postgres -d postgres && break; sleep 1; done
  age -d -i "$key" "$app.roles.age" | grep -vFx "CREATE ROLE postgres;" | docker exec -i "$id" psql -Xq -v ON_ERROR_STOP=1 -U postgres -d postgres >/dev/null
  age -d -i "$key" "$app.dump.age" | docker exec -i "$id" pg_restore -U postgres --single-transaction -d postgres
  docker exec "$id" psql -XAtU postgres -d postgres -c "select count(*) from pg_class where relkind='r' and relnamespace='public'::regnamespace;select count(*) from auth.users;select count(*) from pg_constraint where not convalidated and contype='f'"
  printf 'restored: %s\n' "$app"
  cleanup; id=''
done