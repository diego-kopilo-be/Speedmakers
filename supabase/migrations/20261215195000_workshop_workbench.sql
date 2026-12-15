alter table public.booking_items add column notes text check (length(notes) <= 1000);
alter table public.booking_items add constraint workshop_brand_length check (length(brand) <= 120);
alter table public.booking_items add constraint workshop_color_length check (length(color) <= 80);

create function public.workshop_receive(p_booking uuid, p_items jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  current_status text;
  received_skis integer;
  received_snowboards integer;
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
  insert into public.booking_items(booking_id,label,type,brand,color,notes)
  select p_booking, i.label, i.type, i.brand, i.color, i.notes
  from jsonb_to_recordset(p_items) as i(label text,type text,brand text,color text,notes text);
  update public.bookings set status = 'received', skis = received_skis, snowboards = received_snowboards where id = p_booking;
exception when unique_violation then
  raise sqlstate 'PT409' using message = 'duplicate_label';
end
$$;

create function public.workshop_item_status(p_item uuid, p_next text)
returns text language plpgsql set search_path = '' as $$
declare
  previous public.booking_items%rowtype;
  aggregate_status text;
  parent_status text;
begin
  perform pg_advisory_xact_lock(153319, 1);
  select * into previous from public.booking_items where id = p_item for update;
  if not found then raise sqlstate 'PT404' using message = 'invalid_items'; end if;
  select status into parent_status from public.bookings where id = previous.booking_id for update;
  if previous.status = p_next then return parent_status; end if;
  if not (
    (previous.status = 'received' and p_next in ('working','ready'))
    or (previous.status = 'working' and p_next in ('received','ready'))
    or (previous.status = 'ready' and p_next in ('working','collected'))
  ) then raise sqlstate 'PT409' using message = 'invalid_status'; end if;

  update public.booking_items set status = p_next where id = p_item;
  select case
    when bool_and(status = 'collected') then 'collected'
    when bool_and(status in ('ready','collected')) then 'ready'
    when bool_or(status <> 'received') then 'working'
    else 'received' end into aggregate_status
  from public.booking_items where booking_id = previous.booking_id;
  update public.bookings set status = aggregate_status where id = previous.booking_id;
  return aggregate_status;
end
$$;

create function public.workshop_queue(p_query text)
returns jsonb language sql stable set search_path = '' as $$
  with open_bookings as (
    select b.id, b.reference_number::text, b.name, b.due_date, b.status, b.skis, b.snowboards, b.priority, b.notes,
      coalesce((select jsonb_agg(to_jsonb(i) order by i.label) from public.booking_items i where i.booking_id = b.id), '[]'::jsonb) as items
    from public.bookings b
    where b.status in ('planned','received','working','ready')
      and (p_query = '' or strpos(lower(b.name), lower(p_query)) > 0
        or strpos(lower(b.email), lower(p_query)) > 0 or strpos(b.phone,p_query) > 0
        or b.reference_number::text = regexp_replace(upper(p_query), '^SM-', '')
        or exists (select 1 from public.booking_items i where i.booking_id = b.id and i.label = upper(p_query)))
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

create function public.workshop_overview()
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
    'received', (select count(*) from public.booking_items where status = 'received'),
    'working', (select count(*) from public.booking_items where status = 'working'),
    'ready', (select count(*) from public.booking_items where status = 'ready'),
    'week', public.workshop_week(monday)
  );
end
$$;

revoke execute on function public.workshop_receive(uuid,jsonb), public.workshop_item_status(uuid,text),
  public.workshop_queue(text), public.workshop_overview() from public, anon, authenticated;
grant execute on function public.workshop_receive(uuid,jsonb), public.workshop_item_status(uuid,text),
  public.workshop_queue(text), public.workshop_overview() to service_role;
