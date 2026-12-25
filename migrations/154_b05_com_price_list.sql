-- 154 (PLACEHOLDER file number; C10-INTEGRATOR sets the final one at the train, H-21.33; lane L2-sale, C10-SALES): the price list of a business.
-- Sources: Master C-041 ApprovePrice (request scope_id, price_rule_id, effective_from, proof_id; PREVIEWED to ACTIVE; "prospective immutable
-- version", "server-derived prices"), T-074 com.price_rule and its three foreign keys (proof_ref names ops.evidence_artifact), FE-093, the Owner's
-- L2-sale order (one published price list per business), D-03, H-20.3, H-21.34. Points for control are in K_Corrections with the lane's others.
--
-- What it is: somebody writes the whole list, somebody approves it, and from its start every counter of the business sells at it.
--   * PreparePriceList (api.prepare_price_list; the Master has no command that brings a rule to PREVIEWED: a recommendation to control): one
--     draft. T com.price_draft (its head) and T com.price_line (item, unit, price), append-only. The exact list is also kept as a server-derived
--     evidence artifact of its own pair PRICE_LIST_DRAFT / SERVER_DERIVED: that artifact is the proof_id ApprovePrice asks for.
--   * ApprovePrice (api.approve_price, C-041): makes a draft the next version. T com.price_rule (T-074), append-only; the version has the id of
--     its draft, so price_version_id = price_rule_id and the lines are never copied. rule_key is 'price-list'.
--   * api._price_version_at(tenant, scope, at): private, for the sale: the version in force, 55000 PRICE_LIST_MISSING. It takes the list's lock
--     in SHARE mode, so an approval and a sale never cross.
--   * api.price_lists and api.price_list_lines: the reads of the price screen (B32).
--
-- Rules:
--   * One list per business, at its BUSINESS scope; every version is the WHOLE list. An item that is not on it has no price and is not sold.
--   * One price per item and unit; more than zero (a free item is a discount), at most eight decimals, in the base currency of the legal entity.
--   * Prospective: the first version may start up to 5 s before the clock, every later one at or after it and later than the one before; at
--     most 366 days ahead. A version ends when the next one starts. Nothing is changed or withdrawn: a wrong price is corrected by the next.
--   * A draft names the version it was made from (expected_revision). If another list was approved in between, the draft is refused: nobody's
--     prices are overwritten by accident.
--   * An item must be sold by the business (profile ACTIVE, can_sell) and its unit must convert to its base unit: at preparation by the newest
--     revision of the profile, at approval on the day the list starts.
--   * Setting price_needs_second_person (153): then who prepared the list may not approve it.
--   * A version that has not started can still be replaced: a draft that says replaces_waiting is approved for a start at or before the waiting one, and
--     every waiting version that starts at or after it never comes into force (REPLACED). Without the word such a start is refused, so a planned change
--     of prices is never lost unseen. The way is that of every list: a whole list, prepared and approved. The newest version that has started is in force.
-- Held, disclosed: tax inside or on top of a price (B07; the basis is NET_OF_TAX_HELD), a margin or below-cost check (needs an Owner's rule), prices per
--   customer, quantity or menu, effective_to, configuration sources that name a price rule (FE-093 opens the key only, no producer is added).
-- Lock order: authority, key, com.sales_setting (share), com.price_rule:<tenant>:<scope>.
-- K-3: replaces ops.evidence_result_hash (082 body) and ops.bind_evidence_source (082 body), one more server-derived wire each; every other
--   branch is unchanged. The lists of the evidence pair are extended from what is there, not written again: a pair of another lane stays.
-- Renumbering: the file name and the four '154' in the registry rows at the end.
-- Tests: tests/b05-price-list-postgres.mjs (receipt key b05_price_list_postgres).

DO $check$ BEGIN
    IF to_regclass('com.sales_setting') IS NULL OR to_regprocedure('api._sales_business_scope(uuid,uuid)') IS NULL OR to_regprocedure('api._unit_to_base(uuid,uuid,uuid,uuid,timestamptz,timestamptz)') IS NULL THEN
        RAISE EXCEPTION '154 requires 117 and 153' USING ERRCODE='55000'; END IF;
    IF to_regclass('com.price_rule') IS NOT NULL THEN RAISE EXCEPTION '154 expects no price rule before it' USING ERRCODE='55000'; END IF;
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='ops.bind_evidence_source()'::regprocedure) <> 'c328c0b1436b7d1cb59898dbf5efcff165391517d6c90869a23837a4dc62c5a3'
       OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='ops.evidence_result_hash(text,text,text,jsonb)'::regprocedure) <> '6c95d307667cfe14dbf357d752831fcb270fde6a77dd662a723586cac4e3c460' THEN
        RAISE EXCEPTION '154 expects the 082 bodies of ops.bind_evidence_source and ops.evidence_result_hash' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. storage
