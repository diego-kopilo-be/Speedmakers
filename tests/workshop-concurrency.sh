#!/usr/bin/env bash
set -euo pipefail

psql -v ON_ERROR_STOP=1 <<'SQL'
with local_day as (select current_date + (8-extract(isodow from current_date)::integer) as d)
insert into public.maintenance_sessions(start_at,end_at)
select (d+time '18:30') at time zone 'Europe/Brussels',(d+time '19:00') at time zone 'Europe/Brussels'
from local_day;
SQL

check_output=$(mktemp -d)
trap 'rm -f "$check_output/first" "$check_output/second"; rmdir "$check_output"' EXIT

concurrent_booking() {
  psql -v ON_ERROR_STOP=1 -qAt <<'SQL'
set role service_role;
with local_day as (select current_date + (8-extract(isodow from current_date)::integer) as d)
select public.workshop_create_booking(
  jsonb_build_object('name','Concurrency test','email','parallel@example.test','phone','0470000000',
    'skis',1,'snowboards',0,'drop_at',(d+time '18:00') at time zone 'Europe/Brussels','due_date',d+1,'notes',''),
  gen_random_uuid(),null
) ? 'warning' from local_day;
SQL
}

concurrent_booking >"$check_output/first" &
first=$!
concurrent_booking >"$check_output/second" &
second=$!
wait "$first"
wait "$second"
result=$(sort "$check_output/first" "$check_output/second" | tr '\n' ' ')
if [[ "$result" != 'f t ' ]]; then
  printf 'Expected one booking with a capacity warning and one without. Received: %s\n' "$result" >&2
  exit 1
fi
