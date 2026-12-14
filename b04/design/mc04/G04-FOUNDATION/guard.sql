-- G04 FOUNDATION, private candidate for the pinned 084 writer.
-- 052 opens these requests only at tenant root. Preserve Q06's tripwire.
CREATE FUNCTION fin._require_chart_authority(
    subject text, t uuid, root uuid, actor uuid, member_id uuid, marker uuid,
    entity uuid, definition uuid, approval uuid
) RETURNS void LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE proof record; moment timestamptz;
BEGIN
    -- Do not mint another decision. 051 owns DENY, delegation and caps.
    -- 008 counts even overlapping inactive memberships at statement start.
    -- Repeat that uniqueness check at the database clock after waiting.
    SELECT * INTO STRICT proof FROM api._prove_scoped(subject,t,root,'PublishChartOfAccounts');
    moment := clock_timestamp();
    IF proof.principal_id IS DISTINCT FROM actor OR proof.membership_id IS DISTINCT FROM member_id
       OR NOT EXISTS (
           SELECT FROM iam.membership m
           JOIN iam.scope_registry s ON (s.tenant_id,s.id)=(m.tenant_id,m.scope_id)
           WHERE m.tenant_id=t AND m.principal_id=actor AND m.scope_id=root AND s.scope_kind='TENANT'
             AND m.valid_from<=moment AND (m.valid_to IS NULL OR moment<m.valid_to)
             AND s.valid_from<=moment AND (s.valid_to IS NULL OR moment<s.valid_to)
           HAVING count(*)=1 AND bool_and(m.id=member_id AND m.state='ACTIVE')
       ) OR marker IS NULL OR sas.live_synthetic_marker() IS DISTINCT FROM marker THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
    -- Historical replay checks current authority without readopting a
    -- spent approval or treating an old definition as a new publication.
    IF approval IS NULL THEN RETURN; END IF;
    IF NOT EXISTS (SELECT FROM org.legal_entity e WHERE e.tenant_id=t AND e.id=entity
                      AND e.state='ACTIVE' AND e.effective_from<=moment) THEN
        RAISE EXCEPTION 'HELD: legal entity not ACTIVE' USING ERRCODE='55000';
    END IF;
    IF NOT EXISTS (SELECT FROM pol.registered_definition d WHERE d.tenant_id=t AND d.id=definition
                     AND d.scope_id=root AND d.family_key='account_definition_ref'
                     AND d.schema_version='b04.chart_of_accounts.r1' AND d.effective_from<=moment
                     AND (d.effective_to IS NULL OR clock_timestamp()<d.effective_to)) THEN
        RAISE EXCEPTION 'account_definition_not_current' USING ERRCODE='23514';
    END IF;
    IF NOT EXISTS (SELECT FROM pol.review_intent_binding b WHERE b.tenant_id=t AND b.request_id=approval
                     AND b.scope_id=root AND b.intent_key='PublishChartOfAccounts'
                     AND b.mode='APPLY_AFTER_REVIEW' AND b.valid_until>clock_timestamp()) THEN
        RAISE EXCEPTION 'review_window_closed' USING ERRCODE='23514';
    END IF;
END $$;
ALTER FUNCTION fin._require_chart_authority(text,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION fin._require_chart_authority(text,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid) FROM PUBLIC;