CREATE TABLE com.price_draft (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    scope_id uuid NOT NULL,
    business_id uuid NOT NULL,
    currency char(3) NOT NULL CHECK (currency COLLATE "C" ~ '^[A-Z]{3}$'),
    base_revision bigint NOT NULL CHECK (base_revision >= 0),               -- the version it was made from; 0: the first list
    line_count bigint NOT NULL CHECK (line_count BETWEEN 1 AND 1000),
    note text CHECK (char_length(note) BETWEEN 1 AND 400),
    replaces_waiting boolean NOT NULL,                                      -- it takes the place of versions that have not started
    prepared_by uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    request_hash char(64) NOT NULL CHECK (request_hash COLLATE "C" ~ '^[0-9a-f]{64}$'),
    command_receipt_id uuid NOT NULL,
    synthetic_marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, id),
    CONSTRAINT price_draft_scope UNIQUE (tenant_id, scope_id, id),
    CONSTRAINT price_draft_one_receipt UNIQUE (tenant_id, command_receipt_id),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, business_id) REFERENCES org.business(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX price_draft_business ON com.price_draft (tenant_id, business_id);
CREATE INDEX price_draft_person ON com.price_draft (prepared_by);
CREATE INDEX price_draft_marker ON com.price_draft (synthetic_marker_id);

CREATE TABLE com.price_line (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    price_draft_id uuid NOT NULL,
    line_no bigint NOT NULL CHECK (line_no BETWEEN 1 AND 1000),
    item_id uuid NOT NULL,
    uom_id uuid NOT NULL,
    unit_price numeric(38,8) NOT NULL CONSTRAINT price_line_above_zero CHECK (unit_price > 0),
    UNIQUE (tenant_id, id),
    CONSTRAINT price_line_one_number UNIQUE (tenant_id, price_draft_id, line_no),
    CONSTRAINT price_line_one_price UNIQUE (tenant_id, price_draft_id, item_id, uom_id),
    FOREIGN KEY (tenant_id, price_draft_id) REFERENCES com.price_draft(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, item_id) REFERENCES mdm.item(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, uom_id) REFERENCES mdm.unit(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX price_line_item ON com.price_line (tenant_id, item_id);
CREATE INDEX price_line_uom ON com.price_line (tenant_id, uom_id);

CREATE TABLE com.price_rule (                                              -- T-074
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    version bigint NOT NULL CHECK (version >= 0),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    updated_at timestamptz NOT NULL CHECK (isfinite(updated_at) AND updated_at >= created_at),
    scope_id uuid NOT NULL,
    rule_key text NOT NULL CONSTRAINT price_rule_one_list CHECK (rule_key = 'price-list'),
    revision bigint NOT NULL CHECK (revision >= 1),
    effective_from timestamptz NOT NULL CHECK (isfinite(effective_from)),
    effective_to timestamptz CONSTRAINT price_rule_ends_by_the_next CHECK (effective_to IS NULL),
    definition jsonb NOT NULL,
    proof_ref uuid NOT NULL,
    state text NOT NULL CONSTRAINT price_rule_active CHECK (state = 'ACTIVE'),
    approved_by uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    command_receipt_id uuid NOT NULL,
    synthetic_marker_id uuid NOT NULL REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT,
    UNIQUE (tenant_id, id),
    CONSTRAINT price_rule_one_revision UNIQUE (tenant_id, scope_id, rule_key, revision),
    CONSTRAINT price_rule_one_receipt UNIQUE (tenant_id, command_receipt_id),
    CONSTRAINT price_rule_definition_says_the_same CHECK (coalesce(definition->>'family' = 'PRICE_RULE' AND definition#>>'{parameters,scope_id}' = scope_id::text
        AND definition#>>'{parameters,proof_id}' = proof_ref::text AND definition#>>'{parameters,rule_definition_id}' = id::text, false)),
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT price_rule_of_its_draft FOREIGN KEY (tenant_id, scope_id, id) REFERENCES com.price_draft(tenant_id, scope_id, id) ON DELETE RESTRICT,
    CONSTRAINT price_rule_proof FOREIGN KEY (tenant_id, proof_ref) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, command_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX price_rule_start ON com.price_rule (tenant_id, scope_id, rule_key, effective_from);
CREATE INDEX price_rule_proof ON com.price_rule (tenant_id, proof_ref);
CREATE INDEX price_rule_draft ON com.price_rule (tenant_id, scope_id, id);
CREATE INDEX price_rule_person ON com.price_rule (approved_by);
CREATE INDEX price_rule_marker ON com.price_rule (synthetic_marker_id);

DO $guard$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['price_draft','price_line','price_rule'] LOOP
        EXECUTE format('CREATE TRIGGER guard_com_producer BEFORE INSERT ON com.%I FOR EACH ROW EXECUTE FUNCTION com.guard_com_producer()', t);
        EXECUTE format('CREATE TRIGGER preserve_history BEFORE UPDATE OR DELETE OR TRUNCATE ON com.%I FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()', t);
        EXECUTE format('ALTER TABLE com.%I ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON com.%I FROM PUBLIC', t);
        EXECUTE format('GRANT SELECT, INSERT ON com.%I TO c10_definer', t);
    END LOOP;
END $guard$;
CREATE POLICY c10_definer_select ON com.price_draft FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND synthetic_marker_id = (SELECT sas.live_synthetic_marker()));
CREATE POLICY c10_definer_insert ON com.price_draft FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND synthetic_marker_id = sas.live_synthetic_marker());
CREATE POLICY c10_definer_select ON com.price_line FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND (SELECT sas.live_synthetic_marker()) IS NOT NULL);
CREATE POLICY c10_definer_insert ON com.price_line FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND (SELECT sas.live_synthetic_marker()) IS NOT NULL);
CREATE POLICY c10_definer_select ON com.price_rule FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant() AND synthetic_marker_id = (SELECT sas.live_synthetic_marker()));
CREATE POLICY c10_definer_insert ON com.price_rule FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant() AND synthetic_marker_id = sas.live_synthetic_marker());

-- FE-093: a configuration source may name a price rule (the column waits since 055, its CHECK stays: no producer of such a row is added)
ALTER TABLE ops.configuration_source_member ADD CONSTRAINT configuration_source_member_com_price_rule_fkey
    FOREIGN KEY (tenant_id, com_price_rule_id) REFERENCES com.price_rule(tenant_id, id) ON DELETE RESTRICT;
CREATE INDEX configuration_source_member_com_price_rule ON ops.configuration_source_member (tenant_id, com_price_rule_id) WHERE com_price_rule_id IS NOT NULL;

-- ---------------------------------------------------------------- 2. the evidence pair PRICE_LIST_DRAFT / SERVER_DERIVED
ALTER TABLE ops.artifact_typed_subject ADD COLUMN price_draft_id uuid;
ALTER TABLE ops.artifact_typed_subject ADD CONSTRAINT artifact_typed_subject_price_draft FOREIGN KEY (tenant_id, price_draft_id) REFERENCES com.price_draft(tenant_id, id) ON DELETE RESTRICT;
CREATE INDEX artifact_typed_subject_price_draft ON ops.artifact_typed_subject (tenant_id, price_draft_id) WHERE price_draft_id IS NOT NULL;
DO $pair$ DECLARE pair text; kinds text; subjects text; BEGIN
    SELECT pg_get_expr(conbin, conrelid) INTO STRICT pair FROM pg_constraint WHERE conrelid = 'ops.artifact_provenance'::regclass AND conname = 'artifact_provenance_pair';
    SELECT pg_get_expr(d.adbin, d.adrelid) INTO STRICT kinds FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
     WHERE d.adrelid = 'ops.artifact_typed_subject'::regclass AND a.attname = 'subject_kind';
    -- every typed subject column there is, price_draft_id the last of them
    SELECT string_agg(quote_ident(a.attname), ',' ORDER BY a.attnum) INTO STRICT subjects FROM pg_attribute a
     WHERE a.attrelid = 'ops.artifact_typed_subject'::regclass AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = '' AND a.attname NOT IN ('id','tenant_id','provenance_id');
    ALTER TABLE ops.artifact_provenance DROP CONSTRAINT artifact_provenance_pair;
    EXECUTE format('ALTER TABLE ops.artifact_provenance ADD CONSTRAINT artifact_provenance_pair CHECK ((%s) OR (kind = ''PRICE_LIST_DRAFT'' AND subject_kind = ''SERVER_DERIVED''))', pair);
    ALTER TABLE ops.artifact_typed_subject DROP CONSTRAINT artifact_typed_subject_one;
    EXECUTE format('ALTER TABLE ops.artifact_typed_subject ADD CONSTRAINT artifact_typed_subject_one CHECK (num_nonnulls(%s) = 1)', subjects);
    EXECUTE format('ALTER TABLE ops.artifact_typed_subject ALTER COLUMN subject_kind SET EXPRESSION AS (CASE WHEN price_draft_id IS NOT NULL THEN ''SERVER_DERIVED'' ELSE %s END)', kinds);
    EXECUTE format('ALTER TABLE ops.artifact_typed_subject ALTER COLUMN subject_ref SET EXPRESSION AS (coalesce(%s))', subjects);
