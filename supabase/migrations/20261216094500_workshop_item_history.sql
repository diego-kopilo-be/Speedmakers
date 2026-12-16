create or replace function public.workshop_search_bookings(p_query text, p_status text, p_page integer)
returns jsonb language sql stable set search_path = '' as $$
  with matches as (
    select b.id, b.reference_number::text, b.name, b.email, b.phone, b.address,
      b.skis, b.snowboards, b.drop_at, b.due_date, b.pickup_at, b.notes, b.status,
      coalesce((select jsonb_agg(jsonb_build_object('label', i.label, 'type', i.type) order by i.label)
        from public.booking_items i where i.booking_id = b.id and i.status = 'collected'), '[]'::jsonb) as collected_items
    from public.bookings b
    where (p_status = '' or (p_status = 'active' and b.status not in ('collected', 'cancelled'))
      or (p_status = 'history' and b.status in ('collected', 'cancelled')) or b.status = p_status)
    and (p_query = '' or strpos(lower(b.name), lower(p_query)) > 0
      or strpos(lower(b.email), lower(p_query)) > 0
      or strpos(b.phone, p_query) > 0
      or b.reference_number::text = regexp_replace(upper(p_query), '^SM-', '')
      or exists (select 1 from public.booking_items i where i.booking_id = b.id and i.label = upper(p_query)))
    order by b.drop_at desc, b.id
    offset (greatest(1, p_page)::bigint - 1) * 25 limit 26
  )
  select coalesce(jsonb_agg(to_jsonb(matches)), '[]'::jsonb) from matches;
$$;
