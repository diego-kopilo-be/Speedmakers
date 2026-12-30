-- Workshop KPI: private totals, independently of the Excel pickup export.
create table public.workshop_kpi_settings (
  id boolean primary key default true check(id),
  cutover_at timestamptz not null default clock_timestamp(),
  baseline_skis integer not null check (baseline_skis between 0 and 1000000),
  baseline_snowboards integer not null check (baseline_snowboards between 0 and 1000000),
  ski_cents integer not null check (ski_cents between 0 and 1000000),
  snowboard_cents integer not null check (snowboard_cents between 0 and 1000000),
  baseline_extra_cents bigint not null check (baseline_extra_cents between 0 and 1000000000),
  revision integer not null default 1 check (revision > 0)
);

-- One anonymous event reference per item, deliberately without a customer/booking reference.
-- A retry cannot add another row. Retained independently of older customer records.
create table public.workshop_kpi_pickups (
  item_id uuid primary key,
  type text not null check(type in ('ski','snowboard'))
);

create table public.workshop_kpi_extras (
  id uuid primary key,
  created_at timestamptz not null default clock_timestamp(),
  description text not null check (length(btrim(description)) between 1 and 120),
  amount_cents integer not null check (amount_cents between 1 and 1000000),
  voided_at timestamptz
);

do $$
declare t text;
begin
  foreach t in array array['workshop_kpi_settings','workshop_kpi_pickups','workshop_kpi_extras'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public, anon, authenticated',t);
  end loop;
end
$$;
grant select,insert,update on public.workshop_kpi_settings, public.workshop_kpi_extras to service_role;
grant select,insert on public.workshop_kpi_pickups to service_role;

create function public.workshop_kpi_record_pickup()
returns trigger language plpgsql set search_path = '' as $$
begin
  -- Same transaction lock as workshop_item_status and initial setup.
  perform pg_advisory_xact_lock(153319, 1);
  if exists (select 1 from public.workshop_kpi_settings) then
    insert into public.workshop_kpi_pickups(item_id,type) values (new.id,new.type)
      on conflict (item_id) do nothing;
  end if;
  return new;
end
$$;
create trigger workshop_kpi_record_pickup after update of status on public.booking_items
for each row when (new.status = 'collected' and old.status is distinct from new.status)
execute function public.workshop_kpi_record_pickup();

create function public.workshop_kpi_get()
returns jsonb language sql stable set search_path = '' as $$
  with pickup as (
    select count(*) filter(where type = 'ski') as skis,
           count(*) filter(where type = 'snowboard') as snowboards
    from public.workshop_kpi_pickups
  ), extra as (
    select coalesce(sum(amount_cents),0) as cents,
      coalesce(jsonb_agg(jsonb_build_object('id',id,'created_at',created_at,'description',description,
        'amount_cents',amount_cents) order by created_at desc, id), '[]'::jsonb) as entries
    from public.workshop_kpi_extras where voided_at is null
  )
  select coalesce((
    select jsonb_build_object(
      'settings',to_jsonb(s) - 'id',
      'new_skis',p.skis,'new_snowboards',p.snowboards,
      'total_skis',s.baseline_skis+p.skis,'total_snowboards',s.baseline_snowboards+p.snowboards,
      'ski_total_cents',(s.baseline_skis+p.skis)*s.ski_cents,
      'snowboard_total_cents',(s.baseline_snowboards+p.snowboards)*s.snowboard_cents,
      'extra_total_cents',s.baseline_extra_cents+e.cents,
      'total_cents',(s.baseline_skis+p.skis)*s.ski_cents+(s.baseline_snowboards+p.snowboards)*s.snowboard_cents+s.baseline_extra_cents+e.cents,
      'extras',e.entries)
    from public.workshop_kpi_settings s cross join pickup p cross join extra e
  ), jsonb_build_object('settings',null,'extras','[]'::jsonb));
$$;

create function public.workshop_kpi_save(p_revision integer,p_skis integer,p_snowboards integer,p_ski_cents integer,
  p_snowboard_cents integer,p_extra_cents bigint)
returns jsonb language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(153319, 1);
  if p_revision = 0 then
    insert into public.workshop_kpi_settings(baseline_skis, baseline_snowboards, ski_cents, snowboard_cents, baseline_extra_cents)
    values (p_skis,p_snowboards,p_ski_cents,p_snowboard_cents,p_extra_cents)
    on conflict (id) do nothing;
  else
    update public.workshop_kpi_settings set baseline_skis=p_skis, baseline_snowboards=p_snowboards,
      ski_cents=p_ski_cents,snowboard_cents=p_snowboard_cents,baseline_extra_cents=p_extra_cents,revision=revision+1
      where revision=p_revision and id;
  end if;
  if not found then raise sqlstate 'PT409' using message = 'kpi_settings_changed'; end if;
  return public.workshop_kpi_get();
end
$$;

create function public.workshop_kpi_add_extra(p_id uuid,p_description text,p_amount_cents integer)
returns jsonb language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from public.workshop_kpi_settings) then
    raise sqlstate 'PT409' using message = 'kpi_setup_required';
  end if;
  insert into public.workshop_kpi_extras(id,description,amount_cents) values(p_id,p_description,p_amount_cents)
    on conflict(id) do nothing;
  if not found and not exists (select 1 from public.workshop_kpi_extras
    where id=p_id and description=p_description and amount_cents=p_amount_cents and voided_at is null) then
    raise sqlstate 'PT409' using message = 'kpi_extra_changed';
  end if;
  return public.workshop_kpi_get();
end
$$;

create function public.workshop_kpi_void_extra(p_id uuid)
returns jsonb language plpgsql set search_path = '' as $$
begin
  update public.workshop_kpi_extras set voided_at=clock_timestamp() where id=p_id and voided_at is null;
  return public.workshop_kpi_get();
end
$$;

revoke all on function public.workshop_kpi_record_pickup(), public.workshop_kpi_get(),
  public.workshop_kpi_save(integer,integer,integer,integer,integer,bigint),
  public.workshop_kpi_add_extra(uuid,text,integer), public.workshop_kpi_void_extra(uuid)
from public, anon, authenticated;
grant execute on function public.workshop_kpi_get(),
  public.workshop_kpi_save(integer,integer,integer,integer,integer,bigint),
  public.workshop_kpi_add_extra(uuid,text,integer), public.workshop_kpi_void_extra(uuid)
to service_role;