END $pair$;

-- 082 body + the PreparePriceList wire
CREATE OR REPLACE FUNCTION ops.evidence_result_hash(action text, revision text, state text, projection jsonb)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE STRICT
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT CASE WHEN state='RECORDED' AND (action,revision) IN
   (('OpenEvidenceIntent','0.11-part02-e10-design-candidate'),
    ('RegisterEvidenceArtifact','0.24r-evidence-pair-design'),
    ('RecordEvidence','0.4-semantic-audit-candidate'),
    ('RefreshProjection','mc04.rpt-source-manifest.synthetic.r1'),
    ('CreateImpactPreview','mc04.impact-preview.synthetic.r1'),
     ('PreparePriceList','l2.price-list.synthetic.r1'))
   THEN encode(sha256(convert_to(action||'|'||revision||'|'||ops.flat_evidence_hash(projection),'UTF8')),'hex') END
$function$;

-- 082 body + the PRICE_LIST_DRAFT / SERVER_DERIVED branch (the other branches unchanged)
CREATE OR REPLACE FUNCTION ops.bind_evidence_source()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
 source_id uuid; r ops.command_receipt; o ops.occurrence; a ops.evidence_artifact; intent ops.evidence_intent;
 action text; revision text; payload jsonb; result jsonb; ts text; d text;
