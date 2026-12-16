create or replace function public.workshop_search_bookings(p_query text, p_status text, p_page integer)
returns jsonb language sql stable set search_path = '' as $$
  with matches as (
    select b.id, b.reference_number::text, b.name, b.email, b.phone, b.address,
      b.skis, b.snowboards, b.drop_at, b.due_date, b.pickup_at, b.notes, b.status,
      coalesce((select jsonb_agg(jsonb_build_object('label', i.label, 'type', i.type) order by i.label)
        from public.booking_items i where i.booking_id = b.id and i.status = 'collected'), '[]'::jsonb) as collected_items
    from public.bookings b
    where (p_status = '' or (p_status = 'active' and b.status not in ('collected', 'cancelled'))
      or (p_status = 'history' and b.status in ('collected', 'cancelled'))
      or (p_status = 'pickup-scheduled' and b.status = 'ready' and b.pickup_at is not null)
      or b.status = p_status)
    and (p_query = '' or strpos(lower(b.name), lower(p_query)) > 0
      or strpos(lower(b.email), lower(p_query)) > 0
      or strpos(b.phone, p_query) > 0
      or b.reference_number::text = regexp_replace(upper(p_query), '^SM-', '')
      or exists (select 1 from public.booking_items i where i.booking_id = b.id and i.label = upper(p_query)))
    order by case when p_status = 'pickup-scheduled' then b.pickup_at end,
      case when p_status = 'planned' then b.drop_at end, b.drop_at desc, b.id
    offset (greatest(1, p_page)::bigint - 1) * 25 limit 26
  )
  select coalesce(jsonb_agg(to_jsonb(matches)), '[]'::jsonb) from matches;
$$;


create or replace function public.workshop_overview()
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  today date := (statement_timestamp() at time zone 'Europe/Brussels')::date;
  monday date := date_trunc('week', today::timestamp)::date;
begin
  return jsonb_build_object(
    'drop', (select coalesce(jsonb_agg(jsonb_build_object('reference',reference_number::text,'name',name,'time',drop_at) order by drop_at), '[]'::jsonb)
             from public.bookings where status = 'planned' and (drop_at at time zone 'Europe/Brussels')::date = today),
    'pickup', (select coalesce(jsonb_agg(jsonb_build_object('reference',reference_number::text,'name',name,'time',pickup_at) order by pickup_at), '[]'::jsonb)
               from public.bookings where status = 'ready' and (pickup_at at time zone 'Europe/Brussels')::date = today),
    'planned', (select count(*) from public.bookings where status = 'planned'),
    'scheduled_pickups', (select count(*) from public.bookings where status = 'ready' and pickup_at is not null),
    'ready_pickups', (select count(*) from public.bookings where status = 'ready'),
    'next_work', (select coalesce(jsonb_agg(to_jsonb(work) order by priority desc, due_date, id), '[]'::jsonb)
      from (
        select b.id, b.reference_number::text, b.name, b.due_date, b.status, b.priority
        from public.bookings b
        where b.status in ('received','working') and exists (
          select 1 from public.booking_items i where i.booking_id = b.id and i.status in ('received','working')
        )
        order by b.priority desc,b.due_date,b.id limit 5
      ) work),
    'received', (select count(*) from public.booking_items where status = 'received'),
    'working', (select count(*) from public.booking_items where status = 'working'),
    'ready', (select count(*) from public.booking_items where status = 'ready'),
    'week', public.workshop_week(monday)
  );
end
$$;

create or replace function public.workshop_queue(p_query text, p_stage text)
returns jsonb language sql stable set search_path = '' as $$
  with open_bookings as (
    select b.id, b.reference_number::text, b.name, b.due_date, b.status, b.skis, b.snowboards, b.priority, b.notes,
      case when b.status = 'ready' then b.phone end as phone, b.pickup_at,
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
    select n::text from generate_series(1, 200 + (select count(*)::integer from public.booking_items where status <> 'collected')) n
    where not exists (select 1 from public.booking_items i where i.status <> 'collected' and i.label = n::text)
    order by n limit 200
  )
  select jsonb_build_object(
    'bookings', (select coalesce(jsonb_agg(to_jsonb(open_bookings)), '[]'::jsonb) from open_bookings),
    'labels', (select coalesce(jsonb_agg(n order by n::integer), '[]'::jsonb) from labels),
    'unfinished', (select count(*) from public.booking_items where status in ('received','working'))
  );
$$;

