#!/bin/bash
set -euo pipefail
# Check weekly; only a newly closed or missed fortnight calls the model.
/usr/local/bin/docker exec -i webmaster-fitdb-1 psql -XAtq -U fit_report -d postgres -v ON_ERROR_STOP=1 <<'SQL'
with slot as (
 select date_bin('14 days', now() at time zone 'Asia/Taipei',timestamp '2026-12-21')::date - 14 as start,
        (select user_id from public.settings) as owner
)
select json_build_object('wakeAgent',biweekly.readback(owner,start) is null,'periodStart',start,'periodEnd',start+13)
from slot;
SQL