BEGIN
 IF TG_TABLE_NAME='artifact_provenance' THEN source_id:=NEW.producer_receipt_id; ELSE source_id:=NEW.source_receipt_id; END IF;
 SELECT * INTO r FROM ops.command_receipt WHERE (tenant_id,id)=(NEW.tenant_id,source_id);
 IF NOT FOUND OR r.scope_id<>NEW.scope_id OR r.native_evidence_result IS NULL OR r.effect_refs<>'[]'::jsonb OR
    r.error_code IS NOT NULL OR r.safe_next_action IS NOT NULL OR NOT EXISTS(
    SELECT FROM iam.scope_registry s WHERE (s.tenant_id,s.id)=(r.tenant_id,r.scope_id)
      AND s.valid_from<=r.created_at AND (s.valid_to IS NULL OR r.created_at<s.valid_to))
 THEN RAISE EXCEPTION 'missing scoped no-effect evidence source' USING ERRCODE='23514'; END IF;
 SELECT * INTO o FROM ops.occurrence WHERE (tenant_id,id,actor_id,payload_hash)=(r.tenant_id,r.occurrence_id,r.actor_id,r.payload_hash);
 IF NOT FOUND THEN RAISE EXCEPTION 'unmatched evidence occurrence' USING ERRCODE='23514'; END IF;
 IF TG_TABLE_NAME='evidence_intent' THEN
  action:='OpenEvidenceIntent'; revision:='0.11-part02-e10-design-candidate'; ts:=NEW.source_payload->>'expires_at';
  IF ops.evidence_time_matches(ts,NEW.expires_at) IS NOT TRUE THEN
     RAISE EXCEPTION 'invalid intent expiry' USING ERRCODE='23514'; END IF;
  payload:=jsonb_build_object('scope_id',NEW.scope_id,'intent_kind',NEW.intent_kind,'intent_key',NEW.intent_key,
      'target_key',NEW.target_key,'version_key',NEW.version_key,'target_digest',NEW.target_digest,'expires_at',ts);
  result:=jsonb_build_object('intent_id',NEW.id);
 ELSIF TG_TABLE_NAME='artifact_provenance' AND to_jsonb(NEW)->>'kind'='IMPACT_PREVIEW_EVIDENCE' THEN
  -- HW6 (070): the server-derived preview evidence of C/300 CreateImpactPreview, its own wire (never a C/299 upload pair); the run is
  -- bound by the typed subject's foreign key (ops.artifact_typed_subject.simulation_run_id)
  action:='CreateImpactPreview'; revision:='mc04.impact-preview.synthetic.r1';
  SELECT * INTO a FROM ops.evidence_artifact WHERE (tenant_id,id)=(NEW.tenant_id,NEW.artifact_id);
  IF a.id IS NULL OR NEW.subject_kind<>'SERVER_DERIVED' OR a.captured_at>r.created_at OR a.state<>NEW.verification_state
     OR a.content_hash<>NEW.content_hash OR NEW.source_payload->>'target_action_key' IS DISTINCT FROM 'EnableTracking' THEN
    RAISE EXCEPTION 'server-derived preview evidence content, scope or target mismatch' USING ERRCODE='23514'; END IF;
  payload:=jsonb_build_object('scope_id',NEW.scope_id,'kind',NEW.kind,'subject_kind',NEW.subject_kind,'subject_id',NEW.subject_ref,
      'quarantined_object_ref',a.object_ref,'expected_content_hash',NEW.content_hash,'target_action_key',NEW.source_payload->>'target_action_key',
      'target_payload_hash',NEW.source_payload->>'target_payload_hash');
  result:=jsonb_build_object('artifact_id',NEW.artifact_id,'content_hash',NEW.content_hash,'status',NEW.verification_state);
 ELSIF TG_TABLE_NAME='artifact_provenance' AND to_jsonb(NEW)->>'kind'='PRICE_LIST_DRAFT' THEN
   -- 154: the server-derived price list of PreparePriceList, its own wire (never a C/299 upload pair); the draft is bound by the typed
   -- subject's foreign key (ops.artifact_typed_subject.price_draft_id)
   action:='PreparePriceList'; revision:='l2.price-list.synthetic.r1';
   SELECT * INTO a FROM ops.evidence_artifact WHERE (tenant_id,id)=(NEW.tenant_id,NEW.artifact_id);
   IF a.id IS NULL OR NEW.subject_kind<>'SERVER_DERIVED' OR a.captured_at>r.created_at OR a.state<>NEW.verification_state
      OR a.content_hash<>NEW.content_hash OR NOT EXISTS (SELECT FROM com.price_draft x
         WHERE (x.tenant_id,x.id,x.scope_id)=(NEW.tenant_id,NEW.subject_ref,NEW.scope_id)) THEN
     RAISE EXCEPTION 'server-derived price list content, scope or draft mismatch' USING ERRCODE='23514'; END IF;
   payload:=jsonb_build_object('scope_id',NEW.scope_id,'kind',NEW.kind,'subject_kind',NEW.subject_kind,'subject_id',NEW.subject_ref,
       'quarantined_object_ref',a.object_ref,'expected_content_hash',NEW.content_hash);
   result:=jsonb_build_object('artifact_id',NEW.artifact_id,'content_hash',NEW.content_hash,'status',NEW.verification_state);
 ELSIF TG_TABLE_NAME='artifact_provenance' AND to_jsonb(NEW)->>'kind'='RPT_SOURCE_MANIFEST' THEN
  -- HW5 (069): the server-derived RPT source manifest of C/74 RefreshProjection, its own wire (never a C/299 upload pair)
  action:='RefreshProjection'; revision:='mc04.rpt-source-manifest.synthetic.r1';
  SELECT * INTO a FROM ops.evidence_artifact WHERE (tenant_id,id)=(NEW.tenant_id,NEW.artifact_id);
  IF a.id IS NULL OR NEW.subject_kind<>'SERVER_DERIVED' OR a.captured_at>r.created_at OR a.state<>NEW.verification_state
     OR a.content_hash<>NEW.content_hash OR NOT EXISTS (SELECT FROM rpt.report_definition x
        WHERE (x.tenant_id,x.id,x.scope_id)=(NEW.tenant_id,NEW.subject_ref,NEW.scope_id)) THEN
    RAISE EXCEPTION 'server-derived manifest content, scope or report mismatch' USING ERRCODE='23514'; END IF;
  payload:=jsonb_build_object('scope_id',NEW.scope_id,'kind',NEW.kind,'subject_kind',NEW.subject_kind,'subject_id',NEW.subject_ref,
      'quarantined_object_ref',a.object_ref,'expected_content_hash',NEW.content_hash,'projection_key',NEW.source_payload->>'projection_key',
      'source_watermark',NEW.source_payload->>'source_watermark');
  result:=jsonb_build_object('artifact_id',NEW.artifact_id,'content_hash',NEW.content_hash,'status',NEW.verification_state);
 ELSIF TG_TABLE_NAME='artifact_provenance' THEN
  action:='RegisterEvidenceArtifact'; revision:='0.24r-evidence-pair-design';
  SELECT * INTO a FROM ops.evidence_artifact WHERE (tenant_id,id)=(NEW.tenant_id,NEW.artifact_id);
  SELECT * INTO intent FROM ops.evidence_intent WHERE (tenant_id,id,scope_id)=(NEW.tenant_id,NEW.subject_ref,NEW.scope_id);
  ts:=NEW.source_payload->>'captured_at'; d:=NEW.source_payload->>'source_description';
  IF a.id IS NULL OR intent.id IS NULL OR NOT (intent.recorded_at<=r.created_at AND r.created_at<intent.expires_at)
     OR a.captured_at>r.created_at OR a.state<>NEW.verification_state OR a.content_hash<>NEW.content_hash
     OR (NEW.kind IN ('RULE_DEFINITION_DOCUMENT','CAPABILITY_SCHEMA') AND NEW.content_hash<>intent.target_digest)
     OR d IS NULL OR length(d) NOT BETWEEN 1 AND 4000
     OR ops.evidence_time_matches(ts,a.captured_at) IS NOT TRUE THEN
    RAISE EXCEPTION 'artifact content, scope, intent or time mismatch' USING ERRCODE='23514'; END IF;
  payload:=jsonb_build_object('scope_id',NEW.scope_id,'kind',NEW.kind,'subject_kind',NEW.subject_kind,'subject_id',NEW.subject_ref,
      'quarantined_object_ref',a.object_ref,'expected_content_hash',NEW.content_hash,'captured_at',ts,'source_description',d);
  result:=jsonb_build_object('artifact_id',NEW.artifact_id,'content_hash',NEW.content_hash,'status',NEW.verification_state);
 ELSE
  action:='RecordEvidence'; revision:='0.4-semantic-audit-candidate';
  IF NOT EXISTS(SELECT FROM ops.artifact_provenance p WHERE (p.tenant_id,p.artifact_id,p.scope_id,p.content_hash)=
    (NEW.tenant_id,NEW.artifact_ref,NEW.scope_id,NEW.artifact_hash) AND p.recorded_at<=r.created_at) THEN
   RAISE EXCEPTION 'AUD receipt requires existing scoped provenance' USING ERRCODE='23514'; END IF;
  payload:=jsonb_build_object('subject_kind',NEW.subject_ref_kind,'subject_id',NEW.subject_ref,'environment',NEW.environment,
     'test_id',NEW.test_id,'artifact_hash',NEW.artifact_hash,'result',NEW.result,'artifact_ref',NEW.artifact_ref);
  result:=jsonb_build_object('evidence_receipt_id',NEW.id);
 END IF;
 IF NEW.source_payload IS DISTINCT FROM payload OR ops.flat_evidence_hash(payload) IS DISTINCT FROM r.payload_hash
    OR (r.action_key,r.contract_version,r.result_projection) IS DISTINCT FROM (action,revision,result)
    OR (r.result_hash IS NOT NULL AND r.result_hash IS DISTINCT FROM ops.flat_evidence_hash(result))
 THEN RAISE EXCEPTION 'evidence source request or result mismatch' USING ERRCODE='23514'; END IF;
 NEW.occurrence_id:=o.id; NEW.origin_actor_id:=o.actor_id; NEW.origin_namespace:=o.origin_namespace; NEW.origin_id:=o.origin_id;
 NEW.origin_occurred_at:=o.occurred_at; NEW.origin_submitted_at:=o.submitted_at;
 NEW.recorded_at:=r.created_at; NEW.source_result:=r.native_evidence_result;
 RETURN NEW;
END $function$;

