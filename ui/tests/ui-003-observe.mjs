// Read-only observer for the private UI-003 browser database. Never exposed by the HTTP server.
import postgres from 'postgres';

const [host, database, intentKey] = process.argv.slice(2);
const db = postgres({host, database, user:'postgres', max:1});
try {
  const result = await db.begin('read only', async sql => {
    const [counts] = await sql`SELECT
      (SELECT count(*)::int FROM ops.evidence_intent) AS intents,
      (SELECT count(*)::int FROM ops.occurrence) AS occurrences,
      (SELECT count(*)::int FROM ops.command_receipt) AS receipts,
      (SELECT count(*)::int FROM aud.audit_record) AS audits,
      (SELECT count(*)::int FROM ops.committed_effect_slot) AS effects`;
    const rows = await sql`SELECT i.id AS intent_id, i.scope_id, i.source_payload->>'expires_at' AS wire,
      to_char(i.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS utc,
      c.id AS command_receipt_id, c.idempotency_key, c.state, a.seq AS audit_seq
      FROM ops.evidence_intent i
      JOIN ops.command_receipt c ON (c.tenant_id,c.id,c.occurrence_id)=(i.tenant_id,i.source_receipt_id,i.occurrence_id)
      JOIN ops.occurrence o ON (o.tenant_id,o.id)=(i.tenant_id,i.occurrence_id)
      JOIN aud.audit_record a ON (a.tenant_id,a.subject_id,a.action_key)=(i.tenant_id,i.id,c.action_key)
      WHERE i.intent_key=${intentKey} AND a.subject_table='ops.evidence_intent'
        AND c.action_key='OpenEvidenceIntent' AND c.payload_hash=ops.flat_evidence_hash(i.source_payload)`;
    return {counts, rows};
  });
  console.log(JSON.stringify(result));
} finally {
  await db.end();
}
