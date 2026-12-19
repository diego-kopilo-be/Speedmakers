create function public.workshop_admin_pickup(p_id uuid,p_slot timestamptz,p_previous timestamptz)
returns void language plpgsql set search_path = '' as $$
declare
  entry public.bookings%rowtype;
begin
  perform pg_advisory_xact_lock(153319, 1);
  select * into entry from public.bookings where id = p_id for update;
  if not found then
    raise sqlstate 'PT404' using message = 'status_unavailable';
  end if;
  if entry.status <> 'ready' then
    raise sqlstate 'PT409' using message = 'not_ready';
  end if;
  if entry.pickup_at = p_slot then return; end if;
  if entry.pickup_at is distinct from p_previous then
    raise sqlstate 'PT409' using message = 'pickup_changed';
  end if;
  perform public.workshop_check_slot(p_slot);
  update public.bookings set pickup_at = p_slot where id = p_id;
end
$$;

revoke execute on function public.workshop_admin_pickup(uuid,timestamptz,timestamptz) from public, anon, authenticated;
grant execute on function public.workshop_admin_pickup(uuid,timestamptz,timestamptz) to service_role;
