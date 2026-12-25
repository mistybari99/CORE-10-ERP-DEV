-- 127 (PROVISIONAL file number; the final number is set on issue #113 at the train; lane L1, C10-ENGINE): K-156, ruled 2026-12-25: an approval of
-- money keeps what is approved. Until now a request on the 041/056 route stored an amount, a currency and a digest, so neither the reviewer
-- nor the person who asked could read back which goods, how many, at what price or why, and an approved request could not be finished after
-- the page was opened again.
-- Sources: Center K-156 (1) to (5), K-158, H-20.3, H-21.28, H-21.34; 041, 049, 101, 125; #112 comments 8048216348, 8055287848, 8055913111.
--
-- (1) pol.effect_subject: one append-only row per request with the document that was asked. The document is the command's own request, as the
--     effect basis (api.ui_b04_effect_basis, 101 and its successors) returns it: what the person asked, with the members that only the server
--     may fill, such as an entity's currency. K-156 (1) says 'exactly the content the plan hashes'; the digest of several commands is made from
--     other digests, or from lines the server works out, so that content cannot be read or sent again. The tie to the digest is kept in another
--     way: the server works out amount, currency and digest from this very document in the same transaction, a guard compares them with the
--     request, and the command works the digest out again from what it is given (Center K-165).
-- (2) api.request_effect_review: the person sends the document, never a digest or an amount. The request itself is opened by
--     api.request_effect_approval, unchanged: the same right, the same route (a setting in force, else the default of 125), the same quorum.
--     With an idempotency key: the same request again gives the same answer.
-- (3) Nobody reads the table directly. The reads of the console (C10-CONNECT) show a document only to a person who may vote on that request or
--     who made it.
-- (4) A request without a document stays valid in synthetic use; before Operational Activation a money action needs one.
-- NOT HERE: no action is added to the effect basis (each command's own card does that), no read, no change of a function that exists.
-- K-3: new objects only. Renumbering: the file name only.
-- Tests: tests/b04-eng-effect-subject-postgres.mjs (receipt key b04_ef_postgres).

DO $check$ BEGIN
    IF to_regclass('pol.effect_subject') IS NOT NULL OR to_regprocedure('api.ui_b04_effect_basis(text,uuid,uuid,text,jsonb)') IS NULL
       OR to_regprocedure('api.request_effect_approval(text,uuid,uuid,text,text,text,text,timestamptz,integer)') IS NULL OR to_regclass('pol.default_approval_route') IS NULL THEN
        RAISE EXCEPTION '127 expects 101, 125 and none of its own objects' USING ERRCODE='55000'; END IF;
END $check$;

-- ---------------------------------------------------------------- 1. the document of an approval request
CREATE TABLE pol.effect_subject (
    tenant_id uuid NOT NULL,
    request_id uuid NOT NULL,
    action_key text NOT NULL,
    requested_by uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    document jsonb NOT NULL CONSTRAINT effect_subject_document_form CHECK (jsonb_typeof(document) = 'object' AND octet_length(document::text) <= 262144),
    amount text NOT NULL,
    currency text NOT NULL,
    effect_digest char(64) NOT NULL,
    idempotency_key text NOT NULL,
    payload_hash char(64) NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (tenant_id, request_id),
    CONSTRAINT effect_subject_one_key UNIQUE (tenant_id, idempotency_key),
    FOREIGN KEY (tenant_id, request_id) REFERENCES pol.action_request(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX effect_subject_requester ON pol.effect_subject(requested_by);

-- One producer, and a document only for the request it was worked out for: same action, amount, currency, digest and person.
CREATE FUNCTION pol.guard_effect_subject_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog, pg_temp AS $$
BEGIN
    IF current_user <> 'c10_definer' THEN
        RAISE EXCEPTION 'HELD: EFFECT_SUBJECT_PRODUCER_ONLY: pol.effect_subject is produced only by api.request_effect_review; re-entry another producer only with its own K-1 row and K-3 owner' USING ERRCODE='55000'; END IF;
    PERFORM 1 FROM pol.action_request q WHERE q.tenant_id = NEW.tenant_id AND q.id = NEW.request_id AND q.action_key = NEW.action_key AND q.requested_by = NEW.requested_by
        AND q.payload = jsonb_build_object('amount', NEW.amount, 'currency', NEW.currency, 'effect_digest', NEW.effect_digest::text) AND q.state = 'SUBMITTED';
    IF NOT FOUND THEN RAISE EXCEPTION 'effect_subject_not_of_this_request' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pol.guard_effect_subject_insert() FROM PUBLIC;
CREATE TRIGGER guard_effect_subject_producer BEFORE INSERT ON pol.effect_subject FOR EACH ROW EXECUTE FUNCTION pol.guard_effect_subject_insert();
CREATE TRIGGER preserve_effect_subject_history BEFORE UPDATE OR DELETE OR TRUNCATE ON pol.effect_subject FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
ALTER TABLE pol.effect_subject ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
REVOKE ALL ON pol.effect_subject FROM PUBLIC;
GRANT SELECT, INSERT ON pol.effect_subject TO c10_definer;
CREATE POLICY c10_definer_select ON pol.effect_subject FOR SELECT TO c10_definer USING (tenant_id = aud.rls_tenant());
CREATE POLICY c10_definer_insert ON pol.effect_subject FOR INSERT TO c10_definer WITH CHECK (tenant_id = aud.rls_tenant());

-- ---------------------------------------------------------------- 2. asking for an approval with its document
CREATE FUNCTION api.request_effect_review(p_subject text, p_tenant uuid, p_scope uuid, p_action text, p_request jsonb, p_valid_until timestamptz, p_idempotency_key text)
RETURNS TABLE (request_id uuid, stage_id uuid, required_reviewers integer, amount text, currency text, effect_digest text, valid_until timestamptz, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE ctx0 text := current_setting('c10.aud_tenant', true); w record; b record; o record; h char(64); prior pol.effect_subject;
BEGIN
    PERFORM set_config('c10.aud_tenant', '', true);
    PERFORM pol.require_read_committed();
    PERFORM api._require_bound_subject(p_subject);
    IF p_tenant IS NULL OR p_scope IS NULL OR p_action IS NULL OR jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR octet_length(p_request::text) > 262144
       OR p_valid_until IS NULL OR NOT isfinite(p_valid_until)
       OR p_idempotency_key IS NULL OR p_idempotency_key COLLATE "C" !~ '^[A-Za-z0-9_.:/-]{1,160}$' THEN
        RAISE EXCEPTION 'effect_review_request_invalid' USING ERRCODE='23514'; END IF;
    SELECT * INTO w FROM api._prove(p_subject, p_tenant, p_scope, p_action);      -- the right first: nothing stored is told without it
    PERFORM api._aud_context(p_tenant);
    h := api._payload_hash(jsonb_build_object('command','RequestEffectReview','scope_id',p_scope,'action_key',p_action,'request',p_request,'valid_until',api._instant(p_valid_until)));
    PERFORM pg_advisory_xact_lock(hashtextextended('pol.effect_subject:'||p_tenant::text||':'||p_idempotency_key, 0));
    SELECT * INTO prior FROM pol.effect_subject x WHERE x.tenant_id = p_tenant AND x.idempotency_key = p_idempotency_key;
    IF FOUND THEN
        IF prior.requested_by <> w.principal_id THEN RAISE EXCEPTION 'idempotency_key_reused_by_another_actor' USING ERRCODE='23505'; END IF;
        IF prior.payload_hash <> h THEN RAISE EXCEPTION 'idempotency_key_reused_with_different_payload' USING ERRCODE='23505'; END IF;
        RETURN QUERY SELECT prior.request_id, s.id, s.required_reviewer_count::integer, prior.amount, prior.currency, prior.effect_digest::text, p_valid_until, true
          FROM pol.approval_stage_assignment s WHERE s.tenant_id = p_tenant AND s.request_id = prior.request_id ORDER BY s.stage_order LIMIT 1;
        PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true); RETURN;
    END IF;
    -- the server's own amount, currency and digest for exactly this document; the request goes through the unchanged route
    SELECT * INTO STRICT b FROM api.ui_b04_effect_basis(p_subject, p_tenant, p_scope, p_action, p_request);
    SELECT * INTO STRICT o FROM api.request_effect_approval(p_subject, p_tenant, p_scope, p_action, b.amount, b.currency, b.effect_digest, p_valid_until, NULL::integer);
    PERFORM api._aud_context(p_tenant);
    INSERT INTO pol.effect_subject (tenant_id, request_id, action_key, requested_by, document, amount, currency, effect_digest, idempotency_key, payload_hash)
      VALUES (p_tenant, o.request_id, p_action, w.principal_id, b.request, b.amount, b.currency, b.effect_digest, p_idempotency_key, h);
    RETURN QUERY SELECT o.request_id, o.stage_id, s.required_reviewer_count::integer, b.amount, b.currency, b.effect_digest, p_valid_until, false
      FROM pol.approval_stage_assignment s WHERE s.tenant_id = p_tenant AND s.id = o.stage_id;
    PERFORM set_config('c10.aud_tenant', coalesce(ctx0, ''), true);
END $$;
REVOKE ALL ON FUNCTION api.request_effect_review(text, uuid, uuid, text, jsonb, timestamptz, text) FROM PUBLIC;
ALTER FUNCTION api.request_effect_review(text, uuid, uuid, text, jsonb, timestamptz, text) OWNER TO c10_definer;
GRANT EXECUTE ON FUNCTION api.request_effect_review(text, uuid, uuid, text, jsonb, timestamptz, text) TO c10_app_writer;
