BEGIN;
CREATE ROLE garmin_sync LOGIN NOINHERIT;
GRANT USAGE ON SCHEMA public,garmin TO garmin_sync;
GRANT SELECT(user_id) ON public.settings TO garmin_sync;
GRANT SELECT,INSERT,UPDATE ON garmin.daily TO garmin_sync;
GRANT EXECUTE ON FUNCTION garmin.sync_days(uuid,jsonb) TO garmin_sync;
DO $$ DECLARE owner_id uuid; BEGIN
 SELECT user_id INTO STRICT owner_id FROM public.settings;
 EXECUTE format('CREATE POLICY garmin_owner ON public.settings FOR SELECT TO garmin_sync USING(user_id=%L)',owner_id);
 EXECUTE format('CREATE POLICY garmin_owner ON garmin.daily TO garmin_sync USING(user_id=%L) WITH CHECK(user_id=%L)',owner_id,owner_id);
END $$;
COMMIT;
