create table public.workshop_absences (
  day date primary key
);
alter table public.workshop_absences enable row level security;
revoke all on public.workshop_absences from public, anon, authenticated;
grant select, insert, delete on public.workshop_absences to service_role;

create function public.workshop_set_calendar(p_date date, p_slot timestamptz, p_enabled boolean)
returns jsonb language plpgsql set search_path = '' as $$
declare
  finish timestamptz := p_slot + interval '30 minutes';
  existing public.maintenance_sessions%rowtype;
begin
  if p_date is null or not isfinite(p_date) or p_enabled is null then
    raise sqlstate 'PT422' using message = 'invalid_session';
  end if;
  perform pg_advisory_xact_lock(153319, 1);
  if p_slot is null then
    if p_enabled then
      insert into public.workshop_absences(day) values (p_date) on conflict do nothing;
    else
      delete from public.workshop_absences where day = p_date;
    end if;
    return jsonb_build_object('saved', true);
  end if;

  if not isfinite(p_slot) or (p_slot at time zone 'Europe/Brussels')::date <> p_date
    or mod(extract(epoch from p_slot)::numeric, 1800) <> 0 then
    raise sqlstate 'PT422' using message = 'invalid_session';
  end if;
  if exists (select 1 from public.workshop_absences where day = p_date) then
    raise sqlstate 'PT409' using message = 'day_absent';
  end if;
  if p_enabled and exists (
    select 1 from public.maintenance_sessions where start_at <= p_slot and end_at >= finish
  ) then return jsonb_build_object('saved', true); end if;

  -- Preserve the surrounding parts of sessions created with the earlier form or week template.
  for existing in select * from public.maintenance_sessions where start_at < finish and end_at > p_slot
  loop
    delete from public.maintenance_sessions where id = existing.id;
    if existing.start_at < p_slot then
      insert into public.maintenance_sessions(start_at,end_at) values (existing.start_at,p_slot);
    end if;
    if existing.end_at > finish then
      insert into public.maintenance_sessions(start_at,end_at) values (finish,existing.end_at);
    end if;
  end loop;
  if p_enabled then
    insert into public.maintenance_sessions(start_at,end_at) values (p_slot,finish);
  end if;
  return jsonb_build_object('saved', true);
end
$$;

create function public.workshop_handover_blocks(p_date date, p_slots timestamptz[])
returns timestamptz[] language sql stable set search_path = '' as $$
  select case when exists(select 1 from public.workshop_absences where day = p_date) then p_slots
    else array(select start_at from public.blocked_slots where start_at = any(p_slots)) end;
$$;

revoke execute on function public.workshop_set_calendar(date,timestamptz,boolean),
  public.workshop_handover_blocks(date,timestamptz[]) from public, anon, authenticated;
grant execute on function public.workshop_set_calendar(date,timestamptz,boolean),
  public.workshop_handover_blocks(date,timestamptz[]) to service_role;

create or replace function public.workshop_forecast(p_finish timestamptz)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  jobs jsonb;
  slot timestamptz;
  job record;
  slot_count integer := 0;
  used_count integer := 0;
begin
  select coalesce(jsonb_object_agg(b.id, jsonb_build_object(
    'reference', b.reference_number::text, 'remaining',
      case when b.status = 'planned' then b.skis + b.snowboards else i.unfinished end,
    'priority', b.priority, 'due', b.due_date,
    'release', case when b.status = 'planned' then b.drop_at + interval '30 minutes' else statement_timestamp() end,
    'completed', null
  )), '{}'::jsonb) into jobs
  from public.bookings b
  left join lateral (
    select count(*) filter (where status in ('received', 'working')) as unfinished
    from public.booking_items i where i.booking_id = b.id
  ) i on true
  where (b.status = 'planned' and b.drop_at < p_finish)
    or (b.status in ('received','working') and statement_timestamp() < p_finish);

  for slot in
    select t from public.maintenance_sessions s
    cross join lateral generate_series(s.start_at, s.end_at - interval '30 minutes', interval '30 minutes') t
    where t >= statement_timestamp() and t + interval '30 minutes' <= p_finish
      and not exists (select 1 from public.workshop_absences a
        where a.day = (t at time zone 'Europe/Brussels')::date)
    order by t
  loop
    slot_count := slot_count + 1;
    select entry.key, work.remaining into job
    from jsonb_each(jobs) entry
    cross join lateral jsonb_to_record(entry.value) work(remaining integer, priority integer, due date, release timestamptz, reference bigint)
    where work.remaining > 0 and work.release <= slot
    order by work.priority desc, work.due, work.release, work.reference
    limit 1;
    if found then
      used_count := used_count + 1;
      jobs := jsonb_set(jobs, array[job.key, 'remaining'], to_jsonb(job.remaining - 1));
      if job.remaining = 1 then
        jobs := jsonb_set(jobs, array[job.key, 'completed'], to_jsonb(slot + interval '30 minutes'));
      end if;
    end if;
  end loop;
  return jsonb_build_object('jobs', jobs, 'slots', slot_count, 'used', used_count);
