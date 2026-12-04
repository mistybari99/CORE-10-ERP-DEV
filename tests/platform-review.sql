DO $test$
DECLARE
    relation regclass;
BEGIN
    FOREACH relation IN ARRAY ARRAY['sas.activation_scope_registry'::regclass,
                                     'sas.platform_activation_review'::regclass] LOOP
        IF NOT EXISTS (SELECT FROM pg_class WHERE oid=relation AND relrowsecurity AND relforcerowsecurity)
           OR has_table_privilege('public',relation,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') THEN
            RAISE EXCEPTION 'platform review data is exposed: %',relation;
        END IF;
    END LOOP;
END $test$;
