-- Run after verifying the destination environment and creating both Vault entries.
do $$
begin
  if not exists (
    select 1 from vault.decrypted_secrets
    where name = 'workshop_cron_url' and decrypted_secret ~ '^https://[^/]+/api/workshop-notifications$'
  ) or not exists (
    select 1 from vault.decrypted_secrets where name = 'workshop_cron_secret' and length(decrypted_secret) >= 16
  ) then
    raise exception 'Set the workshop cron URL and secret in Vault first';
  end if;
end
$$;

select cron.schedule('speedmakers-notification-outbox', '*/10 * * * *', $job$
  select net.http_get(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'workshop_cron_url'),
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'workshop_cron_secret')
    ),
    timeout_milliseconds := 20000
  );
$job$);