end
$$;

create or replace function public.workshop_check_slot(p_slot timestamptz)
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
    or exists (select 1 from public.workshop_absences a where a.day = local_slot::date)
    or exists (select 1 from public.blocked_slots where start_at = p_slot)
  then
    raise sqlstate 'PT422' using message = 'slot_unavailable';
  end if;
end
$$;

create or replace function public.workshop_create_booking(p_booking jsonb, p_request_id uuid, p_scope text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  result jsonb;
  booking_uuid uuid;
  plan jsonb;
  due date := (p_booking->>'due_date')::date;
  completed timestamptz;
  alternative date;
begin
  result := public.workshop_create_booking_base(p_booking, p_request_id, p_scope);
  if result ? 'limited' then return result; end if;
  select id into booking_uuid from public.bookings where request_id = p_request_id;
  plan := public.workshop_forecast(greatest(due + 29, current_date + 29)::timestamp at time zone 'Europe/Brussels');
  if plan->'jobs' ? booking_uuid::text then
    completed := (plan->'jobs'->booking_uuid::text->>'completed')::timestamptz;
    if completed is null then
      return result || jsonb_build_object('warning', 'We kunnen je gewenste datum nog niet bevestigen. We nemen contact op over de planning.');
    elsif (completed at time zone 'Europe/Brussels')::date >= due then
      select t::date into alternative
      from generate_series(due::timestamp, (due + 42)::timestamp, interval '30 minutes') t
      where (t at time zone 'Europe/Brussels') >= completed
      and (
        (extract(isodow from t) between 1 and 5 and t::time >= time '18:00' and t::time < time '20:30')
        or (extract(isodow from t) in (6,7) and t::time >= time '18:30' and t::time < time '20:00')
        or (extract(isodow from t) = 7 and t::time >= time '09:30' and t::time < time '11:30')
      )
      and not exists (select 1 from public.workshop_absences where day = t::date)
      and not exists (select 1 from public.blocked_slots where start_at = t at time zone 'Europe/Brussels')
      order by t limit 1;
      if alternative is not null then
        return result || jsonb_build_object('alternativeDate', alternative, 'warning',
          'Je gewenste datum is krap. Het eerst haalbare afhaalmoment is naar verwachting vanaf ' || to_char(alternative, 'DD/MM/YYYY') || '.');
      end if;
      return result || jsonb_build_object('warning', 'We kunnen je gewenste datum nog niet bevestigen. We nemen contact op over de planning.');
    end if;
  end if;
  return result;
end
$$;

create or replace function public.workshop_week(p_start date)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  first_at timestamptz := p_start::timestamp at time zone 'Europe/Brussels';
  last_at timestamptz := (p_start + 7)::timestamp at time zone 'Europe/Brussels';
  future jsonb := public.workshop_forecast(last_at);
  previous jsonb := public.workshop_forecast(first_at);
  total integer;
begin
  select count(*) into total
  from public.maintenance_sessions s
  cross join lateral generate_series(greatest(s.start_at,first_at), least(s.end_at,last_at) - interval '30 minutes', interval '30 minutes') t
  where s.start_at < last_at and s.end_at > first_at
    and not exists (select 1 from public.workshop_absences where day = (t at time zone 'Europe/Brussels')::date);
  return jsonb_build_object(
    'sessions', (select coalesce(jsonb_agg(to_jsonb(s) order by start_at), '[]'::jsonb)
                 from public.maintenance_sessions s where start_at < last_at and end_at > first_at),
    'blocked', (select coalesce(jsonb_agg(start_at order by start_at), '[]'::jsonb)
                from public.blocked_slots where start_at >= first_at and start_at < last_at),
    'absences', (select coalesce(jsonb_agg(day order by day), '[]'::jsonb) from public.workshop_absences
                 where day >= p_start and day < p_start+7),
    'absence_conflicts', (select coalesce(jsonb_agg(jsonb_build_object('date', a.day, 'reference', b.reference_number::text,
                          'kind', case when b.status = 'planned' then 'drop' else 'pickup' end)
                          order by a.day, b.reference_number), '[]'::jsonb)
                 from public.workshop_absences a join public.bookings b on
                   (b.status = 'planned' and (b.drop_at at time zone 'Europe/Brussels')::date = a.day)
                   or (b.status = 'ready' and (b.pickup_at at time zone 'Europe/Brussels')::date = a.day)
                 where a.day >= p_start and a.day < p_start+7),
    'total', total,
    'available', (future->>'slots')::integer - (previous->>'slots')::integer,
    'used', (future->>'used')::integer - (previous->>'used')::integer,
    'late', (select coalesce(jsonb_agg(jsonb_build_object('reference', value->>'reference', 'due', value->>'due')), '[]'::jsonb)
             from jsonb_each(future->'jobs')
             where (value->>'due')::date < p_start+7 and
               ((value->>'remaining')::integer > 0 or
                ((value->>'completed')::timestamptz at time zone 'Europe/Brussels')::date >= (value->>'due')::date))
  );
end
$$;
