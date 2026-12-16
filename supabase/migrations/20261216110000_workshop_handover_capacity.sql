create table public.workshop_handover_days (
  day date primary key,
  starts time[] not null
);
alter table public.workshop_handover_days enable row level security;
revoke all on public.workshop_handover_days from public, anon, authenticated;
grant select, insert, update on public.workshop_handover_days to service_role;

create function public.workshop_handover_starts(p_day date)
returns time[] language sql stable set search_path = '' as $$
  select case when exists(select 1 from public.workshop_absences a where a.day = p_day) then '{}'::time[]
    else coalesce((select starts from public.workshop_handover_days h where h.day=p_day),
      array(select t::time
        from generate_series(p_day::timestamp, p_day::timestamp + interval '23 hours 30 minutes', interval '30 minutes') t
        where ((extract(isodow from t) between 1 and 5 and t::time >= time '18:00' and t::time < time '20:30')
          or (extract(isodow from t) in (6,7) and t::time >= time '18:30' and t::time < time '20:00')
          or (extract(isodow from t) = 7 and t::time >= time '09:30' and t::time < time '11:30'))
        and not exists(select 1 from public.blocked_slots s where s.start_at = t at time zone 'Europe/Brussels')
        order by t)) end;
$$;

create function public.workshop_next_handover(p_after timestamptz, p_last date)
returns timestamptz language sql stable strict set search_path = '' as $$
  select min((d::date + starts) at time zone 'Europe/Brussels')
  from generate_series((p_after at time zone 'Europe/Brussels')::date::timestamp, p_last::timestamp, interval '1 day') d
  cross join lateral unnest(public.workshop_handover_starts(d::date)) starts
  where ((d::date + starts) at time zone 'Europe/Brussels') >= p_after;
$$;

create function public.workshop_handover_times(p_day date)
returns timestamptz[] language sql stable set search_path = '' as $$
  select array(select (p_day + t) at time zone 'Europe/Brussels'
    from unnest(public.workshop_handover_starts(p_day)) t order by t);
$$;

create function public.workshop_set_handover(p_day date,p_start time,p_enabled boolean)
returns jsonb language plpgsql set search_path = '' as $$
declare
  previous time[];
begin
  if p_day is null or not isfinite(p_day) or p_start is null or p_start >= time '24:00' or p_enabled is null
    or extract(second from p_start) <> 0 or mod(extract(minute from p_start)::integer,30) <> 0
    or (((p_day+p_start) at time zone 'Europe/Brussels') at time zone 'Europe/Brussels')::time <> p_start
    then raise sqlstate 'PT422' using message = 'slot_unavailable'; end if;
  perform pg_advisory_xact_lock(153319, 1);
  if exists(select 1 from public.workshop_absences where day = p_day) then
    raise sqlstate 'PT409' using message = 'day_absent';
  end if;
  previous := array_remove(public.workshop_handover_starts(p_day),p_start);
  if p_enabled then previous := array_append(previous,p_start); end if;
  insert into public.workshop_handover_days(day,starts) values(p_day,previous)
  on conflict (day) do update set starts = excluded.starts;
  return jsonb_build_object('saved', true);
end
$$;

create or replace function public.workshop_check_slot(p_slot timestamptz)
returns void language plpgsql set search_path = '' as $$
declare
  local_slot timestamp := p_slot at time zone 'Europe/Brussels';
begin
  if p_slot is null or p_slot <= statement_timestamp()
    or not (p_slot = any(public.workshop_handover_times(local_slot::date))) then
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
  handover timestamptz;
begin
  result := public.workshop_create_booking_base(p_booking, p_request_id, p_scope);
  if result ? 'limited' then return result; end if;
  select id into booking_uuid from public.bookings where request_id = p_request_id;
  plan := public.workshop_forecast(greatest(due + 29, current_date + 29)::timestamp at time zone 'Europe/Brussels');
  if plan->'jobs' ? booking_uuid::text then
    completed := (plan->'jobs'->booking_uuid::text->>'completed')::timestamptz;
    if completed is null then
      return result || jsonb_build_object('warning', 'We kunnen je gewenste datum nog niet bevestigen. We nemen contact op over de planning.');
    else
      handover := public.workshop_next_handover(completed, (completed at time zone 'Europe/Brussels')::date + 42);
      alternative := (handover at time zone 'Europe/Brussels')::date;
      if alternative <= due then return result; end if;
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
    'handover', (select coalesce(jsonb_object_agg(d.day::text, (
                         select coalesce(jsonb_agg(left(t::text,5) order by t), '[]'::jsonb)
                         from unnest(public.workshop_handover_starts(d.day)) t
                       )), '{}'::jsonb) from (select p_start+i as day from generate_series(0,6) i) d),
    'forecast', (select coalesce(jsonb_agg(to_jsonb(work) order by priority desc, due, release, reference), '[]'::jsonb)
                 from (select (value->>'reference')::bigint as reference, (value->>'due')::date as due,
                       (value->>'release')::timestamptz as release, (value->>'priority')::integer as priority,
                       (value->>'completed')::timestamptz as completed, (value->>'remaining')::integer as remaining
                       from jsonb_each(future->'jobs')
                       order by priority desc,due,release,reference limit 25) work),
    'sessions', (select coalesce(jsonb_agg(to_jsonb(s) order by start_at), '[]'::jsonb)
                 from public.maintenance_sessions s where start_at < last_at and end_at > first_at),
    'blocked', (select coalesce(jsonb_agg(start_at order by start_at), '[]'::jsonb)
                from public.blocked_slots where start_at >= first_at and start_at < last_at),
    'absences', (select coalesce(jsonb_agg(day order by day), '[]'::jsonb) from public.workshop_absences
                 where day >= p_start and day < p_start+7),
    'absence_conflicts', (select coalesce(jsonb_agg(jsonb_build_object('date', a.day, 'reference', b.reference_number::text,
                          'kind', case when b.status = 'planned' then 'drop' else 'pickup' end)
                          order by a.day, b.reference_number), '[]'::jsonb)
                 from public.bookings b
                 cross join lateral (select case when b.status = 'planned' then b.drop_at else b.pickup_at end as at) appointment
                 cross join lateral (select (appointment.at at time zone 'Europe/Brussels')::date as day) a
                 where b.status in ('planned','ready') and appointment.at >= statement_timestamp()
                   and a.day >= p_start and a.day < p_start+7
                   and not ((appointment.at at time zone 'Europe/Brussels')::time = any(public.workshop_handover_starts(a.day)))),
    'total', total,
    'available', (future->>'slots')::integer - (previous->>'slots')::integer,
    'used', (future->>'used')::integer - (previous->>'used')::integer,
    'late', (select coalesce(jsonb_agg(jsonb_build_object('reference', value->>'reference', 'due', value->>'due')), '[]'::jsonb)
             from jsonb_each(future->'jobs')
             where (value->>'due')::date < p_start+7 and
               ((value->>'remaining')::integer > 0 or
                public.workshop_next_handover((value->>'completed')::timestamptz, (value->>'due')::date) is null))
  );
end
$$;

revoke execute on function public.workshop_handover_starts(date), public.workshop_next_handover(timestamptz,date),
  public.workshop_handover_times(date), public.workshop_set_handover(date,time,boolean) from public, anon, authenticated;
grant execute on function public.workshop_handover_starts(date), public.workshop_next_handover(timestamptz,date),
  public.workshop_handover_times(date), public.workshop_set_handover(date,time,boolean) to service_role;
