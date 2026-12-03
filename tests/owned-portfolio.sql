-- Source 07E15 tables 416/417, class history 387 and tenant POL review 316.
DO $$
DECLARE tab regclass; guard record;
BEGIN
    FOREACH tab IN ARRAY ARRAY['sas.owned_portfolio'::regclass,'sas.owned_portfolio_membership'::regclass,
                               'sas.tenant_class_history'::regclass] LOOP
        SELECT relrowsecurity,relforcerowsecurity,relacl INTO guard FROM pg_class WHERE oid=tab;
        IF NOT guard.relrowsecurity OR NOT guard.relforcerowsecurity OR EXISTS (
            SELECT FROM aclexplode(coalesce(guard.relacl,acldefault('r',current_user::regrole))) WHERE grantee=0
        ) THEN RAISE EXCEPTION 'public or unisolated ownership storage %',tab; END IF;
    END LOOP;
END $$;
