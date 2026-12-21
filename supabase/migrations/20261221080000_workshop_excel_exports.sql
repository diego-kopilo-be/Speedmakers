create table public.workshop_excel_exports (
  booking_id uuid primary key references public.bookings(id) on delete cascade,
  queued_at timestamptz not null default statement_timestamp(),
  next_attempt_at timestamptz not null default statement_timestamp(),
  delivered_at timestamptz,
  attempts integer not null default 0,
  lease uuid,
  lease_until timestamptz
);

alter table public.workshop_excel_exports enable row level security;
revoke all on public.workshop_excel_exports from public, anon, authenticated;
grant select, update on public.workshop_excel_exports to service_role;
create index workshop_excel_exports_pending on public.workshop_excel_exports(next_attempt_at)
  where delivered_at is null;

create function public.workshop_queue_excel_export()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.workshop_excel_exports(booking_id)
  values (new.id) on conflict (booking_id) do nothing;
  return new;
end
$$;

create trigger workshop_queue_excel_export after update of status on public.bookings
for each row when (new.status = 'collected' and old.status is distinct from new.status and new.anonymized_at is null)
execute function public.workshop_queue_excel_export();

create function public.workshop_claim_excel_export()
returns jsonb language sql set search_path = '' as $$
  with selected as (
    select e.booking_id
    from public.workshop_excel_exports e
    join public.bookings b on b.id = e.booking_id
    where e.delivered_at is null and e.next_attempt_at <= statement_timestamp()
      and (e.lease_until is null or e.lease_until < statement_timestamp())
      and b.status = 'collected' and b.anonymized_at is null
    order by e.queued_at, e.booking_id
    limit 1
    for update of e skip locked
  ), claimed as (
    update public.workshop_excel_exports e
    set lease = gen_random_uuid(), lease_until = statement_timestamp() + interval '2 minutes',
      attempts = e.attempts + 1
    from selected s where e.booking_id = s.booking_id
    returning e.booking_id, e.lease
  )
  select jsonb_build_object('booking_id', b.id, 'lease', c.lease,
    'reference', 'SM-' || b.reference_number, 'name', b.name, 'skis', b.skis, 'snowboards', b.snowboards)
  from claimed c join public.bookings b on b.id = c.booking_id;
$$;

create function public.workshop_finish_excel_export(p_booking uuid,p_lease uuid,p_delivered boolean)
returns void language sql set search_path = '' as $$
  update public.workshop_excel_exports
  set delivered_at = case when p_delivered then statement_timestamp() else null end,
    next_attempt_at = statement_timestamp() + least(60, power(2, least(attempts,6))) * interval '1 minute',
    lease = null, lease_until = null
  where booking_id = p_booking and lease = p_lease;
$$;

revoke execute on function public.workshop_queue_excel_export(), public.workshop_claim_excel_export(),
  public.workshop_finish_excel_export(uuid,uuid,boolean) from public, anon, authenticated;
grant execute on function public.workshop_claim_excel_export(), public.workshop_finish_excel_export(uuid,uuid,boolean)
  to service_role;
