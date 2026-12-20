#!/bin/bash
# Only for clean Compose volumes. No deletion, no public ports, no migration of live instances.
set -euo pipefail
umask 077
[[ $# == 5 && $5 == --new-volumes ]] || { echo 'restore-db.sh SNAPSHOT KEY STAGE PROJECT --new-volumes'; exit 2; }
snap=$(cd "$1" && pwd -P); key=$(cd "$(dirname "$2")" && pwd -P)/$(basename "$2")
project=$4
[[ $project =~ ^(webmaster|drtest[0-9]+)$ && -s $key ]] || exit 2
python3 "$(dirname "$0")/vault.py" verify "$snap"
cd "$3"
unset COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES
compose(){ docker compose -f compose.yaml -p "$project" "$@"; }
compose config --format json | python3 -c '
import json,sys
c=json.load(sys.stdin);project=sys.argv[1]
for n in ["vocab","fit"]:
 s=c["services"][n+"db"];v=c["volumes"][n+"data"]
 if v.get("name")!=project+"_"+n+"data" or v.get("external") or v.get("driver_opts") or s.get("ports") or s.get("container_name") or len(s["volumes"])!=1 or s["volumes"][0]["source"]!=n+"data" or not c["networks"][n].get("internal"):sys.exit("unexpected compose resources")' "$project"
volumes=$(docker volume ls -q); containers=$(docker ps -aq --filter "label=com.docker.compose.project=$project")
[[ -z "$containers" ]] || { echo 'Refusing existing project';exit 1; }
for n in vocab fit; do
  if grep -qx "${project}_${n}data" <<<"$volumes"; then echo 'Refusing existing volume';exit 1; fi
done
compose up -d --no-deps --wait vocabdb fitdb
for n in vocab fit; do
  id=$(compose ps -q "${n}db"); test -n "$id"
  sql(){ docker exec -i "$id" psql -XAtq -v ON_ERROR_STOP=1 -U postgres -d postgres "$@"; }
  test "$(sql -c "select count(*) from pg_tables where schemaname not in ('pg_catalog','information_schema')")" = 0
  age -d -i "$key" "$snap/$n.roles.age" | grep -vFx 'CREATE ROLE postgres;' | sql >/dev/null
  age -d -i "$key" "$snap/$n.dump.age" | docker exec -i "$id" pg_restore -U postgres --single-transaction -d postgres
  test "$(sql -c 'select count(*) from auth.users')" -gt 0
  test "$(sql -c "select count(*) from pg_constraint where not convalidated and contype='f'")" = 0
  echo "${n} restored; authentication rows and constraints checked"
done
