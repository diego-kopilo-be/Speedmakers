alter table public.bookings add column status_nonce uuid default gen_random_uuid();
alter table public.bookings add column status_expires_at timestamptz;
alter table public.bookings add column pickup_revision integer not null default 0;
alter table public.bookings add column anonymized_at timestamptz;
update public.bookings set status_expires_at = greatest(now(), due_date::timestamp at time zone 'Europe/Brussels') + interval '90 days'
where status_nonce is not null;

alter table public.notifications add column payload jsonb;
alter table public.notifications add column next_attempt_at timestamptz not null default now();
alter table public.notifications add column first_attempt_at timestamptz;
alter table public.notifications add column lease uuid;
alter table public.notifications add column lease_until timestamptz;
alter table public.notifications add column last_error text;
alter table public.notifications add column delivery_id text;
create index workshop_notifications_queue on public.notifications(next_attempt_at) where status = 'pending';

create function public.workshop_prepare_status()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status_nonce is not null and (tg_op = 'INSERT' or new.due_date is distinct from old.due_date or
      new.status_nonce is distinct from old.status_nonce or (new.status = 'ready' and old.status <> 'ready')) then
    new.status_expires_at := greatest(statement_timestamp(), new.due_date::timestamp at time zone 'Europe/Brussels') + interval '90 days';
  end if;
  if tg_op = 'UPDATE' and new.pickup_at is not null and new.pickup_at is distinct from old.pickup_at then
    new.pickup_revision := old.pickup_revision + 1;
  end if;
  return new;
end
$$;

create function public.workshop_queue_notification()
returns trigger language plpgsql set search_path = '' as $$
declare
  event_kind text;
  queued_key text;
begin
  if new.status_nonce is null then return new; end if;
  case
    when tg_op = 'INSERT' then event_kind := 'booked';
    when new.status = 'ready' and old.status not in ('ready','collected') then event_kind := 'ready';
    when new.pickup_at is not null and new.pickup_at is distinct from old.pickup_at then event_kind := 'pickup';
    else return new;
  end case;
  queued_key := 'workshop/' || new.id || '/' || event_kind ||
    case when event_kind = 'pickup' then '/' || new.pickup_revision else '' end;
  insert into public.notifications(booking_id, event_key, kind, payload)
  values (new.id, queued_key, event_kind, jsonb_build_object(
    'reference', new.reference_number::text, 'name', new.name, 'email', new.email,
    'drop', new.drop_at, 'due', new.due_date, 'pickup', new.pickup_at, 'skis', new.skis, 'snowboards', new.snowboards
  ))
  on conflict (event_key) do nothing;
  return new;
end
$$;

create trigger workshop_prepare_status before insert or update on public.bookings
for each row execute function public.workshop_prepare_status();
create trigger workshop_notify after insert or update of status, pickup_at on public.bookings
for each row execute function public.workshop_queue_notification();

create function public.workshop_claim_notifications(p_limit integer)
returns setof jsonb language plpgsql set search_path = '' as $$
begin
  update public.notifications set status = 'failed', last_error = 'review', lease = null, lease_until = null
  where status = 'pending' and (lease_until is null or lease_until < statement_timestamp())
    and first_attempt_at <= statement_timestamp() - interval '22 hours';

  update public.notifications n set status = 'failed', last_error = 'superseded', lease = null, lease_until = null
  from public.bookings b
  where b.id = n.booking_id and n.status = 'pending'
    and (n.lease_until is null or n.lease_until < statement_timestamp())
    and (b.status = 'cancelled' or
      (n.kind = 'pickup' and (n.payload->>'pickup')::timestamptz is distinct from b.pickup_at));

  return query with chosen as (
    select n.id from public.notifications n
    join public.bookings b on b.id = n.booking_id
    where n.status = 'pending' and n.payload is not null
      and n.next_attempt_at <= statement_timestamp() and (n.lease_until is null or n.lease_until < statement_timestamp())
      and b.status_nonce is not null and b.status_expires_at > statement_timestamp()
      and (n.kind = 'booked' or b.status in ('ready','collected'))
    order by n.next_attempt_at,n.id
    for update of n skip locked
    limit least(greatest(p_limit,1),10)
  ), claimed as (
    update public.notifications n set lease = gen_random_uuid(), lease_until = statement_timestamp() + interval '2 minutes',
      first_attempt_at = coalesce(n.first_attempt_at, statement_timestamp()), attempts = n.attempts + 1
    from chosen where n.id = chosen.id
    returning n.id,n.booking_id,n.event_key,n.kind,n.payload,n.lease,n.attempts
  )
  select to_jsonb(claimed) || jsonb_build_object('nonce',b.status_nonce)
    from claimed join public.bookings b on b.id = claimed.booking_id;
