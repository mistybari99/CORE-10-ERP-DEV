// Additional Q07-only proof for the S7MD purchase purpose. The lane's
// unchanged suite checks 077's historical PURPOSE_REF_UNRESOLVED response.
export async function markerProof({admin, tenant, request, reserve, nw, ok, o}) {
  const hidden = await admin.begin(async tx => {
    await tx`SET LOCAL ROLE c10_definer`;
    await tx`SELECT set_config('c10.aud_tenant',${tenant},true)`;
    const [row] = await tx`SELECT NOT EXISTS (
        SELECT FROM pur.purchase_request WHERE tenant_id=${tenant} AND id=${request}
      ) AS hidden`;
    return row.hidden;
  });
  ok(hidden, '082 purchase purpose remains hidden under forced RLS');
  const result = await nw(reserve);
  o.deadMarker = {...result, hidden};
  const reason = '55000:HELD: SYNTHETIC_CONTEXT_REQUIRED: ReserveHeadroom acts only inside a live synthetic isolation context (FIN-M1B-TRE-01)';
  ok(result.out === reason && Object.keys(result.changed).length === 0,
    '100 requires the exact marker denial before purpose resolution and no durable writes');
}
