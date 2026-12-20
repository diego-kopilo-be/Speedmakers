-- Initialize from all historical stickers while blocking concurrent intake.
select pg_advisory_xact_lock(153319, 1);

create table public.workshop_sticker_counter (
  singleton boolean primary key default true check (singleton),
  last_used numeric not null check (last_used >= 0)
);

insert into public.workshop_sticker_counter(last_used)
select coalesce(max(label::numeric), 0)
from public.booking_items
where label ~ '^[0-9]+$';

alter table public.workshop_sticker_counter enable row level security;
revoke all on public.workshop_sticker_counter from public, anon, authenticated;
grant select, update on public.workshop_sticker_counter to service_role;

CREATE OR REPLACE FUNCTION public.workshop_receive(p_booking uuid, p_items jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  current_status text;
  received_skis integer;
  received_snowboards integer;
  previous_number numeric;
  first_number numeric;
  last_number numeric;
  numeric_count integer;
  distinct_numeric_count integer;
begin
  perform pg_advisory_xact_lock(153319, 1);
  select status into current_status from public.bookings where id = p_booking for update;
  if current_status is distinct from 'planned' then
    raise sqlstate 'PT409' using message = 'booking_received';
  end if;
  select count(*) filter (where type = 'ski'), count(*) filter (where type = 'snowboard')
  into received_skis, received_snowboards from jsonb_to_recordset(p_items) as i(type text);
  if received_skis + received_snowboards <> jsonb_array_length(p_items) or received_skis + received_snowboards = 0
    or received_skis > 100 or received_snowboards > 100 then
    raise sqlstate 'PT422' using message = 'invalid_items';
  end if;
  select last_used into strict previous_number from public.workshop_sticker_counter;
  select min(i.label::numeric), max(i.label::numeric), count(*), count(distinct i.label::numeric)
  into first_number, last_number, numeric_count, distinct_numeric_count
  from jsonb_to_recordset(p_items) as i(label text)
  where i.label ~ '^[0-9]+
  select p_booking, i.label, i.type, i.brand, i.color, i.notes
  from jsonb_to_recordset(p_items) as i(label text,type text,brand text,color text,notes text);
  if last_number is not null then
    update public.workshop_sticker_counter set last_used = last_number;
  end if;
  update public.bookings set status = 'received', skis = received_skis, snowboards = received_snowboards where id = p_booking;
exception when unique_violation then
  raise sqlstate 'PT409' using message = 'duplicate_label';
end
$function$
;
  if numeric_count <> distinct_numeric_count or first_number <= previous_number then
    raise sqlstate 'PT409' using message = 'sticker_number_used';
  end if;
  insert into public.booking_items(booking_id,label,type,brand,color,notes)
  select p_booking, i.label, i.type, i.brand, i.color, i.notes
  from jsonb_to_recordset(p_items) as i(label text,type text,brand text,color text,notes text);
  update public.bookings set status = 'received', skis = received_skis, snowboards = received_snowboards where id = p_booking;
exception when unique_violation then
  raise sqlstate 'PT409' using message = 'duplicate_label';
end
$function$;

CREATE OR REPLACE FUNCTION public.workshop_queue(p_query text, p_stage text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with open_bookings as (
    select b.id, b.reference_number::text, b.name, b.due_date, b.status, b.skis, b.snowboards, b.priority, b.notes,
      b.email, b.phone, b.pickup_at, b.internal_notes,
      coalesce((select jsonb_agg(to_jsonb(i) order by i.label) from public.booking_items i where i.booking_id = b.id
        and (i.status <> 'collected') and (p_stage in ('all','ready') or i.status = p_stage)), '[]'::jsonb) as items
    from public.bookings b
    where b.status in ('planned','received','working','ready')
      and (p_stage = 'all'
        or (p_stage = 'ready' and b.status = 'ready')
        or (p_stage in ('received','working') and exists (
          select 1 from public.booking_items i where i.booking_id = b.id and i.status = p_stage
        )))
      and (p_query = '' or strpos(lower(b.name), lower(p_query)) > 0
        or strpos(lower(b.email), lower(p_query)) > 0 or strpos(b.phone,p_query) > 0
        or b.reference_number::text = regexp_replace(upper(p_query), '^SM-', '')
        or exists (select 1 from public.booking_items i where i.booking_id = b.id and i.label = upper(p_query)
          and (i.status <> 'collected') and (p_stage in ('all','ready') or i.status = p_stage)))
    order by b.priority desc, b.due_date, b.id
    limit 100
  ),
  labels as (
    select n::text
    from public.workshop_sticker_counter c
    cross join lateral generate_series(c.last_used + 1, c.last_used + 200) n
  )
  select jsonb_build_object(
    'bookings', (select coalesce(jsonb_agg(to_jsonb(open_bookings)), '[]'::jsonb) from open_bookings),
    'labels', (select coalesce(jsonb_agg(n order by n::numeric), '[]'::jsonb) from labels),
    'unfinished', (select count(*) from public.booking_items where status in ('received','working'))
  );
$function$;
