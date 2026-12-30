begin;

do $$
declare
  week date := current_date + (8-extract(isodow from current_date)::integer);
  time_a timestamptz;
  booking uuid;
  another uuid;
  cancelled uuid;
  key uuid := gen_random_uuid();
  first_item uuid;
  second_item uuid;
  grant_nonce uuid;
  generated jsonb;
  mail jsonb;
  data jsonb;
  week_info jsonb;
begin
  time_a := (week + time '18:00') at time zone 'Europe/Brussels';
  perform public.workshop_manage_planning('week-template', jsonb_build_object('sessions',jsonb_build_array(
    jsonb_build_object('start',time_a,'end',time_a + interval '3 hours'),
    jsonb_build_object('start',time_a+interval '5 days' - interval '8 hours','end',time_a+interval '5 days' - interval '4 hours'),
    jsonb_build_object('start',time_a+interval '6 days' - interval '8 hours','end',time_a+interval '6 days' - interval '4 hours')
  )));
  week_info := public.workshop_week(week);
  if (week_info->>'total')::integer <> 22 then raise exception 'wrong normal capacity %', week_info; end if;
  perform public.workshop_manage_planning('day-block',jsonb_build_object('date',week+1));
  data := jsonb_build_object('name','Workshop integration test','email','workshop-test@example.org','phone','0470000000',
    'skis',2,'snowboards',0,'drop_at',time_a,'due_date',week+1,'notes','');
  generated := public.workshop_create_booking(data,key,'test');
  if generated ? 'warning' then raise exception 'expected enough capacity: %', generated; end if;
  if public.workshop_create_booking(data,key,'test')->>'reference' <> generated->>'reference' then raise exception 'retry returned different booking'; end if;
  select id,status_nonce into booking,grant_nonce from public.bookings where reference_number=(generated->>'reference')::bigint;
  perform public.workshop_set_calendar(week,time_a + interval '30 minutes',false);
  perform public.workshop_set_calendar(week,time_a + interval '30 minutes',false);
  if (public.workshop_week(week)->>'total')::integer <> 21 then
    raise exception 'unchecking one half-hour did not preserve the remainder of the session';
  end if;
  perform public.workshop_set_calendar(week,time_a + interval '30 minutes',true);
  perform public.workshop_set_calendar(week,time_a + interval '30 minutes',true);
  if (public.workshop_week(week)->>'total')::integer <> 22 then raise exception 'checking the half-hour did not restore capacity'; end if;
  perform public.workshop_set_calendar(week,null,true);
  week_info := public.workshop_week(week);
  if (week_info->>'total')::integer <> 16 or jsonb_array_length(week_info->'absence_conflicts') <> 1
    or public.workshop_handover_blocks(week,array[time_a,time_a+interval '30 minutes']) <> array[time_a,time_a+interval '30 minutes']
    or (select status from public.bookings where id=booking) <> 'planned' then
    raise exception 'absence did not block capacity and handovers or changed the existing booking';
  end if;
  begin
    perform public.workshop_check_slot(time_a);
    raise exception 'absence accepted a handover';
  exception when sqlstate 'PT422' then null;
  end;
  perform public.workshop_set_calendar(week,null,false);
  perform public.workshop_check_slot(time_a);
  if (public.workshop_week(week)->>'total')::integer <> 22 then raise exception 'ending absence did not restore capacity'; end if;
  perform public.workshop_set_handover(week+2,time '10:00',true);
  perform public.workshop_check_slot(((week+2)+time '10:00') at time zone 'Europe/Brussels');
  if (public.workshop_week(week)->>'total')::integer <> 22
    or not (public.workshop_week(week)->'handover'->(week+2)::text ? '10:00') then
    raise exception 'handover toggle did not remain separate from work capacity';
  end if;
  perform public.workshop_set_handover(week+2,time '10:00',false);
  begin
    perform public.workshop_check_slot(((week+2)+time '10:00') at time zone 'Europe/Brussels');
    raise exception 'removed handover slot still bookable';
  exception when sqlstate 'PT422' then null;
  end;
  generated := public.workshop_create_booking(data || '{"skis":22}',gen_random_uuid(),'test');
  if not (generated ? 'warning') then raise exception 'capacity reused'; end if;
  select id into another from public.bookings where reference_number=(generated->>'reference')::bigint;
  if booking = another then raise exception 'two bookings for the same customer collapsed'; end if;
  begin
    perform public.workshop_create_booking(data || jsonb_build_object('drop_at',time_a+interval '1 day','due_date',week+2),gen_random_uuid(),'test');
    raise exception 'blocked delivery accepted';
  exception when sqlstate 'PT422' then null;
  end;
  generated := public.workshop_create_booking(data || '{"name":"Another family member"}',gen_random_uuid(),'test');
  select id into cancelled from public.bookings where reference_number=(generated->>'reference')::bigint;
  perform public.workshop_update_booking(cancelled,null,true);
  if jsonb_array_length(public.workshop_search_bookings('workshop-test@example.org','history',1)) <> 1
    or jsonb_array_length(public.workshop_search_bookings('workshop-test@example.org','active',1)) <> 2
    or (select name from public.bookings where id=cancelled) <> 'Another family member' then
    raise exception 'shared contact history or cancellation was lost';
  end if;
  perform public.workshop_receive(booking,'[{"type":"ski","label":"9100001"},{"type":"snowboard","label":"9100002"}]');
  if (select snowboards from public.bookings where id=booking) <> 1 then raise exception 'received count did not change'; end if;
  if not (public.workshop_forecast(time_a)->'jobs' ? booking::text)
    or jsonb_array_length(public.workshop_search_bookings('workshop-test@example.org','planned',1)) <> 1
    or (public.workshop_overview()->>'planned')::integer <> 1
    or jsonb_array_length(public.workshop_queue('workshop-test@example.org','received')->'bookings') <> 1
    or (public.workshop_queue('workshop-test@example.org','received')->'bookings'->0->>'phone') is distinct from '0470000000'
    or (public.workshop_queue('workshop-test@example.org','received')->'bookings'->0->>'email') is distinct from 'workshop-test@example.org' then
    raise exception 'early receipt did not move from reservations to planning and work';
  end if;
  begin
    perform public.workshop_receive(another,'[{"type":"ski","label":"9100001"}]');
    raise exception 'label reused while active';
  exception when sqlstate 'PT409' then null;
  end;
  perform public.workshop_set_internal_notes(booking, '', 'Controleer de bindingen');
  if (public.workshop_queue('workshop-test@example.org','received')->'bookings'->0->>'internal_notes') is distinct from 'Controleer de bindingen'
    or (public.workshop_search_bookings('workshop-test@example.org','received',1)->0->>'internal_notes') is distinct from 'Controleer de bindingen' then
    raise exception 'internal note missing from admin views';
  end if;
  begin
    perform public.workshop_set_internal_notes(booking, '', 'Oude versie');
    raise exception 'stale internal note overwrote a newer note';
  exception when sqlstate 'PT409' then null;
  end;
  select id into first_item from public.booking_items where booking_id=booking and label='9100001';
  select id into second_item from public.booking_items where booking_id=booking and label='9100002';
  if public.workshop_item_status(first_item,'working') <> 'working'
    or jsonb_array_length(public.workshop_queue('workshop-test@example.org','working')->'bookings'->0->'items') <> 1 then
    raise exception 'working queue did not distinguish individual items';
  end if;
  if public.workshop_item_status(first_item,'ready') <> 'working' then raise exception 'booking became ready prematurely'; end if;
  if jsonb_array_length(public.workshop_queue('workshop-test@example.org','ready')->'bookings') <> 0 then
    raise exception 'partially finished booking appeared ready for pickup';
  end if;
  if public.workshop_item_status(second_item,'ready') <> 'ready' then raise exception 'booking did not become ready'; end if;
  if jsonb_array_length(public.workshop_queue('workshop-test@example.org','ready')->'bookings') <> 1
    or (public.workshop_overview()->>'ready_pickups')::integer <> 1
    or (public.workshop_queue('workshop-test@example.org','ready')->'bookings'->0->>'phone') is distinct from '0470000000' then
    raise exception 'ready booking missing from pickup queue';
  end if;
  begin
    perform public.workshop_customer_pickup(booking,grant_nonce,time_a + interval '1 day');
    raise exception 'blocked pickup accepted';
  exception when sqlstate 'PT422' then null;
  end;
  perform public.workshop_customer_pickup(booking,grant_nonce,time_a + interval '2 days');
  perform public.workshop_customer_pickup(booking,grant_nonce,time_a + interval '2 days');
  if (public.workshop_overview()->>'scheduled_pickups')::integer <> 1
    or jsonb_array_length(public.workshop_search_bookings('workshop-test@example.org','pickup-scheduled',1)) <> 1
    or (public.workshop_queue('workshop-test@example.org','ready')->'bookings'->0->>'pickup_at') is null then
    raise exception 'confirmed pickup missing from the admin agenda';
  end if;
  if (select count(*) from public.notifications where booking_id=booking) <> 3 then raise exception 'notification events missing or duplicated'; end if;
  select m into mail from public.workshop_claim_notifications(10) m where (m->>'booking_id')::uuid=booking and m->>'kind'='booked';
  if mail is null then raise exception 'outbox did not claim confirmation'; end if;
  if not exists (select 1 from public.notifications where booking_id=cancelled and last_error='superseded' and lease is null) then
    raise exception 'a cancelled booking still has a deliverable confirmation';
  end if;
  if exists (select 1 from public.workshop_claim_notifications(10) m where m->>'id'=mail->>'id') then raise exception 'duplicate claim'; end if;
  perform public.workshop_finish_notification((mail->>'id')::uuid,(mail->>'lease')::uuid,null,'retry');
  if not exists (select 1 from public.notifications where id=(mail->>'id')::uuid and status='pending' and next_attempt_at>statement_timestamp()) then
    raise exception 'outbox did not schedule retry';
  end if;
  perform public.workshop_item_status(first_item,'collected');
  if public.workshop_kpi_get()->'settings' is distinct from 'null'::jsonb then raise exception 'KPI unexpectedly configured'; end if;
  if exists (select 1 from public.workshop_kpi_pickups) then raise exception 'pickup before cutover counted'; end if;
  perform public.workshop_kpi_save(0,32,31,2000,2500,500);
  perform public.workshop_item_status(first_item,'collected');
  if (public.workshop_kpi_get()->>'new_skis')::integer <> 0 then raise exception 'historic pickup counted twice'; end if;
  if exists (select 1 from public.workshop_excel_exports where booking_id=booking) then
    raise exception 'partial pickup was queued for Excel';
  end if;
  if jsonb_array_length(public.workshop_queue('workshop-test@example.org','ready')->'bookings'->0->'items') <> 1 then
    raise exception 'collected item still visible in the open queue';
  end if;
  if public.workshop_item_status(second_item,'collected') <> 'collected' then raise exception 'booking did not become collected'; end if;
  perform public.workshop_item_status(second_item,'collected');
  if (public.workshop_kpi_get()->>'total_snowboards')::integer <> 32 or (public.workshop_kpi_get()->>'total_skis')::integer <> 32 then
    raise exception 'KPI pickup counted incorrectly';
  end if;
  if (public.workshop_kpi_get()->>'total_cents')::bigint <> 144500 then raise exception 'wrong KPI amount'; end if;
  declare entry_id uuid := gen_random_uuid(); cutoff text := public.workshop_kpi_get()->'settings'->>'cutover_at';
  begin
    perform public.workshop_kpi_add_extra(entry_id,'Test herstelling',750);
    perform public.workshop_kpi_add_extra(entry_id,'Test herstelling',750);
    if (public.workshop_kpi_get()->>'extra_total_cents')::bigint <> 1250 then raise exception 'duplicate manual entry'; end if;
    perform public.workshop_kpi_void_extra(entry_id);
    perform public.workshop_kpi_void_extra(entry_id);
    if (public.workshop_kpi_get()->>'extra_total_cents')::bigint <> 500 then raise exception 'manual correction incorrect'; end if;
    perform public.workshop_kpi_save(1,33,31,2000,2500,500);
    if public.workshop_kpi_get()->'settings'->>'cutover_at' is distinct from cutoff or (public.workshop_kpi_get()->>'total_snowboards')::integer <> 32 then raise exception 'editing reset historical count'; end if;
    begin
      perform public.workshop_kpi_save(1,33,31,2000,2500,500);
      raise exception 'stale settings accepted';
    exception when sqlstate 'PT409' then null;
    end;
  end;
  update public.bookings set status='collected' where id=booking;
  if (select count(*) from public.workshop_excel_exports where booking_id=booking) <> 1 then
    raise exception 'completed pickup did not create exactly one Excel export';
  end if;
  declare export_entry jsonb := public.workshop_claim_excel_export();
  begin
    if export_entry->>'booking_id' is distinct from booking::text or
      export_entry->>'skis' is distinct from '1' or export_entry->>'snowboards' is distinct from '1' then
      raise exception 'Excel export did not use received quantities';
    end if;
    perform public.workshop_finish_excel_export(booking,(export_entry->>'lease')::uuid,true);
    if not exists (select 1 from public.workshop_excel_exports where booking_id=booking and sent_at is not null) then
      raise exception 'Excel email acknowledgment was not recorded';
    end if;
  end;
  if jsonb_array_length(public.workshop_search_bookings('SM-' || (mail->'payload'->>'reference'),'history',1)->0->'collected_items') is distinct from 2 then
    raise exception 'collected items missing from reservation history';
  end if;
  perform public.workshop_finish_notification(n.id,n.lease,null,'retry')
    from public.notifications n where n.booking_id=booking and n.lease is not null;
  perform public.workshop_notifications_admin('anonymize',booking);
  if (public.workshop_kpi_get()->>'new_snowboards')::integer <> 1 then raise exception 'KPI lost during anonymization'; end if;
  if (select internal_notes from public.bookings where id=booking) is distinct from '' then
    raise exception 'anonymization retained an internal note';
  end if;
  if public.workshop_queue('','all')->'labels'->>0 is distinct from '9100003' then
    raise exception 'sticker numbering did not continue after collection';
  end if;
  begin
    perform public.workshop_receive(another,'[{"type":"ski","label":"9100001"}]');
    raise exception 'a collected numeric sticker was reused';
  exception when sqlstate 'PT409' then
    null;
  end;
  perform public.workshop_receive(another,'[{"type":"ski","label":"9100003"}]');
  if public.workshop_queue('','all')->'labels'->>0 is distinct from '9100004' then
    raise exception 'sticker counter did not advance after intake';
  end if;
  perform public.workshop_manage_planning('week-template', jsonb_build_object('sessions',jsonb_build_array(
    jsonb_build_object('start',time_a + interval '7 days','end',time_a + interval '7 days 3 hours'),
    jsonb_build_object('start',time_a + interval '12 days' - interval '8 hours','end',time_a + interval '12 days' - interval '3 hours'),
    jsonb_build_object('start',time_a + interval '13 days' - interval '8 hours','end',time_a + interval '13 days' - interval '3 hours')
  )));
  if (public.workshop_week(week+7)->>'total')::integer <> 26 then raise exception 'wrong exceptional capacity'; end if;
  insert into auth.users(id,email,email_confirmed_at)
  values ('7283595a-c957-4a05-adda-c4df6ba26c96','beheer@example.test',now());
  insert into public.admin_users(user_id) values ('7283595a-c957-4a05-adda-c4df6ba26c96');
  key := gen_random_uuid();
  data := data || jsonb_build_object('email','','drop_at',time_a + interval '7 days','due_date',week+8);
  generated := public.workshop_create_web_booking(data,key,'web-test');
  perform public.workshop_create_web_booking(data,key,'web-test');
  select id into booking from public.bookings where request_id=key;
  if (select count(*) from public.notifications where booking_id=booking) <> 1
     or not exists (select 1 from public.notifications where booking_id=booking and kind='admin_booked'
         and payload->>'email'='beheer@example.test' and not (payload ? 'name')) then
    raise exception 'expected one administrator notification and no customer mail for a phone-only web booking';
  end if;
  if not exists (select 1 from public.workshop_claim_notifications(10) n
    where n->>'kind'='admin_booked' and (n->>'booking_id')::uuid=booking) then
    raise exception 'administrator notification was not claimable while booking was planned';
  end if;
  begin
    perform public.workshop_admin_pickup(booking,time_a + interval '2 days',null);
    raise exception 'admin pickup accepted a booking that is not ready';
  exception when sqlstate 'PT409' then
    null;
  end;
  update public.bookings set status='ready' where id=booking returning status_nonce into grant_nonce;
  perform public.workshop_customer_pickup_with_notice(booking,grant_nonce,time_a + interval '2 days');
  perform public.workshop_customer_pickup_with_notice(booking,grant_nonce,time_a + interval '2 days');
  if (select count(*) from public.notifications where booking_id=booking and kind='admin_pickup') <> 1
     or exists (select 1 from public.notifications where booking_id=booking and kind='pickup') then
    raise exception 'phone-only pickup must create one administrator notification and no customer mail';
  end if;
  perform public.workshop_customer_pickup_with_notice(booking,grant_nonce,time_a + interval '2 days 30 minutes');
  select n into mail from public.workshop_claim_notifications(10) n
    where n->>'kind'='admin_pickup' and (n->>'booking_id')::uuid=booking;
  if (mail->'payload'->>'pickup')::timestamptz is distinct from time_a + interval '2 days 30 minutes'
     or not exists (select 1 from public.notifications where booking_id=booking and kind='admin_pickup'
       and last_error='superseded') then
    raise exception 'outdated pickup notice was not superseded';
  end if;
  update public.bookings set status_nonce=null where id=booking;
  perform public.workshop_admin_pickup(booking,time_a + interval '2 days',time_a + interval '2 days 30 minutes');
  perform public.workshop_admin_pickup(booking,time_a + interval '2 days',time_a + interval '2 days 30 minutes');
  if (select pickup_at from public.bookings where id=booking) is distinct from time_a + interval '2 days'
     or not (public.workshop_search_bookings('Workshop integration test','pickup-scheduled',1)
        @> jsonb_build_array(jsonb_build_object('id',booking))) then
    raise exception 'manually scheduled pickup did not appear in the agenda';
  end if;
  begin
    perform public.workshop_admin_pickup(booking,time_a + interval '2 days 30 minutes',null);
    raise exception 'admin pickup overwrote a newer selection';
  exception when sqlstate 'PT409' then
    null;
  end;