end
$$;

create function public.workshop_finish_notification(p_id uuid,p_lease uuid,p_delivery text,p_error text)
returns void language sql set search_path = '' as $$
  update public.notifications
  set status = case when p_delivery is not null then 'sent' when p_error = 'invalid' then 'failed' else 'pending' end,
    sent_at = case when p_delivery is not null then statement_timestamp() else null end,
    delivery_id = p_delivery, last_error = p_error, lease = null, lease_until = null,
    next_attempt_at = statement_timestamp() + least(60, power(2, least(attempts,6))) * interval '1 minute'
  where id = p_id and lease = p_lease;
$$;

create function public.workshop_customer_pickup(p_id uuid,p_nonce uuid,p_slot timestamptz)
returns void language plpgsql set search_path = '' as $$
declare entry public.bookings%rowtype;
begin
  perform pg_advisory_xact_lock(153319, 1);
  select * into entry from public.bookings where id = p_id for update;
  if not found or entry.status_nonce is distinct from p_nonce or entry.status_expires_at <= statement_timestamp() then
    raise sqlstate 'PT404' using message = 'status_unavailable';
  end if;
  if entry.status <> 'ready' then raise sqlstate 'PT409' using message = 'not_ready'; end if;
  if entry.pickup_at = p_slot then return; end if;
  perform public.workshop_check_slot(p_slot);
  update public.bookings set pickup_at = p_slot where id = p_id;
end
$$;

create function public.workshop_notifications_admin(p_action text,p_id uuid)
returns jsonb language plpgsql set search_path = '' as $$
begin
  case p_action
  when 'list' then
    return (select coalesce(jsonb_agg(to_jsonb(recent)), '[]'::jsonb) from (
      select n.id,n.kind,n.status,n.attempts,n.created_at,n.sent_at,n.last_error,b.reference_number::text
      from public.notifications n join public.bookings b on b.id = n.booking_id
      order by n.created_at desc limit 100
    ) recent);
  when 'retry' then
    update public.notifications set status = 'pending', next_attempt_at = statement_timestamp(),
      first_attempt_at = case when last_error = 'invalid' then null else first_attempt_at end
    where id = p_id and status = 'failed' and payload is not null
      and (last_error = 'invalid' or first_attempt_at > statement_timestamp()-interval '22 hours');
    if not found then raise sqlstate 'PT409' using message = 'delivery_review'; end if;
  when 'revoke','anonymize' then
    perform pg_advisory_xact_lock(153319, 1);
    perform 1 from public.notifications where booking_id = p_id for update;
    if exists (select 1 from public.notifications where booking_id = p_id and lease_until > statement_timestamp()) then
      raise sqlstate 'PT409' using message = 'delivery_in_progress';
    end if;
    if p_action = 'anonymize' then
      update public.bookings set name = 'Geanonimiseerd', email = 'anonymous@example.invalid', phone = '', address = null,
        notes = '', status_nonce = null, status_expires_at = null, token_hash = null, request_id = null, request_fingerprint = null,
        anonymized_at = statement_timestamp()
      where id = p_id and status in ('collected','cancelled') and anonymized_at is null;
      if not found then raise sqlstate 'PT409' using message = 'booking_not_closed'; end if;
      update public.booking_items set notes = null where booking_id = p_id;
    else
      update public.bookings set status_nonce = null,status_expires_at = null,token_hash = null where id = p_id;
    end if;
    update public.notifications set status = case when status = 'sent' then 'sent' else 'failed' end,
      last_error = case when status = 'sent' then last_error else 'revoked' end,
      payload = case when p_action = 'anonymize' then null else payload end
    where booking_id = p_id;
  end case;
  return jsonb_build_object('saved', true);
end
$$;

revoke execute on function public.workshop_prepare_status(), public.workshop_queue_notification(),
  public.workshop_claim_notifications(integer), public.workshop_finish_notification(uuid,uuid,text,text),
  public.workshop_customer_pickup(uuid,uuid,timestamptz), public.workshop_notifications_admin(text,uuid)
  from public, anon, authenticated;
grant execute on function public.workshop_claim_notifications(integer), public.workshop_finish_notification(uuid,uuid,text,text),
  public.workshop_customer_pickup(uuid,uuid,timestamptz), public.workshop_notifications_admin(text,uuid) to service_role;
