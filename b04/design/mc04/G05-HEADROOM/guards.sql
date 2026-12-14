-- G05 HEADROOM. Candidate only. Run before the two forward replacement
-- definitions in the same transaction. Never patch a ledger entry in place.
CREATE FUNCTION tre._require_current_headroom(
    subject text, t uuid, root uuid, action text, actor uuid, membership uuid, deadline timestamptz
) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE proof record; at_time timestamptz;
BEGIN
    -- Reuse 051 for grants, DENY precedence, delegation, caps and the
    -- transaction's verified subject. Do not mint another scope decision.
    SELECT * INTO STRICT proof FROM api._prove_scoped(subject,t,root,action);
    -- 008 and 051 also use statement_timestamp(), which is frozen across
    -- lock waits. Require the same unique live root membership by wall clock.
    at_time := clock_timestamp();
    IF proof.principal_id IS DISTINCT FROM actor
       OR (membership IS NOT NULL AND proof.membership_id IS DISTINCT FROM membership)
       OR (SELECT array_agg(m.id) FROM iam.membership m
            JOIN iam.scope_registry sc ON sc.tenant_id=m.tenant_id AND sc.id=m.scope_id
            WHERE m.tenant_id=t AND m.principal_id=actor AND m.scope_id=root AND sc.scope_kind='TENANT'
              AND m.valid_from<=at_time AND (m.valid_to IS NULL OR at_time<m.valid_to)
              AND sc.valid_from<=at_time AND (sc.valid_to IS NULL OR at_time<sc.valid_to))
          IS DISTINCT FROM ARRAY[proof.membership_id] THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    IF sas.live_synthetic_marker() IS NULL THEN
        RAISE EXCEPTION 'HELD: SYNTHETIC_CONTEXT_REQUIRED: % acts only inside a live synthetic isolation context (FIN-M1B-TRE-01)', action
            USING ERRCODE='55000';
    END IF;
    -- A historical receipt never renews a reservation. Check the business
    -- deadline only for a fresh ISSUE, never a RELEASE or historical read.
    IF deadline IS NOT NULL AND deadline<=clock_timestamp() THEN
        RAISE EXCEPTION 'commitment_expiry_not_future' USING ERRCODE='23514';
    END IF;
END $$;
ALTER FUNCTION tre._require_current_headroom(text,uuid,uuid,text,uuid,uuid,timestamptz) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION tre._require_current_headroom(text,uuid,uuid,text,uuid,uuid,timestamptz) FROM PUBLIC;

-- S11 can return a provisional result long before the calling transaction
-- commits. Check only the newly inserted TRE event. Never reinterpret older
-- receipts on replay or restore, or change the D33 final-set triggers.
CREATE FUNCTION api._check_current_commitment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
DECLARE ctx text := current_setting('c10.aud_tenant',true);
        src record; action text;
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM api._aud_context(NEW.tenant_id);
    SELECT p.auth_subject, o.actor_id, c.expires_at INTO STRICT src
      FROM ops.occurrence o
      JOIN iam.principal p ON p.id=o.actor_id
      JOIN tre.spend_commitment c ON c.tenant_id=o.tenant_id AND c.id=NEW.commitment_id
     WHERE o.tenant_id=NEW.tenant_id AND o.id=NEW.occurrence_id;
    action := CASE NEW.event_kind WHEN 'ISSUE' THEN 'ReserveHeadroom' ELSE 'ReleaseCommitment' END;
    PERFORM tre._require_current_headroom(src.auth_subject, NEW.tenant_id, mdm._tenant_root(NEW.tenant_id),
        action, src.actor_id, NULL, CASE WHEN NEW.event_kind='ISSUE' THEN src.expires_at END);
    PERFORM set_config('c10.aud_tenant',coalesce(ctx,''),true);
    RETURN NULL;
END $$;
ALTER FUNCTION api._check_current_commitment() OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._check_current_commitment() FROM PUBLIC;

CREATE CONSTRAINT TRIGGER final_current_commitment AFTER INSERT ON tre.commitment_event
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.event_kind IN ('ISSUE','RELEASE'))
    EXECUTE FUNCTION api._check_current_commitment();