-- ---------------------------------------------------------------- 3. helpers (private; they write nothing)
-- the first line of a list that the business cannot sell, or none. p_at NULL: at preparation, judged by the newest revision of each profile and by
-- any conversion there is; else on that day. One statement for the whole list.
CREATE FUNCTION api._price_line_fault(p_tenant uuid, p_business uuid, p_items uuid[], p_uoms uuid[], p_at timestamptz) RETURNS TABLE (line_no bigint, fault text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
    SELECT z.n, z.f FROM (
        SELECT l.n, CASE WHEN i.id IS NULL THEN 'price_item_unknown' WHEN u.id IS NULL THEN 'price_unit_unknown'
                         WHEN NOT coalesce(pr.state = 'ACTIVE' AND pr.can_sell, false) THEN 'price_item_not_sold_here'
                         WHEN NOT EXISTS (SELECT FROM api._unit_to_base(p_tenant, i.id, u.id, i.base_uom_id, coalesce(p_at, 'infinity'), 'infinity')) THEN 'price_unit_without_conversion' END AS f
          FROM unnest(p_items, p_uoms) WITH ORDINALITY l(item_id, uom_id, n)
          LEFT JOIN mdm.item i ON i.tenant_id = p_tenant AND i.id = l.item_id
          LEFT JOIN mdm.unit u ON u.tenant_id = p_tenant AND u.id = l.uom_id
          LEFT JOIN LATERAL (SELECT x.state, x.can_sell FROM mdm.business_item_profile x WHERE x.tenant_id = p_tenant AND x.business_id = p_business AND x.item_id = l.item_id
                                AND x.effective_from <= coalesce(p_at, 'infinity') ORDER BY x.effective_from DESC, x.revision DESC LIMIT 1) pr ON true) z
     WHERE z.f IS NOT NULL ORDER BY z.n LIMIT 1
$$;

-- the version in force at that time, for a sale: the newest that has started, so a replaced one never is; the list's lock in SHARE mode until the end of the transaction
CREATE FUNCTION api._price_version_at(p_tenant uuid, p_scope uuid, p_at timestamptz) RETURNS com.price_rule
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
DECLARE v com.price_rule;
BEGIN
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('com.price_rule:'||p_tenant::text||':'||p_scope::text, 0));
    SELECT x.* INTO v FROM com.price_rule x WHERE x.tenant_id = p_tenant AND x.scope_id = p_scope AND x.rule_key = 'price-list' AND x.effective_from <= p_at
     ORDER BY x.revision DESC LIMIT 1;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'HELD: PRICE_LIST_MISSING: the business has no price list in force at that time; re-entry PreparePriceList and ApprovePrice' USING ERRCODE='55000'; END IF;
    RETURN v;
END $$;

