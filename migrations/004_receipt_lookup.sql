-- Private read-only building block. Callers must independently recheck authority
-- before any lookup. B01 has no command writer, public RPC or service role grant.
CREATE FUNCTION ops.replay_receipt(
    p_tenant uuid, p_actor uuid, p_scope uuid, p_action text, p_contract text,
    p_key text, p_hash text, p_occurrence uuid
) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = pg_catalog
AS $body$
DECLARE existing ops.command_receipt%ROWTYPE;
BEGIN
    SELECT * INTO existing FROM ops.command_receipt
        WHERE tenant_id=p_tenant AND action_key=p_action AND idempotency_key=p_key;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF existing.actor_id IS DISTINCT FROM p_actor OR existing.scope_id IS DISTINCT FROM p_scope THEN
        RAISE EXCEPTION 'scope_denied' USING ERRCODE='42501';
    END IF;
    IF existing.payload_hash IS DISTINCT FROM p_hash OR
       existing.contract_version IS DISTINCT FROM p_contract OR
       existing.occurrence_id IS DISTINCT FROM p_occurrence THEN
        RAISE EXCEPTION 'duplicate_conflict' USING ERRCODE='22023';
    END IF;
    RETURN existing.id;
END
$body$;

REVOKE ALL ON FUNCTION ops.replay_receipt(uuid,uuid,uuid,text,text,text,text,uuid) FROM PUBLIC;
