select cron.schedule('clipweave-director-recovery','* * * * *',$schedule$
select net.http_get(
 url := 'https://www.clipweave.xyz/api/cron/director-jobs',
 headers := '{"Content-Type":"application/json"}'::jsonb,
 timeout_milliseconds := 60000
);
$schedule$);
