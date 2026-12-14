-- G-FIN-02 / B04-S7-MD1, provisional 082. MC04-PUR-DEMAND-r1.
-- FROM_MASTER 073 purchase_request, 038/042/050 hierarchy, 051 authority,
-- 061/062 units and catalog. MC04_CORRECTION synthetic nonmonetary successor.
-- Preserve the exact wire time for the request hash (including its offset).
CREATE TABLE pur.manual_demand (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    entity_id uuid NOT NULL,
    site_id uuid NOT NULL,
    requester_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 4000 AND reason !~ '^[[:space:]]|[[:space:]]$'),
    needed_at timestamptz NOT NULL CHECK (isfinite(needed_at)),
    needed_at_wire text NOT NULL,
    line_count integer NOT NULL CHECK (line_count BETWEEN 1 AND 1000),
    occurrence_id uuid NOT NULL,
    command_receipt_id uuid NOT NULL,
    digest char(64) NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
    synthetic_marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    mode text NOT NULL CHECK (mode='SYNTHETIC_MANUAL'),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at) AND created_at<=needed_at),
    UNIQUE (tenant_id,id),
    UNIQUE (tenant_id,occurrence_id),
    UNIQUE (tenant_id,command_receipt_id),
    UNIQUE (tenant_id,authority_decision_id),
    FOREIGN KEY (tenant_id,entity_id) REFERENCES org.legal_entity(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,site_id) REFERENCES org.site(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,authority_decision_id) REFERENCES iam.scope_decision(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,occurrence_id) REFERENCES ops.occurrence(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,command_receipt_id) REFERENCES ops.command_receipt(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX manual_demand_entity ON pur.manual_demand(tenant_id,entity_id);
CREATE INDEX manual_demand_site ON pur.manual_demand(tenant_id,site_id);
CREATE INDEX manual_demand_requester ON pur.manual_demand(requester_id);
CREATE INDEX manual_demand_marker ON pur.manual_demand(synthetic_marker_id);

-- 073 had CHECK(false). Only a typed manual source can satisfy the replacement.
ALTER TABLE pur.purchase_request
    DROP CONSTRAINT purchase_request_unadmitted,
    DROP CONSTRAINT purchase_request_demand_ref_kind_check,
    ALTER COLUMN demand_ref SET NOT NULL,
    ALTER COLUMN demand_ref_kind SET NOT NULL,
    ADD COLUMN manual_demand_id uuid NOT NULL,
    ADD COLUMN needed_at timestamptz NOT NULL,
    ADD COLUMN reason text NOT NULL,
    ADD COLUMN occurrence_id uuid NOT NULL,
    ADD COLUMN synthetic_marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    ADD UNIQUE (tenant_id,manual_demand_id),
    ADD UNIQUE (tenant_id,occurrence_id),
    ADD FOREIGN KEY (tenant_id,manual_demand_id) REFERENCES pur.manual_demand(tenant_id,id) ON DELETE RESTRICT,
    ADD FOREIGN KEY (tenant_id,occurrence_id) REFERENCES ops.occurrence(tenant_id,id) ON DELETE RESTRICT,
    ADD CONSTRAINT purchase_request_manual_only CHECK (
        demand_ref_kind='pur.manual_demand' AND demand_ref=manual_demand_id
        AND state='REQUESTED' AND version=1 AND created_at=requested_at AND updated_at=requested_at
        AND isfinite(needed_at) AND requested_at<=needed_at);
CREATE INDEX purchase_request_marker ON pur.purchase_request(synthetic_marker_id);

CREATE TABLE pur.purchase_request_line (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    purchase_request_id uuid NOT NULL,
    line_no integer NOT NULL CHECK (line_no BETWEEN 1 AND 1000),
    item_id uuid NOT NULL,
    uom_id uuid NOT NULL,
    qty numeric(38,12) NOT NULL CHECK (qty>0 AND qty<'Infinity'::numeric),
    description text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 1000 AND description !~ '^[[:space:]]|[[:space:]]$'),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    UNIQUE (tenant_id,id),
    UNIQUE (tenant_id,purchase_request_id,line_no),
    FOREIGN KEY (tenant_id,purchase_request_id) REFERENCES pur.purchase_request(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,item_id) REFERENCES mdm.item(tenant_id,id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id,uom_id) REFERENCES mdm.unit(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX purchase_request_line_item ON pur.purchase_request_line(tenant_id,item_id);
CREATE INDEX purchase_request_line_unit ON pur.purchase_request_line(tenant_id,uom_id);

CREATE FUNCTION pur.guard_manual_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF current_user <> 'c10_definer' THEN
        RAISE EXCEPTION 'HELD: %.% is produced only by its B04 S7 writer (D-30)', TG_TABLE_SCHEMA, TG_TABLE_NAME USING ERRCODE='55000';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pur.guard_manual_insert() FROM PUBLIC;
CREATE TRIGGER guard_b04_producer BEFORE INSERT ON pur.manual_demand FOR EACH ROW EXECUTE FUNCTION pur.guard_manual_insert();
CREATE TRIGGER guard_b04_producer BEFORE INSERT ON pur.purchase_request FOR EACH ROW EXECUTE FUNCTION pur.guard_manual_insert();
CREATE TRIGGER guard_b04_producer BEFORE INSERT ON pur.purchase_request_line FOR EACH ROW EXECUTE FUNCTION pur.guard_manual_insert();
CREATE TRIGGER preserve_manual_demand BEFORE UPDATE OR DELETE OR TRUNCATE ON pur.manual_demand
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER preserve_purchase_request_line BEFORE UPDATE OR DELETE OR TRUNCATE ON pur.purchase_request_line
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
-- A second key cannot attach another manual receipt to this occurrence.
CREATE UNIQUE INDEX manual_demand_receipt_once ON ops.command_receipt(tenant_id,occurrence_id)
    WHERE action_key='RecordPurchaseRequestSynthetic';
CREATE TRIGGER preserve_manual_receipt BEFORE UPDATE OR DELETE ON ops.command_receipt FOR EACH ROW
    WHEN (OLD.action_key='RecordPurchaseRequestSynthetic') EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER preserve_manual_occurrence BEFORE UPDATE OR DELETE ON ops.occurrence FOR EACH ROW
    WHEN (OLD.origin_namespace='pur.purchase_request') EXECUTE FUNCTION iam.reject_identity_retarget();

ALTER TABLE pur.manual_demand ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE pur.purchase_request_line ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
REVOKE ALL ON pur.manual_demand,pur.purchase_request_line FROM PUBLIC;
GRANT SELECT,INSERT ON pur.manual_demand,pur.purchase_request_line TO c10_definer;
GRANT INSERT ON pur.purchase_request TO c10_definer;
ALTER POLICY c10_definer_select ON pur.purchase_request USING (tenant_id=aud.rls_tenant() AND synthetic_marker_id=sas.live_synthetic_marker());
CREATE POLICY c10_definer_insert ON pur.purchase_request FOR INSERT TO c10_definer
    WITH CHECK (tenant_id=aud.rls_tenant() AND synthetic_marker_id=sas.live_synthetic_marker());
CREATE POLICY c10_definer_select ON pur.manual_demand FOR SELECT TO c10_definer
    USING (tenant_id=aud.rls_tenant() AND synthetic_marker_id=sas.live_synthetic_marker());
CREATE POLICY c10_definer_insert ON pur.manual_demand FOR INSERT TO c10_definer
    WITH CHECK (tenant_id=aud.rls_tenant() AND synthetic_marker_id=sas.live_synthetic_marker());
-- A line is visible only through its marker-bound, forced-RLS parent.
CREATE POLICY c10_definer_select ON pur.purchase_request_line FOR SELECT TO c10_definer USING (
    tenant_id=aud.rls_tenant() AND EXISTS (SELECT FROM pur.purchase_request r
      WHERE (r.tenant_id,r.id)=(purchase_request_line.tenant_id,purchase_request_line.purchase_request_id)));
CREATE POLICY c10_definer_insert ON pur.purchase_request_line FOR INSERT TO c10_definer WITH CHECK (
    tenant_id=aud.rls_tenant() AND EXISTS (SELECT FROM pur.purchase_request r
      WHERE (r.tenant_id,r.id)=(purchase_request_line.tenant_id,purchase_request_line.purchase_request_id)));

-- A unique position inside a fixed range. Once the deferred proof has counted
-- every position, no subsequent transaction can append even one line.
CREATE FUNCTION pur.check_manual_position() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NOT EXISTS (SELECT FROM pur.purchase_request r JOIN pur.manual_demand d
        ON (d.tenant_id,d.id)=(r.tenant_id,r.manual_demand_id)
        WHERE (r.tenant_id,r.id)=(NEW.tenant_id,NEW.purchase_request_id)
          AND NEW.line_no<=d.line_count AND NEW.created_at=r.requested_at) THEN
        RAISE EXCEPTION 'manual_demand_line_outside_request' USING ERRCODE='23514';
    END IF;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION pur.check_manual_position() FROM PUBLIC;
CREATE TRIGGER manual_position AFTER INSERT ON pur.purchase_request_line FOR EACH ROW EXECUTE FUNCTION pur.check_manual_position();

-- Use actual site lifecycle, current business association and the complete
-- 051 chain. The clock must advance beyond statement_timestamp() after waits.
CREATE FUNCTION pur.require_manual_authority(p_subject text,p_tenant uuid,p_entity uuid,p_site uuid,
    p_scope uuid,p_member uuid,p_marker uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE at timestamptz;
BEGIN
    IF p_marker IS NULL OR sas.live_synthetic_marker() IS DISTINCT FROM p_marker THEN
        RAISE EXCEPTION 'HELD: MANUAL_DEMAND_SYNTHETIC_ONLY: live isolation required' USING ERRCODE='55000';
    END IF;
    PERFORM sas.resource_admission('RecordPurchaseRequestSynthetic');
    at := clock_timestamp();
    IF NOT EXISTS (
        SELECT FROM org.site s JOIN iam.scope_registry leaf
          ON (leaf.tenant_id,leaf.business_id,leaf.site_id)=(s.tenant_id,s.business_id,s.id)
        JOIN org.business_entity be ON (be.tenant_id,be.business_id,be.entity_id)=(s.tenant_id,s.business_id,leaf.entity_id)
        WHERE (s.tenant_id,s.id,leaf.entity_id,leaf.id)=(p_tenant,p_site,p_entity,p_scope)
          AND leaf.scope_kind='SITE' AND be.association_period @> at AND org.site_state(p_tenant,p_site,at)='ACTIVE'
    ) OR NOT EXISTS (
        SELECT FROM iam.scope_chain(p_tenant,p_scope) c
        JOIN iam.scope_registry s ON (s.tenant_id,s.id)=(p_tenant,c.scope_id)
        HAVING count(*)=4 AND bool_and(s.valid_from<=at AND (s.valid_to IS NULL OR at<s.valid_to))
    ) OR NOT EXISTS (
        SELECT FROM iam.membership m WHERE m.tenant_id=p_tenant AND m.id=p_member AND m.state='ACTIVE'
          AND m.valid_from<=at AND (m.valid_to IS NULL OR at<m.valid_to)
    ) THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    IF NOT EXISTS (SELECT FROM api._prove_scoped(p_subject,p_tenant,p_scope,'RecordPurchaseRequestSynthetic') a
                   WHERE a.membership_id=p_member) THEN
        RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
    END IF;
END $$;
REVOKE ALL ON FUNCTION pur.require_manual_authority(text,uuid,uuid,uuid,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pur.require_manual_authority(text,uuid,uuid,uuid,uuid,uuid,uuid) TO c10_definer;

-- 062's receipt identifies the actual catalog registration, not an inventory
-- classification. Units and items are immutable here; no conversion is inferred.
CREATE FUNCTION pur.require_manual_items(p_tenant uuid,p_marker uuid,p_lines jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE violation text;
BEGIN
    SELECT CASE WHEN i.id IS NULL OR u.id IS NULL OR c.id IS NULL OR o.id IS NULL THEN 'unknown'
                WHEN i.kind<>'GOODS' THEN 'kind' ELSE 'precision' END INTO violation
      FROM jsonb_array_elements(p_lines) WITH ORDINALITY l(v,n)
      LEFT JOIN mdm.item i ON (i.tenant_id,i.id,i.base_uom_id)=(p_tenant,(v->>'item_id')::uuid,(v->>'uom_id')::uuid) AND i.state='ACTIVE'
      LEFT JOIN mdm.unit u ON (u.tenant_id,u.id,u.synthetic_marker_id)=(i.tenant_id,i.base_uom_id,p_marker)
      LEFT JOIN ops.command_receipt c ON (c.tenant_id,c.id)=(i.tenant_id,i.command_receipt_id)
        AND c.action_key='RegisterItem' AND c.scope_id=mdm._tenant_root(p_tenant)
        AND c.contract_version='0.4-semantic-audit-candidate' AND c.state='RECORDED'
        AND c.committed_at IS NULL AND c.effect_refs='[]'
        AND c.result_projection=jsonb_build_object('item_id',i.id,'variant_id',NULL,'tracking_state','UNKNOWN')
        AND c.result_hash=api._payload_hash(c.result_projection)
        AND c.payload_hash=api._payload_hash(jsonb_build_object('action','RegisterItem','tenant_id',p_tenant,'request',
            jsonb_build_object('item_name',i.name,'item_kind',i.kind,'base_uom_id',i.base_uom_id)))
      LEFT JOIN ops.occurrence o ON (o.tenant_id,o.id,o.actor_id,o.payload_hash)=(p_tenant,c.occurrence_id,c.actor_id,c.payload_hash)
        AND o.origin_namespace='mdm.item' AND o.origin_id=i.id::text AND o.state='RECORDED'
     WHERE o.id IS NULL OR u.id IS NULL OR i.kind<>'GOODS' OR scale((v->>'qty')::numeric)>u.precision
     ORDER BY n LIMIT 1;
    IF violation='unknown' THEN RAISE EXCEPTION 'manual_demand_item_or_base_unit_unknown' USING ERRCODE='23503';
    ELSIF violation='kind' THEN
        RAISE EXCEPTION 'HELD: MANUAL_DEMAND_ITEM_KIND: requires a qualified catalog kind under a reviewed successor to MC04-PUR-DEMAND-r1' USING ERRCODE='55000';
    ELSIF violation='precision' THEN RAISE EXCEPTION 'manual_demand_unit_precision' USING ERRCODE='23514'; END IF;
END $$;
REVOKE ALL ON FUNCTION pur.require_manual_items(uuid,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pur.require_manual_items(uuid,uuid,jsonb) TO c10_definer;

-- One deferred proof per demand. Rebuild the exact ordered payload, including
-- canonical decimal strings, under forced RLS. No caller-supplied mode flag.
CREATE FUNCTION api._check_manual_demand() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE ctx text:=current_setting('c10.aud_tenant',true); r pur.purchase_request; c ops.command_receipt;
        who text; member uuid; lines jsonb; h char(64); t uuid:=NEW.tenant_id;
BEGIN
    PERFORM api._aud_context(t);
    SELECT * INTO r FROM pur.purchase_request x WHERE (x.tenant_id,x.manual_demand_id)=(t,NEW.id);
    SELECT * INTO c FROM ops.command_receipt x WHERE (x.tenant_id,x.id)=(t,NEW.command_receipt_id);
    SELECT p.auth_subject,d.membership_id INTO who,member FROM iam.scope_decision d JOIN iam.principal p ON p.id=d.principal_id
      WHERE (d.tenant_id,d.id,d.scope_id,d.principal_id,d.action_key)=(t,NEW.authority_decision_id,c.scope_id,NEW.requester_id,'RecordPurchaseRequestSynthetic')
        AND d.allowed AND d.decided_at<=NEW.created_at;
    IF who IS NULL OR r.id IS NULL OR c.id IS NULL OR
       (r.entity_id,r.site_id,r.requester_id,r.reason,r.needed_at,r.occurrence_id,r.requested_at,r.synthetic_marker_id)
        IS DISTINCT FROM (NEW.entity_id,NEW.site_id,NEW.requester_id,NEW.reason,NEW.needed_at,NEW.occurrence_id,NEW.created_at,NEW.synthetic_marker_id)
       OR iam._ts(NEW.needed_at_wire) IS DISTINCT FROM NEW.needed_at THEN
        RAISE EXCEPTION 'manual_demand_header_mismatch' USING ERRCODE='23514';
    END IF;
    SELECT jsonb_agg(jsonb_build_object('line_no',l.line_no,'item_id',l.item_id,'uom_id',l.uom_id,
              'description',l.description,'qty',trim_scale(l.qty)::text) ORDER BY l.line_no)
      INTO lines FROM pur.purchase_request_line l WHERE (l.tenant_id,l.purchase_request_id)=(t,r.id);
    IF jsonb_array_length(lines) IS DISTINCT FROM NEW.line_count THEN
        RAISE EXCEPTION 'manual_demand_incomplete' USING ERRCODE='23514';
    END IF;
    h:=api._payload_hash(jsonb_build_object('action','RecordPurchaseRequestSynthetic','tenant_id',t,'scope_id',c.scope_id,
        'request',jsonb_build_object('entity_id',r.entity_id,'site_id',r.site_id,'reason',r.reason,
        'needed_at',NEW.needed_at_wire,'lines',lines)));
    IF h<>NEW.digest OR c.payload_hash<>h OR c.action_key<>'RecordPurchaseRequestSynthetic'
       OR c.contract_version<>'MC04-PUR-DEMAND-r1' OR c.state<>'RECORDED' OR c.actor_id<>r.requester_id
       OR c.occurrence_id IS DISTINCT FROM r.occurrence_id OR c.created_at<>r.requested_at
       OR c.committed_at IS NOT NULL OR c.effect_refs<>'[]' OR c.request_ref IS NOT NULL
       OR c.result_projection IS DISTINCT FROM jsonb_build_object('purchase_request_id',r.id,'manual_demand_id',NEW.id,'state',r.state)
       OR c.result_hash IS DISTINCT FROM api._payload_hash(c.result_projection)
       OR NOT EXISTS (SELECT FROM ops.occurrence o WHERE (o.tenant_id,o.id,o.actor_id,o.payload_hash,o.occurred_at)=
            (t,r.occurrence_id,r.requester_id,h,r.requested_at) AND o.origin_namespace='pur.purchase_request'
            AND o.origin_id=r.id::text AND o.state='RECORDED')
       OR NOT EXISTS (SELECT FROM aud.audit_record a WHERE (a.tenant_id,a.occurrence_id,a.actor_id,a.scope_id,a.payload_hash)=
            (t,r.occurrence_id,r.requester_id,c.scope_id,h) AND a.action_key=c.action_key
            AND a.subject_table='pur.purchase_request' AND a.subject_id=r.id)
       OR EXISTS (SELECT FROM ops.committed_effect_slot s WHERE (s.tenant_id,s.occurrence_id)=(t,r.occurrence_id)) THEN
        RAISE EXCEPTION 'manual_demand_lineage_mismatch' USING ERRCODE='23514';
    END IF;
    PERFORM pur.require_manual_items(t,NEW.synthetic_marker_id,lines);
    PERFORM pur.require_manual_authority(who,t,r.entity_id,r.site_id,c.scope_id,member,NEW.synthetic_marker_id);
    PERFORM set_config('c10.aud_tenant',coalesce(ctx,''),true);
    RETURN NULL;
END $$;
ALTER FUNCTION api._check_manual_demand() OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api._check_manual_demand() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER complete_manual_demand AFTER INSERT ON pur.manual_demand
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION api._check_manual_demand();

CREATE FUNCTION api.record_purchase_request_synthetic(p_subject text,p_tenant uuid,p_request jsonb,p_idempotency_key text)
RETURNS TABLE (purchase_request_id uuid,manual_demand_id uuid,state text,command_receipt_id uuid,audit_seq bigint,replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
#variable_conflict use_column
DECLARE ctx text:=current_setting('c10.aud_tenant',true); q jsonb:=p_request; at timestamptz; need timestamptz;
    uid constant text:='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    act constant text:='RecordPurchaseRequestSynthetic'; h char(64); w record; prior ops.command_receipt;
    e uuid; site uuid; biz uuid; sc uuid; mk uuid; result jsonb; seqno bigint;
    rid uuid:=gen_random_uuid(); did uuid:=gen_random_uuid(); occ uuid:=gen_random_uuid(); rc uuid:=gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant','',true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR jsonb_typeof(q) IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'record_purchase_request_synthetic_request_invalid' USING ERRCODE='23514';
    END IF;
    IF NOT coalesce(q ?& ARRAY['entity_id','site_id','needed_at','reason','lines']
        AND q-ARRAY['entity_id','site_id','needed_at','reason','lines']='{}'
        AND (q->>'entity_id') COLLATE "C" ~ uid AND (q->>'site_id') COLLATE "C" ~ uid
        AND jsonb_typeof(q->'reason')='string' AND char_length(q->>'reason') BETWEEN 1 AND 4000
        AND q->>'reason' !~ '^[[:space:]]|[[:space:]]$' AND jsonb_typeof(q->'lines')='array'
        AND (q->>'needed_at') COLLATE "C" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-5][0-9])$',false) THEN
        RAISE EXCEPTION 'record_purchase_request_synthetic_request_invalid' USING ERRCODE='23514';
    END IF;
    need:=iam._ts(q->>'needed_at');
    IF need IS NULL OR jsonb_array_length(q->'lines') NOT BETWEEN 1 AND 1000 OR EXISTS (
        SELECT FROM jsonb_array_elements(q->'lines') WITH ORDINALITY l(v,n)
        WHERE NOT CASE WHEN jsonb_typeof(v)='object' THEN coalesce(
            v ?& ARRAY['line_no','item_id','uom_id','description','qty']
            AND v-ARRAY['line_no','item_id','uom_id','description','qty']='{}'
            AND jsonb_typeof(v->'line_no')='number' AND v->>'line_no'=n::text
            AND (v->>'item_id') COLLATE "C" ~ uid AND (v->>'uom_id') COLLATE "C" ~ uid
            AND jsonb_typeof(v->'description')='string' AND char_length(v->>'description') BETWEEN 1 AND 1000
            AND v->>'description' !~ '^[[:space:]]|[[:space:]]$'
            AND jsonb_typeof(v->'qty')='string' AND v->>'qty'<>'0'
            AND (v->>'qty') COLLATE "C" ~ '^(0|[1-9][0-9]{0,25})(\.[0-9]{0,11}[1-9])?$',false)
            ELSE false END) THEN
        RAISE EXCEPTION 'record_purchase_request_synthetic_request_invalid' USING ERRCODE='23514';
    END IF;
    e:=(q->>'entity_id')::uuid;
    site:=(q->>'site_id')::uuid;
    mk:=sas.live_synthetic_marker();
    IF mk IS NULL THEN RAISE EXCEPTION 'HELD: MANUAL_DEMAND_SYNTHETIC_ONLY: live isolation required' USING ERRCODE='55000'; END IF;

    -- K-4 barrier first. Only the server-resolved, exact SITE is a proof target.
    PERFORM pol.authority_barrier_shared(p_tenant);
    PERFORM api._aud_context(p_tenant);
    SELECT x.id,x.business_id INTO sc,biz FROM iam.scope_registry x
      WHERE (x.tenant_id,x.entity_id,x.site_id)=(p_tenant,e,site) AND x.scope_kind='SITE'
        AND x.valid_from<=clock_timestamp() AND (x.valid_to IS NULL OR clock_timestamp()<x.valid_to);
    IF sc IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint_scoped(p_subject,p_tenant,sc,act);
    PERFORM pg_advisory_xact_lock(hashtextextended('org.entity_scope:'||p_tenant::text||':'||e::text,0));
    PERFORM org.lock_business_scopes(p_tenant,biz);
    PERFORM pg_advisory_xact_lock(hashtextextended('org.site_lifecycle:'||p_tenant::text||':'||site::text,0));
    PERFORM sas.resource_admission(act);
    PERFORM pg_advisory_xact_lock(hashtextextended('pur.purchase_request.key:'||p_tenant::text||':'||p_idempotency_key,0));
    h:=api._payload_hash(jsonb_build_object('action',act,'tenant_id',p_tenant,'scope_id',sc,'request',q));
    PERFORM pur.require_manual_authority(p_subject,p_tenant,e,site,sc,w.membership_id,mk);
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,act,p_idempotency_key);
    IF FOUND THEN
        PERFORM pur.require_manual_authority(p_subject,p_tenant,e,site,sc,w.membership_id,mk);
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>sc THEN
            RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505';
        END IF;
        -- A replay retains the first server time, even when the need has passed.
        SELECT r.id,d.id,a.seq INTO rid,did,seqno FROM pur.manual_demand d
          JOIN pur.purchase_request r ON (r.tenant_id,r.manual_demand_id)=(d.tenant_id,d.id)
          JOIN aud.audit_record a ON (a.tenant_id,a.occurrence_id,a.subject_id)=(d.tenant_id,d.occurrence_id,r.id)
          WHERE (d.tenant_id,d.command_receipt_id,d.digest)=(p_tenant,prior.id,h) AND a.action_key=act;
        IF rid IS NULL THEN RAISE EXCEPTION 'manual_demand_lineage_mismatch' USING ERRCODE='23514'; END IF;
        PERFORM pur.require_manual_authority(p_subject,p_tenant,e,site,sc,w.membership_id,mk);
        RETURN QUERY SELECT rid,did,'REQUESTED'::text,prior.id,seqno,true;
        PERFORM set_config('c10.aud_tenant',coalesce(ctx,''),true);
        RETURN;
    END IF;
    PERFORM pur.require_manual_items(p_tenant,mk,q->'lines');
    -- Acquire INSERT and audit locks before setting the first request time.
    LOCK TABLE pur.manual_demand,pur.purchase_request,pur.purchase_request_line IN ROW EXCLUSIVE MODE;
    PERFORM pg_advisory_xact_lock(hashtextextended('aud.audit_record:'||p_tenant::text,0));
    PERFORM pur.require_manual_authority(p_subject,p_tenant,e,site,sc,w.membership_id,mk);
    at:=clock_timestamp();
    IF need<at THEN RAISE EXCEPTION 'manual_demand_needed_at_in_past' USING ERRCODE='23514'; END IF;
    result:=jsonb_build_object('purchase_request_id',rid,'manual_demand_id',did,'state','REQUESTED');
    INSERT INTO ops.occurrence(id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pur.purchase_request',rid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt(id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,
        actor_id,scope_id,contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rc,p_tenant,1,at,at,occ,act,p_idempotency_key,h,'RECORDED',w.actor_id,sc,'MC04-PUR-DEMAND-r1',
        gen_random_uuid(),api._payload_hash(result),result,'[]','{}');
    PERFORM pur.require_manual_authority(p_subject,p_tenant,e,site,sc,w.membership_id,mk);
    INSERT INTO pur.manual_demand(id,tenant_id,entity_id,site_id,requester_id,authority_decision_id,reason,needed_at,needed_at_wire,
        line_count,occurrence_id,command_receipt_id,digest,synthetic_marker_id,mode,created_at)
      VALUES (did,p_tenant,e,site,w.actor_id,w.authority_decision_id,q->>'reason',need,q->>'needed_at',
        jsonb_array_length(q->'lines'),occ,rc,h,mk,'SYNTHETIC_MANUAL',at);
    INSERT INTO pur.purchase_request(id,tenant_id,version,created_at,updated_at,entity_id,site_id,requester_id,demand_ref,requested_at,
        state,demand_ref_kind,manual_demand_id,needed_at,reason,occurrence_id,synthetic_marker_id)
      VALUES (rid,p_tenant,1,at,at,e,site,w.actor_id,did,at,'REQUESTED','pur.manual_demand',did,need,q->>'reason',occ,mk);
    IF NOT FOUND THEN RAISE EXCEPTION 'manual_demand_header_missing' USING ERRCODE='23514'; END IF;
    INSERT INTO pur.purchase_request_line(tenant_id,purchase_request_id,line_no,item_id,uom_id,qty,description,created_at)
      SELECT p_tenant,rid,n::integer,(v->>'item_id')::uuid,(v->>'uom_id')::uuid,(v->>'qty')::numeric,v->>'description',at
      FROM jsonb_array_elements(q->'lines') WITH ORDINALITY l(v,n) ORDER BY n;
    seqno:=api._append_audit(p_tenant,sc,w.actor_id,occ,act,'pur.purchase_request',rid,h);
    PERFORM pur.require_manual_authority(p_subject,p_tenant,e,site,sc,w.membership_id,mk);
    RETURN QUERY SELECT rid,did,'REQUESTED'::text,rc,seqno,false;
    PERFORM set_config('c10.aud_tenant',coalesce(ctx,''),true);
END $$;
ALTER FUNCTION api.record_purchase_request_synthetic(text,uuid,jsonb,text) OWNER TO c10_definer;
REVOKE ALL ON FUNCTION api.record_purchase_request_synthetic(text,uuid,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.record_purchase_request_synthetic(text,uuid,jsonb,text) TO c10_app_writer;
INSERT INTO iam.grantable_action(action_key,subject_kind,handler,handler_migration,state,first_owner_default)
    VALUES ('RecordPurchaseRequestSynthetic','NONMONETARY','record_purchase_request_synthetic','082','SUPPORTED',false);
INSERT INTO sas.action_work_class(action_key,work_class,handlers,handler_migration,rationale)
    VALUES ('RecordPurchaseRequestSynthetic','MANDATORY','{record_purchase_request_synthetic}','082',
            'MC04-PUR-DEMAND-r1 synthetic manual purchase demand only, no procurement commitment or monetary effect');
