-- 052 B02 slice E: request lifecycle and typed non-monetary requests (Owner decision C10-DEC-0013; thread contracts C10-DEC-0016;
-- MC04 rulings 2026-12-07). FND-B02-17 (POL FG-04) and FND-B02-18 (POL FG-05). LOCAL SYNTHETIC CANDIDATE: not applied to any hosted database.
-- Master sources (zero-based): commands C/5 RequestAction, C/6 AdoptRequest, C/7 ReviewAction, C/189 TransitionRequest; tables T/309
-- pol.action_request, T/310 pol.approval_stage_assignment, T/316 pol.review_decision, T/459 pol.review_intent_binding, T/460
-- pol.review_intent_consumption. One support table (K-2): pol.request_transition (sole writer api.transition_request).
--
-- WHAT THIS ADDS
--   api.request_action      C/5. A TYPED NON-MONETARY request for an action that the tenant registered NONMONETARY (pol.action_subject_kind) at
--                           that scope. The stored payload is the typed family NONMONETARY_REQUEST: target payload, reason, evidence, optional
--                           source version. It carries NO amount: a non-monetary request is never modelled as amount 0. Review route and
--                           reviewer count come from the policy in force (pol.review_route + pol.policy_quorum, M041 floor 1..20, never 0);
--                           the client states neither. Binding mode APPLY_AFTER_REVIEW with target version CR-B02-REQUEST-LIFECYCLE-E/adopt.v1.
--   api.review_action       C/7. The full ReviewAction contract: expected request version (compare-and-set, 40001 when stale), exact stage
--                           assignment and stage key, request payload hash, route version, evidence ids, idempotency key with replay, a
--                           command receipt and an audit record. ACKNOWLEDGE is the reviewer's single non-counting decision on the stage
--                           (022 UNIQUE stage/reviewer: no second vote); it never changes the stage or the request and never counts towards
--                           the quorum. The requester never reviews their own request (42501).
--   api.transition_request  C/189. WITHDRAW (the requester only) and EXPIRE (any holder of TransitionRequest, only once the review window
--                           has passed; rechecked at commit) from SUBMITTED/PENDING, and from APPROVED only for a typed request that is
--                           not adopted ("executed cannot withdraw"). Pending stages become EXPIRED. Expected version, idempotency, receipt,
--                           audit, one history row (pol.request_transition). RETURN is HELD (55000): a reviewer returns a request through
--                           ReviewAction RETURN; a separate RETURN transition is not decided.
--   api._adopt_request      C/6 + T/460: the FIRST pol.review_intent_consumption writer. Private: called by the OWNING-DOMAIN writer inside
--                           its own transaction (T/460 writer contract "owning domain handler invokes private POL verification ... atomic
--                           with the business effect"). The writer passes ITS OWN action key and the digest (api._payload_hash) of the
--                           effect payload it writes. Under the request lock it refuses another action's writer (42501 adopt_action_mismatch)
--                           and an effect digest other than the digest of the approved requested_payload (23514 adopt_effect_digest_mismatch):
--                           an approval is never reused for another action or payload (MC04; C/6 E5/E8 "exact same target digest"). It also
--                           rechecks the actor (the requester, with current authority for the requested action), approval of every stage,
--                           the review window, the payload hash and the expected version, then writes the target's COMMITTED receipt
--                           (request_ref = the request, effect_refs = the owning writer's effect ids), the consumption row and the request
--                           state ADOPTED, and returns the approved payload. The receipt payload hash and the consumption's
--                           normalized_apply_digest both cover request, expected version, request payload hash, action key and effect
--                           digest. One consumption per binding; the same key replays the original receipt; a withdrawn, expired, rejected,
--                           stale or already adopted request is refused.
--   api.adopt_request       C/6 public surface. Runs every check of _adopt_request (binding the request's own action and approved payload
--                           digest) and then HOLDS (55000): no owning-domain handler is registered for any typed action yet, and adoption
--                           happens only inside the owning writer. A replay of an adoption made by the owning writer returns its original
--                           receipt. exception_assignment_id (E7) is HELD.
--
-- REPLACED (K-3, slice E list only; each from its latest definition, every guard kept)
--   api.cast_review                031->036 body unchanged except (1) the K-4 lock order: the request is read without a lock, the reviewer
--                                  authority is minted (authority graph lock) and only then the request domain lock and row lock are taken;
--                                  (2) a TYPED request is refused (23514 typed_request_requires_review_action): it is reviewed only through
--                                  api.review_action, with its receipt, audit record, expected version and payload hash.
--   pol.require_native_request     042 body + one typed branch (payload family NONMONETARY_REQUEST on a NONMONETARY registration).
--   pol.require_ordinary_review    042 body + typed requests get the same independence guard.
--   pol.require_request_transition 031 body + WITHDRAWN/EXPIRED (backed by their pol.request_transition row, no pending stage) and ADOPTED
--                                  (backed by a consumption row); APPROVED may move on only for a typed request.
--   NOT replaced (HELD, see the report): api.enforce_effect stays callable by c10_app_writer, api._consume_effect_approval,
--   api.request_effect_approval, api._open_request, api._open_proposal, api.request_definition_registration, api.request_policy_publication.
--
-- B01 RECEIPT CONTRACT (disclosed amendment, same shape as 025's ProvisionTenant branch). The 022 consumption basis requires the apply receipt
-- to be COMMITTED with request_ref = the request; 001/006 forbid both. Two CHECKs are re-created with ONE added typed branch: a COMMITTED
-- receipt with a request_ref and contract CR-B02-REQUEST-LIFECYCLE-E/adopt.v1, committed_at, occurrence, 1..1000 effect refs, result hash and
-- no error. Every other receipt is checked exactly as before. A trigger binds such a receipt to its approved typed request and its requester;
-- one per request; never updated or deleted.
--
-- LOCK ORDER (K-4): authority graph (api._mint) -> resource admission (K-5) -> request-domain advisory locks (idempotency key, then
-- pol.action_request:<tenant>:<request>, then the row lock) -> audit chain lock (api._append_audit). No tenant-row lock (as 049).
-- RESOURCE ADMISSION (K-5): every new writer calls sas.resource_admission with work class MANDATORY after the authority check and before any
-- effect; a result other than ADMIT is refused 55000. A tenant has no project identity yet (FND-B02-25, slice H), so the call is made with
-- an unresolved project and, by 046, admits; H owns the registry and the identity.
-- reviewer_role_keys stay disclosed, not enforced (slice A/H; MC04). Synthetic data only.

-- ---------------------------------------------------------------- 1. B01 receipt contract: the typed adoption receipt
ALTER TABLE ops.command_receipt DROP CONSTRAINT command_receipt_request_ref_check;
ALTER TABLE ops.command_receipt ADD CONSTRAINT command_receipt_request_ref_check
    CHECK (request_ref IS NULL OR (state = 'COMMITTED' AND contract_version = 'CR-B02-REQUEST-LIFECYCLE-E/adopt.v1'));
ALTER TABLE ops.command_receipt DROP CONSTRAINT b01_receipt_evidence;
ALTER TABLE ops.command_receipt ADD CONSTRAINT b01_receipt_evidence CHECK (
    (committed_at IS NULL AND effect_refs = '[]'::jsonb
        AND (state IN ('CAPTURED','RECORDED')
             OR (state IN ('HELD','CONFLICT','REJECTED','RETRYABLE_FAILURE','NOT_APPLICABLE') AND error_code IS NOT NULL AND safe_next_action IS NOT NULL)))
    OR (state = 'COMPLETED' AND action_key = 'ProvisionTenant' AND committed_at IS NOT NULL AND occurrence_id IS NOT NULL
        AND jsonb_typeof(effect_refs) = 'array' AND jsonb_array_length(effect_refs) > 0 AND result_hash IS NOT NULL AND error_code IS NULL AND safe_next_action IS NULL)
    OR (state = 'COMMITTED' AND request_ref IS NOT NULL AND contract_version = 'CR-B02-REQUEST-LIFECYCLE-E/adopt.v1' AND committed_at IS NOT NULL
        AND occurrence_id IS NOT NULL AND jsonb_typeof(effect_refs) = 'array' AND jsonb_array_length(effect_refs) BETWEEN 1 AND 1000
        AND result_hash IS NOT NULL AND error_code IS NULL AND safe_next_action IS NULL));
ALTER TABLE ops.command_receipt ADD CONSTRAINT command_receipt_request_fk
    FOREIGN KEY (tenant_id, request_ref) REFERENCES pol.action_request(tenant_id, id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX command_receipt_one_adoption ON ops.command_receipt (tenant_id, request_ref) WHERE request_ref IS NOT NULL;

-- Every writer: an adoption receipt is the requester's COMMITTED target receipt of an approved, typed, apply-after-review request, inside
-- its review window. Integrity check, not authorization: api._adopt_request mints and rechecks the authority.
CREATE FUNCTION ops.require_typed_adoption_receipt() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NOT EXISTS (
        SELECT FROM pol.action_request r JOIN pol.review_intent_binding b ON (b.tenant_id,b.request_id)=(r.tenant_id,r.id)
         WHERE (r.tenant_id,r.id)=(NEW.tenant_id,NEW.request_ref) AND r.state='APPROVED' AND pol.request_fully_approved(r.tenant_id,r.id)
           AND b.mode='APPLY_AFTER_REVIEW' AND b.intent_version='CR-B02-REQUEST-LIFECYCLE-E/v1' AND b.target_direct_version=NEW.contract_version
           AND b.intent_key=NEW.action_key AND b.scope_id=NEW.scope_id AND r.requested_by=NEW.actor_id
           AND NEW.committed_at < b.valid_until AND NEW.committed_at <= clock_timestamp() AND NEW.committed_at >= r.created_at) THEN
        RAISE EXCEPTION 'an adoption receipt requires the requester''s approved typed request inside its review window' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ops.require_typed_adoption_receipt() FROM PUBLIC;
CREATE TRIGGER typed_adoption_receipt BEFORE INSERT ON ops.command_receipt FOR EACH ROW WHEN (NEW.request_ref IS NOT NULL)
    EXECUTE FUNCTION ops.require_typed_adoption_receipt();
CREATE TRIGGER immutable_adoption_receipt_update BEFORE UPDATE ON ops.command_receipt FOR EACH ROW
    WHEN (OLD.request_ref IS NOT NULL OR NEW.request_ref IS NOT NULL) EXECUTE FUNCTION iam.reject_identity_retarget();
CREATE TRIGGER immutable_adoption_receipt_delete BEFORE DELETE ON ops.command_receipt FOR EACH ROW
    WHEN (OLD.request_ref IS NOT NULL) EXECUTE FUNCTION iam.reject_identity_retarget();

-- The definer may insert consumption rows (022 left it SELECT-only); the 022/031/024 basis, stage and immutability triggers still apply.
GRANT INSERT ON pol.review_intent_consumption TO c10_definer;
CREATE POLICY c10_definer_insert ON pol.review_intent_consumption FOR INSERT TO c10_definer WITH CHECK (true);

-- ---------------------------------------------------------------- 2. support table: request transition history (K-2; writer api.transition_request)
CREATE TABLE pol.request_transition (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES sas.tenant(id) ON DELETE RESTRICT,
    request_id uuid NOT NULL,
    scope_id uuid NOT NULL,
    transition text NOT NULL CHECK (transition IN ('WITHDRAW','EXPIRE')),
    from_state text NOT NULL CHECK (from_state IN ('SUBMITTED','PENDING','APPROVED')),
    to_state text NOT NULL CHECK (to_state IN ('WITHDRAWN','EXPIRED')),
    from_version bigint NOT NULL CHECK (from_version >= 0),
    to_version bigint NOT NULL,
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 4000 AND reason ~ '[^[:space:]]'),
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    authority_decision_id uuid NOT NULL,
    receipt_id uuid NOT NULL,
    occurred_at timestamptz NOT NULL CHECK (isfinite(occurred_at)),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, request_id),
    UNIQUE (tenant_id, receipt_id),
    CHECK (to_version = from_version + 1),
    CHECK ((transition = 'WITHDRAW') = (to_state = 'WITHDRAWN')),
    FOREIGN KEY (tenant_id, request_id) REFERENCES pol.action_request(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, authority_decision_id) REFERENCES iam.scope_decision(tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX request_transition_scope_fk ON pol.request_transition (tenant_id, scope_id);
CREATE INDEX request_transition_decision_fk ON pol.request_transition (tenant_id, authority_decision_id);
CREATE INDEX request_transition_actor_fk ON pol.request_transition (actor_id);

-- Every writer: the row names the request's current state and version, the allowed actor, its own TransitionRequest decision and receipt.
CREATE FUNCTION pol.require_request_transition_basis() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE r pol.action_request%ROWTYPE; b pol.review_intent_binding%ROWTYPE;
BEGIN
    SELECT * INTO r FROM pol.action_request x WHERE (x.tenant_id,x.id)=(NEW.tenant_id,NEW.request_id);
    SELECT * INTO b FROM pol.review_intent_binding x WHERE (x.tenant_id,x.request_id)=(NEW.tenant_id,NEW.request_id);
    IF r.id IS NULL OR b.id IS NULL OR r.scope_id<>NEW.scope_id OR r.state<>NEW.from_state OR r.version<>NEW.from_version
       OR NEW.occurred_at > clock_timestamp() OR NEW.occurred_at < r.created_at
       OR (NEW.from_state='APPROVED' AND (b.intent_version<>'CR-B02-REQUEST-LIFECYCLE-E/v1'
           OR EXISTS (SELECT FROM pol.review_intent_consumption c WHERE (c.tenant_id,c.binding_id)=(b.tenant_id,b.id))))
       OR (NEW.transition='WITHDRAW' AND NEW.actor_id<>r.requested_by)
       OR (NEW.transition='EXPIRE' AND NEW.occurred_at < b.valid_until)
       OR NOT EXISTS (SELECT FROM iam.scope_decision x WHERE (x.tenant_id,x.id)=(NEW.tenant_id,NEW.authority_decision_id) AND x.principal_id=NEW.actor_id
                        AND x.action_key='TransitionRequest' AND x.allowed AND x.scope_id=r.scope_id)
       OR NOT EXISTS (SELECT FROM ops.command_receipt c WHERE (c.tenant_id,c.id)=(NEW.tenant_id,NEW.receipt_id) AND c.action_key='TransitionRequest'
                        AND c.actor_id=NEW.actor_id AND c.scope_id=r.scope_id AND c.state='RECORDED') THEN
        RAISE EXCEPTION 'a request transition requires the request''s current state and version, the allowed actor and its own TransitionRequest decision and receipt'
            USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.require_request_transition_basis() FROM PUBLIC;
CREATE TRIGGER request_transition_basis BEFORE INSERT ON pol.request_transition FOR EACH ROW EXECUTE FUNCTION pol.require_request_transition_basis();
CREATE TRIGGER preserve_request_transition BEFORE UPDATE OR DELETE OR TRUNCATE ON pol.request_transition
    FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
ALTER TABLE pol.request_transition ENABLE ROW LEVEL SECURITY;
ALTER TABLE pol.request_transition FORCE ROW LEVEL SECURITY;
REVOKE ALL ON pol.request_transition FROM PUBLIC;
GRANT SELECT, INSERT ON pol.request_transition TO c10_definer;
CREATE POLICY c10_definer_select ON pol.request_transition FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant());
CREATE POLICY c10_definer_insert ON pol.request_transition FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant());

-- ---------------------------------------------------------------- 3. replaced trigger functions (K-3)
-- 042 body + the typed branch. A NONMONETARY registration without the typed family keeps the 042 refusal (55000).
CREATE OR REPLACE FUNCTION pol.require_native_request() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE native boolean:=NEW.action_key IN ('initial_owned_empire_classification','RegisterRuleDefinition','PublishPolicy','ConfigureSupportLifecycle');
        typed boolean;
BEGIN
    typed := NOT native AND NEW.payload->>'family_key' IS NOT DISTINCT FROM 'NONMONETARY_REQUEST'
             AND EXISTS (SELECT 1 FROM pol.action_subject_kind k WHERE k.tenant_id=NEW.tenant_id AND k.action_key=NEW.action_key AND k.scope_id=NEW.scope_id AND k.subject_kind='NONMONETARY');
    IF NOT native AND NOT typed AND NOT EXISTS (SELECT 1 FROM pol.action_subject_kind k WHERE k.tenant_id=NEW.tenant_id AND k.action_key=NEW.action_key AND k.scope_id=NEW.scope_id AND k.subject_kind='MONETARY') THEN
        RAISE EXCEPTION 'qualified native POL writer unavailable for this action' USING ERRCODE='55000';
    END IF;
    IF NEW.version<>1 OR NEW.state NOT IN ('SUBMITTED','PENDING') OR NEW.updated_at<>NEW.created_at OR NEW.created_at>clock_timestamp() THEN
        RAISE EXCEPTION 'a new request must be version 1, SUBMITTED/PENDING and not future-dated' USING ERRCODE='23514';
    END IF;
    IF NEW.action_key='RegisterRuleDefinition' THEN
        IF NEW.payload->>'family_key' IS DISTINCT FROM 'APPROVAL' OR (NEW.payload->>'definition_hash') IS NULL
           OR (NEW.payload->>'definition_hash') COLLATE "C" !~ '^[a-f0-9]{64}$'
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'RegisterRuleDefinition request requires the APPROVAL family, a definition hash and the requester''s current authority' USING ERRCODE='23514';
        END IF;
    ELSIF NEW.action_key='PublishPolicy' THEN
        IF NEW.payload->>'family_key' IS DISTINCT FROM 'APPROVAL'
           OR (NEW.payload->>'definition_hash') IS NULL OR (NEW.payload->>'definition_hash') COLLATE "C" !~ '^[a-f0-9]{64}$'
           OR (NEW.payload->>'rule_definition_id') IS NULL OR (NEW.payload->>'rule_definition_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR (NEW.payload->>'proof_id') IS NULL OR (NEW.payload->>'proof_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR (NEW.payload->>'policy_kind') IS NULL OR (NEW.payload->>'policy_kind') COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
           OR (NEW.payload->>'effective_from') IS NULL
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'PublishPolicy request requires the APPROVAL family, definition, rule definition, proof, kind, start and the requester''s current authority' USING ERRCODE='23514';
        END IF;
    ELSIF NEW.action_key='ConfigureSupportLifecycle' THEN
        IF jsonb_typeof(NEW.payload) IS DISTINCT FROM 'object' OR NOT (NEW.payload ?& ARRAY['family_key','suspension_mode'])
           OR NEW.payload - ARRAY['family_key','suspension_mode','prior_setting_id'] <> '{}'::jsonb
           OR NEW.payload->>'family_key' IS DISTINCT FROM 'SUPPORT_LIFECYCLE'
           OR coalesce(NEW.payload->>'suspension_mode','') NOT IN ('REVERSIBLE','TERMINAL')
           OR (NEW.payload ? 'prior_setting_id' AND (jsonb_typeof(NEW.payload->'prior_setting_id') IS DISTINCT FROM 'string'
               OR (NEW.payload->>'prior_setting_id') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'))
           OR NOT EXISTS (SELECT 1 FROM iam.scope_registry s WHERE s.tenant_id=NEW.tenant_id AND s.id=NEW.scope_id AND s.scope_kind='TENANT')
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'ConfigureSupportLifecycle request requires exactly the SUPPORT_LIFECYCLE family, a mode, the prior setting, the tenant root and the requester''s current authority' USING ERRCODE='23514';
        END IF;
    ELSIF typed THEN
        -- exactly the typed family: target payload, reason (not blank), evidence (unique uuids), optional source version; NO amount/currency
        IF NOT (NEW.payload ?& ARRAY['family_key','action_key','requested_payload','reason','evidence_ids'])
           OR NEW.payload - ARRAY['family_key','action_key','requested_payload','reason','evidence_ids','source_expected_version'] <> '{}'::jsonb
           OR NEW.payload->>'action_key' IS DISTINCT FROM NEW.action_key
           OR jsonb_typeof(NEW.payload->'requested_payload') IS DISTINCT FROM 'object' OR octet_length((NEW.payload->'requested_payload')::text) > 65536
           OR jsonb_typeof(NEW.payload->'reason') IS DISTINCT FROM 'string' OR char_length(NEW.payload->>'reason') NOT BETWEEN 1 AND 4000
           OR (NEW.payload->>'reason') !~ '[^[:space:]]'
           OR jsonb_typeof(NEW.payload->'evidence_ids') IS DISTINCT FROM 'array' OR jsonb_array_length(NEW.payload->'evidence_ids') > 1000
           OR EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.payload->'evidence_ids') e
                       WHERE jsonb_typeof(e) IS DISTINCT FROM 'string' OR (e#>>'{}') COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
           OR (SELECT count(DISTINCT e) FROM jsonb_array_elements(NEW.payload->'evidence_ids') e) <> jsonb_array_length(NEW.payload->'evidence_ids')
           OR (NEW.payload ? 'source_expected_version' AND (jsonb_typeof(NEW.payload->'source_expected_version') IS DISTINCT FROM 'string'
               OR (NEW.payload->>'source_expected_version') COLLATE "C" !~ '^(0|[1-9][0-9]{0,18})$'))
           OR EXISTS (SELECT 1 FROM iam.grantable_action g WHERE g.action_key=NEW.action_key AND g.subject_kind<>'NONMONETARY')
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'a typed non-monetary request requires exactly its typed payload (no amount), a reason, unique evidence ids and the requester''s current authority' USING ERRCODE='23514';
        END IF;
    ELSIF NOT native THEN
        IF (NEW.payload->>'amount') IS NULL OR (NEW.payload->>'amount') COLLATE "C" !~ '^[0-9]{1,18}(\.[0-9]{1,6})?$'
           OR (NEW.payload->>'currency') IS NULL OR (NEW.payload->>'currency') COLLATE "C" !~ '^[A-Za-z0-9._-]{1,16}$'
           OR (NEW.payload->>'effect_digest') IS NULL OR (NEW.payload->>'effect_digest') COLLATE "C" !~ '^[a-f0-9]{64}$'
           OR NOT pol.authorized_at(NEW.tenant_id,NEW.requested_by,NEW.scope_id,NEW.action_key,NEW.created_at) THEN
            RAISE EXCEPTION 'an effect approval request requires the exact amount, currency, effect digest and the requester''s current authority for the action' USING ERRCODE='23514';
        END IF;
    END IF;
    RETURN NEW;
END $$;

-- 042 body; reviews of a typed request get the same independence guard as the rule-lifecycle, configuration and monetary reviews.
CREATE OR REPLACE FUNCTION pol.require_ordinary_review() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE r pol.action_request%ROWTYPE; s pol.approval_stage_assignment%ROWTYPE; b pol.review_intent_binding%ROWTYPE; pv pol.policy_version%ROWTYPE;
BEGIN
    IF NEW.genesis_route_id IS NOT NULL THEN RETURN NEW; END IF;
    SELECT * INTO r FROM pol.action_request WHERE tenant_id=NEW.tenant_id AND id=NEW.request_id;
    IF r.action_key NOT IN ('RegisterRuleDefinition','PublishPolicy','ConfigureSupportLifecycle')
       AND NOT EXISTS (SELECT 1 FROM pol.action_subject_kind k WHERE k.tenant_id=r.tenant_id AND k.action_key=r.action_key AND k.scope_id=r.scope_id AND k.subject_kind='MONETARY')
       AND NOT EXISTS (SELECT 1 FROM pol.review_intent_binding x WHERE x.tenant_id=r.tenant_id AND x.request_id=r.id AND x.intent_version='CR-B02-REQUEST-LIFECYCLE-E/v1') THEN
        RETURN NEW; END IF;
    SELECT * INTO s FROM pol.approval_stage_assignment WHERE tenant_id=NEW.tenant_id AND id=NEW.stage_assignment_id;
    SELECT * INTO b FROM pol.review_intent_binding WHERE tenant_id=NEW.tenant_id AND request_id=NEW.request_id;
    SELECT * INTO pv FROM pol.policy_version WHERE tenant_id=NEW.tenant_id AND id=NEW.policy_version_id;
    IF r.id IS NULL OR s.id IS NULL OR b.id IS NULL OR pv.id IS NULL OR s.request_id<>r.id OR s.state<>'PENDING' OR s.policy_version_id IS DISTINCT FROM NEW.policy_version_id
       OR NEW.reviewer_id=r.requested_by OR r.state NOT IN ('SUBMITTED','PENDING')
       OR NEW.reviewed_at<r.created_at OR NEW.reviewed_at>=b.valid_until OR NEW.reviewed_at>clock_timestamp()
       OR NOT (pv.effective_from<=NEW.reviewed_at AND (pv.effective_to IS NULL OR pv.effective_to>NEW.reviewed_at))
       OR EXISTS (SELECT 1 FROM pol.approval_stage_assignment p WHERE p.tenant_id=r.tenant_id AND p.request_id=r.id AND p.stage_order<s.stage_order AND p.state<>'APPROVED')
       OR NOT pol.authorized_at(NEW.tenant_id,NEW.reviewer_id,r.scope_id,'ReviewAction',NEW.reviewed_at)
       OR NOT EXISTS (SELECT 1 FROM iam.scope_decision a JOIN iam.membership m ON m.tenant_id=a.tenant_id AND m.id=a.membership_id
            WHERE a.tenant_id=NEW.tenant_id AND a.id=NEW.review_authority_decision_id AND a.allowed AND a.action_key='ReviewAction'
              AND a.principal_id=NEW.reviewer_id AND a.scope_id=r.scope_id AND a.decided_at<=NEW.reviewed_at
              AND m.principal_id=NEW.reviewer_id AND m.scope_id=r.scope_id AND m.state='ACTIVE') THEN
        RAISE EXCEPTION 'review requires an independent, currently authorized reviewer, a pending stage and the exact request binding' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;

-- 031 body + the E states. A resolved request stays resolved, except that an APPROVED TYPED request may be adopted, withdrawn or expired.
CREATE OR REPLACE FUNCTION pol.require_request_transition() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE typed boolean;
BEGIN
    typed := EXISTS (SELECT 1 FROM pol.review_intent_binding b WHERE b.tenant_id=NEW.tenant_id AND b.request_id=NEW.id
                       AND b.intent_version='CR-B02-REQUEST-LIFECYCLE-E/v1' AND b.mode='APPLY_AFTER_REVIEW');
    IF OLD.state IN ('APPROVED','REJECTED','RETURNED','WITHDRAWN','EXPIRED','ADOPTED') AND NEW.state IS DISTINCT FROM OLD.state
       AND NOT (typed AND OLD.state='APPROVED' AND NEW.state IN ('ADOPTED','WITHDRAWN','EXPIRED')) THEN
        RAISE EXCEPTION 'a resolved request cannot change state' USING ERRCODE='23514';
    END IF;
    IF NEW.state NOT IN ('SUBMITTED','PENDING','APPROVED','REJECTED','RETURNED','WITHDRAWN','EXPIRED','ADOPTED')
       OR (NEW.state='APPROVED' AND NOT pol.request_fully_approved(NEW.tenant_id,NEW.id))
       OR (NEW.state='REJECTED' AND NOT EXISTS (SELECT 1 FROM pol.review_decision d WHERE d.tenant_id=NEW.tenant_id AND d.request_id=NEW.id AND d.decision='REJECT'))
       OR (NEW.state='RETURNED' AND NOT EXISTS (SELECT 1 FROM pol.review_decision d WHERE d.tenant_id=NEW.tenant_id AND d.request_id=NEW.id AND d.decision='RETURN'))
       OR (NEW.state IN ('WITHDRAWN','EXPIRED') AND NEW.state IS DISTINCT FROM OLD.state AND (
             NOT EXISTS (SELECT 1 FROM pol.request_transition t WHERE t.tenant_id=NEW.tenant_id AND t.request_id=NEW.id AND t.to_state=NEW.state
                           AND t.from_state=OLD.state AND t.from_version=OLD.version AND t.to_version=NEW.version)
             OR EXISTS (SELECT 1 FROM pol.approval_stage_assignment s WHERE s.tenant_id=NEW.tenant_id AND s.request_id=NEW.id AND s.state='PENDING')))
       OR (NEW.state='ADOPTED' AND NEW.state IS DISTINCT FROM OLD.state AND NOT (typed AND EXISTS (
             SELECT 1 FROM pol.review_intent_consumption c JOIN pol.review_intent_binding b ON (b.tenant_id,b.id)=(c.tenant_id,c.binding_id)
              WHERE b.tenant_id=NEW.tenant_id AND b.request_id=NEW.id))) THEN
        RAISE EXCEPTION 'request state transition is not backed by its stages and decisions' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;

-- ---------------------------------------------------------------- 4. api.cast_review (036 body; K-4 lock order; typed requests refused)
CREATE OR REPLACE FUNCTION api.cast_review(p_subject text, p_tenant uuid, p_request uuid, p_decision text, p_reason text)
RETURNS TABLE (decision_id uuid, stage_state text, request_state text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE r pol.action_request; s pol.approval_stage_assignment; g pol.genesis_route; w record; at timestamptz; did uuid:=gen_random_uuid(); ver integer; digest text; newstage text; newreq text; n integer;
        sc uuid;
BEGIN
    PERFORM pol.require_read_committed();
    IF p_decision IS NULL OR p_decision NOT IN ('APPROVE','REJECT','RETURN') OR p_reason IS NULL OR char_length(p_reason) NOT BETWEEN 1 AND 4000 THEN
        RAISE EXCEPTION 'review_request_invalid' USING ERRCODE='23514'; END IF;
    SELECT x.scope_id INTO sc FROM pol.action_request x WHERE x.tenant_id=p_tenant AND x.id=p_request;
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;   -- an unknown request is indistinguishable from one the caller may not review
    SELECT * INTO w FROM api._mint(p_subject,p_tenant,sc,'ReviewAction');    -- reviewer authority in the REQUEST's tenant and scope, at the database clock (K-4: authority graph first)
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.action_request:'||p_tenant::text||':'||p_request::text, 0));   -- K-4 (5): request domain lock
    SELECT * INTO r FROM pol.action_request x WHERE x.tenant_id=p_tenant AND x.id=p_request FOR UPDATE;
    IF EXISTS (SELECT FROM pol.review_intent_binding b WHERE (b.tenant_id,b.request_id)=(p_tenant,r.id) AND b.intent_version='CR-B02-REQUEST-LIFECYCLE-E/v1') THEN
        RAISE EXCEPTION 'typed_request_requires_review_action' USING ERRCODE='23514'; END IF;   -- no receipt/audit/version/hash path for a typed request
    SELECT * INTO s FROM pol.approval_stage_assignment a WHERE a.tenant_id=p_tenant AND a.request_id=r.id AND a.state='PENDING' ORDER BY a.stage_order LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'review_stage_unavailable' USING ERRCODE='23514'; END IF;
    IF w.actor_id=r.requested_by THEN RAISE EXCEPTION 'the requester cannot review their own request' USING ERRCODE='23514'; END IF;
    IF s.genesis_route_id IS NOT NULL THEN SELECT * INTO g FROM pol.genesis_route x WHERE x.tenant_id=p_tenant AND x.id=s.genesis_route_id; digest:=g.intent_digest::text;
    ELSE digest:=pol.ordinary_route_digest(); END IF;
    SELECT coalesce(max(d.version),0)+1 INTO ver FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id;
    at:=clock_timestamp();
    INSERT INTO pol.review_decision (id,tenant_id,version,created_at,updated_at,request_id,reviewer_id,decision,reason,policy_version_id,genesis_route_id,stage_assignment_id,
        review_authority_decision_id,request_payload_digest,route_policy_digest,reviewed_at)
      VALUES (did,p_tenant,ver,at,at,r.id,w.actor_id,p_decision,p_reason,s.policy_version_id,s.genesis_route_id,s.id,w.authority_decision_id,r.payload_hash,digest,at);
    IF p_decision='REJECT' THEN newstage:='REJECTED';
    ELSIF p_decision='APPROVE' THEN
        SELECT count(DISTINCT d.reviewer_id) INTO n FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.stage_assignment_id=s.id AND d.decision='APPROVE';
        IF n>=s.required_reviewer_count THEN newstage:='APPROVED'; END IF;
    END IF;
    IF newstage IS NOT NULL THEN UPDATE pol.approval_stage_assignment a SET state=newstage WHERE a.tenant_id=p_tenant AND a.id=s.id AND a.state='PENDING'; END IF;
    newreq:='SUBMITTED';
    IF newstage='REJECTED' THEN newreq:='REJECTED';
    ELSIF p_decision='RETURN' THEN newreq:='RETURNED';
    ELSIF pol.request_fully_approved(p_tenant,r.id) THEN newreq:='APPROVED'; END IF;
    IF newreq<>'SUBMITTED' THEN UPDATE pol.action_request x SET state=newreq,version=x.version+1,updated_at=at WHERE x.tenant_id=p_tenant AND x.id=r.id; END IF;
    RETURN QUERY SELECT did,coalesce(newstage,'PENDING'),newreq;
END $$;

-- ---------------------------------------------------------------- 5. RequestAction (C/5): typed non-monetary request
CREATE FUNCTION api.request_action(p_subject text, p_tenant uuid, p_scope uuid, p_action_key text, p_requested_payload jsonb, p_reason text,
    p_evidence_ids uuid[], p_source_expected_version bigint, p_review_until timestamptz, p_idempotency_key text)
RETURNS TABLE (request_id uuid, version bigint, state text, stage_id uuid, required_reviewers integer, request_payload_hash char(64),
               route_version_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; rt record; k pol.action_subject_kind; prior ops.command_receipt; pr pol.action_request;
        pb pol.review_intent_binding; ps pol.approval_stage_assignment; pl jsonb; ph char(64); h char(64); q integer; at timestamptz; s bigint;
        rid uuid:=gen_random_uuid(); occ uuid:=gen_random_uuid(); rcp uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);   -- the caller's context is invisible inside and restored on return (049 H2)
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_action_key IS NULL OR p_action_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR p_requested_payload IS NULL OR jsonb_typeof(p_requested_payload) IS DISTINCT FROM 'object' OR octet_length(p_requested_payload::text) > 65536
       OR p_reason IS NULL OR char_length(p_reason) NOT BETWEEN 1 AND 4000 OR p_reason !~ '[^[:space:]]'
       OR p_evidence_ids IS NULL OR coalesce(array_ndims(p_evidence_ids),1)<>1 OR array_position(p_evidence_ids,NULL) IS NOT NULL OR cardinality(p_evidence_ids)>1000
       OR (SELECT count(DISTINCT y) FROM unnest(p_evidence_ids) y)<>cardinality(p_evidence_ids)
       OR p_source_expected_version < 0
       OR p_review_until IS NULL OR NOT isfinite(p_review_until) OR p_review_until<=clock_timestamp()
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'request_action_invalid' USING ERRCODE='23514'; END IF;
    IF p_action_key IN ('RequestAction','ReviewAction','TransitionRequest','AdoptRequest','RegisterRuleDefinition','PublishPolicy','ConfigureSupportLifecycle',
                        'initial_owned_empire_classification','ProvisionTenant') OR p_action_key LIKE 'approval\_settings.%' THEN
        RAISE EXCEPTION 'request_action_reserved' USING ERRCODE='23514'; END IF;
    pl := jsonb_build_object('family_key','NONMONETARY_REQUEST','action_key',p_action_key,'requested_payload',p_requested_payload,'reason',p_reason,
            'evidence_ids',(SELECT coalesce(jsonb_agg(y::text ORDER BY y::text),'[]'::jsonb) FROM unnest(p_evidence_ids) y))
          || CASE WHEN p_source_expected_version IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('source_expected_version',p_source_expected_version::text) END;
    ph := api._payload_hash(pl);
    h := api._payload_hash(jsonb_build_object('action','RequestAction','scope_id',p_scope,'request_payload_hash',ph,'review_until',api._instant(p_review_until)));
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, p_scope, p_action_key);   -- the requester's current authority for the requested action
    PERFORM api._aud_context(p_tenant);
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) IS DISTINCT FROM 'ADMIT' THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit this work' USING ERRCODE='55000'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.request_action.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'RequestAction',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        SELECT * INTO pb FROM pol.review_intent_binding b WHERE (b.tenant_id,b.creation_receipt_id)=(p_tenant,prior.id);
        IF prior.payload_hash<>h OR pb.id IS NULL OR pb.intent_key<>p_action_key THEN
            RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        SELECT * INTO pr FROM pol.action_request x WHERE (x.tenant_id,x.id)=(p_tenant,pb.request_id);
        SELECT * INTO ps FROM pol.approval_stage_assignment x WHERE (x.tenant_id,x.request_id)=(p_tenant,pr.id) ORDER BY x.stage_order LIMIT 1;
        RETURN QUERY SELECT pr.id, pr.version, pr.state, ps.id, ps.required_reviewer_count::integer, pr.payload_hash, ps.policy_version_id,
            (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.subject_table,a.subject_id)=(p_tenant,'pol.action_request',pr.id)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    SELECT * INTO k FROM pol.action_subject_kind x WHERE (x.tenant_id,x.action_key)=(p_tenant,p_action_key);
    IF NOT FOUND OR k.scope_id<>p_scope THEN RAISE EXCEPTION 'action_not_registered' USING ERRCODE='23514'; END IF;
    IF k.subject_kind<>'NONMONETARY' THEN RAISE EXCEPTION 'action_is_monetary' USING ERRCODE='23514'; END IF;   -- a monetary effect is reviewed as an effect approval
    IF EXISTS (SELECT FROM iam.grantable_action g WHERE g.action_key=p_action_key AND g.subject_kind<>'NONMONETARY') THEN
        RAISE EXCEPTION 'action_subject_kind_drift' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT FROM unnest(p_evidence_ids) e WHERE NOT EXISTS (SELECT FROM ops.evidence_artifact a WHERE (a.tenant_id,a.id)=(p_tenant,e))) THEN
        RAISE EXCEPTION 'evidence_reference_not_in_tenant' USING ERRCODE='23503'; END IF;
    SELECT * INTO rt FROM pol.review_route(p_tenant, p_scope, ph::text, clock_timestamp());
    IF NOT FOUND OR rt.policy_version_id IS NULL THEN RAISE EXCEPTION 'review_route_unavailable' USING ERRCODE='23514'; END IF;
    q := pol.require_quorum(pol.policy_quorum(p_tenant, rt.policy_version_id), NULL);   -- M041: derived from the policy, 1..20, never stated by the client
    IF q < 1 OR q > 20 THEN RAISE EXCEPTION 'review_quorum_not_configured' USING ERRCODE='23514'; END IF;
    at := clock_timestamp();
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pol.action_request',rid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO pol.action_request (id,tenant_id,version,created_at,updated_at,scope_id,action_key,payload_hash,payload,requested_by,occurrence_id,state)
      VALUES (rid,p_tenant,1,at,at,p_scope,p_action_key,ph,pl,w.actor_id,occ,'SUBMITTED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,'RequestAction',p_idempotency_key,h,'RECORDED',w.actor_id,p_scope,'CR-B02-REQUEST-LIFECYCLE-E/v1',gen_random_uuid(),
        api._payload_hash(jsonb_build_object('request_id',rid::text,'version',1)),jsonb_build_object('request_id',rid::text,'version',1),'[]','{}');
    INSERT INTO pol.review_intent_binding (id,tenant_id,request_id,scope_id,intent_key,intent_version,target_direct_version,intent_payload_digest,subject_version_digest,
        route_policy_digest,mode,valid_until,creation_receipt_id)
      VALUES (gen_random_uuid(),p_tenant,rid,p_scope,p_action_key,'CR-B02-REQUEST-LIFECYCLE-E/v1','CR-B02-REQUEST-LIFECYCLE-E/adopt.v1',ph,ph,rt.route_digest,
        'APPLY_AFTER_REVIEW',p_review_until,rcp);
    INSERT INTO pol.approval_stage_assignment (id,tenant_id,request_id,stage_key,stage_order,required_reviewer_count,policy_version_id,genesis_route_id,state)
      VALUES (sid,p_tenant,rid,'review.1',1,q,rt.policy_version_id,NULL,'PENDING');
    s := api._append_audit(p_tenant, p_scope, w.actor_id, occ, 'RequestAction', 'pol.action_request', rid, h);
    RETURN QUERY SELECT rid, 1::bigint, 'SUBMITTED'::text, sid, q, ph, rt.policy_version_id, s, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 6. ReviewAction (C/7): the full contract, ACKNOWLEDGE included
CREATE FUNCTION api.review_action(p_subject text, p_tenant uuid, p_request uuid, p_decision text, p_reason text, p_evidence_ids uuid[],
    p_expected_request_version bigint, p_review_stage_key text, p_request_payload_hash text, p_route_version_id uuid, p_stage_assignment_id uuid,
    p_idempotency_key text)
RETURNS TABLE (review_id uuid, request_status text, stage_state text, request_version bigint, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; h char(64); prior ops.command_receipt; r pol.action_request; s pol.approval_stage_assignment;
        b pol.review_intent_binding; g pol.genesis_route; sc uuid; at timestamptz; did uuid:=gen_random_uuid(); rcp uuid:=gen_random_uuid(); ver integer; digest text;
        newstage text; newreq text; newver bigint; n integer; sq bigint; proj jsonb;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_request IS NULL OR p_decision IS NULL OR p_decision NOT IN ('APPROVE','REJECT','RETURN','ACKNOWLEDGE')
       OR p_reason IS NULL OR char_length(p_reason) NOT BETWEEN 1 AND 4000 OR p_reason !~ '[^[:space:]]'
       OR p_evidence_ids IS NULL OR coalesce(array_ndims(p_evidence_ids),1)<>1 OR array_position(p_evidence_ids,NULL) IS NOT NULL OR cardinality(p_evidence_ids)>1000
       OR (SELECT count(DISTINCT y) FROM unnest(p_evidence_ids) y)<>cardinality(p_evidence_ids)
       OR p_expected_request_version IS NULL OR p_expected_request_version<0
       OR p_review_stage_key IS NULL OR p_review_stage_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR p_request_payload_hash IS NULL OR p_request_payload_hash COLLATE "C" !~ '^[a-f0-9]{64}$'
       OR p_route_version_id IS NULL OR p_stage_assignment_id IS NULL
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'review_request_invalid' USING ERRCODE='23514'; END IF;
    h := api._payload_hash(jsonb_build_object('action','ReviewAction','request_id',p_request,'decision',p_decision,'reason',p_reason,
            'evidence_ids',(SELECT coalesce(jsonb_agg(y::text ORDER BY y::text),'[]'::jsonb) FROM unnest(p_evidence_ids) y),
            'expected_request_version',p_expected_request_version,'review_stage_key',p_review_stage_key,'request_payload_hash',p_request_payload_hash,
            'route_version_id',p_route_version_id,'stage_assignment_id',p_stage_assignment_id));
    SELECT x.scope_id INTO sc FROM pol.action_request x WHERE x.tenant_id=p_tenant AND x.id=p_request;
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;   -- unknown = not reviewable by this caller
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, sc, 'ReviewAction');
    PERFORM api._aud_context(p_tenant);
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) IS DISTINCT FROM 'ADMIT' THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit this work' USING ERRCODE='55000'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.review_action.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.action_request:'||p_tenant::text||':'||p_request::text, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'ReviewAction',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT (prior.result_projection->>'review_id')::uuid, prior.result_projection->>'request_status', prior.result_projection->>'stage_state',
            (prior.result_projection->>'request_version')::bigint,
            (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.subject_table,a.subject_id)=(p_tenant,'pol.review_decision',(prior.result_projection->>'review_id')::uuid)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    SELECT * INTO r FROM pol.action_request x WHERE x.tenant_id=p_tenant AND x.id=p_request FOR UPDATE;
    IF r.version<>p_expected_request_version THEN RAISE EXCEPTION 'stale_expected_version' USING ERRCODE='40001'; END IF;
    IF r.payload_hash<>p_request_payload_hash THEN RAISE EXCEPTION 'request_payload_mismatch' USING ERRCODE='23514'; END IF;
    IF r.state NOT IN ('SUBMITTED','PENDING') THEN RAISE EXCEPTION 'request_not_reviewable' USING ERRCODE='23514'; END IF;
    SELECT * INTO b FROM pol.review_intent_binding x WHERE (x.tenant_id,x.request_id)=(p_tenant,r.id);
    at := clock_timestamp();
    IF b.id IS NULL OR at >= b.valid_until THEN RAISE EXCEPTION 'review_window_closed' USING ERRCODE='23514'; END IF;   -- expiry rechecked under the lock
    SELECT * INTO s FROM pol.approval_stage_assignment a WHERE (a.tenant_id,a.id,a.request_id)=(p_tenant,p_stage_assignment_id,r.id);
    IF NOT FOUND OR s.stage_key<>p_review_stage_key OR s.state<>'PENDING'
       OR EXISTS (SELECT FROM pol.approval_stage_assignment p WHERE (p.tenant_id,p.request_id)=(p_tenant,r.id) AND p.stage_order<s.stage_order AND p.state<>'APPROVED') THEN
        RAISE EXCEPTION 'review_stage_unavailable' USING ERRCODE='23514'; END IF;
    IF (CASE WHEN s.genesis_route_id IS NOT NULL THEN s.genesis_route_id ELSE s.policy_version_id END) IS DISTINCT FROM p_route_version_id THEN
        RAISE EXCEPTION 'route_version_mismatch' USING ERRCODE='23514'; END IF;
    IF w.actor_id=r.requested_by THEN RAISE EXCEPTION 'reviewer_not_independent' USING ERRCODE='42501'; END IF;
    IF EXISTS (SELECT FROM pol.review_decision d WHERE (d.tenant_id,d.stage_assignment_id,d.reviewer_id)=(p_tenant,s.id,w.actor_id)) THEN
        RAISE EXCEPTION 'reviewer_already_decided' USING ERRCODE='23505'; END IF;   -- one decision per reviewer and stage: no second vote
    IF EXISTS (SELECT FROM unnest(p_evidence_ids) e WHERE NOT EXISTS (SELECT FROM ops.evidence_artifact a WHERE (a.tenant_id,a.id)=(p_tenant,e))) THEN
        RAISE EXCEPTION 'evidence_reference_not_in_tenant' USING ERRCODE='23503'; END IF;
    IF s.genesis_route_id IS NOT NULL THEN SELECT * INTO g FROM pol.genesis_route x WHERE x.tenant_id=p_tenant AND x.id=s.genesis_route_id; digest:=g.intent_digest::text;
    ELSE digest:=pol.ordinary_route_digest(); END IF;
    SELECT coalesce(max(d.version),0)+1 INTO ver FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.request_id=r.id;
    at := clock_timestamp();
    INSERT INTO pol.review_decision (id,tenant_id,version,created_at,updated_at,request_id,reviewer_id,decision,reason,policy_version_id,genesis_route_id,stage_assignment_id,
        review_authority_decision_id,request_payload_digest,route_policy_digest,reviewed_at)
      VALUES (did,p_tenant,ver,at,at,r.id,w.actor_id,p_decision,p_reason,s.policy_version_id,s.genesis_route_id,s.id,w.authority_decision_id,r.payload_hash,digest,at);
    IF p_decision='REJECT' THEN newstage:='REJECTED';
    ELSIF p_decision='APPROVE' THEN
        SELECT count(DISTINCT d.reviewer_id) INTO n FROM pol.review_decision d WHERE d.tenant_id=p_tenant AND d.stage_assignment_id=s.id AND d.decision='APPROVE';
        IF n>=s.required_reviewer_count THEN newstage:='APPROVED'; END IF;
    END IF;   -- ACKNOWLEDGE and RETURN never change the stage; ACKNOWLEDGE never counts towards the quorum
    IF newstage IS NOT NULL THEN UPDATE pol.approval_stage_assignment a SET state=newstage WHERE a.tenant_id=p_tenant AND a.id=s.id AND a.state='PENDING'; END IF;
    newreq := r.state;
    IF newstage='REJECTED' THEN newreq:='REJECTED';
    ELSIF p_decision='RETURN' THEN newreq:='RETURNED';
    ELSIF p_decision='APPROVE' AND pol.request_fully_approved(p_tenant,r.id) THEN newreq:='APPROVED'; END IF;
    newver := r.version;
    IF newreq<>r.state THEN
        UPDATE pol.action_request x SET state=newreq,version=x.version+1,updated_at=at WHERE x.tenant_id=p_tenant AND x.id=r.id;
        newver := r.version+1;
    END IF;
    proj := jsonb_build_object('review_id',did::text,'request_status',newreq,'stage_state',coalesce(newstage,'PENDING'),'request_version',newver,
            'evidence_ids',(SELECT coalesce(jsonb_agg(y::text ORDER BY y::text),'[]'::jsonb) FROM unnest(p_evidence_ids) y));
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,NULL,'ReviewAction',p_idempotency_key,h,'RECORDED',w.actor_id,r.scope_id,'CR-B02-REQUEST-LIFECYCLE-E/v1',gen_random_uuid(),
        api._payload_hash(proj),proj,'[]','{}');
    sq := api._append_audit(p_tenant, r.scope_id, w.actor_id, NULL, 'ReviewAction', 'pol.review_decision', did, h);
    RETURN QUERY SELECT did, newreq, coalesce(newstage,'PENDING'), newver, sq, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 7. TransitionRequest (C/189): WITHDRAW / EXPIRE (RETURN HELD)
CREATE FUNCTION api.transition_request(p_subject text, p_tenant uuid, p_request uuid, p_transition text, p_reason text, p_expected_version bigint,
    p_idempotency_key text)
RETURNS TABLE (subject_ref uuid, state text, version bigint, evidence_ids uuid[], effect_refs uuid[], transition_id uuid, audit_seq bigint, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; h char(64); prior ops.command_receipt; t pol.request_transition; r pol.action_request;
        b pol.review_intent_binding; sc uuid; at timestamptz; typed boolean; tostate text; sq bigint; tid uuid:=gen_random_uuid(); rcp uuid:=gen_random_uuid();
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_request IS NULL OR p_transition IS NULL OR p_transition NOT IN ('WITHDRAW','EXPIRE','RETURN')
       OR p_reason IS NULL OR char_length(p_reason) NOT BETWEEN 1 AND 4000 OR p_reason !~ '[^[:space:]]'
       OR p_expected_version IS NULL OR p_expected_version<0
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'request_transition_invalid' USING ERRCODE='23514'; END IF;
    IF p_transition='RETURN' THEN
        RAISE EXCEPTION 'HELD: a TransitionRequest RETURN is not decided; a reviewer returns a request with ReviewAction RETURN' USING ERRCODE='55000'; END IF;
    h := api._payload_hash(jsonb_build_object('action','TransitionRequest','request_id',p_request,'transition',p_transition,'reason',p_reason,
            'expected_version',p_expected_version));
    SELECT x.scope_id INTO sc FROM pol.action_request x WHERE x.tenant_id=p_tenant AND x.id=p_request;
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, sc, 'TransitionRequest');
    PERFORM api._aud_context(p_tenant);
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) IS DISTINCT FROM 'ADMIT' THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit this work' USING ERRCODE='55000'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.transition_request.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.action_request:'||p_tenant::text||':'||p_request::text, 0));
    SELECT * INTO prior FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(p_tenant,'TransitionRequest',p_idempotency_key);
    IF FOUND THEN
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        SELECT * INTO t FROM pol.request_transition x WHERE (x.tenant_id,x.receipt_id)=(p_tenant,prior.id);
        RETURN QUERY SELECT t.request_id, t.to_state, t.to_version, '{}'::uuid[], '{}'::uuid[], t.id,
            (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.subject_table,a.subject_id)=(p_tenant,'pol.request_transition',t.id)), true;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    SELECT * INTO r FROM pol.action_request x WHERE x.tenant_id=p_tenant AND x.id=p_request FOR UPDATE;
    IF r.version<>p_expected_version THEN RAISE EXCEPTION 'stale_expected_version' USING ERRCODE='40001'; END IF;
    SELECT * INTO b FROM pol.review_intent_binding x WHERE (x.tenant_id,x.request_id)=(p_tenant,r.id);
    typed := b.intent_version='CR-B02-REQUEST-LIFECYCLE-E/v1' AND b.mode='APPLY_AFTER_REVIEW';
    IF r.state='ADOPTED' OR EXISTS (SELECT FROM pol.review_intent_consumption c WHERE (c.tenant_id,c.binding_id)=(p_tenant,b.id)) THEN
        RAISE EXCEPTION 'request_already_adopted' USING ERRCODE='23514'; END IF;   -- executed cannot withdraw
    IF NOT (r.state IN ('SUBMITTED','PENDING') OR (r.state='APPROVED' AND coalesce(typed,false))) OR b.id IS NULL THEN
        RAISE EXCEPTION 'request_transition_not_allowed' USING ERRCODE='23514'; END IF;
    IF p_transition='WITHDRAW' AND w.actor_id<>r.requested_by THEN RAISE EXCEPTION 'transition_actor_not_allowed' USING ERRCODE='42501'; END IF;
    at := clock_timestamp();
    IF p_transition='EXPIRE' AND at < b.valid_until THEN RAISE EXCEPTION 'request_not_expired' USING ERRCODE='23514'; END IF;   -- rechecked at commit time
    tostate := CASE p_transition WHEN 'WITHDRAW' THEN 'WITHDRAWN' ELSE 'EXPIRED' END;
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,result_hash,result_projection,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,NULL,'TransitionRequest',p_idempotency_key,h,'RECORDED',w.actor_id,r.scope_id,'CR-B02-REQUEST-LIFECYCLE-E/v1',gen_random_uuid(),
        api._payload_hash(jsonb_build_object('request_id',r.id::text,'state',tostate,'version',r.version+1)),
        jsonb_build_object('request_id',r.id::text,'state',tostate,'version',r.version+1),'[]','{}');
    INSERT INTO pol.request_transition (id,tenant_id,request_id,scope_id,transition,from_state,to_state,from_version,to_version,reason,actor_id,authority_decision_id,
        receipt_id,occurred_at)
      VALUES (tid,p_tenant,r.id,r.scope_id,p_transition,r.state,tostate,r.version,r.version+1,p_reason,w.actor_id,w.authority_decision_id,rcp,at);
    UPDATE pol.approval_stage_assignment a SET state='EXPIRED' WHERE (a.tenant_id,a.request_id)=(p_tenant,r.id) AND a.state='PENDING';
    UPDATE pol.action_request x SET state=tostate, version=x.version+1, updated_at=at WHERE x.tenant_id=p_tenant AND x.id=r.id;
    sq := api._append_audit(p_tenant, r.scope_id, w.actor_id, NULL, 'TransitionRequest', 'pol.request_transition', tid, h);
    RETURN QUERY SELECT r.id, tostate, r.version+1, '{}'::uuid[], '{}'::uuid[], tid, sq, false;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 8. AdoptRequest (C/6) and the first review_intent_consumption writer (T/460)
