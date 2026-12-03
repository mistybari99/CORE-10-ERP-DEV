-- Selected iam.scope_registry identity and effective intervals (table 158).
CREATE UNIQUE INDEX scope_identity_start ON iam.scope_registry
    (tenant_id, scope_kind, entity_id, business_id, site_id, location_id, valid_from)
    NULLS NOT DISTINCT;

-- A closed singleton UUID range matches exactly one tenant. Both index keys
-- use PostgreSQL's built-in GiST range operator class, including under restore.
CREATE TYPE iam.tenant_identity_range AS RANGE (subtype = uuid);
ALTER TABLE iam.scope_registry ADD CONSTRAINT tenant_root_no_overlap
    EXCLUDE USING gist (iam.tenant_identity_range(tenant_id, tenant_id, '[]') WITH &&,
                        tstzrange(valid_from, valid_to, '[)') WITH &&)
    WHERE (scope_kind = 'TENANT');

-- Selected ops.command_receipt evidence (table 272 and shared_response_envelope).
-- CAPTURED is the existing local intake. RECORDED is the no-effect response.
-- No B01 writer proves COMMITTED, no durable intent or approval link is admitted.
ALTER TABLE ops.command_receipt ADD CONSTRAINT b01_receipt_evidence CHECK (
    committed_at IS NULL AND effect_refs = '[]'::jsonb AND (
        state IN ('CAPTURED', 'RECORDED')
        OR (state IN ('HELD', 'CONFLICT', 'REJECTED', 'RETRYABLE_FAILURE', 'NOT_APPLICABLE')
            AND error_code IS NOT NULL AND safe_next_action IS NOT NULL)
    )
);

-- Selected int.outbox.payload validation (table 173, column 10). Existing
-- constraints bind event/occurrence/subject/hash/version to their source rows.
CREATE FUNCTION int.valid_event_fact(fact jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE
SET search_path = pg_catalog
AS $fact$
DECLARE
    token_pattern CONSTANT text := '^[A-Za-z0-9_.:/-]{1,160}$';
    uuid_pattern CONSTANT text := '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$';
    value_text text := fact->>'value';
    kind text := fact->>'kind';
    day date;
    zone text;
    offset_minutes integer := 0;
    utc_minute timestamp;
BEGIN
    IF jsonb_typeof(fact) <> 'object' THEN RETURN false; END IF;
    IF NOT (fact ?& ARRAY['key','kind','value']) OR fact - ARRAY['key','kind','value'] <> '{}'
        OR jsonb_typeof(fact->'key') <> 'string' OR (fact->>'key') COLLATE "C" !~ token_pattern
        OR jsonb_typeof(fact->'kind') <> 'string' THEN
        RETURN false;
    END IF;
    IF kind = 'INTEGER' THEN
        IF jsonb_typeof(fact->'value') <> 'number' THEN RETURN false; END IF;
        RETURN value_text::numeric = trunc(value_text::numeric);
    ELSIF kind = 'BOOLEAN' THEN
        RETURN jsonb_typeof(fact->'value') = 'boolean';
    END IF;
    IF jsonb_typeof(fact->'value') <> 'string' THEN RETURN false; END IF;
    CASE
        WHEN kind = 'TEXT' THEN RETURN char_length(value_text) BETWEEN 1 AND 4000;
        WHEN kind IN ('KEY', 'ENUM') THEN RETURN value_text COLLATE "C" ~ token_pattern;
        WHEN kind IN ('ID', 'REFERENCE') THEN RETURN value_text COLLATE "C" ~ uuid_pattern;
        WHEN kind = 'DECIMAL' THEN
            RETURN char_length(value_text) <= 40 AND value_text COLLATE "C" ~ '^-?(0|[1-9][0-9]*)([.][0-9]{1,12})?$';
        WHEN kind IN ('DATE', 'DATETIME') THEN
            IF kind = 'DATE' AND value_text COLLATE "C" !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RETURN false; END IF;
            IF kind = 'DATETIME' AND value_text COLLATE "C" !~
                '^[0-9]{4}-[0-9]{2}-[0-9]{2}[Tt]([01][0-9]|2[0-3]):[0-5][0-9]:([0-5][0-9]|60)([.][0-9]+)?([Zz]|[+-]([01][0-9]|2[0-3]):[0-5][0-9])$'
                THEN RETURN false;
            END IF;
            -- Calendar validity independent of session DateStyle and TimeZone.
            BEGIN
                day := make_date(substr(value_text,1,4)::integer, substr(value_text,6,2)::integer, substr(value_text,9,2)::integer);
            EXCEPTION WHEN datetime_field_overflow THEN RETURN false;
            END;
            IF kind = 'DATETIME' AND substr(value_text,18,2) = '60' THEN
                -- RFC 3339 leap seconds occupy the last UTC minute of a month.
                zone := right(value_text,6);
                IF right(value_text,1) NOT IN ('Z','z') THEN
                    offset_minutes := substr(zone,2,2)::integer * 60 + right(zone,2)::integer;
                    IF left(zone,1) = '-' THEN offset_minutes := -offset_minutes; END IF;
                END IF;
                utc_minute := day + make_interval(mins => substr(value_text,12,2)::integer * 60
                              + substr(value_text,15,2)::integer - offset_minutes);
                RETURN utc_minute + interval '1 minute' = date_trunc('month', utc_minute) + interval '1 month';
            END IF;
            RETURN true;
        ELSE RETURN false;
    END CASE;
END
$fact$;

CREATE FUNCTION int.valid_event_payload(body jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE
SET search_path = pg_catalog
AS $payload$
DECLARE
    fields CONSTANT text[] := ARRAY['event_id','event_type','schema_version','occurrence_id','subject_ref','payload_hash','facts','effect_refs'];
    uuid_pattern CONSTANT text := '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$';
    refs jsonb := body->'effect_refs';
    facts jsonb := body->'facts';
BEGIN
    IF jsonb_typeof(body) <> 'object' THEN RETURN false; END IF;
    IF NOT (body ?& fields) OR body - fields <> '{}' THEN RETURN false; END IF;
    -- 001 and 005 enforce the string values through their typed columns/FKs.
    IF EXISTS (SELECT FROM unnest(fields) AS f WHERE f NOT IN ('facts','effect_refs')
               AND jsonb_typeof(body->f) <> 'string') THEN RETURN false; END IF;
    IF jsonb_typeof(refs) <> 'array' OR jsonb_typeof(facts) <> 'array' THEN RETURN false; END IF;
    IF jsonb_array_length(refs) > 1000 OR jsonb_array_length(facts) > 200 THEN RETURN false; END IF;
    IF EXISTS (SELECT FROM jsonb_array_elements(refs) AS r WHERE jsonb_typeof(r) <> 'string'
               OR (r #>> '{}') COLLATE "C" !~ uuid_pattern) THEN RETURN false; END IF;
    IF (SELECT count(DISTINCT r) FROM jsonb_array_elements(refs) AS r) <> jsonb_array_length(refs)
        THEN RETURN false;
    END IF;
    RETURN NOT EXISTS (SELECT FROM jsonb_array_elements(facts) AS f WHERE int.valid_event_fact(f) IS NOT TRUE);
END
$payload$;

REVOKE ALL ON FUNCTION int.valid_event_fact(jsonb), int.valid_event_payload(jsonb) FROM PUBLIC;
ALTER TABLE int.outbox ADD CONSTRAINT outbox_typed_payload CHECK (int.valid_event_payload(payload) IS TRUE);
