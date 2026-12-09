#!/usr/bin/env bash
# 在本機 Postgres 上測試 v1 → v2 遷移：建立 v1 資料庫、載入資料副本、在單一交易內遷移。
# 用法：supabase/test/run_migration.sh <fixture> [db 名稱]
# 環境變數 PSQL 可覆寫連線方式（預設 psql -h /tmp/pg -p 5433 -U postgres）
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$here/../.."
fixture="$1"; db="${2:-migtest}"
PSQL="${PSQL:-psql -h /tmp/pg -p 5433 -U postgres}"
uid=10f08581-b430-4082-bfc1-e84f37d1b82d

$PSQL -q -c "drop database if exists $db" -c "create database $db"
$PSQL -q -d "$db" -v ON_ERROR_STOP=1 -f "$here/stub.sql" -f "$here/schema_v1.sql" 2>&1 | grep -v NOTICE || true
python3 "$here/fixture_to_sql.py" "$fixture" "$uid" | $PSQL -q -d "$db" -v ON_ERROR_STOP=1

part() { awk -v p="@@PART$1" '$0 ~ /^-- @@PART/ {on = ($0 ~ p)} on' "$root/supabase/migrate_v1_to_v2.sql"; }
{
  echo 'begin;'
  part 1
  cat "$root/supabase/schema.sql"
  part 2
  part 3
  echo 'commit;'
} > "/tmp/migration_$db.sql"
$PSQL -q -d "$db" -v ON_ERROR_STOP=1 -f "/tmp/migration_$db.sql" 2>&1 | grep -v NOTICE || true
$PSQL -d "$db" -c "select (select count(*) from sessions) sessions, (select count(*) from entries) entries, (select count(*) from sets) sets, (select count(*) from exercises) exercises, (select count(*) from categories) categories, (select count(*) from cycles) cycles, (select count(*) from body_metrics) body"