-- PRIVATE. Called by the owning-domain writer inside its transaction, BEFORE it writes the effect rows whose ids it passes as p_effect_refs
-- (all in one transaction: the receipt, the consumption and the effect commit or roll back together). p_action_key is the WRITER's own
-- action (a constant of that writer, never the request's), p_effect_digest = api._payload_hash(<the effect payload it writes>); both must
-- equal the request's action and the digest of its approved requested_payload. p_effect_refs NULL = check only: every check runs, then HELD
-- (the public AdoptRequest has no handler). The replay key is the owning writer's idempotency key.
CREATE FUNCTION api._adopt_request(p_subject text, p_tenant uuid, p_request uuid, p_action_key text, p_expected_request_version bigint,
    p_request_payload_hash text, p_effect_digest text, p_effect_refs uuid[], p_result_projection jsonb, p_idempotency_key text)
RETURNS TABLE (request_id uuid, target_receipt_id uuid, consumption_id uuid, state text, request_version bigint, audit_seq bigint, replayed boolean,
               approved_payload jsonb)
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE w record; h char(64); prior ops.command_receipt; r pol.action_request; b pol.review_intent_binding; d pol.review_decision; c pol.review_intent_consumption;
        sc uuid; ak text; at timestamptz; proj jsonb; stages char(64); sq bigint; rcp uuid:=gen_random_uuid(); occ uuid:=gen_random_uuid(); cid uuid:=gen_random_uuid();
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.require_read_committed();
    IF p_request IS NULL OR p_expected_request_version IS NULL OR p_expected_request_version<0
       OR p_action_key IS NULL OR p_action_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$'
       OR p_request_payload_hash IS NULL OR p_request_payload_hash COLLATE "C" !~ '^[a-f0-9]{64}$'
       OR p_effect_digest IS NULL OR p_effect_digest COLLATE "C" !~ '^[a-f0-9]{64}$'
       OR (p_effect_refs IS NOT NULL AND (coalesce(array_ndims(p_effect_refs),0)<>1 OR array_position(p_effect_refs,NULL) IS NOT NULL
           OR cardinality(p_effect_refs) NOT BETWEEN 1 AND 1000 OR (SELECT count(DISTINCT y) FROM unnest(p_effect_refs) y)<>cardinality(p_effect_refs)))
       OR (p_result_projection IS NOT NULL AND jsonb_typeof(p_result_projection) IS DISTINCT FROM 'object')
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'adopt_request_invalid' USING ERRCODE='23514'; END IF;
    h := api._payload_hash(jsonb_build_object('action','AdoptRequest','request_id',p_request,'action_key',p_action_key,
            'expected_request_version',p_expected_request_version,'request_payload_hash',p_request_payload_hash,'effect_digest',p_effect_digest));
    SELECT x.scope_id, x.action_key INTO sc, ak FROM pol.action_request x WHERE x.tenant_id=p_tenant AND x.id=p_request;
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    SELECT * INTO w FROM api._mint(p_subject, p_tenant, sc, ak);   -- current authority for the requested action, rechecked now
    PERFORM api._aud_context(p_tenant);
    IF sas.resource_admission(NULL, NULL, NULL, 'MANDATORY', clock_timestamp()) IS DISTINCT FROM 'ADMIT' THEN
        RAISE EXCEPTION 'HELD: resource admission did not admit this work' USING ERRCODE='55000'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.adopt_request.key:'||p_tenant::text||':'||p_idempotency_key, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.action_request:'||p_tenant::text||':'||p_request::text, 0));
    SELECT * INTO prior FROM ops.command_receipt x WHERE (x.tenant_id,x.action_key,x.idempotency_key)=(p_tenant,ak,p_idempotency_key);
    IF FOUND THEN   -- T/460: the same replay returns the original receipt
        IF prior.actor_id<>w.actor_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash<>h OR prior.request_ref IS DISTINCT FROM p_request THEN
            RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        SELECT * INTO c FROM pol.review_intent_consumption x WHERE (x.tenant_id,x.apply_receipt_id)=(p_tenant,prior.id);
        RETURN QUERY SELECT p_request, prior.id, c.id, 'ADOPTED'::text,
            (SELECT x.version FROM pol.action_request x WHERE (x.tenant_id,x.id)=(p_tenant,p_request)),
            (SELECT a.seq FROM aud.audit_record a WHERE (a.tenant_id,a.subject_table,a.subject_id)=(p_tenant,'pol.review_intent_consumption',c.id)), true,
            (SELECT x.payload->'requested_payload' FROM pol.action_request x WHERE (x.tenant_id,x.id)=(p_tenant,p_request));
        RETURN;
    END IF;
    SELECT * INTO r FROM pol.action_request x WHERE x.tenant_id=p_tenant AND x.id=p_request FOR UPDATE;
    SELECT * INTO b FROM pol.review_intent_binding x WHERE (x.tenant_id,x.request_id)=(p_tenant,r.id);
    IF b.id IS NULL OR b.intent_version<>'CR-B02-REQUEST-LIFECYCLE-E/v1' OR b.mode<>'APPLY_AFTER_REVIEW' THEN
        RAISE EXCEPTION 'request_not_adoptable' USING ERRCODE='23514'; END IF;
    IF p_action_key<>r.action_key OR p_action_key<>b.intent_key THEN   -- MC04: an approval is never consumed by another action's writer
        RAISE EXCEPTION 'adopt_action_mismatch' USING ERRCODE='42501'; END IF;
    IF r.state='ADOPTED' OR EXISTS (SELECT FROM pol.review_intent_consumption x WHERE (x.tenant_id,x.binding_id)=(p_tenant,b.id)) THEN
        RAISE EXCEPTION 'request_already_adopted' USING ERRCODE='23505'; END IF;   -- one committed apply per binding
    IF r.state='WITHDRAWN' THEN RAISE EXCEPTION 'request_withdrawn' USING ERRCODE='23514'; END IF;   -- no replay after withdrawal
    IF r.state='EXPIRED' THEN RAISE EXCEPTION 'request_expired' USING ERRCODE='23514'; END IF;
    IF r.state<>'APPROVED' OR NOT pol.request_fully_approved(p_tenant,r.id) THEN RAISE EXCEPTION 'request_not_approved' USING ERRCODE='23514'; END IF;
    IF r.version<>p_expected_request_version THEN RAISE EXCEPTION 'stale_expected_version' USING ERRCODE='40001'; END IF;
    IF r.payload_hash<>p_request_payload_hash THEN RAISE EXCEPTION 'request_payload_mismatch' USING ERRCODE='23514'; END IF;
    IF jsonb_typeof(r.payload->'requested_payload') IS DISTINCT FROM 'object' OR p_effect_digest<>api._payload_hash(r.payload->'requested_payload') THEN
        RAISE EXCEPTION 'adopt_effect_digest_mismatch' USING ERRCODE='23514'; END IF;   -- MC04: the effect is exactly the approved payload
    IF w.actor_id<>r.requested_by THEN RAISE EXCEPTION 'adopter_not_requester' USING ERRCODE='42501'; END IF;
    at := clock_timestamp();
    IF at >= b.valid_until THEN RAISE EXCEPTION 'review_window_closed' USING ERRCODE='23514'; END IF;
    IF p_effect_refs IS NULL THEN
        RAISE EXCEPTION 'HELD: no owning-domain handler adopts action %; an adoption happens only inside the owning writer', ak USING ERRCODE='55000'; END IF;
    -- the final approval: the newest APPROVE of the last stage (every stage is APPROVED with its distinct-reviewer quorum, 031 guard)
    SELECT x.* INTO d FROM pol.review_decision x JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.id)=(x.tenant_id,x.stage_assignment_id)
     WHERE (x.tenant_id,x.request_id)=(p_tenant,r.id) AND x.decision='APPROVE' ORDER BY s.stage_order DESC, x.reviewed_at DESC, x.version DESC LIMIT 1;
    SELECT encode(sha256(convert_to(string_agg(s.id::text||':'||s.stage_key||':'||s.state||':'||s.required_reviewer_count::text, '|' ORDER BY s.stage_order),'UTF8')),'hex')
      INTO stages FROM pol.approval_stage_assignment s WHERE (s.tenant_id,s.request_id)=(p_tenant,r.id);
    proj := coalesce(p_result_projection,'{}'::jsonb) || jsonb_build_object('request_id',r.id::text,'state','ADOPTED');
    INSERT INTO ops.occurrence (id,tenant_id,version,created_at,updated_at,origin_namespace,origin_id,payload_hash,actor_id,occurred_at,submitted_at,state)
      VALUES (occ,p_tenant,1,at,at,'pol.review_intent_consumption',cid::text,h,w.actor_id,at,at,'RECORDED');
    INSERT INTO ops.command_receipt (id,tenant_id,version,created_at,updated_at,occurrence_id,action_key,idempotency_key,payload_hash,state,actor_id,scope_id,
        contract_version,correlation_id,committed_at,result_hash,result_projection,request_ref,effect_refs,aggregate_versions)
      VALUES (rcp,p_tenant,1,at,at,occ,r.action_key,p_idempotency_key,h,'COMMITTED',w.actor_id,r.scope_id,'CR-B02-REQUEST-LIFECYCLE-E/adopt.v1',gen_random_uuid(),at,
        api._payload_hash(proj),proj,r.id,(SELECT jsonb_agg(y::text ORDER BY y::text) FROM unnest(p_effect_refs) y),
        jsonb_build_object('pol.action_request',r.version+1));
    INSERT INTO pol.review_intent_consumption (id,tenant_id,binding_id,final_review_decision_id,apply_receipt_id,normalized_apply_digest,approved_stage_set_digest)
      VALUES (cid,p_tenant,b.id,d.id,rcp,h,stages);
    UPDATE pol.action_request x SET state='ADOPTED', version=x.version+1, updated_at=at WHERE x.tenant_id=p_tenant AND x.id=r.id;
    sq := api._append_audit(p_tenant, r.scope_id, w.actor_id, occ, 'AdoptRequest', 'pol.review_intent_consumption', cid, h);
    RETURN QUERY SELECT r.id, rcp, cid, 'ADOPTED'::text, r.version+1, sq, false, r.payload->'requested_payload';
