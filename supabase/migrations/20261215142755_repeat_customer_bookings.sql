alter table public.bookings add column address text check(length(address)<=300), add column request_id uuid unique, add column reference_number bigint generated always as identity unique;
create index bookings_email_lookup on public.bookings(lower(email));
create index bookings_phone_lookup on public.bookings(phone);
create index bookings_name_lookup on public.bookings(lower(name));
