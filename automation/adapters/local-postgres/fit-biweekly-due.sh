#!/bin/bash
set -euo pipefail
# Hourly read-only gate; never include answers in scheduler output.
/usr/local/bin/docker exec -i webmaster-fitdb-1 psql -XAtq -U fit_report -d postgres -v ON_ERROR_STOP=1 <<'SQL'
with q as (select biweekly.task() t)
select json_build_object('wakeAgent',coalesce(t->>'stage' in ('ask','answered','expired'),false),
  'periodStart',t->>'period','stage',t->>'stage') from q;
SQL