-- ---------------------------------------------------------------- 4. PreparePriceList
-- Request: scope_id (the BUSINESS scope), expected_revision (the version it was made from; 0 for the first list), lines [{item_id, uom_id,
--   unit_price}] 1 to 1000, optional note, optional replaces_waiting (default false). Prices are text.
-- Result: price_rule_id, proof_id, line_count, command_receipt_id, audit_seq, replayed.
-- Refusals after authority: 23514 price_scope_not_business, 23514 price_list_request_invalid (DETAIL the member or the line), 55000
--   SYNTHETIC_MARKER_REQUIRED, 23514 price_list_revision_conflict, 23503 price_item_unknown, 23503 price_unit_unknown, 23514 price_item_not_sold_here,
--   23514 price_unit_without_conversion (DETAIL the line).
CREATE FUNCTION api.prepare_price_list(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (price_rule_id uuid, proof_id uuid, line_count bigint, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; bad text; sc uuid; biz uuid; cur char(3); w record; h char(64); ph text; dg text;
        prior ops.command_receipt; d com.price_draft; mk uuid; at timestamptz; exp bigint; n bigint; items uuid[]; uoms uuid[]; prices numeric[]; f record; s bigint; res jsonb; srcp jsonb; b bytea;
        did uuid := gen_random_uuid(); aid uuid := gen_random_uuid(); prov uuid := gen_random_uuid(); occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF NOT coalesce(p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$' AND ops._s4_uuid(q->'scope_id'), false) THEN
        RAISE EXCEPTION 'price_list_request_invalid' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    sc := (q->>'scope_id')::uuid;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'PreparePriceList');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('PreparePriceList');
    SELECT r.business_id, e.base_currency INTO biz, cur FROM iam.scope_registry r JOIN org.legal_entity e ON e.tenant_id = r.tenant_id AND e.id = r.entity_id
     WHERE r.tenant_id = p_tenant AND r.id = sc AND r.scope_kind = 'BUSINESS';
    IF biz IS NULL THEN RAISE EXCEPTION 'price_scope_not_business' USING ERRCODE='23514'; END IF;
    -- fields: the first wrong member, or the first wrong line, is named
    SELECT x INTO bad FROM jsonb_object_keys(q) x WHERE x NOT IN ('scope_id','expected_revision','lines','note','replaces_waiting') ORDER BY x LIMIT 1;
    IF bad IS NULL AND NOT (jsonb_typeof(q->'expected_revision') IS NOT DISTINCT FROM 'number' AND (q->>'expected_revision') COLLATE "C" ~ '^(0|[1-9][0-9]{0,17})$') THEN bad := 'expected_revision'; END IF;
    IF bad IS NULL AND q ? 'note' AND NOT (jsonb_typeof(q->'note') = 'string' AND char_length(q->>'note') BETWEEN 1 AND 400) THEN bad := 'note'; END IF;
    IF bad IS NULL AND q ? 'replaces_waiting' AND jsonb_typeof(q->'replaces_waiting') <> 'boolean' THEN bad := 'replaces_waiting'; END IF;
    IF bad IS NULL AND jsonb_typeof(q->'lines') IS DISTINCT FROM 'array' THEN bad := 'lines'; END IF;
    IF bad IS NULL AND jsonb_array_length(q->'lines') NOT BETWEEN 1 AND 1000 THEN bad := 'lines'; END IF;
    IF bad IS NULL THEN
        SELECT 'line '||t.o INTO bad FROM jsonb_array_elements(q->'lines') WITH ORDINALITY t(e, o)
         WHERE CASE WHEN jsonb_typeof(t.e) <> 'object' THEN true ELSE
                 NOT coalesce(ops._s4_uuid(t.e->'item_id') AND ops._s4_uuid(t.e->'uom_id') AND jsonb_typeof(t.e->'unit_price') = 'string'
                              AND (t.e->>'unit_price') COLLATE "C" ~ '^(0|[1-9][0-9]{0,17})([.][0-9]{1,8})?$' AND (t.e->>'unit_price') COLLATE "C" ~ '[1-9]', false)
                 OR EXISTS (SELECT FROM jsonb_object_keys(t.e) y WHERE y NOT IN ('item_id','uom_id','unit_price')) END
         ORDER BY t.o LIMIT 1;
    END IF;
    IF bad IS NULL THEN   -- one price per item and unit: the line that says it again
        SELECT 'line '||t.o INTO bad FROM (SELECT o, row_number() OVER (PARTITION BY e->>'item_id', e->>'uom_id' ORDER BY o) k FROM jsonb_array_elements(q->'lines') WITH ORDINALITY y(e, o)) t WHERE t.k > 1 ORDER BY t.o LIMIT 1;
    END IF;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'price_list_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    SELECT array_agg((e->>'item_id')::uuid ORDER BY o), array_agg((e->>'uom_id')::uuid ORDER BY o), array_agg(trim_scale((e->>'unit_price')::numeric) ORDER BY o), count(*)
      INTO items, uoms, prices, n FROM jsonb_array_elements(q->'lines') WITH ORDINALITY y(e, o);
    exp := (q->>'expected_revision')::bigint;
    h := api._payload_hash(jsonb_build_object('action','PreparePriceList','tenant_id',p_tenant,'scope_id',sc,'expected_revision',exp,'note',q->>'note','replaces_waiting',coalesce(q->'replaces_waiting','false'),'items',to_jsonb(items),'uoms',to_jsonb(uoms),
            'prices',(SELECT jsonb_agg(x::text ORDER BY o) FROM unnest(prices) WITH ORDINALITY y(x, o))));
    PERFORM pg_advisory_xact_lock(hashtextextended('com.price_draft.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'PreparePriceList',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        SELECT x.* INTO d FROM com.price_draft x WHERE x.tenant_id=p_tenant AND x.command_receipt_id=prior.id;   -- the receipt's own hash is that of the evidence wire
        IF d.request_hash IS DISTINCT FROM h OR prior.scope_id<>sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT d.id, (prior.result_projection->>'artifact_id')::uuid, d.line_count, prior.id,
            (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='com.price_draft' AND a.subject_id=d.id AND a.action_key='PreparePriceList'), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN RAISE EXCEPTION 'HELD: SYNTHETIC_MARKER_REQUIRED: price lists are synthetic-only until the marker rule changes' USING ERRCODE='55000'; END IF;
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('com.price_rule:'||p_tenant::text||':'||sc::text, 0));
    IF exp <> coalesce((SELECT max(x.revision) FROM com.price_rule x WHERE x.tenant_id=p_tenant AND x.scope_id=sc), 0) THEN RAISE EXCEPTION 'price_list_revision_conflict' USING ERRCODE='23514'; END IF;
    SELECT * INTO f FROM api._price_line_fault(p_tenant, biz, items, uoms, NULL);
    IF FOUND THEN RAISE EXCEPTION '%', f.fault USING ERRCODE=CASE WHEN f.fault LIKE '%unknown' THEN '23503' ELSE '23514' END, DETAIL='line '||f.line_no; END IF;
    at := clock_timestamp();
    -- the list as it will be shown to who approves it: these bytes are the proof
    b := convert_to(jsonb_build_object('schema','l2.price-list.synthetic.r1','label','SERVER-DERIVED by PreparePriceList from the request; synthetic','tenant_id',p_tenant,'scope_id',sc,
            'business_id',biz,'price_rule_id',did,'made_from_revision',exp,'currency',cur,'price_basis','NET_OF_TAX_HELD','note',q->>'note','replaces_waiting',coalesce(q->'replaces_waiting','false'),'prepared_by',w.actor_id,
            'lines',(SELECT jsonb_agg(jsonb_build_object('line_no',o,'item_id',i,'uom_id',u,'unit_price',p::text) ORDER BY o) FROM unnest(items, uoms, prices) WITH ORDINALITY y(i, u, p, o)))::text, 'UTF8');
    dg := encode(sha256(b), 'hex');
    srcp := jsonb_build_object('scope_id',sc,'kind','PRICE_LIST_DRAFT','subject_kind','SERVER_DERIVED','subject_id',did,'quarantined_object_ref',p_tenant::text||'/'||aid::text,'expected_content_hash',dg);
    ph := ops.flat_evidence_hash(srcp);
    res := jsonb_build_object('artifact_id', aid, 'content_hash', dg, 'status', 'QUARANTINED');
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'com.price_draft',did::text,ph,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'PreparePriceList',p_idempotency_key,ph,'RECORDED',w.actor_id,sc,'l2.price-list.synthetic.r1',gen_random_uuid(),ops.flat_evidence_hash(res),res,'[]','{}');
    INSERT INTO com.price_draft (id,tenant_id,version,created_at,updated_at,scope_id,business_id,currency,base_revision,line_count,note,replaces_waiting,prepared_by,request_hash,command_receipt_id,synthetic_marker_id)
      VALUES (did,p_tenant,1,at,at,sc,biz,cur,exp,n,q->>'note',coalesce((q->>'replaces_waiting')::boolean,false),w.actor_id,h,rcp,mk);
    INSERT INTO com.price_line (id,tenant_id,price_draft_id,line_no,item_id,uom_id,unit_price)
      SELECT gen_random_uuid(), p_tenant, did, o, i, u, p FROM unnest(items, uoms, prices) WITH ORDINALITY y(i, u, p, o);
    INSERT INTO ops.evidence_artifact (id,tenant_id,version,created_at,updated_at,object_ref,content_hash,media_type,captured_at,state,object_bytes)
      VALUES (aid,p_tenant,1,at,at,p_tenant::text||'/'||aid::text,dg,'application/json',at,'QUARANTINED',b);
    INSERT INTO ops.artifact_provenance (id,tenant_id,artifact_id,scope_id,producer_receipt_id,kind,subject_kind,subject_ref,content_hash,verification_state,source_payload)
      VALUES (prov,p_tenant,aid,sc,rcp,'PRICE_LIST_DRAFT','SERVER_DERIVED',did,dg,'QUARANTINED',srcp);
    INSERT INTO ops.artifact_typed_subject (id,tenant_id,provenance_id,price_draft_id) VALUES (gen_random_uuid(),p_tenant,prov,did);
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'PreparePriceList', 'com.price_draft', did, ph::char(64));
    RETURN QUERY SELECT did, aid, n, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 5. ApprovePrice (C-041)
-- Request: scope_id, price_rule_id, effective_from, proof_id (all of the Master, nothing more). Result: price_version_id (= price_rule_id), revision,
--   command_receipt_id, audit_seq, replayed.
-- Refusals after authority: 23514 approve_price_request_invalid (DETAIL the member), 55000 SYNTHETIC_MARKER_REQUIRED, 23503 price_rule_unknown, 23505
--   price_rule_already_approved, 23514 price_proof_mismatch, 23514 price_same_person, 23514 price_list_changed_since_prepared, 23514
--   effective_time_not_live, 23514 effective_time_not_after_previous_version (also a list that says it replaces a waiting one and would start after it),
--   and those of a line (DETAIL) on the day the list starts.
CREATE FUNCTION api.approve_price(p_subject text, p_tenant uuid, p_request jsonb, p_idempotency_key text)
RETURNS TABLE (price_version_id uuid, revision bigint, command_receipt_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); q jsonb := p_request; bad text; sc uuid; rid uuid; pid uuid; ef timestamptz; w record; h char(64); prior ops.command_receipt;
        d com.price_draft; prev com.price_rule; mk uuid; at timestamptz; f record; s bigint; res jsonb; dg text; second boolean; occ uuid := gen_random_uuid(); rcp uuid := gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF NOT coalesce(p_tenant IS NOT NULL AND jsonb_typeof(q) = 'object' AND p_idempotency_key COLLATE "C" ~ '^[A-Za-z0-9_.:/-]{1,160}$' AND ops._s4_uuid(q->'scope_id'), false) THEN
        RAISE EXCEPTION 'approve_price_request_invalid' USING ERRCODE='23514'; END IF;
    IF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id = p_tenant AND t.state = 'ACTIVE') THEN RAISE EXCEPTION 'HELD: tenant not ACTIVE' USING ERRCODE='55000'; END IF;
    sc := (q->>'scope_id')::uuid;
    SELECT * INTO w FROM api._mint_scoped(p_subject, p_tenant, sc, 'ApprovePrice');
    PERFORM api._aud_context(p_tenant);
    PERFORM sas.resource_admission('ApprovePrice');
    SELECT x INTO bad FROM jsonb_object_keys(q) x WHERE x NOT IN ('scope_id','price_rule_id','effective_from','proof_id') ORDER BY x LIMIT 1;
    bad := coalesce(bad, CASE WHEN NOT coalesce(ops._s4_uuid(q->'price_rule_id'), false) THEN 'price_rule_id' WHEN NOT coalesce(ops._s4_uuid(q->'proof_id'), false) THEN 'proof_id'
                              WHEN NOT coalesce(jsonb_typeof(q->'effective_from') = 'string' AND (q->>'effective_from') COLLATE "C" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,6})?)?(Z|[+-][0-9]{2}:[0-9]{2})$', false) THEN 'effective_from' END);
    IF bad IS NULL THEN BEGIN ef := (q->>'effective_from')::timestamptz; EXCEPTION WHEN others THEN bad := 'effective_from'; END; END IF;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'approve_price_request_invalid' USING ERRCODE='23514', DETAIL=bad; END IF;
    rid := (q->>'price_rule_id')::uuid; pid := (q->>'proof_id')::uuid;
    h := api._payload_hash(jsonb_build_object('action','ApprovePrice','tenant_id',p_tenant,'scope_id',sc,'price_rule_id',rid,'effective_from',api._instant(ef),'proof_id',pid));
    PERFORM pg_advisory_xact_lock(hashtextextended('com.price_rule.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'ApprovePrice',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.scope_id<>sc THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT x.id, x.revision, prior.id, (SELECT a.seq FROM aud.audit_record a WHERE a.tenant_id=p_tenant AND a.subject_table='com.price_rule' AND a.subject_id=x.id AND a.action_key='ApprovePrice'), true
          FROM com.price_rule x WHERE x.tenant_id=p_tenant AND x.command_receipt_id=prior.id;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    mk := sas.live_synthetic_marker();
    IF mk IS NULL THEN RAISE EXCEPTION 'HELD: SYNTHETIC_MARKER_REQUIRED: price lists are synthetic-only until the marker rule changes' USING ERRCODE='55000'; END IF;
    SELECT x.* INTO d FROM com.price_draft x WHERE x.tenant_id=p_tenant AND x.id=rid AND x.scope_id=sc;
    IF NOT FOUND THEN RAISE EXCEPTION 'price_rule_unknown' USING ERRCODE='23503'; END IF;
    -- the settings, then the list: one approval at a time, no sale in between; the clock is read after the locks
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('com.sales_setting:'||p_tenant::text||':'||d.business_id::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended('com.price_rule:'||p_tenant::text||':'||sc::text, 0));
    at := clock_timestamp();
    IF EXISTS (SELECT FROM com.price_rule x WHERE x.tenant_id=p_tenant AND x.id=rid) THEN RAISE EXCEPTION 'price_rule_already_approved' USING ERRCODE='23505'; END IF;
    -- the proof is the artifact of this very draft
    SELECT v.content_hash INTO dg FROM ops.artifact_typed_subject ts JOIN ops.artifact_provenance v ON v.tenant_id=ts.tenant_id AND v.id=ts.provenance_id
     WHERE ts.tenant_id=p_tenant AND ts.price_draft_id=rid AND v.artifact_id=pid AND v.kind='PRICE_LIST_DRAFT' AND v.scope_id=sc;
    IF dg IS NULL THEN RAISE EXCEPTION 'price_proof_mismatch' USING ERRCODE='23514'; END IF;
    SELECT x.price_needs_second_person INTO second FROM com.sales_setting x WHERE x.tenant_id=p_tenant AND x.business_id=d.business_id ORDER BY x.revision DESC LIMIT 1;
    IF coalesce(second, false) AND d.prepared_by = w.actor_id THEN RAISE EXCEPTION 'price_same_person' USING ERRCODE='23514'; END IF;
    SELECT x.* INTO prev FROM com.price_rule x WHERE x.tenant_id=p_tenant AND x.scope_id=sc AND x.rule_key='price-list' ORDER BY x.revision DESC LIMIT 1;
    IF coalesce(prev.revision, 0) <> d.base_revision THEN RAISE EXCEPTION 'price_list_changed_since_prepared' USING ERRCODE='23514'; END IF;
    IF ef > at + interval '366 days' OR ef < at - (CASE WHEN prev.id IS NULL THEN interval '5 seconds' ELSE interval '0' END) THEN RAISE EXCEPTION 'effective_time_not_live' USING ERRCODE='23514'; END IF;
    -- a waiting version is passed over only by a list that says so, and such a list never starts after the one it is to replace
    IF prev.id IS NOT NULL AND (CASE WHEN d.replaces_waiting AND prev.effective_from > at THEN ef > prev.effective_from ELSE ef <= prev.effective_from END) THEN RAISE EXCEPTION 'effective_time_not_after_previous_version' USING ERRCODE='23514'; END IF;
    SELECT z.* INTO f FROM (SELECT array_agg(l.item_id ORDER BY l.line_no) i, array_agg(l.uom_id ORDER BY l.line_no) u FROM com.price_line l WHERE l.tenant_id=p_tenant AND l.price_draft_id=rid) y,
        LATERAL api._price_line_fault(p_tenant, d.business_id, y.i, y.u, greatest(ef, at)) z;
    IF FOUND THEN RAISE EXCEPTION '%', f.fault USING ERRCODE=CASE WHEN f.fault LIKE '%unknown' THEN '23503' ELSE '23514' END, DETAIL='line '||f.line_no; END IF;
    res := jsonb_build_object('price_version_id', rid);
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'com.price_rule',rid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'ApprovePrice',p_idempotency_key,h,'RECORDED',w.actor_id,sc,'0.4-semantic-audit-candidate',gen_random_uuid(),api._payload_hash(res),res,'[]','{}');
    INSERT INTO com.price_rule (id,tenant_id,version,created_at,updated_at,scope_id,rule_key,revision,effective_from,effective_to,definition,proof_ref,state,approved_by,command_receipt_id,synthetic_marker_id)
      VALUES (rid,p_tenant,1,at,at,sc,'price-list',d.base_revision+1,ef,NULL,
        jsonb_build_object('family','PRICE_RULE','schema_version','l2.price-list.synthetic.r1','artifact_hash',dg,'effective_from',to_char(ef AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
          'parameters',jsonb_build_object('scope_id',sc,'price_basis','NET_OF_TAX_HELD','currency',d.currency,'rule_handler','com.price_line','rule_definition_id',rid,'proof_id',pid)),
        pid,'ACTIVE',w.actor_id,rcp,mk);
    s := api._append_audit(p_tenant, sc, w.actor_id, occ, 'ApprovePrice', 'com.price_rule', rid, h);
    RETURN QUERY SELECT rid, d.base_revision + 1, rcp, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 6. reads (the price screen)
-- the newest 200 drafts and versions of a business. state: DRAFT (may be approved), STALE (another list was approved since), SCHEDULED, IN_FORCE, PAST,
-- REPLACED (a newer list took its place before it started). effective_to: when a list ended or will end; none for a replaced one
CREATE FUNCTION api.price_lists(p_subject text, p_tenant uuid, p_business uuid)
RETURNS TABLE (price_rule_id uuid, scope_id uuid, state text, revision bigint, made_from_revision bigint, effective_from timestamptz, effective_to timestamptz, currency text, line_count bigint, note text,
               proof_id uuid, prepared_by uuid, prepared_at timestamptz, approved_by uuid, approved_at timestamptz, replaces_waiting boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); at timestamptz := clock_timestamp(); sc uuid; top bigint;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    sc := api._sales_business_scope(p_tenant, p_business);
    PERFORM api._sales_reader(p_subject, p_tenant, sc, ARRAY['PreparePriceList','ApprovePrice','SetSalesSettings']);
    PERFORM api._aud_context(p_tenant);
    top := coalesce((SELECT max(x.revision) FROM com.price_rule x WHERE x.tenant_id=p_tenant AND x.scope_id=sc), 0);
    RETURN QUERY
      SELECT d.id, d.scope_id, CASE WHEN r.id IS NULL THEN CASE WHEN d.scope_id=sc AND d.base_revision=top THEN 'DRAFT' ELSE 'STALE' END
                                    WHEN r.ends <= r.effective_from THEN 'REPLACED' WHEN r.effective_from > at THEN 'SCHEDULED' WHEN r.scope_id=sc AND coalesce(at < r.ends, true) THEN 'IN_FORCE' ELSE 'PAST' END,
             r.revision, d.base_revision, r.effective_from, CASE WHEN r.ends > r.effective_from THEN r.ends END, d.currency::text, d.line_count, d.note,
             (SELECT v.artifact_id FROM ops.artifact_typed_subject ts JOIN ops.artifact_provenance v ON v.tenant_id=ts.tenant_id AND v.id=ts.provenance_id WHERE ts.tenant_id=p_tenant AND ts.price_draft_id=d.id),
             d.prepared_by, d.created_at, r.approved_by, r.created_at, d.replaces_waiting
        FROM com.price_draft d
        LEFT JOIN (SELECT x.*, min(x.effective_from) OVER (PARTITION BY x.scope_id ORDER BY x.revision ROWS BETWEEN 1 FOLLOWING AND UNBOUNDED FOLLOWING) AS ends FROM com.price_rule x WHERE x.tenant_id=p_tenant) r ON r.id=d.id
       WHERE d.tenant_id=p_tenant AND d.business_id=p_business ORDER BY d.created_at DESC, d.id LIMIT 200;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

CREATE FUNCTION api.price_list_lines(p_subject text, p_tenant uuid, p_price_rule uuid)
RETURNS TABLE (line_no bigint, item_id uuid, item_name text, uom_id uuid, unit_code text, unit_price text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); biz uuid;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    PERFORM api._aud_context(p_tenant);
    SELECT d.business_id INTO biz FROM com.price_draft d WHERE d.tenant_id=p_tenant AND d.id=p_price_rule;       -- an unknown list has no business: refused as authority below
    PERFORM api._sales_reader(p_subject, p_tenant, api._sales_business_scope(p_tenant, biz), ARRAY['PreparePriceList','ApprovePrice','SetSalesSettings']);
    RETURN QUERY SELECT l.line_no, l.item_id, i.name, l.uom_id, u.unit_code, trim_scale(l.unit_price)::text
      FROM com.price_line l JOIN mdm.item i ON i.tenant_id=p_tenant AND i.id=l.item_id JOIN mdm.unit u ON u.tenant_id=p_tenant AND u.id=l.uom_id
     WHERE l.tenant_id=p_tenant AND l.price_draft_id=p_price_rule ORDER BY l.line_no;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

DO $own$ DECLARE f text; BEGIN
    FOREACH f IN ARRAY ARRAY['api._price_version_at(uuid,uuid,timestamptz)','api.prepare_price_list(text,uuid,jsonb,text)',
                             'api.approve_price(text,uuid,jsonb,text)','api.price_lists(text,uuid,uuid)','api.price_list_lines(text,uuid,uuid)',
                             'api._price_line_fault(uuid,uuid,uuid[],uuid[],timestamptz)'] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', f);
    END LOOP;
END $own$;
GRANT EXECUTE ON FUNCTION api.prepare_price_list(text, uuid, jsonb, text), api.approve_price(text, uuid, jsonb, text), api.price_lists(text, uuid, uuid), api.price_list_lines(text, uuid, uuid) TO c10_app_writer;

-- ---------------------------------------------------------------- 7. registry
INSERT INTO iam.grantable_action (action_key, subject_kind, handler, handler_migration, state, first_owner_default) VALUES
    ('PreparePriceList','NONMONETARY','prepare_price_list','154','SUPPORTED',false),
    ('ApprovePrice','NONMONETARY','approve_price','154','SUPPORTED',false);
INSERT INTO sas.action_work_class (action_key, work_class, handlers, handler_migration, rationale) VALUES
    ('PreparePriceList','MANDATORY','{prepare_price_list}','154','L2-sale: the draft C-041 approves; posts nothing'),
    ('ApprovePrice','MANDATORY','{approve_price}','154','C-041: the price list a counter sells at; posts nothing');
