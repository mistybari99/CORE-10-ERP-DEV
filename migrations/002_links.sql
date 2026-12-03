-- The target identities and uniqueness constraints precede every foreign key.

ALTER TABLE sas.tenant ADD FOREIGN KEY (plan_version_id)
    REFERENCES sas.plan_version (id) ON DELETE RESTRICT;

ALTER TABLE sas.tenant ADD FOREIGN KEY (bootstrap_principal_id)
    REFERENCES iam.principal (id) ON DELETE RESTRICT;

ALTER TABLE iam.scope_registry ADD FOREIGN KEY (tenant_id)
    REFERENCES sas.tenant (id) ON DELETE RESTRICT;

ALTER TABLE ops.occurrence ADD FOREIGN KEY (actor_id)
    REFERENCES iam.principal (id) ON DELETE RESTRICT;

ALTER TABLE ops.occurrence ADD FOREIGN KEY (tenant_id)
    REFERENCES sas.tenant (id) ON DELETE RESTRICT;

ALTER TABLE ops.command_receipt ADD FOREIGN KEY (tenant_id, occurrence_id)
    REFERENCES ops.occurrence (tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE ops.command_receipt ADD FOREIGN KEY (actor_id)
    REFERENCES iam.principal (id) ON DELETE RESTRICT;

ALTER TABLE ops.command_receipt ADD FOREIGN KEY (tenant_id)
    REFERENCES sas.tenant (id) ON DELETE RESTRICT;

ALTER TABLE ops.command_receipt ADD FOREIGN KEY (tenant_id, scope_id)
    REFERENCES iam.scope_registry (tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE int.canonical_event ADD FOREIGN KEY (tenant_id)
    REFERENCES sas.tenant (id) ON DELETE RESTRICT;

ALTER TABLE int.canonical_event ADD FOREIGN KEY (tenant_id, occurrence_id)
    REFERENCES ops.occurrence (tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE int.outbox ADD FOREIGN KEY (tenant_id, occurrence_id)
    REFERENCES ops.occurrence (tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE int.outbox ADD FOREIGN KEY (tenant_id)
    REFERENCES sas.tenant (id) ON DELETE RESTRICT;

ALTER TABLE int.outbox ADD FOREIGN KEY (tenant_id, event_id)
    REFERENCES int.canonical_event (tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE int.outbox ADD FOREIGN KEY (tenant_id, receipt_subject) REFERENCES ops.command_receipt (tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE int.outbox ADD FOREIGN KEY (tenant_id, occurrence_subject) REFERENCES ops.occurrence (tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE int.outbox ADD FOREIGN KEY (tenant_id, event_id, occurrence_id) REFERENCES int.canonical_event (tenant_id, id, occurrence_id) ON DELETE RESTRICT;

ALTER TABLE int.inbox ADD FOREIGN KEY (tenant_id)
    REFERENCES sas.tenant (id) ON DELETE RESTRICT;

ALTER TABLE int.inbox ADD FOREIGN KEY (tenant_id, event_id)
    REFERENCES int.canonical_event (tenant_id, id) ON DELETE RESTRICT;
