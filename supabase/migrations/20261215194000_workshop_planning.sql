alter table public.bookings add column priority smallint not null default 0 check (priority between 0 and 1);
create index workshop_active_due on public.bookings (due_date, drop_at) where status in ('planned','received','working');

create function public.workshop_forecast(p_finish timestamptz)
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
    'priority', b.priority, 'due', b.due_date, 'created', b.created_at,
    'release', case when b.status = 'planned' then b.drop_at + interval '30 minutes' else statement_timestamp() end,
    'completed', null
  )), '{}'::jsonb) into jobs
  from public.bookings b
  left join lateral (
    select count(*) filter (where status in ('received', 'working')) as unfinished
    from public.booking_items i where i.booking_id = b.id
  ) i on true
  where b.status in ('planned','received','working') and b.drop_at < p_finish;
  
  for slot in
    select t from public.maintenance_sessions s
    cross join lateral generate_series(s.start_at, s.end_at - interval '30 minutes', interval '30 minutes') t
    where t >= statement_timestamp() and t + interval '30 minutes' <= p_finish
    order by t
  loop
    slot_count := slot_count + 1;
    select entry.key, work.remaining into job
    from jsonb_each(jobs) entry
    cross join lateral jsonb_to_record(entry.value) work(remaining integer, priority integer, due date, release timestamptz, created timestamptz)
    where work.remaining > 0 and work.release <= slot
    order by work.priority desc, work.due, work.release, work.created, entry.key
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

alter function public.workshop_create_booking(jsonb, uuid, text) rename to workshop_create_booking_base;

create function public.workshop_create_booking(p_booking jsonb, p_request_id uuid, p_scope text)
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

create function public.workshop_manage_planning(p_action text, p_input jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  starting timestamptz := (p_input->>'start')::timestamptz;
  ending timestamptz := (p_input->>'end')::timestamptz;
  local_day date := (p_input->>'date')::date;
  beginning timestamp := local_day::timestamp;
  session_payload jsonb;
begin
  perform pg_advisory_xact_lock(153319, 1);
  case p_action
  when 'week-template' then
    if jsonb_array_length(p_input->'sessions') <> 3 then
      raise sqlstate 'PT422' using message = 'invalid_session';
    end if;
    for session_payload in select value from jsonb_array_elements(p_input->'sessions')
    loop
      perform public.workshop_manage_planning('session-add', session_payload);
    end loop;
  when 'session-add', 'session-update' then
    if starting is null or ending is null or ending <= starting or ending > starting + interval '12 hours'
      or mod(extract(epoch from starting)::numeric, 1800) <> 0 or mod(extract(epoch from ending)::numeric, 1800) <> 0 then
      raise sqlstate 'PT422' using message = 'invalid_session';
    end if;
    if p_action = 'session-add' then
      insert into public.maintenance_sessions(start_at,end_at) values (starting,ending);
    else
      update public.maintenance_sessions set start_at = starting, end_at = ending where id = (p_input->>'id')::uuid;
    end if;
  when 'session-delete' then
    delete from public.maintenance_sessions where id = (p_input->>'id')::uuid;
  when 'slot-block' then
    insert into public.blocked_slots(start_at) values (starting) on conflict do nothing;
  when 'slot-unblock' then
    delete from public.blocked_slots where start_at = starting;
  when 'day-block' then
    insert into public.blocked_slots(start_at)
    select t at time zone 'Europe/Brussels'
    from generate_series(beginning + interval '9 hours 30 minutes', beginning + interval '20 hours', interval '30 minutes') t
    where (
      (extract(isodow from t) between 1 and 5 and t::time >= time '18:00' and t::time < time '20:30')
      or (extract(isodow from t) in (6,7) and t::time >= time '18:30' and t::time < time '20:00')
      or (extract(isodow from t) = 7 and t::time >= time '09:30' and t::time < time '11:30')
    )
    on conflict do nothing;
  when 'day-unblock' then
    delete from public.blocked_slots where start_at >= beginning at time zone 'Europe/Brussels'
      and start_at < (beginning + interval '1 day') at time zone 'Europe/Brussels';
  when 'priority' then
    update public.bookings set priority = (p_input->>'priority')::smallint where id = (p_input->>'id')::uuid;
  else
    raise sqlstate 'PT422' using message = 'invalid_session';
  end case;
  return jsonb_build_object('saved', true);
exception when exclusion_violation then
  raise sqlstate 'PT409' using message = 'overlapping_session';
end
$$;

create function public.workshop_week(p_start date)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  first_at timestamptz := p_start::timestamp at time zone 'Europe/Brussels';
  last_at timestamptz := (p_start + 7)::timestamp at time zone 'Europe/Brussels';
  future jsonb := public.workshop_forecast(last_at);
  previous jsonb := public.workshop_forecast(first_at);
  total integer;
begin
  select coalesce(sum(floor(extract(epoch from least(end_at,last_at) - greatest(start_at,first_at))/1800)),0)
  into total from public.maintenance_sessions where start_at < last_at and end_at > first_at;
  return jsonb_build_object(
    'sessions', (select coalesce(jsonb_agg(to_jsonb(s) order by start_at), '[]'::jsonb)
                 from public.maintenance_sessions s where start_at < last_at and end_at > first_at),
    'blocked', (select coalesce(jsonb_agg(start_at order by start_at), '[]'::jsonb)
                from public.blocked_slots where start_at >= first_at and start_at < last_at),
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

revoke execute on function public.workshop_forecast(timestamptz), public.workshop_create_booking(jsonb, uuid, text),
  public.workshop_manage_planning(text, jsonb), public.workshop_week(date) from public, anon, authenticated;
grant execute on function public.workshop_forecast(timestamptz), public.workshop_create_booking(jsonb, uuid, text),
  public.workshop_manage_planning(text, jsonb), public.workshop_week(date) to service_role;
