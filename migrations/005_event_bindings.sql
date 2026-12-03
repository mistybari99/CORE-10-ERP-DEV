-- The foundation intake can only link the occurrence or its own scoped receipt.
-- Domain-specific event subjects require separate writer and schema admission.
ALTER TABLE ops.command_receipt ADD UNIQUE (tenant_id, id, occurrence_id);

ALTER TABLE int.outbox ADD FOREIGN KEY (tenant_id, receipt_subject, occurrence_id)
    REFERENCES ops.command_receipt (tenant_id, id, occurrence_id) ON DELETE RESTRICT;

ALTER TABLE int.outbox ADD CHECK (
    (occurrence_subject IS NULL OR occurrence_subject = occurrence_id)
    AND (payload->>'event_id') IS NOT DISTINCT FROM event_id::text
    AND (payload->>'occurrence_id') IS NOT DISTINCT FROM occurrence_id::text
    AND (payload->>'event_type') IS NOT DISTINCT FROM event_kind
    AND (payload->>'subject_ref') IS NOT DISTINCT FROM aggregate_ref::text
    AND jsonb_typeof(payload->'schema_version') = 'string'
    AND jsonb_typeof(payload->'payload_hash') = 'string'
);

ALTER TABLE int.canonical_event ADD UNIQUE (tenant_id, id, event_type, schema_version, payload_hash);
ALTER TABLE int.outbox
    ADD COLUMN event_schema text GENERATED ALWAYS AS (payload->>'schema_version') STORED NOT NULL,
    ADD COLUMN event_hash text GENERATED ALWAYS AS (payload->>'payload_hash') STORED NOT NULL,
    ADD FOREIGN KEY (tenant_id, event_id, event_kind, event_schema, event_hash)
        REFERENCES int.canonical_event (tenant_id, id, event_type, schema_version, payload_hash) ON DELETE RESTRICT;
