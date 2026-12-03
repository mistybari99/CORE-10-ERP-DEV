-- RFC 3339 section 5.7, selected int.outbox.payload DATETIME.
-- Confirmed positive UTC insertions from tzdata 2026c (NIST/IERS).
-- tests/data/leapseconds SHA-256: 8f066f297a37a798d5103321957c5f5f4f1c9dda0f3d05db30b77bec3491659e
-- A newly announced insertion requires a later versioned update.
-- Rebuilding the existing check holds the table lock through validation. The
-- migration transaction rolls back the function, check and ledger together.
ALTER TABLE int.outbox DROP CONSTRAINT outbox_typed_payload;

CREATE OR REPLACE FUNCTION int.valid_event_fact(fact jsonb) RETURNS boolean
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
                -- Resolve the written minute and numeric offset before consulting the UTC record.
                zone := right(value_text,6);
                IF right(value_text,1) NOT IN ('Z','z') THEN
                    offset_minutes := substr(zone,2,2)::integer * 60 + right(zone,2)::integer;
                    IF left(zone,1) = '-' THEN offset_minutes := -offset_minutes; END IF;
                END IF;
                utc_minute := day + make_interval(mins => substr(value_text,12,2)::integer * 60
                              + substr(value_text,15,2)::integer - offset_minutes);
                RETURN utc_minute::time = TIME '23:59' AND utc_minute::date IN (
                    DATE '1972-06-30', DATE '1972-12-31', DATE '1973-12-31',
                    DATE '1974-12-31', DATE '1975-12-31', DATE '1976-12-31',
                    DATE '1977-12-31', DATE '1978-12-31', DATE '1979-12-31',
                    DATE '1981-06-30', DATE '1982-06-30', DATE '1983-06-30',
                    DATE '1985-06-30', DATE '1987-12-31', DATE '1989-12-31',
                    DATE '1990-12-31', DATE '1992-06-30', DATE '1993-06-30',
                    DATE '1994-06-30', DATE '1995-12-31', DATE '1997-06-30',
                    DATE '1998-12-31', DATE '2005-12-31', DATE '2008-12-31',
                    DATE '2012-06-30', DATE '2015-06-30', DATE '2016-12-31'
                );
            END IF;
            RETURN true;
        ELSE RETURN false;
    END CASE;
END
$fact$;

ALTER TABLE int.outbox ADD CONSTRAINT outbox_typed_payload
    CHECK (int.valid_event_payload(payload) IS TRUE);