END $$;

-- PUBLIC C/6 surface: every check, then HELD (no owning-domain handler yet), or the replay of an owning writer's adoption with this key.
-- C/6 names no target action or effect: the public surface binds the request's own action and the digest of its approved payload, which is
-- exactly what an owning writer's adoption had to bind (so its replay matches).
CREATE FUNCTION api.adopt_request(p_subject text, p_tenant uuid, p_request uuid, p_expected_request_version bigint, p_request_payload_hash text,
    p_evidence_ids uuid[], p_occurrence_id uuid, p_exception_assignment_id uuid, p_idempotency_key text)
RETURNS TABLE (request_id uuid, target_receipt_id uuid, state text, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); a record; ak text; dg text;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM api._require_verified_subject(p_subject);
    IF p_evidence_ids IS NULL OR coalesce(array_ndims(p_evidence_ids),1)<>1 OR array_position(p_evidence_ids,NULL) IS NOT NULL OR cardinality(p_evidence_ids)>1000
       OR (SELECT count(DISTINCT y) FROM unnest(p_evidence_ids) y)<>cardinality(p_evidence_ids) THEN
        RAISE EXCEPTION 'adopt_request_invalid' USING ERRCODE='23514'; END IF;
    IF p_exception_assignment_id IS NOT NULL THEN
        RAISE EXCEPTION 'HELD: bounded exceptions (E7) are not built; an adoption that names one is held' USING ERRCODE='55000'; END IF;
    SELECT x.action_key, api._payload_hash(coalesce(x.payload->'requested_payload','null'::jsonb)) INTO ak, dg FROM pol.action_request x
     WHERE x.tenant_id=p_tenant AND x.id=p_request;
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;   -- as _adopt_request: unknown = not adoptable by this caller
    SELECT * INTO a FROM api._adopt_request(p_subject, p_tenant, p_request, ak, p_expected_request_version, p_request_payload_hash, dg, NULL, NULL,
        p_idempotency_key);
    -- reached only for a replay (a new adoption without a handler is HELD inside _adopt_request)
    IF EXISTS (SELECT FROM unnest(p_evidence_ids) e WHERE NOT EXISTS (SELECT FROM ops.evidence_artifact x WHERE (x.tenant_id,x.id)=(p_tenant,e)))
       OR (p_occurrence_id IS NOT NULL AND NOT EXISTS (SELECT FROM ops.occurrence x WHERE (x.tenant_id,x.id)=(p_tenant,p_occurrence_id))) THEN
        RAISE EXCEPTION 'evidence_reference_not_in_tenant' USING ERRCODE='23503'; END IF;
    RETURN QUERY SELECT a.request_id, a.target_receipt_id, a.state, a.replayed;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;

