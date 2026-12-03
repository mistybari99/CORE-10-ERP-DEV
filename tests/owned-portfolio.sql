-- Source 07E15 tables 416/417, class history 387 and tenant POL review 316.
DO $$
DECLARE tab regclass; lookup regprocedure; guard record;
BEGIN
    FOREACH tab IN ARRAY ARRAY['sas.owned_portfolio'::regclass,'sas.owned_portfolio_membership'::regclass,
                               'sas.tenant_class_history'::regclass] LOOP
        SELECT relrowsecurity,relforcerowsecurity,relacl INTO guard FROM pg_class WHERE oid=tab;
        IF NOT guard.relrowsecurity OR NOT guard.relforcerowsecurity OR EXISTS (
            SELECT FROM aclexplode(coalesce(guard.relacl,acldefault('r',current_user::regrole))) WHERE grantee=0
        ) THEN RAISE EXCEPTION 'public or unisolated ownership storage %',tab; END IF;
    END LOOP;
    FOREACH lookup IN ARRAY ARRAY['sas.current_ownership_grant(uuid)'::regprocedure,
                                  'sas.owned_membership_basis(uuid,uuid,uuid,uuid)'::regprocedure] LOOP
        SELECT prosecdef,proacl,proowner INTO guard FROM pg_proc WHERE oid=lookup;
        IF guard.prosecdef OR EXISTS (
            SELECT FROM aclexplode(coalesce(guard.proacl,acldefault('f',guard.proowner))) WHERE grantee=0
        ) THEN RAISE EXCEPTION 'public or privileged ownership projection %',lookup; END IF;
    END LOOP;
END $$;