end $$;

do $$
begin
  if has_table_privilege('anon','public.bookings','SELECT') or has_table_privilege('authenticated','public.booking_items','SELECT')
    or has_function_privilege('anon','public.workshop_create_booking(jsonb,uuid,text)','EXECUTE')
    or has_function_privilege('authenticated','public.workshop_create_web_booking(jsonb,uuid,text)','EXECUTE')
    or has_function_privilege('authenticated','public.workshop_admin_pickup(uuid,timestamptz,timestamptz)','EXECUTE')
    or has_function_privilege('authenticated','public.workshop_overview()','EXECUTE')
    or has_function_privilege('authenticated','public.workshop_set_internal_notes(uuid,text,text)','EXECUTE')
    or has_function_privilege('anon','public.workshop_kpi_get()','EXECUTE')
    or has_function_privilege('authenticated','public.workshop_kpi_save(integer,integer,integer,integer,integer,bigint)','EXECUTE')
    or has_function_privilege('authenticated','public.workshop_kpi_add_extra(uuid,text,integer)','EXECUTE')
    or has_function_privilege('anon','public.workshop_kpi_void_extra(uuid)','EXECUTE')
    or has_table_privilege('authenticated','public.workshop_kpi_settings','SELECT')
    or has_table_privilege('anon','public.workshop_kpi_pickups','SELECT')
    or has_table_privilege('authenticated','public.workshop_kpi_extras','SELECT') then
    raise exception 'A privileged workshop table or procedure is accessible from the browser';
  end if;
end $$;
rollback;
