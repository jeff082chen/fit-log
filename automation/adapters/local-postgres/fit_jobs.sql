begin;
create role fit_report login noinherit;
alter role fit_report set default_transaction_read_only=on;
grant usage on schema public,garmin to fit_report;
do $$ declare t record; owner_id uuid; begin
 select user_id into strict owner_id from public.settings;
 for t in select schemaname,tablename from pg_tables where schemaname in ('public','garmin') loop
 execute format('grant select on %I.%I to fit_report',t.schemaname,t.tablename);
 execute format('create policy fit_read on %I.%I for select to fit_report using (user_id=%L)',t.schemaname,t.tablename,owner_id);
 end loop;
end $$;
commit;
