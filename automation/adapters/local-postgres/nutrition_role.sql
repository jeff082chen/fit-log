BEGIN;
CREATE ROLE nutrition_agent LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO nutrition_agent;
GRANT SELECT(user_id,nutrition_targets) ON public.settings TO nutrition_agent;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.food_logs,public.food_gaps TO nutrition_agent;
GRANT USAGE ON SEQUENCE public.food_logs_id_seq,public.food_gaps_id_seq TO nutrition_agent;
DO $$ DECLARE owner_id uuid; t text; BEGIN
SELECT user_id INTO STRICT owner_id FROM public.settings;
EXECUTE format('CREATE POLICY nutrition_target ON public.settings FOR SELECT TO nutrition_agent USING(user_id=%L)',owner_id);
FOREACH t IN ARRAY ARRAY['food_logs','food_gaps'] LOOP
EXECUTE format('CREATE POLICY nutrition_owner ON public.%I FOR ALL TO nutrition_agent USING(user_id=%L) WITH CHECK(user_id=%L)',t,owner_id,owner_id);
END LOOP;END $$;
COMMIT;
