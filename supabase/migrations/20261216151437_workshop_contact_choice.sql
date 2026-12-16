alter table public.bookings
  drop constraint bookings_email_check,
  add constraint bookings_email_check check (email = '' or length(email) between 3 and 254),
  add constraint bookings_contact_required check (btrim(email) <> '' or btrim(phone) <> '');

drop trigger workshop_notify on public.bookings;
create trigger workshop_notify after insert or update of status, pickup_at on public.bookings
for each row when (btrim(new.email) <> '')
execute function public.workshop_queue_notification();
