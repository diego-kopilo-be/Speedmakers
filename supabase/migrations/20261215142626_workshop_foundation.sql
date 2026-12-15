create table public.bookings (
id uuid primary key default gen_random_uuid(), created_at timestamptz not null default now(),
name text not null check(length(name) between 1 and 120), email text not null check(length(email) between 3 and 254), phone text not null check(length(phone)<=40),
skis integer not null check(skis between 0 and 100), snowboards integer not null check(snowboards between 0 and 100),
drop_at timestamptz not null, due_date date not null, pickup_at timestamptz, notes text not null default '' check(length(notes)<=1000),
status text not null default 'planned' check(status in ('planned','received','working','ready','collected','cancelled')),
token_hash text unique, check(skis+snowboards>0), check(due_date>(drop_at at time zone 'Europe/Brussels')::date));
create table public.booking_items(id uuid primary key default gen_random_uuid(),booking_id uuid not null references public.bookings(id),label text not null check(label ~ '^[A-Z0-9-]{1,24}$'),type text not null check(type in ('ski','snowboard')),status text not null default 'received' check(status in ('received','working','ready','collected')),brand text,color text);
create unique index booking_items_active_label on public.booking_items(label) where status<>'collected';
create index booking_items_booking_idx on public.booking_items(booking_id);
create table public.maintenance_sessions(id uuid primary key default gen_random_uuid(),start_at timestamptz not null,end_at timestamptz not null,check(end_at>start_at),exclude using gist(tstzrange(start_at,end_at,'[)') with &&));
create table public.blocked_slots(start_at timestamptz primary key);
create table public.settings(id boolean primary key default true check(id),duration_minutes integer not null default 30 check(duration_minutes=30));
insert into public.settings default values;
create table public.notifications(id uuid primary key default gen_random_uuid(),booking_id uuid not null references public.bookings(id),event_key text not null unique,kind text not null check(kind in ('booked','ready','pickup')),status text not null default 'pending' check(status in ('pending','sent','failed')),attempts integer not null default 0,created_at timestamptz not null default now(),sent_at timestamptz);
create index notifications_booking_idx on public.notifications(booking_id);
create table public.admin_users(user_id uuid primary key references auth.users(id) on delete cascade);
do $$ declare t text; begin foreach t in array array['bookings','booking_items','maintenance_sessions','blocked_slots','settings','notifications','admin_users'] loop execute format('alter table public.%I enable row level security',t); execute format('revoke all on public.%I from anon, authenticated',t); execute format('grant select,insert,update,delete on public.%I to service_role',t); end loop; end $$;
