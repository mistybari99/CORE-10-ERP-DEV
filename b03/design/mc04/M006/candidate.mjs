// Executable C15 design vectors only. No API, production identity source, or native receipt.
// tx is a transaction in run.py's isolated fixture database. The harness supplies the session.
import {createHash, randomUUID} from 'node:crypto';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const time = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/;
const isId = v=>typeof v==='string' && uuid.test(v);
const version = v=>Number.isSafeInteger(v) && v>=0;
function requireThat(ok,reason) {
  if(!ok) throw new Error(reason);
}

async function instant(tx,value) {
  requireThat(typeof value==='string' && time.test(value),'INVALID_WIRE');
  // The DB rejects impossible dates. Never round a submillisecond boundary in JS.
  try {
    const [r]=await tx`SELECT to_char(${value}::text::timestamptz AT TIME ZONE 'UTC',
        'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS utc`;
    return r.utc;
  } catch(e) {
    if(['22007','22008','22009'].includes(e.code)) throw Error('INVALID_WIRE');
    throw e;
  }
}

// A synthetic owner must supply the conflict partition for the group. It is
// neither a client field nor a guessed global rule about reporting groups.
function current(tx,s,business,group) {
  return tx`SELECT g.partition_id FROM fixture.business b
    JOIN fixture.groups g ON g.tenant=b.tenant AND g.id=${group}
    JOIN fixture.access a ON (a.tenant,a.scope_id,a.group_id)=(b.tenant,b.scope_id,g.id)
    WHERE (b.tenant,b.id,b.scope_id,b.legal_entity,a.actor)=
      (${s.tenant},${business},${s.scope},${s.entity},${s.actor})
      AND b.active AND g.qualified AND a.permitted AND NOT a.ancestor_deny
      AND (a.valid_to IS NULL OR clock_timestamp()<a.valid_to)`;
}

function authorized(row) {
  requireThat(row,'AUTHORITY_HELD');
  requireThat(row.partition_id,'RULE_HELD');
  return row.partition_id;
}

function outcome(member) {
  return {state:'RECORDED',result:{group_membership_id:member},effect_refs:[]};
}

export async function change(tx,s,q,e) {
  requireThat(q && Object.keys(q).sort().join(',')==='business_id,effective_from,group_id,operation'
    && isId(q.business_id) && isId(q.group_id) && ['ADD','END'].includes(q.operation),'INVALID_WIRE');
  requireThat(e && version(e.expectedVersion) && isId(e.occurrence)
    && typeof e.key==='string' && /^[A-Za-z0-9_.:/-]{1,160}$/.test(e.key),'INVALID_ENVELOPE');
  const business=q.business_id.toLowerCase(), group=q.group_id.toLowerCase();
  const effective=await instant(tx,q.effective_from);
  const digest=createHash('sha256').update(JSON.stringify(['ChangeGroup',s.tenant,s.scope,s.actor,
    business,group,q.operation,effective,e.expectedVersion])).digest('hex');

  // Lock key and occurrence even when the first event is not yet visible.
  // Serialize at a stable owner, including when there is no open interval.
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${s.tenant+':key:'+e.key},0))`;
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${s.tenant+':occ:'+e.occurrence.toLowerCase()},0))`;
  await tx`SELECT id FROM fixture.business WHERE tenant=${s.tenant} AND id=${business}
            AND scope_id=${s.scope} AND legal_entity=${s.entity} FOR UPDATE`;
  await tx`SELECT id FROM fixture.groups WHERE tenant=${s.tenant} AND id=${group} FOR SHARE`;
  await tx`SELECT actor FROM fixture.access WHERE tenant=${s.tenant} AND scope_id=${s.scope}
           AND actor=${s.actor} AND group_id=${group} FOR SHARE`;
  const partition=authorized((await current(tx,s,business,group))[0]);
  const prior=await tx`SELECT membership_id, digest, request_key, occurrence FROM fixture.changes
    WHERE tenant=${s.tenant} AND (request_key=${e.key} OR occurrence=${e.occurrence})`;
  if(prior.length) {
    requireThat(prior.length===1 && prior[0].request_key===e.key && prior[0].digest===digest &&
      prior[0].occurrence===e.occurrence.toLowerCase(),'IDEMPOTENCY_CONFLICT');
    return outcome(prior[0].membership_id);
  }

  const [head]=await tx`SELECT coalesce(max(revision),0)::text AS revision,
    ${effective}::text::timestamptz>clock_timestamp() AS prospective
    FROM fixture.changes WHERE tenant=${s.tenant} AND business_id=${business}`;
  requireThat(head.revision===String(e.expectedVersion),'VERSION_CONFLICT');
  requireThat(head.prospective,'RETROSPECTIVE');
  const [tail]=await tx`SELECT op,membership_id,group_id,
      effective_at>${effective}::text::timestamptz AS later,
      effective_at=${effective}::text::timestamptz AS equal
    FROM fixture.changes WHERE tenant=${s.tenant} AND business_id=${business}
      AND partition_id=${partition} ORDER BY revision DESC LIMIT 1`;
  requireThat(!tail?.later,'OUT_OF_ORDER');
  let member;
  if(q.operation==='END') {
    requireThat(tail?.op==='ADD' && tail.group_id===group,'NO_OPEN_INTERVAL');
    requireThat(!tail.equal,'EMPTY_INTERVAL');
    member=tail.membership_id;
  } else {
    requireThat(tail?.op!=='ADD','OVERLAP');
    member=randomUUID();
  }
  // One append contains both the interval change and immutable replay identity.
  // No UPDATE to a previous membership, entity, business, site or financial row.
  await tx`INSERT INTO fixture.changes
    (tenant,business_id,revision,group_id,partition_id,membership_id,op,effective_at,
     actor,scope_id,occurrence,request_key,digest)
    VALUES (${s.tenant},${business},${head.revision}::bigint+1,${group},${partition},${member},
      ${q.operation},${effective}::text::timestamptz,${s.actor},${s.scope},${e.occurrence},${e.key},${digest})`;
  authorized((await current(tx,s,business,group))[0]);
  return outcome(member);
}

// Pin by valid instant AND optionally by the membership revision seen at posting.
// A single statement checks access and both sides of each [ADD,END) interval.
export async function at(tx,s,business,group,when,known=null) {
  requireThat(isId(business) && isId(group) && (known===null || version(known)),'INVALID_WIRE');
  const t=await instant(tx,when);
  const [row]=await tx`WITH allowed AS (${current(tx,s,business,group)}),
      visible AS (SELECT * FROM fixture.changes WHERE tenant=${s.tenant}
        AND business_id=${business} AND group_id=${group}
        AND (${known}::bigint IS NULL OR revision<=${known}::bigint)
        AND effective_at<=${t}::text::timestamptz)
    SELECT allowed.partition_id,
      (${known}::bigint IS NULL OR ${known}::bigint=0 OR EXISTS (
        SELECT FROM fixture.changes WHERE tenant=${s.tenant} AND business_id=${business}
          AND revision=${known}::bigint
      )) AS known_revision,
      ARRAY(
      SELECT a.membership_id FROM visible a WHERE a.op='ADD'
        AND NOT EXISTS (SELECT FROM visible z WHERE z.op='END' AND z.membership_id=a.membership_id)
    ) AS ids FROM allowed`;
  authorized(row);
  requireThat(row.known_revision,'UNKNOWN_REVISION');
  requireThat(row.ids.length<=1,'AMBIGUOUS_HISTORY');
  return row.ids[0]??null;
}
