alter table public.notifications
  drop constraint notifications_kind_check,
  add constraint notifications_kind_check check (kind in ('booked','ready','pickup','admin_booked','admin_pickup'));

create function public.workshop_customer_pickup_with_notice(p_id uuid,p_nonce uuid,p_slot timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare
  previous_pickup timestamptz;
begin
  perform pg_advisory_xact_lock(153319, 1);
  select pickup_at into previous_pickup from public.bookings where id = p_id;
  perform public.workshop_customer_pickup(p_id,p_nonce,p_slot);
  if previous_pickup is not distinct from p_slot then return; end if;

  insert into public.notifications(booking_id,event_key,kind,payload)
  select b.id, 'workshop/' || b.id || '/admin_pickup/' || b.pickup_revision || '/' || a.user_id, 'admin_pickup',
    jsonb_build_object('reference', b.reference_number::text, 'email', u.email, 'pickup', b.pickup_at)
  from public.bookings b
  cross join public.admin_users a
  join auth.users u on u.id = a.user_id
  where b.id = p_id and u.email_confirmed_at is not null and btrim(u.email) <> ''
  on conflict (event_key) do nothing;
end
$$;

revoke execute on function public.workshop_customer_pickup_with_notice(uuid,uuid,timestamptz) from public, anon, authenticated;
grant execute on function public.workshop_customer_pickup_with_notice(uuid,uuid,timestamptz) to service_role;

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
      (n.kind in ('pickup','admin_pickup') and (n.payload->>'pickup')::timestamptz is distinct from b.pickup_at));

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
