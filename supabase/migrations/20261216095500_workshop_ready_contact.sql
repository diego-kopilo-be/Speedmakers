create or replace function public.workshop_queue(p_query text, p_stage text)
returns jsonb language sql stable set search_path = '' as $$
  with open_bookings as (
    select b.id, b.reference_number::text, b.name, b.due_date, b.status, b.skis, b.snowboards, b.priority, b.notes,
      case when b.status = 'ready' then b.phone end as phone,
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
