-- UI-11 (PROVISIONAL, UNNUMBERED: the Lead assigns the migration number at integration). CORE 10 UI thread, slice B02-G.
-- Read-only: the workspace's enrolled devices (054 T/154) for the "Devices" screen: each device with its holder, state, validity and, once
-- revoked, the revocation's reason, time, queue disposition and remote-wipe claim; and the caller's own person id (a device is enrolled
-- only by its own holder, 054 RT-4).
-- Same rules as UI-01..UI-10: SECURITY DEFINER owned by c10_definer, 040 subject binding, READ COMMITTED, writes nothing, exact tenant root,
-- EXECUTE for c10_app_writer only, refusal 42501 'authority held'. The audit tenant context (049 H2) is set for the read and restored on
-- return. Rows carry no provider subject, payload hash or idempotency key. The public-key fingerprint is shown by its first 12 characters
-- only (enough to tell devices apart; it is a public value, never a private key).

-- Gate: EnrollDevice or RevokeDevice at exactly this scope (the 054 writers' own actions; api._prove_scoped inserts nothing).
-- Rows (kind):
--   SELF    the caller's own person id (principal_id) and whether they are a current member (holds_role = true).
--   DEVICE  iam.enrolled_device: id, principal_id (holder), device_key, fingerprint_prefix, state (ACTIVE | REVOKED), version,
--           valid_from, valid_to, revoked_at, own_device (the caller is the holder), and from its REVOKE revision (if any): reason,
--           queue_disposition (PRESERVED_FOR_REVIEW), remote_wipe (NOT_CLAIMED).
CREATE FUNCTION api.ui_devices(p_subject text, p_tenant uuid, p_scope uuid)
RETURNS TABLE (kind text, id uuid, principal_id uuid, device_key text, fingerprint_prefix text, state text, version bigint, valid_from timestamptz,
               valid_to timestamptz, revoked_at timestamptz, own_device boolean, reason text, queue_disposition text, remote_wipe text, created_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); ok boolean := false; a text; m record;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR NOT EXISTS (SELECT FROM iam.scope_registry s WHERE s.tenant_id=p_tenant AND s.id=p_scope AND s.scope_kind='TENANT') THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    FOREACH a IN ARRAY ARRAY['EnrollDevice','RevokeDevice'] LOOP
        BEGIN PERFORM api._prove_scoped(p_subject, p_tenant, p_scope, a); ok := true; EXIT; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    IF NOT ok THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO m FROM iam._tenant_actor(p_subject, p_tenant);
    PERFORM api._aud_context(p_tenant);
    RETURN QUERY
      SELECT 'SELF'::text, NULL::uuid, m.principal_id, NULL::text, NULL::text, NULL::text, NULL::bigint, NULL::timestamptz, NULL::timestamptz,
             NULL::timestamptz, true, NULL::text, NULL::text, NULL::text, NULL::timestamptz
       WHERE m.principal_id IS NOT NULL
      UNION ALL
      SELECT 'DEVICE', d.id, d.principal_id, d.device_key, left(d.public_key_fingerprint::text, 12), d.state, d.version, d.valid_from, d.valid_to,
             d.revoked_at, d.principal_id = m.principal_id, r.reason, r.queue_disposition, r.remote_wipe, d.created_at
        FROM iam.enrolled_device d
        LEFT JOIN iam.device_revision r ON r.tenant_id=d.tenant_id AND r.device_id=d.id AND r.kind='REVOKE'
       WHERE d.tenant_id=p_tenant;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
ALTER FUNCTION api.ui_devices(text, uuid, uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.ui_devices(text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.ui_devices(text, uuid, uuid) TO c10_app_writer;
