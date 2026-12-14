// Test-only clients. The runner creates the private socket and both fixed databases.
import {randomUUID as id} from 'node:crypto';
import assert from 'node:assert/strict';
import postgres from 'postgres';

export function connect(restored=false) {
  const host = process.env.M006_SOCKET;
  assert.match(host, /^\/tmp\/m006-[a-z0-9_]+\/socket$/);
  return postgres({host, user:'postgres', database:restored?'m006_restored':'m006_vectors',
    max:10, connect_timeout:5, connection:{TimeZone:'UTC',statement_timeout:10000}});
}

export const first='2090-01-01T00:00:00.000001Z', boundary='2090-01-02T00:00:00.000002Z';
export async function world(db) {
  const tenant=id(), actor=id(), entity=id(), scope=id(), business=id(), site=id();
  const left=id(), right=id(), other=id(), noRule=id(), unknown=id(), denied=id();
  const shared=id();
  await db.begin(async tx=>{
    await tx`INSERT INTO fixture.business VALUES (${tenant},${business},${entity},${scope},true)`;
    await tx`INSERT INTO fixture.book VALUES (${tenant},${business},${site},${entity},37,60)`;
    for (const [group,partition,qualified] of [[left,shared,true],[right,shared,true],[other,id(),true],
                                               [noRule,null,true],[unknown,shared,false],[denied,shared,true]]) {
      await tx`INSERT INTO fixture.groups VALUES (${tenant},${group},${partition},${qualified})`;
      await tx`INSERT INTO fixture.access(tenant,actor,scope_id,group_id,permitted)
        VALUES (${tenant},${actor},${scope},${group},${group!==denied})`;
    }
  });
  const session = {tenant,actor,entity,scope};
  const request = (group_id=left,operation='ADD',effective_from=first)=>
    ({business_id:business,group_id,effective_from,operation});
  const envelope = (version=0,key=id())=>({expectedVersion:version,key,occurrence:id()});
  return {session,request,envelope,business,left,right,other,noRule,unknown,denied};
}

export async function census(db) {
  const [facts] = await db`SELECT
    (SELECT jsonb_agg(b ORDER BY tenant,id) FROM fixture.business b) AS business,
    (SELECT jsonb_agg(b ORDER BY tenant,site) FROM fixture.book b) AS posted,
    (SELECT count(*)::int FROM fixture.journal) AS journal`;
  return facts;
}
