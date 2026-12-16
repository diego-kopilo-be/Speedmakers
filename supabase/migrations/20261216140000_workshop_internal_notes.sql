alter table public.bookings add column internal_notes text not null default ''
  check (char_length(internal_notes) <= 1000);

create function public.workshop_set_internal_notes(p_id uuid, p_previous text, p_notes text)
returns jsonb language plpgsql set search_path = '' as $$
begin
  update public.bookings
    set internal_notes = p_notes
    where id = p_id and internal_notes = p_previous and status not in ('collected', 'cancelled')
      and anonymized_at is null;
  if not found then
    raise sqlstate 'PT409' using message = 'internal_notes_changed';
  end if;
  return jsonb_build_object('saved', true);
end
$$;

revoke execute on function public.workshop_set_internal_notes(uuid,text,text) from public, anon, authenticated;
grant execute on function public.workshop_set_internal_notes(uuid,text,text) to service_role;

create or replace function public.workshop_search_bookings(p_query text, p_status text, p_page integer)
returns jsonb language sql stable set search_path = '' as $$
  with matches as (
    select b.id, b.reference_number::text, b.name, b.email, b.phone, b.address,
      b.skis, b.snowboards, b.drop_at, b.due_date, b.pickup_at, b.notes, b.internal_notes, b.status,
      coalesce((select jsonb_agg(jsonb_build_object('label', i.label, 'type', i.type) order by i.label)
        from public.booking_items i where i.booking_id = b.id and i.status = 'collected'), '[]'::jsonb) as collected_items
    from public.bookings b
    where (p_status = '' or (p_status = 'active' and b.status not in ('collected', 'cancelled'))
      or (p_status = 'history' and b.status in ('collected', 'cancelled'))
      or (p_status = 'pickup-scheduled' and b.status = 'ready' and b.pickup_at is not null)
      or b.status = p_status)
    and (p_query = '' or strpos(lower(b.name), lower(p_query)) > 0
      or strpos(lower(b.email), lower(p_query)) > 0
      or strpos(b.phone, p_query) > 0
      or b.reference_number::text = regexp_replace(upper(p_query), '^SM-', '')
      or exists (select 1 from public.booking_items i where i.booking_id = b.id and i.label = upper(p_query)))
    order by case when p_status = 'pickup-scheduled' then b.pickup_at end,
      case when p_status = 'planned' then b.drop_at end, b.drop_at desc, b.id
    offset (greatest(1, p_page)::bigint - 1) * 25 limit 26
  )
  select coalesce(jsonb_agg(to_jsonb(matches)), '[]'::jsonb) from matches;
$$;

create or replace function public.workshop_queue(p_query text, p_stage text)
returns jsonb language sql stable set search_path = '' as $$
  with open_bookings as (
    select b.id, b.reference_number::text, b.name, b.due_date, b.status, b.skis, b.snowboards, b.priority, b.notes,
      b.email, b.phone, b.pickup_at, b.internal_notes,
      coalesce((select jsonb_agg(to_jsonb(i) order by i.label) from public.booking_items i where i.booking_id = b.id
        and (i.status <> 'collected') and (p_stage in ('all','ready') or i.status = p_stage)), '[]'::jsonb) as items
    from public.bookings b
    where b.status in ('planned','received','working','ready')
      and (p_stage = 'all'
        or (p_stage = 'ready' and b.status = 'ready')
        or (p_stage in ('received','working') and exists (
          select 1 from public.booking_items i where i.booking_id = b.id and i.status = p_stage
        )))
      and (p_query = '' or strpos(lower(b.name), lower(p_query)) > 0
        or strpos(lower(b.email), lower(p_query)) > 0 or strpos(b.phone,p_query) > 0
        or b.reference_number::text = regexp_replace(upper(p_query), '^SM-', '')
        or exists (select 1 from public.booking_items i where i.booking_id = b.id and i.label = upper(p_query)
          and (i.status <> 'collected') and (p_stage in ('all','ready') or i.status = p_stage)))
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

create or replace function public.workshop_notifications_admin(p_action text,p_id uuid)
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
        notes = '', internal_notes = '', status_nonce = null, status_expires_at = null, token_hash = null, request_id = null, request_fingerprint = null,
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
