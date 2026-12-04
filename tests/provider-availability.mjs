// A second pristine database serves this registered scope. The normal shell
// receives the canonical setup and the browser authenticates with GoTrue.
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {createPublicKey,randomUUID} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {heldActivationRead} from '../src/platform-authority.ts';

export async function prepareProviderAvailability(sql,database,readerSubject,ordinarySubject) {
  const directory=await mkdtemp(join(tmpdir(),'core10-public-status-'));
  const archive=join(directory,'status.json');
  let fixture;
  try {
    await promisify(execFile)(process.execPath,['tests/activation-policy.mjs',
      '/var/run/postgresql',database,'provider-seed',archive,readerSubject]);
    fixture=JSON.parse(await readFile(archive,'utf8'));
  } finally {
    await rm(directory,{recursive:true,force:true});
  }
  assert.equal(fixture.subject,readerSubject);
  assert.equal(fixture.selector,heldActivationRead);
  assert.equal(fixture.trust.heldActivationStatus.registeredScopeId,fixture.scopeId);
  await sql`INSERT INTO iam.principal (id,version,created_at,updated_at,auth_subject,state)
    VALUES (${randomUUID()},1,now(),now(),${ordinarySubject},'ACTIVE')`;
  const trust={...fixture.trust,keys:fixture.keys.map(({principalId,pem})=>({principalId,publicKey:createPublicKey(pem)}))};
  return {
    platformAvailability:{trust,currentProof:async()=>fixture.proof},
    async retireScope() {
      const retired=await sql`UPDATE sas.activation_scope_registry SET state='RETIRED'
        WHERE id=${fixture.scopeId}::uuid AND state='ACTIVE' RETURNING id`;
      assert.equal(retired.length,1);
    },
    async businessEffects() {
      const [row]=await sql`SELECT
        (SELECT count(*) FROM sas.tenant)+(SELECT count(*) FROM sas.activation_policy_version)
        +(SELECT count(*) FROM iam.membership)+(SELECT count(*) FROM iam.authority_grant)
        +(SELECT count(*) FROM ops.command_receipt)+(SELECT count(*) FROM ops.occurrence)
        +(SELECT count(*) FROM int.outbox)+(SELECT count(*) FROM int.inbox) AS n`;
      assert.equal(String(row.n),'0');
      return Number(row.n);
    },
  };
}
