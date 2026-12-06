-- M040 verified-subject binding (CR-B02-LEAD-01-SYNTHETIC-FIRST-APPROVAL-REQUEST-01 section C, Owner-approved A1-A3 2026-12-06;
-- CR-MC04-B02-SYNTHETIC-FIRST-DISPOSITION-01 item 5: "verify a provider-signed or independently trusted identity; app self-assertion
-- is not enough; keep safe compatibility"). Mandatory security floor: no business switch.
-- Source: CP0025 master/current/02_COMMAND_DESIGN_CANDIDATE.json (sha256 e2870d32...), /commands/3 ResolveScope guard: "Resolve ...
-- under current authenticated actor; no arbitrary client claims" and required_evidence "no client role or authority assertion";
-- source acceptance S05C-0002 C10-DETAIL-GOV-001-signed-actor-resolution (R02 02_SOURCE_ACCEPTANCE_PACKAGE_ROUTING.csv).
--
-- What changes. Until now every api.* function trusted the subject TEXT the application passed. From the moment the first identity
-- provider key is pinned in this database, every api.* function that takes p_subject refuses (42501) unless, in the SAME transaction,
-- api.bind_subject(<the provider's compact JWS>) verified a provider-signed token for exactly that subject:
--   * ES256 (ECDSA P-256 / SHA-256) signature checked IN THE DATABASE against a pinned public key (pure PL/pgSQL, no extension);
--   * the header names only alg/kid/typ (no embedded or remote keys, no crit); alg is exactly ES256 and kid selects an ACTIVE pin;
--   * iss and aud equal the pin's (aud must be present); exp is present and in the future on the database clock; nbf/iat are not in
--     the future (60 s skew); the lifetime is at most 24 h; sub is 1..4000 characters; session_id is a non-nil UUID; is_anonymous,
--     if present, is false; role, if present, is "authenticated". Every refusal test fails closed on an absent claim (NULL refuses);
--   * all pinned keys of a database share one issuer and audience (a subject name means one provider's user);
--   * duplicate JSON members, non-canonical base64url and oversized tokens are refused.
-- A binding belongs to one transaction (its xid8 and a server-stamped bound_at not before the transaction start), so it can be
-- replayed neither into another transaction nor, after a dump/restore, into a different cluster. Another subject's name with one's own
-- token is refused (impersonation). The binding records the session, the key and a SHA-256 of the token (never the token).
--
-- Compatibility stage (safe, one-way for every runtime role): while NO key has ever been pinned here, calls behave exactly as before
-- (existing callers and receipts unchanged). Pinning the first key switches this database to verified-only: keys are never deleted
-- (only ACTIVE -> RETIRED), so retiring every key makes every subject call fail closed rather than reverting to self-assertion. No app,
-- reader or definer role can reverse it; the database owner (BYPASSRLS, able to disable triggers or replace functions) or a superuser
-- can, which is a deployment control like every other owner-level action.
-- Keys are pinned only by the database owner (migration owner) as a separately approved deployment step; no app, reader or definer
-- role can write a key or a binding row directly. This migration pins NO key, so applying it changes nothing for current callers.
--
-- Disclosed limits:
--   * A provider token is a bearer credential: whoever holds a live token can bind it, in any transaction, until it expires. The
--     database authorizes the tenant, scope and action of every call itself (unchanged); the token is not bound to one action.
--   * Provider-side session revocation (sign-out) within the token's lifetime is checked by the application layer (GoTrue /user),
--     not by the database.
--   * The database owner or a superuser can pin a key of their choosing (deployment control, verified separately).
--   * Cutover (pinning a key in a deployment) is NOT part of this migration and needs further changes outside this approval:
--     createRestrictedRootQueries (src/root-scope-backend.ts interface) passes only a subject; src/enforcement-contract-postgres.ts
--     calls api.enforce_effect without binding; src/runtime.ts does not turn on bindSubject. Until then a deployment stays in the
--     compatibility stage, which does not resolve the verified-subject requirement.
--   * Only top-level JSON members are checked for duplicates (no nested claim is used). ECDSA signatures are malleable ((r, n-s)
--     also verifies); nothing keys on the signature bytes.

-- 1. P-256 arithmetic over numeric. Invoker functions, no SECURITY DEFINER, executable only by c10_definer.
CREATE FUNCTION iam.p256_int(b bytea) RETURNS numeric LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
DECLARE r numeric := 0;
BEGIN
    FOR i IN 0 .. length(b) - 1 LOOP r := r * 256 + get_byte(b, i); END LOOP;
    RETURN r;
END $$;

CREATE FUNCTION iam.p256_mod(a numeric, m numeric) RETURNS numeric LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog
    RETURN mod(mod(a, m) + m, m);

CREATE FUNCTION iam.p256_inv(a numeric, m numeric) RETURNS numeric LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
DECLARE t numeric := 0; nt numeric := 1; r numeric := m; nr numeric := mod(mod(a, m) + m, m); q numeric; x numeric;
BEGIN
    WHILE nr <> 0 LOOP
        q := div(r, nr);
        x := t - q * nt; t := nt; nt := x;
        x := r - q * nr; r := nr; nr := x;
    END LOOP;
    IF r <> 1 THEN RETURN NULL; END IF;
    RETURN mod(t + m, m);
END $$;

-- True only for an affine point of P-256 with both coordinates encoded as 32 bytes (the point at infinity has no affine encoding).
CREATE FUNCTION iam.p256_on_curve(p_x bytea, p_y bytea) RETURNS boolean LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
DECLARE
    p CONSTANT numeric := 115792089210356248762697446949407573530086143415290314195533631308867097853951;
    b CONSTANT numeric := 41058363725152142129326129780047268409114441015993725554835256314039467401291;
    x numeric; y numeric;
BEGIN
    IF length(p_x) <> 32 OR length(p_y) <> 32 THEN RETURN false; END IF;
    x := iam.p256_int(p_x); y := iam.p256_int(p_y);
    RETURN x < p AND y < p AND mod(y * y, p) = iam.p256_mod(x * x * x - 3 * x + b, p);
END $$;

-- ECDSA P-256 / SHA-256 verification of a raw r||s signature (JWS ES256 encoding). Shamir ladder in Jacobian coordinates (a = -3).
-- Any degenerate intermediate (an addend equal to the accumulator) fails CLOSED; for honest inputs it occurs with probability ~2^-256.
CREATE FUNCTION iam.p256_verify(p_msg bytea, p_sig bytea, p_x bytea, p_y bytea) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
DECLARE
    p  CONSTANT numeric := 115792089210356248762697446949407573530086143415290314195533631308867097853951;
    n  CONSTANT numeric := 115792089210356248762697446949407573529996955224135760342422259061068512044369;
    gx CONSTANT numeric := 48439561293906451759052585252797914202762949526041747995844080717082404635286;
    gy CONSTANT numeric := 36134250956749795798585127919587881956611106672985015071877198253568414405109;
    qx numeric; qy numeric; r numeric; s numeric; e numeric; w numeric; u1 numeric; u2 numeric; k1 numeric; k2 numeric;
    sx numeric; sy numeric; lam numeric; ax numeric; ay numeric; b1 int; b2 int;
    X numeric := 0; Y numeric := 1; Z numeric := 0;
    d numeric; gm numeric; bt numeric; al numeric; X3 numeric; z1z1 numeric; u numeric; s2 numeric; h numeric; hh numeric;
    ii numeric; j numeric; rr numeric; v numeric; zi numeric;
    two255 CONSTANT numeric := 57896044618658097711785492504343953926634992332820282019728792003956564819968;
BEGIN
    IF length(p_sig) <> 64 OR NOT iam.p256_on_curve(p_x, p_y) THEN RETURN false; END IF;
    r := iam.p256_int(substring(p_sig FROM 1 FOR 32)); s := iam.p256_int(substring(p_sig FROM 33 FOR 32));
    IF r < 1 OR r >= n OR s < 1 OR s >= n THEN RETURN false; END IF;
    qx := iam.p256_int(p_x); qy := iam.p256_int(p_y);
    e := iam.p256_int(sha256(p_msg));
    w := iam.p256_inv(s, n); u1 := mod(e * w, n); u2 := mod(r * w, n);
    IF qx = gx THEN RETURN false; END IF;                                   -- G + Q undefined in affine form: fail closed
    lam := mod(iam.p256_mod(qy - gy, p) * iam.p256_inv(iam.p256_mod(qx - gx, p), p), p);
    sx := iam.p256_mod(lam * lam - gx - qx, p); sy := iam.p256_mod(lam * (gx - sx) - gy, p);
    k1 := u1; k2 := u2;
    FOR i IN 1 .. 256 LOOP
        IF Z <> 0 THEN
            d := mod(Z * Z, p); gm := mod(Y * Y, p); bt := mod(X * gm, p); al := mod(3 * iam.p256_mod(X - d, p) * (X + d), p);
            X3 := iam.p256_mod(al * al - 8 * bt, p);
            Z := iam.p256_mod((Y + Z) * (Y + Z) - gm - d, p);
            Y := iam.p256_mod(al * (4 * bt - X3) - 8 * mod(gm * gm, p), p); X := X3;
        END IF;
        b1 := (k1 >= two255)::int; b2 := (k2 >= two255)::int;              -- most significant bit first
        IF b1 = 1 THEN k1 := k1 - two255; END IF;
        IF b2 = 1 THEN k2 := k2 - two255; END IF;
        k1 := k1 * 2; k2 := k2 * 2;
        CONTINUE WHEN b1 = 0 AND b2 = 0;
        IF b1 = 1 AND b2 = 1 THEN ax := sx; ay := sy; ELSIF b1 = 1 THEN ax := gx; ay := gy; ELSE ax := qx; ay := qy; END IF;
        IF Z = 0 THEN X := ax; Y := ay; Z := 1; CONTINUE; END IF;
        z1z1 := mod(Z * Z, p); u := mod(ax * z1z1, p); s2 := mod(ay * Z * z1z1, p);
        h := iam.p256_mod(u - X, p); rr := iam.p256_mod(2 * (s2 - Y), p);
        IF h = 0 THEN RETURN false; END IF;
        hh := mod(h * h, p); ii := 4 * hh; j := mod(h * ii, p); v := mod(X * ii, p);
        X3 := iam.p256_mod(rr * rr - j - 2 * v, p);
        Y := iam.p256_mod(rr * (v - X3) - 2 * Y * j, p);
        Z := iam.p256_mod((Z + h) * (Z + h) - z1z1 - hh, p); X := X3;
    END LOOP;
    IF Z = 0 THEN RETURN false; END IF;
    zi := iam.p256_inv(Z, p);
    RETURN mod(mod(X * zi * zi, p), n) = r;
END $$;

-- Strict base64url (RFC 7515: no padding, canonical trailing bits). NULL when the text is not exactly such an encoding.
CREATE FUNCTION iam.b64url_decode(p text) RETURNS bytea LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
DECLARE b bytea;
BEGIN
    IF p !~ '^[A-Za-z0-9_-]*$' OR length(p) % 4 = 1 THEN RETURN NULL; END IF;
    b := decode(translate(p, '-_', '+/') || repeat('=', (4 - length(p) % 4) % 4), 'base64');
    IF rtrim(translate(replace(encode(b, 'base64'), E'\n', ''), '+/', '-_'), '=') <> p THEN RETURN NULL; END IF;
    RETURN b;
END $$;

-- A JSON object with no duplicate member names, else NULL.
CREATE FUNCTION iam.strict_json_object(p bytea) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
DECLARE j json; t text;
BEGIN
    t := convert_from(p, 'UTF8');
    j := t::json;
    IF json_typeof(j) <> 'object' THEN RETURN NULL; END IF;
    IF (SELECT count(*) <> count(DISTINCT k) FROM json_object_keys(j) AS k) THEN RETURN NULL; END IF;
    RETURN j::jsonb;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $$;

-- 2. Pinned identity-provider keys. Written only by the database owner; never deleted; ACTIVE -> RETIRED is the only change.
CREATE TABLE iam.subject_trust_key (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    issuer text NOT NULL CHECK (char_length(issuer) BETWEEN 1 AND 2048),
    audience text NOT NULL CHECK (char_length(audience) BETWEEN 1 AND 2048),
    kid text NOT NULL CHECK (char_length(kid) BETWEEN 1 AND 256),
    algorithm text NOT NULL CHECK (algorithm = 'ES256'),
    public_x bytea NOT NULL,
    public_y bytea NOT NULL,
    state text NOT NULL DEFAULT 'ACTIVE' CHECK (state IN ('ACTIVE','RETIRED')),
    pinned_at timestamptz NOT NULL,
    retired_at timestamptz,
    CONSTRAINT subject_trust_key_point CHECK (iam.p256_on_curve(public_x, public_y)),
    CONSTRAINT subject_trust_key_retirement CHECK ((state = 'RETIRED') = (retired_at IS NOT NULL)),
    CONSTRAINT subject_trust_key_kid UNIQUE (issuer, kid)
);
CREATE FUNCTION iam.subject_trust_key_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.state <> 'ACTIVE' THEN RAISE EXCEPTION 'a subject trust key is pinned ACTIVE' USING ERRCODE = '23514'; END IF;
        -- One identity provider per database: a subject name means one provider's user (bindings and principals carry no issuer).
        LOCK TABLE iam.subject_trust_key IN SHARE ROW EXCLUSIVE MODE;
        IF EXISTS (SELECT 1 FROM iam.subject_trust_key t WHERE t.issuer <> NEW.issuer OR t.audience <> NEW.audience) THEN
            RAISE EXCEPTION 'subject trust keys of one database share one issuer and audience' USING ERRCODE = '23514';
        END IF;
        NEW.pinned_at := clock_timestamp(); NEW.retired_at := NULL;
        RETURN NEW;
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.state = 'ACTIVE' AND NEW.state = 'RETIRED'
       AND (NEW.id, NEW.issuer, NEW.audience, NEW.kid, NEW.algorithm, NEW.public_x, NEW.public_y, NEW.pinned_at)
           IS NOT DISTINCT FROM (OLD.id, OLD.issuer, OLD.audience, OLD.kid, OLD.algorithm, OLD.public_x, OLD.public_y, OLD.pinned_at) THEN
        NEW.retired_at := clock_timestamp();
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'a pinned subject trust key is immutable except ACTIVE -> RETIRED' USING ERRCODE = '23514';
END $$;
CREATE TRIGGER key_guard BEFORE INSERT OR UPDATE OR DELETE ON iam.subject_trust_key FOR EACH ROW EXECUTE FUNCTION iam.subject_trust_key_guard();
CREATE TRIGGER preserve_key_truncate BEFORE TRUNCATE ON iam.subject_trust_key FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

-- 3. Per-transaction bindings (audit of every verified subject use). Inserted only through api.bind_subject.
CREATE TABLE iam.subject_binding (
    id uuid PRIMARY KEY,
    xact_id xid8 NOT NULL,
    subject text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 4000),
    session_id uuid NOT NULL CHECK (session_id <> '00000000-0000-0000-0000-000000000000'),
    trust_key_id uuid NOT NULL REFERENCES iam.subject_trust_key (id),
    token_digest char(64) NOT NULL CHECK (token_digest ~ '^[0-9a-f]{64}$'),
    issued_at timestamptz,
    expires_at timestamptz NOT NULL,
    bound_at timestamptz NOT NULL
);
CREATE INDEX subject_binding_xact ON iam.subject_binding (xact_id, subject);
CREATE FUNCTION iam.stamp_subject_binding() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    NEW.xact_id := pg_current_xact_id(); NEW.bound_at := clock_timestamp();
    RETURN NEW;
END $$;
CREATE TRIGGER stamp_binding BEFORE INSERT ON iam.subject_binding FOR EACH ROW EXECUTE FUNCTION iam.stamp_subject_binding();
CREATE TRIGGER immutable_binding BEFORE UPDATE ON iam.subject_binding FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();
-- Retention: a binding can be removed (by the owner; no runtime role holds DELETE) only once its token has expired, when it can no
-- longer satisfy the guard; live bindings are never removed.
CREATE FUNCTION iam.subject_binding_retention() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF OLD.expires_at < clock_timestamp() THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'a subject binding is removable only after its token expired' USING ERRCODE = '23514';
END $$;
CREATE TRIGGER binding_retention BEFORE DELETE ON iam.subject_binding FOR EACH ROW EXECUTE FUNCTION iam.subject_binding_retention();
CREATE TRIGGER preserve_binding_truncate BEFORE TRUNCATE ON iam.subject_binding FOR EACH STATEMENT EXECUTE FUNCTION iam.reject_identity_retarget();

ALTER TABLE iam.subject_trust_key ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
ALTER TABLE iam.subject_binding ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
REVOKE ALL ON iam.subject_trust_key, iam.subject_binding FROM PUBLIC;
GRANT SELECT ON iam.subject_trust_key TO c10_definer;
GRANT SELECT, INSERT ON iam.subject_binding TO c10_definer;
CREATE POLICY c10_definer_select ON iam.subject_trust_key FOR SELECT TO c10_definer USING (true);
CREATE POLICY c10_definer_select ON iam.subject_binding FOR SELECT TO c10_definer USING (true);
CREATE POLICY c10_definer_insert ON iam.subject_binding FOR INSERT TO c10_definer WITH CHECK (true);

-- 4. The stage: verified-only once any key has ever been pinned here (one-way).
CREATE FUNCTION iam.subject_verification_required() RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog
    BEGIN ATOMIC SELECT EXISTS (SELECT 1 FROM iam.subject_trust_key); END;

-- 5. Verify a provider token and bind its subject to the CURRENT transaction. Refusals are uniform (42501) with a reason in DETAIL.
CREATE FUNCTION api.bind_subject(p_assertion text) RETURNS TABLE (subject text, session_id uuid, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE parts text[]; hb bytea; pb bytea; sig bytea; hdr jsonb; pl jsonb; k iam.subject_trust_key; now_ts timestamptz := clock_timestamp();
        sub text; sid uuid; ex timestamptz; ia timestamptz; nb timestamptz; aud jsonb; why text;
BEGIN
    PERFORM pol.require_read_committed();
    IF NOT iam.subject_verification_required() THEN why := 'not_configured';
    ELSIF p_assertion IS NULL OR length(p_assertion) > 16384 OR p_assertion !~ '^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' THEN why := 'malformed';
    ELSE
        parts := string_to_array(p_assertion, '.');
        hb := iam.b64url_decode(parts[1]); pb := iam.b64url_decode(parts[2]); sig := iam.b64url_decode(parts[3]);
        hdr := CASE WHEN hb IS NOT NULL THEN iam.strict_json_object(hb) END;
        pl := CASE WHEN pb IS NOT NULL THEN iam.strict_json_object(pb) END;
        IF hdr IS NULL OR pl IS NULL OR sig IS NULL THEN why := 'malformed';
        ELSIF EXISTS (SELECT 1 FROM jsonb_object_keys(hdr) AS h WHERE h NOT IN ('alg','kid','typ'))
              OR hdr->'alg' IS DISTINCT FROM '"ES256"'::jsonb OR jsonb_typeof(hdr->'kid') IS DISTINCT FROM 'string'
              OR (hdr ? 'typ' AND hdr->'typ' IS DISTINCT FROM '"JWT"'::jsonb) THEN why := 'header';
        ELSE
            SELECT * INTO k FROM iam.subject_trust_key t WHERE t.kid = hdr->>'kid' AND t.state = 'ACTIVE' AND t.issuer = pl->>'iss';
            IF k.id IS NULL THEN why := 'unknown_key';
            ELSIF iam.p256_verify(convert_to(parts[1] || '.' || parts[2], 'UTF8'), sig, k.public_x, k.public_y) IS NOT TRUE THEN why := 'signature';
            ELSE
                aud := pl->'aud';
                IF jsonb_typeof(pl->'iss') IS DISTINCT FROM 'string' THEN why := 'issuer';
                -- Every refusal test below is written so that NULL (an absent claim) refuses: "(acceptable) IS NOT TRUE".
                ELSIF (jsonb_typeof(aud) IN ('string','array')
                       AND (aud = to_jsonb(k.audience) OR (jsonb_typeof(aud) = 'array' AND aud @> jsonb_build_array(k.audience)))) IS NOT TRUE THEN why := 'audience';
                ELSIF (jsonb_typeof(pl->'exp') = 'number' AND (pl->>'exp')::numeric BETWEEN 1 AND 32503680000
                       AND (NOT pl ? 'iat' OR (jsonb_typeof(pl->'iat') = 'number' AND (pl->>'iat')::numeric BETWEEN 0 AND 32503680000))
                       AND (NOT pl ? 'nbf' OR (jsonb_typeof(pl->'nbf') = 'number' AND (pl->>'nbf')::numeric BETWEEN 0 AND 32503680000))) IS NOT TRUE THEN why := 'time_claims';
                ELSE
                    ex := to_timestamp((pl->>'exp')::numeric::double precision);
                    ia := CASE WHEN pl ? 'iat' THEN to_timestamp((pl->>'iat')::numeric::double precision) END;
                    nb := CASE WHEN pl ? 'nbf' THEN to_timestamp((pl->>'nbf')::numeric::double precision) END;
                    IF (ex > now_ts) IS NOT TRUE THEN why := 'expired';
                    ELSIF (coalesce(ia, now_ts) <= now_ts + interval '60 seconds' AND coalesce(nb, now_ts) <= now_ts + interval '60 seconds') IS NOT TRUE THEN why := 'not_yet_valid';
                    ELSIF (ex - coalesce(ia, now_ts) <= interval '24 hours') IS NOT TRUE THEN why := 'lifetime';
                    ELSIF (jsonb_typeof(pl->'sub') = 'string' AND char_length(pl->>'sub') BETWEEN 1 AND 4000 AND btrim(pl->>'sub') <> '') IS NOT TRUE THEN why := 'subject';
                    ELSIF (CASE WHEN jsonb_typeof(pl->'session_id') = 'string'
                                 AND pl->>'session_id' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                               THEN (pl->>'session_id')::uuid <> '00000000-0000-0000-0000-000000000000' ELSE false END) IS NOT TRUE THEN why := 'session';
                    ELSIF pl ? 'is_anonymous' AND pl->'is_anonymous' IS DISTINCT FROM 'false'::jsonb THEN why := 'anonymous';
                    ELSIF pl ? 'role' AND pl->'role' IS DISTINCT FROM '"authenticated"'::jsonb THEN why := 'role';
                    ELSE sub := pl->>'sub'; sid := (pl->>'session_id')::uuid;
                    END IF;
                END IF;
            END IF;
        END IF;
    END IF;
    IF sub IS NULL THEN RAISE EXCEPTION 'subject assertion refused' USING ERRCODE = '42501', DETAIL = coalesce(why, 'refused'); END IF;
    INSERT INTO iam.subject_binding (id, xact_id, subject, session_id, trust_key_id, token_digest, issued_at, expires_at, bound_at)
        VALUES (gen_random_uuid(), '0', sub, sid, k.id, encode(sha256(convert_to(p_assertion, 'UTF8')), 'hex'), ia, ex, now_ts);
    RETURN QUERY SELECT sub, sid, ex;
END $$;

-- The guard every subject-taking api function runs before it uses p_subject. Compatibility stage: no-op until a key is pinned.
CREATE FUNCTION api._require_verified_subject(p_subject text) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF NOT iam.subject_verification_required() THEN RETURN; END IF;
    IF p_subject IS NULL OR NOT EXISTS (
        SELECT 1 FROM iam.subject_binding b
         WHERE b.xact_id = pg_current_xact_id() AND b.subject = p_subject
           AND b.bound_at >= transaction_timestamp() AND b.expires_at > clock_timestamp()) THEN
        RAISE EXCEPTION 'subject is not verified in this transaction' USING ERRCODE = '42501';
    END IF;
END $$;

-- 6. The guard on every entry point that uses p_subject: api._prove (behind authorize, _mint, _open_request,
--    _site_event and every writer and reader built on them) and the readers that use the subject directly. Bodies are otherwise
--    exactly the current definitions (034/035/036/037/038).
CREATE OR REPLACE FUNCTION api._prove(p_subject text, p_tenant uuid, p_scope uuid, p_action text) RETURNS TABLE (principal_id uuid, membership_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
    IF p_subject IS NULL OR length(p_subject)=0 OR p_tenant IS NULL OR p_scope IS NULL OR p_action IS NULL THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.authority_barrier_shared(p_tenant);
    RETURN QUERY SELECT m.principal_id, m.membership_id FROM iam.current_root_membership(p_subject,p_tenant,p_scope) m
      WHERE iam.root_grant_fact(p_subject,p_tenant,p_scope,p_action)='ROOT_ALLOW_FACT';
    IF NOT FOUND THEN RAISE EXCEPTION 'authority held' USING ERRCODE='42501'; END IF;
END $$;

-- _any_settings catches 42501 from _prove per action; the guard runs first so an unverified subject is refused as such.
CREATE OR REPLACE FUNCTION api._any_settings(p_subject text, p_tenant uuid, p_scope uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE a text;
BEGIN
    PERFORM api._require_verified_subject(p_subject);
    FOREACH a IN ARRAY ARRAY['approval_settings.read','approval_settings.propose','approval_settings.withdraw','approval_settings.publish','approval_settings.adopt','approval_settings.register_action','approval_settings.revoke','approval_settings.resume'] LOOP
        BEGIN PERFORM api._prove(p_subject,p_tenant,p_scope,a); RETURN; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END LOOP;
    RAISE EXCEPTION 'authority held' USING ERRCODE='42501';
END $$;

CREATE OR REPLACE FUNCTION api.direct_root_deny_basis(p_subject text, p_tenant uuid, p_scope uuid, p_action text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM api._require_verified_subject(p_subject);
    RETURN iam.direct_root_deny_basis(p_subject, p_tenant, p_scope, p_action);
END $$;

CREATE OR REPLACE FUNCTION api.root_membership(p_subject text, p_tenant uuid, p_scope uuid) RETURNS TABLE (principal_id uuid, tenant_id uuid, scope_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM api._require_verified_subject(p_subject);
    RETURN QUERY SELECT m.principal_id, p_tenant, p_scope FROM iam.current_root_membership(p_subject, p_tenant, p_scope) AS m;
END $$;

CREATE OR REPLACE FUNCTION api.session_registered(p_subject text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM api._require_verified_subject(p_subject);
    RETURN (SELECT count(*) = 1 FROM iam.principal WHERE auth_subject = p_subject AND state = 'ACTIVE');
END $$;

CREATE OR REPLACE FUNCTION api.workspaces(p_subject text) RETURNS TABLE (tenant_id uuid, scope_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
    PERFORM pol.require_read_committed();
    PERFORM api._require_verified_subject(p_subject);
    RETURN QUERY SELECT DISTINCT m.tenant_id, m.scope_id FROM iam.principal p JOIN iam.membership m ON m.principal_id=p.id
      CROSS JOIN LATERAL iam.current_root_membership(p.auth_subject,m.tenant_id,m.scope_id) AS c
     WHERE p.auth_subject=p_subject AND p.state='ACTIVE' ORDER BY m.tenant_id, m.scope_id;
END $$;

CREATE OR REPLACE FUNCTION api.support_access(p_subject text, p_tenant uuid, p_scope uuid, p_purpose text)
 RETURNS TABLE(allowed boolean, support_grant_id uuid, audit_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
#variable_conflict use_column
DECLARE pid uuid; sc uuid; gr sas.support_grant; first_id uuid; allowed_id uuid; code text; groot uuid;
        aid uuid:=gen_random_uuid(); at timestamptz:=clock_timestamp();
BEGIN
    PERFORM pol.require_read_committed();
    IF p_purpose IS NULL OR char_length(p_purpose) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'support_purpose_required' USING ERRCODE='23514'; END IF;
    IF p_subject IS NULL OR length(p_subject)=0 OR p_tenant IS NULL OR p_scope IS NULL THEN
        RETURN QUERY SELECT false, NULL::uuid, NULL::uuid; RETURN;
    END IF;
    PERFORM api._require_verified_subject(p_subject);
    PERFORM pol.authority_barrier_shared(p_tenant);
    SELECT p.id INTO pid FROM iam.principal p WHERE p.auth_subject=p_subject AND p.state='ACTIVE';
    IF pid IS NULL OR NOT EXISTS (SELECT FROM sas.support_grant x WHERE x.tenant_id=p_tenant AND x.support_principal_id=pid) THEN
        RETURN QUERY SELECT false, NULL::uuid, NULL::uuid; RETURN;
    END IF;
    SELECT r.id INTO sc FROM iam.scope_registry r WHERE r.tenant_id=p_tenant AND r.id=p_scope;
    SELECT x.id INTO first_id FROM sas.support_grant x WHERE x.tenant_id=p_tenant AND x.scope_id=sc AND x.support_principal_id=pid
       AND x.state='ACTIVE' AND x.expires_at > at ORDER BY x.expires_at DESC, x.id LIMIT 1;
    IF first_id IS NULL THEN
        code := CASE WHEN EXISTS (SELECT FROM sas.support_grant x WHERE x.tenant_id=p_tenant AND x.scope_id=sc AND x.support_principal_id=pid)
                     THEN 'EXPIRED' ELSE 'OUT_OF_SCOPE' END;
    ELSIF NOT EXISTS (SELECT FROM sas.tenant t WHERE t.id=p_tenant AND t.state='ACTIVE') THEN code := 'TENANT_NOT_ACTIVE';
    ELSIF NOT api._support_scope_current(p_tenant, sc) THEN code := 'SCOPE_NOT_CURRENT';
    ELSE
        code := 'GRANTER_AUTHORITY_ENDED';
        FOR gr IN SELECT x.* FROM sas.support_grant x WHERE x.tenant_id=p_tenant AND x.scope_id=sc AND x.support_principal_id=pid
                     AND x.state='ACTIVE' AND x.expires_at > at ORDER BY x.expires_at DESC, x.id LOOP
            SELECT d.scope_id INTO groot FROM iam.scope_decision d WHERE d.tenant_id=gr.tenant_id AND d.id=gr.authority_decision_id;
            IF groot IS NOT NULL AND api._support_granter_current(p_tenant, gr.granted_by, gr.granter_authority_grant_id, groot) THEN
                code := 'ACTIVE_GRANT'; allowed_id := gr.id; EXIT;
            END IF;
        END LOOP;
    END IF;
    INSERT INTO sas.support_access_audit (id,tenant_id,scope_id,support_principal_id,support_grant_id,purpose,allowed,reason_code,observed_at)
      VALUES (aid,p_tenant,sc,pid,coalesce(allowed_id, first_id),p_purpose,code='ACTIVE_GRANT',code,at);
    RETURN QUERY SELECT code='ACTIVE_GRANT', allowed_id, aid;
END $$;

DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT p.oid::regprocedure AS sig, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE n.nspname='api' AND p.proname IN ('bind_subject','_require_verified_subject','_prove','_any_settings','direct_root_deny_basis','root_membership',
                                                      'session_registered','workspaces','support_access') LOOP
        EXECUTE format('ALTER FUNCTION %s OWNER TO c10_definer', r.sig);
    END LOOP;
END $$;
-- CREATE OR REPLACE keeps the existing ACLs of the replaced functions; the two new ones get exactly theirs.
REVOKE ALL ON FUNCTION api.bind_subject(text), api._require_verified_subject(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.bind_subject(text) TO c10_app_writer, c10_app_reader;
DO $$ DECLARE f text; BEGIN
    FOREACH f IN ARRAY ARRAY['iam.p256_int(bytea)','iam.p256_mod(numeric,numeric)','iam.p256_inv(numeric,numeric)','iam.p256_on_curve(bytea,bytea)',
                             'iam.p256_verify(bytea,bytea,bytea,bytea)','iam.b64url_decode(text)','iam.strict_json_object(bytea)',
                             'iam.subject_verification_required()'] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO c10_definer', f);
    END LOOP;
END $$;
REVOKE ALL ON FUNCTION iam.subject_trust_key_guard(), iam.stamp_subject_binding() FROM PUBLIC;
