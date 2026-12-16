alter table public.notifications
  drop constraint notifications_kind_check,
  add constraint notifications_kind_check check (kind in ('booked','ready','pickup','admin_booked'));

create function public.workshop_create_web_booking(p_booking jsonb,p_request_id uuid,p_scope text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  result jsonb;
begin
  result := public.workshop_create_booking(p_booking,p_request_id,p_scope);
  if result ? 'limited' or result->>'duplicate' = 'true' then return result; end if;

  insert into public.notifications(booking_id,event_key,kind,payload)
  select b.id, 'workshop/' || b.id || '/admin_booked/' || a.user_id, 'admin_booked',
    jsonb_build_object('reference', b.reference_number::text, 'email', u.email,
      'drop', b.drop_at, 'due', b.due_date, 'skis', b.skis, 'snowboards', b.snowboards)
  from public.bookings b
  cross join public.admin_users a
  join auth.users u on u.id = a.user_id
  where b.request_id = p_request_id and u.email_confirmed_at is not null and btrim(u.email) <> ''
  on conflict (event_key) do nothing;

  return result;
end
$$;

revoke execute on function public.workshop_create_web_booking(jsonb,uuid,text) from public, anon, authenticated;
grant execute on function public.workshop_create_web_booking(jsonb,uuid,text) to service_role;

CREATE OR REPLACE FUNCTION public.workshop_claim_notifications(p_limit integer)
 RETURNS SETOF jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
      and (n.kind in ('booked','admin_booked') or b.status in ('ready','collected'))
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
$function$;
