CREATE INDEX ON sas.tenant (plan_version_id);

CREATE INDEX ON ops.occurrence (tenant_id, actor_id);

CREATE INDEX ON ops.occurrence (tenant_id, policy_version_id) WHERE policy_version_id IS NOT NULL;

CREATE INDEX ON ops.command_receipt (tenant_id, occurrence_id);

CREATE INDEX ON ops.command_receipt (tenant_id, actor_id);

CREATE INDEX ON int.outbox (tenant_id, occurrence_id);

-- All storage stays private. The application has no database login or direct grants.

REVOKE ALL ON SCHEMA iam FROM PUBLIC;

REVOKE ALL ON SCHEMA sas FROM PUBLIC;

REVOKE ALL ON SCHEMA ops FROM PUBLIC;

REVOKE ALL ON SCHEMA int FROM PUBLIC;

ALTER TABLE iam.principal ENABLE ROW LEVEL SECURITY;

ALTER TABLE iam.principal FORCE ROW LEVEL SECURITY;

REVOKE ALL ON iam.principal FROM PUBLIC;

ALTER TABLE sas.plan_version ENABLE ROW LEVEL SECURITY;

ALTER TABLE sas.plan_version FORCE ROW LEVEL SECURITY;

REVOKE ALL ON sas.plan_version FROM PUBLIC;

ALTER TABLE sas.tenant ENABLE ROW LEVEL SECURITY;

ALTER TABLE sas.tenant FORCE ROW LEVEL SECURITY;

REVOKE ALL ON sas.tenant FROM PUBLIC;

ALTER TABLE iam.scope_registry ENABLE ROW LEVEL SECURITY;

ALTER TABLE iam.scope_registry FORCE ROW LEVEL SECURITY;

REVOKE ALL ON iam.scope_registry FROM PUBLIC;

ALTER TABLE ops.occurrence ENABLE ROW LEVEL SECURITY;

ALTER TABLE ops.occurrence FORCE ROW LEVEL SECURITY;

REVOKE ALL ON ops.occurrence FROM PUBLIC;

ALTER TABLE ops.command_receipt ENABLE ROW LEVEL SECURITY;

ALTER TABLE ops.command_receipt FORCE ROW LEVEL SECURITY;

REVOKE ALL ON ops.command_receipt FROM PUBLIC;

ALTER TABLE int.canonical_event ENABLE ROW LEVEL SECURITY;

ALTER TABLE int.canonical_event FORCE ROW LEVEL SECURITY;

REVOKE ALL ON int.canonical_event FROM PUBLIC;

ALTER TABLE int.outbox ENABLE ROW LEVEL SECURITY;

ALTER TABLE int.outbox FORCE ROW LEVEL SECURITY;

REVOKE ALL ON int.outbox FROM PUBLIC;

ALTER TABLE int.inbox ENABLE ROW LEVEL SECURITY;

ALTER TABLE int.inbox FORCE ROW LEVEL SECURITY;

REVOKE ALL ON int.inbox FROM PUBLIC;