-- ---------------------------------------------------------------- 9. K-1 registry row, ownership and grants
-- TransitionRequest: NONMONETARY, tenant-grantable through the 048 writer, handler api.transition_request. RequestAction mints the requested
-- action's own key; ReviewAction keeps its 036 row; AdoptRequest mints the requested action's key (no separate grant).
INSERT INTO iam.grantable_action VALUES ('TransitionRequest','NONMONETARY','transition_request','052','SUPPORTED',false);

REVOKE ALL ON FUNCTION pol.require_request_transition_basis(), ops.require_typed_adoption_receipt() FROM PUBLIC;
REVOKE ALL ON FUNCTION api.request_action(text,uuid,uuid,text,jsonb,text,uuid[],bigint,timestamptz,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION api.review_action(text,uuid,uuid,text,text,uuid[],bigint,text,text,uuid,uuid,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION api.transition_request(text,uuid,uuid,text,text,bigint,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION api._adopt_request(text,uuid,uuid,text,bigint,text,text,uuid[],jsonb,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION api.adopt_request(text,uuid,uuid,bigint,text,uuid[],uuid,uuid,text) FROM PUBLIC;
ALTER FUNCTION api.request_action(text,uuid,uuid,text,jsonb,text,uuid[],bigint,timestamptz,text) OWNER TO c10_definer;
ALTER FUNCTION api.review_action(text,uuid,uuid,text,text,uuid[],bigint,text,text,uuid,uuid,text) OWNER TO c10_definer;
ALTER FUNCTION api.transition_request(text,uuid,uuid,text,text,bigint,text) OWNER TO c10_definer;
ALTER FUNCTION api._adopt_request(text,uuid,uuid,text,bigint,text,text,uuid[],jsonb,text) OWNER TO c10_definer;
ALTER FUNCTION api.adopt_request(text,uuid,uuid,bigint,text,uuid[],uuid,uuid,text) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.request_action(text,uuid,uuid,text,jsonb,text,uuid[],bigint,timestamptz,text) TO c10_app_writer;
GRANT EXECUTE ON FUNCTION api.review_action(text,uuid,uuid,text,text,uuid[],bigint,text,text,uuid,uuid,text) TO c10_app_writer;
GRANT EXECUTE ON FUNCTION api.transition_request(text,uuid,uuid,text,text,bigint,text) TO c10_app_writer;
GRANT EXECUTE ON FUNCTION api.adopt_request(text,uuid,uuid,bigint,text,uuid[],uuid,uuid,text) TO c10_app_writer;
