alter table public.bookings add column request_fingerprint bytea;

create table public.workshop_request_limits (
  scope text not null,
  bucket timestamptz not null,
  attempts integer not null check (attempts > 0),
  primary key (scope, bucket)
);
alter table public.workshop_request_limits enable row level security;
revoke all on public.workshop_request_limits from public, anon, authenticated;
grant select, insert, update, delete on public.workshop_request_limits to service_role;

create function public.workshop_rate_limit(p_scope text, p_limit integer)
returns boolean language plpgsql set search_path = '' as $$
declare
  current_bucket timestamptz := date_trunc('hour', statement_timestamp());
  used integer;
begin
  delete from public.workshop_request_limits where bucket < current_bucket - interval '1 hour';
  insert into public.workshop_request_limits(scope, bucket, attempts)
  values (p_scope, current_bucket, 1)
  on conflict (scope, bucket) do update
    set attempts = workshop_request_limits.attempts + 1
    where workshop_request_limits.attempts < p_limit
  returning attempts into used;
  return used is not null;
end
$$;

create function public.workshop_check_slot(p_slot timestamptz)
returns void language plpgsql set search_path = '' as $$
declare
  local_slot timestamp := p_slot at time zone 'Europe/Brussels';
  day integer := extract(isodow from local_slot);
  time_of_day time := local_slot::time;
begin
  if p_slot is null or p_slot <= statement_timestamp()
    or extract(second from local_slot) <> 0 or mod(extract(minute from local_slot)::integer, 30) <> 0
    or not (
      (day between 1 and 5 and time_of_day >= time '18:00' and time_of_day < time '20:30')
      or (day in (6, 7) and time_of_day >= time '18:30' and time_of_day < time '20:00')
      or (day = 7 and time_of_day >= time '09:30' and time_of_day < time '11:30')
    )
    or exists (select 1 from public.blocked_slots where start_at = p_slot)
  then
    raise sqlstate 'PT422' using message = 'slot_unavailable';
  end if;
end
$$;

create function public.workshop_create_booking(p_booking jsonb, p_request_id uuid, p_scope text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  fingerprint bytea := sha256(convert_to(p_booking::text, 'UTF8'));
  previous public.bookings%rowtype;
  reference bigint;
begin
  -- Booking, scheduling, and block changes use this same transaction lock.
  perform pg_advisory_xact_lock(153319, 1);
  select * into previous from public.bookings where request_id = p_request_id;
  if found then
    if previous.request_fingerprint = fingerprint then
      return jsonb_build_object('reference', previous.reference_number::text, 'duplicate', true);
    end if;
    raise sqlstate 'PT409' using message = 'request_conflict';
  end if;

  if p_scope is not null and not public.workshop_rate_limit(p_scope, 12) then
    return jsonb_build_object('limited', true);
  end if;
  perform public.workshop_check_slot((p_booking->>'drop_at')::timestamptz);
  insert into public.bookings(name, email, phone, address, skis, snowboards, drop_at, due_date, notes, request_id, request_fingerprint)
  values (
    p_booking->>'name', p_booking->>'email', p_booking->>'phone', p_booking->>'address',
    (p_booking->>'skis')::integer, (p_booking->>'snowboards')::integer,
    (p_booking->>'drop_at')::timestamptz, (p_booking->>'due_date')::date,
    p_booking->>'notes', p_request_id, fingerprint
  )
  returning reference_number into reference;
  return jsonb_build_object('reference', reference::text);
end
$$;

create function public.workshop_search_bookings(p_query text, p_status text, p_page integer)
returns jsonb language sql stable set search_path = '' as $$
  with matches as (
    select b.id, b.reference_number::text, b.name, b.email, b.phone, b.address,
      b.skis, b.snowboards, b.drop_at, b.due_date, b.pickup_at, b.notes, b.status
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

create function public.workshop_update_booking(p_id uuid, p_booking jsonb, p_cancel boolean)
returns void language plpgsql set search_path = '' as $$
declare
  previous public.bookings%rowtype;
begin
  perform pg_advisory_xact_lock(153319, 1);
  select * into previous from public.bookings where id = p_id for update;
  if not found or previous.status in ('collected', 'cancelled') then
    raise sqlstate 'PT409' using message = 'booking_closed';
  end if;

  if p_cancel then
    if previous.status <> 'planned' then
      raise sqlstate 'PT409' using message = 'booking_received';
    end if;
    update public.bookings set status = 'cancelled' where id = p_id;
    return;
  end if;

  if previous.status <> 'planned' and (
    previous.skis <> (p_booking->>'skis')::integer or previous.snowboards <> (p_booking->>'snowboards')::integer
  ) then
    raise sqlstate 'PT409' using message = 'booking_received';
  end if;
  if previous.drop_at <> (p_booking->>'drop_at')::timestamptz then
    perform public.workshop_check_slot((p_booking->>'drop_at')::timestamptz);
  end if;
  update public.bookings set name = p_booking->>'name', email = p_booking->>'email',
    phone = p_booking->>'phone', address = p_booking->>'address',
    skis = (p_booking->>'skis')::integer, snowboards = (p_booking->>'snowboards')::integer,
    drop_at = (p_booking->>'drop_at')::timestamptz, due_date = (p_booking->>'due_date')::date,
    notes = p_booking->>'notes'
  where id = p_id;
end
$$;

revoke execute on function public.workshop_rate_limit(text, integer), public.workshop_check_slot(timestamptz),
  public.workshop_create_booking(jsonb, uuid, text), public.workshop_search_bookings(text, text, integer),
  public.workshop_update_booking(uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.workshop_rate_limit(text, integer), public.workshop_check_slot(timestamptz),
  public.workshop_create_booking(jsonb, uuid, text), public.workshop_search_bookings(text, text, integer),
  public.workshop_update_booking(uuid, jsonb, boolean) to service_role;
