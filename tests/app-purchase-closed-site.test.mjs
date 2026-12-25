// H-21.12, H-21.29 (C10-REVIEW on #410, D-05). Throwaway synthetic database only; the restricted application login handles every request.
// Closing a site takes nothing away from the Owner's reading and gives nobody else anything: the saved purchase requests of a closed site
// stay readable to him, the picker marks the site closed, no request can be made for it, and staff, the buyer and strangers stay refused.
import assert from 'node:assert/strict';
import {uiHarness,uuid} from '../ui/tests/lib-ui.mjs';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';
import test from 'node:test';
import {execFileSync} from 'node:child_process';

if (process.argv.length===2) {
  test('The Owner keeps the purchase history of a closed site; nobody else gains anything',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-closed-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_closed')
        psql(run_pg.migration_sql(Path('migrations')),db='app_closed')
        subprocess.run(['node','tests/app-purchase-closed-site.test.mjs',str(sock),'app_closed'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.closed,'pass');
  });
} else {
  await exercise(...process.argv.slice(2));
}

async function exercise(socketDir,database) {
  const members=['maker','owner','staff','buyer'];
  const H=await uiHarness('purclosed',[...members,'outsider'],{socketDir,database});
  const {admin,w,bearer,verify,key,P}=H;
  try {
    const {A,B}=await H.setup({A:members,B:['outsider']});
    await H.normalMode();
    await H.demoMarker();
    const {business}=await H.profileCatalog(A,'closed');
    const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify,{visibility:'RELEASED_ONLY'}));
    const call=async(who,op,input,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,
      authorization:await bearer(who),body:{tenant_id:A.T,scope_id:A.R,input,...extra}});
    const done=async(who,op,input,extra={})=>{const r=await call(who,op,input,{idempotency_key:key(op.slice(0,8)),...extra});
      assert.equal(r.status,200,op+' '+JSON.stringify(r.body));return r.body.receipt;};
    for(const action of ['CreateSite','GrantAuthority','RegisterItem'])await A.grant('owner',action);
    const site=async code=>(await done('owner','create_site',{business_id:business,site_name:'Synthetic '+code,site_kind:'SHOP',
      site_code:code,effective_from:new Date().toISOString()})).site_id;
    const site_id=await site('ONE'),other=await site('TWO');
    const [{id:place_id}]=await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${A.T} AND site_id=${site_id} AND scope_kind='SITE'`;
    await done('owner','grant_authority_below_root',{subject_id:P.buyer,place_id,action_key:'RecordPurchaseRequestSynthetic',effect:'ALLOW',
      delegable:false,valid_from:new Date(Date.now()-25).toISOString(),valid_to:new Date(Date.now()+3600000).toISOString()});
    const [{id:uom_id}]=await admin`SELECT api._publish_synthetic_unit(${A.T},'kg','WEIGHT',3) id`;
    const {item_id}=await done('owner','register_item',{item_name:'Synthetic flour',item_kind:'GOODS',base_uom_id:uom_id});
    const [{entity_id}]=await admin`SELECT entity_id FROM org.business_entity WHERE tenant_id=${A.T} AND business_id=${business}`;
    const read='purchase_requests',write='record_purchase_request_synthetic';
    const input={site_id,entity_id,needed_at:new Date(Date.now()+3600000).toISOString(),reason:'Synthetic need',
      lines:[{line_no:1,item_id,uom_id,description:'Synthetic flour',qty:'12.125'}]};
    for(let n=0;n<2;n++)await done('buyer',write,input);
    const options='manual_purchase_options';
    const sitesOf=body=>body.rows.filter(r=>r.kind==='SITE');
    // A business without any site: the Owner gets an empty list, not a refusal. Someone else's business stays refused.
    const bare=uuid(),bareScope=uuid();
    await admin.begin(async tx=>{
      await tx`INSERT INTO org.business (id,tenant_id,version,created_at,updated_at,name,profile_version_id,state,setup_key)
        SELECT ${bare},${A.T},1,now(),now(),'Synthetic bare',profile_version_id,'ACTIVE','setup-bare' FROM org.business WHERE id=${business}`;
      await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to)
        VALUES (${uuid()},${A.T},1,now(),now(),${bare},${input.entity_id},${A.vf},NULL)`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,valid_to)
        VALUES (${bareScope},${A.T},'BUSINESS',${input.entity_id},${bare},${A.vf},NULL)`;
    });
    for(const extra of [{},{scope_id:bareScope}]){
      const none=await call('maker',options,{business_id:bare},extra);
      assert.equal(none.status,200,JSON.stringify(none.body));
      assert.deepEqual(sitesOf(none.body),[]);
    }
    for(const who of ['buyer','staff','outsider'])assert.equal((await call(who,options,{business_id:bare})).status,403);
    assert.equal((await call('maker',options,{business_id:B.T})).status,403);

    const before=(await call('maker',read,{site_id})).body;
    assert.ok(before.rows.length>0);
    const evidence=makeFixtures(admin,P.maker).seedEvidence;
    const review=await evidence(A.T,A.R,A.vf,{key:'close-review',body:'{"review":true}'}),recon=await evidence(A.T,A.R,A.vf,{key:'close-recon',body:'{"recon":true}'});
    await A.grant('owner','CloseSite');
    const closed=await call('owner','close_site',{site_id,effective_at:new Date().toISOString(),reason:'Lease ended',review_evidence_id:review.artifact,
      reconciliation_ids:[recon.artifact],expected_version:0},{idempotency_key:key('close')});
    assert.equal(closed.status,200,JSON.stringify(closed.body));
    const [{id:businessScope}]=await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${A.T} AND business_id=${business} AND scope_kind='BUSINESS'`;
    const same=async()=>{for(const extra of [{},{scope_id:businessScope}]){
      const after=await call('maker',read,{site_id},extra);
      assert.equal(after.status,200,JSON.stringify(after.body));
      assert.deepEqual(after.body.rows,before.rows);
      assert.equal(after.body.complete,before.complete);
    }};
    await same();
    const picker=await call('maker',options,{business_id:business});
    const mine=id=>sitesOf(picker.body).find(r=>r.site_id===id);
    assert.equal(mine(site_id).closed,true);
    assert.equal(mine(site_id).can_request,false);
    assert.equal(mine(other).closed,false);
    // Reading gives no writing, and nobody else reads or writes a closed site.
    assert.equal((await call('buyer',write,input,{idempotency_key:key('closed')})).status,403);
    for(const who of ['buyer','staff','owner','outsider'])assert.equal((await call(who,read,{site_id})).status,403,who);
    assert.equal((await call('maker',read,{site_id},{tenant_id:B.T,scope_id:B.R})).status,403);

    // The site's scope under a second legal entity (no product command does this yet: direct synthetic rows). The old requests stay readable.
    const later=uuid();
    await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
      VALUES (${later},${A.T},1,now(),now(),'Second legal name',NULL,'BDT','ACTIVE','legal-later','BD',${A.vf})`;
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,site_id,valid_from,valid_to,business_association_period)
        VALUES (${uuid()},${A.T},'SITE',${later},${business},${site_id},now(),NULL,tstzrange(now(),NULL,'[)'))`;});
    await same();
    assert.equal(sitesOf((await call('maker',options,{business_id:business})).body).filter(r=>r.site_id===site_id).length,1);

    // An open site whose legal entity changed: the buyer of the new entity does not see what was asked for under the old one; the Owner sees it.
    await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,valid_from,effect)
      SELECT gen_random_uuid(),${A.T},1,${A.vf},${A.vf},${A.m.buyer},'RecordPurchaseRequestSynthetic',id,${A.vf},'ALLOW'
        FROM iam.scope_registry WHERE tenant_id=${A.T} AND site_id=${other} AND scope_kind='SITE'`;
    const {purchase_request_id:old}=await done('buyer',write,{...input,site_id:other});
    const seen=async who=>{const r=await call(who,read,{site_id:other});assert.equal(r.status,200,JSON.stringify(r.body));
      assert.equal(r.body.complete,true);return r.body.rows.map(x=>x.purchase_request_id);};
    assert.ok(old);
    for(const who of ['buyer','maker'])assert.ok((await seen(who)).includes(old),who);
    await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
      const next=uuid();
      await tx`UPDATE org.business_entity SET valid_to=now() WHERE tenant_id=${A.T} AND business_id=${business}`;
      await tx`INSERT INTO org.business_entity (id,tenant_id,version,created_at,updated_at,business_id,entity_id,valid_from,valid_to)
        VALUES (${uuid()},${A.T},1,now(),now(),${business},${later},now(),NULL)`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${uuid()},${A.T},'ENTITY',${later},now())`;
      await tx`UPDATE iam.scope_registry SET valid_to=now() WHERE tenant_id=${A.T} AND business_id=${business} AND scope_kind='BUSINESS'`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,valid_from,business_association_period)
        VALUES (${uuid()},${A.T},'BUSINESS',${later},${business},now(),tstzrange(now(),NULL,'[)'))`;
      await tx`UPDATE iam.scope_registry SET valid_to=now() WHERE tenant_id=${A.T} AND site_id=${other} AND scope_kind='SITE'`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,site_id,valid_from,valid_to,business_association_period)
        VALUES (${next},${A.T},'SITE',${later},${business},${other},now(),NULL,tstzrange(now(),NULL,'[)'))`;
      await tx`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,valid_from,effect)
        VALUES (${uuid()},${A.T},1,now(),now(),${A.m.buyer},'RecordPurchaseRequestSynthetic',${next},now(),'ALLOW')`;});
    assert.deepEqual(await seen('buyer'),[]);
    assert.ok((await seen('maker')).includes(old));

    // Without a live synthetic marker the read says HELD, never 'nothing recorded, complete'.
    await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
    try{
      const dead=await call('maker',read,{site_id});
      assert.equal(dead.status,409,JSON.stringify(dead.body));
      assert.equal((await call('outsider',read,{site_id})).status,403);
    }finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
    console.log(JSON.stringify({closed:'pass'}));
  } finally { await w.end(); await admin.end(); }
}
