-- 030 (LOCAL CANDIDATE; CR-B02-MC-GENESIS-028-01 item 3; unreviewed). Trust-anchor enrollment / verification / rotation / revocation
-- UNDER the existing IAM contract of migration 016 (sas.platform_root_trust_record: offline ceremony records with an independent
-- witness, ESTABLISH/ROTATE/REVOKE/RECOVER). 016 binds ceremonies and grants but stores no public keys; this adds ONLY public keys:
--   * PUBLIC key material only (Ed25519 SPKI, exactly 44 bytes with the fixed algorithm prefix). There is no column that can hold a
--     private key, password or secret, and the application refuses private-key encodings before they reach SQL.
--   * Every key is enrolled under one root ceremony record, by an authenticated enroller, and becomes usable only after an
--     INDEPENDENT verification by that ceremony's independent witness (never the enroller, never the key holder).
--   * Lifecycle is an append-only hash-linked event chain: ENROLLED -> VERIFIED -> ACTIVATED -> ROTATED | REVOKED (REVOKED from any
--     live state). A key is "active" at an instant only if its latest event at that instant is ACTIVATED, inside the ceremony window,
--     and the policy line has not been revoked by a later ceremony record.
--   * provenance separates OPERATIONAL from SYNTHETIC_TEST keys. SYNTHETIC_TEST rows can be inserted only when the session sets
--     core10.allow_synthetic_trust='on' (a guard against accidental use in a throwaway test DB, NOT a security boundary); the trusted
--     server verifier additionally refuses SYNTHETIC_TEST keys outright, so a synthetic signature can never become operational authority.
CREATE TABLE sas.platform_trust_key (
    id uuid PRIMARY KEY,
    principal_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    key_id char(64) NOT NULL UNIQUE CHECK (key_id COLLATE "C" ~ '^[a-f0-9]{64}$'),
    algorithm text NOT NULL CHECK (algorithm='ed25519'),
    public_key_spki bytea NOT NULL CHECK (octet_length(public_key_spki)=44 AND substring(public_key_spki from 1 for 12)='\x302a300506032b6570032100'::bytea),
    provenance text NOT NULL CHECK (provenance IN ('OPERATIONAL','SYNTHETIC_TEST')),
    root_trust_record_id uuid NOT NULL REFERENCES sas.platform_root_trust_record(id) ON DELETE RESTRICT,
    enrolled_by uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    possession_proof_digest char(64) NOT NULL CHECK (possession_proof_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
    CHECK (key_id = encode(sha256(public_key_spki),'hex'))
);
CREATE INDEX platform_trust_key_principal ON sas.platform_trust_key(principal_id);
CREATE INDEX platform_trust_key_root ON sas.platform_trust_key(root_trust_record_id);
CREATE INDEX platform_trust_key_enroller ON sas.platform_trust_key(enrolled_by);

CREATE TABLE sas.platform_trust_key_event (
    id uuid PRIMARY KEY,
    key_ref uuid NOT NULL REFERENCES sas.platform_trust_key(id) ON DELETE RESTRICT,
    seq integer NOT NULL CHECK (seq>=1),
    event_kind text NOT NULL CHECK (event_kind IN ('ENROLLED','VERIFIED','ACTIVATED','ROTATED','REVOKED')),
    actor_id uuid NOT NULL REFERENCES iam.principal(id) ON DELETE RESTRICT,
    witness_id uuid REFERENCES iam.principal(id) ON DELETE RESTRICT,
    successor_key_ref uuid REFERENCES sas.platform_trust_key(id) ON DELETE RESTRICT,
    evidence_digest char(64) NOT NULL CHECK (evidence_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
    at timestamptz NOT NULL CHECK (isfinite(at)),
    prior_chain char(64) CHECK (prior_chain COLLATE "C" ~ '^[a-f0-9]{64}$'),
    chain char(64) NOT NULL CHECK (chain COLLATE "C" ~ '^[a-f0-9]{64}$'),
    UNIQUE (key_ref,seq),
    CHECK ((seq=1)=(prior_chain IS NULL)),
    CHECK ((event_kind='VERIFIED')=(witness_id IS NOT NULL)),
    CHECK ((event_kind='ROTATED')=(successor_key_ref IS NOT NULL)),
    CHECK (successor_key_ref IS DISTINCT FROM key_ref)
);
CREATE INDEX platform_trust_event_witness ON sas.platform_trust_key_event(witness_id);
CREATE INDEX platform_trust_event_actor ON sas.platform_trust_key_event(actor_id);
CREATE INDEX platform_trust_event_successor ON sas.platform_trust_key_event(successor_key_ref);

CREATE FUNCTION sas.require_trust_key_provenance() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    IF NEW.provenance='SYNTHETIC_TEST' AND coalesce(current_setting('core10.allow_synthetic_trust',true),'off')<>'on' THEN
        RAISE EXCEPTION 'synthetic trust keys are test-only and may not be enrolled here' USING ERRCODE='23514';
    END IF;
    IF NEW.provenance='OPERATIONAL' AND NOT EXISTS (SELECT 1 FROM sas.platform_root_trust_record r WHERE r.id=NEW.root_trust_record_id
         AND r.event_kind IN ('ESTABLISH','ROTATE','RECOVER') AND r.effective_at<=NEW.created_at AND (r.valid_until IS NULL OR r.valid_until>NEW.created_at)) THEN
        RAISE EXCEPTION 'operational key must be enrolled under a live ESTABLISH/ROTATE/RECOVER ceremony record' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.require_trust_key_provenance() FROM PUBLIC;
CREATE TRIGGER trust_key_provenance BEFORE INSERT ON sas.platform_trust_key FOR EACH ROW EXECUTE FUNCTION sas.require_trust_key_provenance();

CREATE FUNCTION sas.require_trust_key_transition() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
DECLARE k sas.platform_trust_key%ROWTYPE; prev sas.platform_trust_key_event%ROWTYPE; r sas.platform_root_trust_record%ROWTYPE; succ_state text;
BEGIN
    SELECT * INTO k FROM sas.platform_trust_key WHERE id=NEW.key_ref;
    SELECT * INTO r FROM sas.platform_root_trust_record WHERE id=k.root_trust_record_id;
    IF NEW.seq=1 THEN
        IF NEW.event_kind<>'ENROLLED' OR NEW.actor_id<>k.enrolled_by OR NEW.at<k.created_at THEN
            RAISE EXCEPTION 'first key event must be ENROLLED by the enroller' USING ERRCODE='23514'; END IF;
        RETURN NEW;
    END IF;
    SELECT * INTO prev FROM sas.platform_trust_key_event WHERE key_ref=NEW.key_ref AND seq=NEW.seq-1;
    IF NOT FOUND OR prev.chain<>NEW.prior_chain OR NEW.at<prev.at THEN
        RAISE EXCEPTION 'key history must extend the previous event in order' USING ERRCODE='23514'; END IF;
    IF NEW.event_kind='REVOKED' THEN
        IF prev.event_kind IN ('REVOKED','ROTATED') OR NEW.actor_id NOT IN (k.enrolled_by,r.root_principal_id,r.independent_witness_principal_id) THEN
            RAISE EXCEPTION 'revocation needs a live key and an authorized ceremony principal' USING ERRCODE='23514'; END IF;
    ELSIF NEW.event_kind='VERIFIED' THEN
        -- independent verification: the ceremony's witness only; neither the enroller nor the key holder may verify.
        IF prev.event_kind<>'ENROLLED' OR NEW.witness_id<>r.independent_witness_principal_id OR NEW.witness_id=k.enrolled_by
           OR NEW.witness_id=k.principal_id OR NEW.actor_id<>NEW.witness_id THEN
            RAISE EXCEPTION 'key verification must be performed by the independent ceremony witness' USING ERRCODE='23514'; END IF;
    ELSIF NEW.event_kind='ACTIVATED' THEN
        IF prev.event_kind<>'VERIFIED' OR NEW.actor_id<>k.enrolled_by OR r.event_kind='REVOKE' OR NEW.at<r.effective_at OR (r.valid_until IS NOT NULL AND NEW.at>=r.valid_until)
           OR EXISTS (SELECT 1 FROM sas.platform_root_trust_record later WHERE later.policy_version_key=r.policy_version_key AND later.event_kind='REVOKE' AND later.effective_at<=NEW.at) THEN
            RAISE EXCEPTION 'activation needs a verified key inside a live, unrevoked ceremony window' USING ERRCODE='23514'; END IF;
    ELSIF NEW.event_kind='ROTATED' THEN
        SELECT e.event_kind INTO succ_state FROM sas.platform_trust_key_event e WHERE e.key_ref=NEW.successor_key_ref ORDER BY e.seq DESC LIMIT 1;
        IF prev.event_kind<>'ACTIVATED' OR succ_state IS DISTINCT FROM 'ACTIVATED' OR NEW.actor_id NOT IN (k.enrolled_by,r.root_principal_id)
           OR (SELECT principal_id FROM sas.platform_trust_key WHERE id=NEW.successor_key_ref)<>k.principal_id THEN
            RAISE EXCEPTION 'rotation needs an active key and an ACTIVATED successor for the same principal' USING ERRCODE='23514'; END IF;
    ELSE
        RAISE EXCEPTION 'unexpected key event' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sas.require_trust_key_transition() FROM PUBLIC;
CREATE TRIGGER trust_key_transition BEFORE INSERT ON sas.platform_trust_key_event FOR EACH ROW EXECUTE FUNCTION sas.require_trust_key_transition();

-- The key is active at p_at only if its latest event at that instant is ACTIVATED and no revoking ceremony has since landed.
CREATE FUNCTION sas.platform_trust_key_active(p_key_id text, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog SET row_security=off AS $$
    SELECT coalesce((SELECT e.event_kind='ACTIVATED' AND NOT EXISTS (
                SELECT 1 FROM sas.platform_root_trust_record r JOIN sas.platform_root_trust_record x ON x.policy_version_key=r.policy_version_key
                WHERE r.id=k.root_trust_record_id AND x.event_kind='REVOKE' AND x.effective_at<=p_at)
              AND (SELECT r.valid_until IS NULL OR r.valid_until>p_at FROM sas.platform_root_trust_record r WHERE r.id=k.root_trust_record_id)
            FROM sas.platform_trust_key k JOIN LATERAL (SELECT event_kind FROM sas.platform_trust_key_event WHERE key_ref=k.id AND at<=p_at ORDER BY seq DESC LIMIT 1) e ON true
            WHERE k.key_id=p_key_id),false)
$$;
REVOKE ALL ON FUNCTION sas.platform_trust_key_active(text,timestamptz) FROM PUBLIC;

DO $$ DECLARE t text; BEGIN
    FOREACH t IN ARRAY ARRAY['platform_trust_key','platform_trust_key_event'] LOOP
        EXECUTE format('CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON sas.%I FOR EACH ROW EXECUTE FUNCTION iam.reject_identity_retarget()',t);
        EXECUTE format('CREATE TRIGGER preserve_history_truncate BEFORE TRUNCATE ON sas.%I FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget()',t);
        EXECUTE format('ALTER TABLE sas.%I ENABLE ROW LEVEL SECURITY',t);
        EXECUTE format('ALTER TABLE sas.%I FORCE ROW LEVEL SECURITY',t);
        EXECUTE format('REVOKE ALL ON sas.%I FROM PUBLIC',t);
    END LOOP;
END $$;
