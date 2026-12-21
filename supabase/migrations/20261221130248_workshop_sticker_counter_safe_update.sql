CREATE OR REPLACE FUNCTION public.workshop_receive(p_booking uuid, p_items jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  current_status text;
  received_skis integer;
  received_snowboards integer;
  previous_number numeric;
  first_number numeric;
  last_number numeric;
  numeric_count integer;
  distinct_numeric_count integer;
begin
  perform pg_advisory_xact_lock(153319, 1);
  select status into current_status from public.bookings where id = p_booking for update;
  if current_status is distinct from 'planned' then
    raise sqlstate 'PT409' using message = 'booking_received';
  end if;
  select count(*) filter (where type = 'ski'), count(*) filter (where type = 'snowboard')
  into received_skis, received_snowboards from jsonb_to_recordset(p_items) as i(type text);
  if received_skis + received_snowboards <> jsonb_array_length(p_items) or received_skis + received_snowboards = 0
    or received_skis > 100 or received_snowboards > 100 then
    raise sqlstate 'PT422' using message = 'invalid_items';
  end if;
  select last_used into strict previous_number from public.workshop_sticker_counter;
  select min(i.label::numeric), max(i.label::numeric), count(*), count(distinct i.label::numeric)
  into first_number, last_number, numeric_count, distinct_numeric_count
  from jsonb_to_recordset(p_items) as i(label text)
  where i.label ~ '^[0-9]+$';
  if numeric_count <> distinct_numeric_count or first_number <= previous_number then
    raise sqlstate 'PT409' using message = 'sticker_number_used';
  end if;
  insert into public.booking_items(booking_id,label,type,brand,color,notes)
  select p_booking, i.label, i.type, i.brand, i.color, i.notes
  from jsonb_to_recordset(p_items) as i(label text,type text,brand text,color text,notes text);
  if last_number is not null then
    update public.workshop_sticker_counter set last_used = last_number where singleton = true;
  end if;
  update public.bookings set status = 'received', skis = received_skis, snowboards = received_snowboards where id = p_booking;
exception when unique_violation then
  raise sqlstate 'PT409' using message = 'duplicate_label';
end
$function$;

