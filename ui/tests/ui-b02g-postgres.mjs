// UI slice B02-G (devices): the UI-11 read and the console route over the REAL 054 EnrollDevice / RevokeDevice writers. Real PostgreSQL,
// an ACTUAL restricted LOGIN role (member of c10_app_writer), SYNTHETIC data only (synthetic device keys and fingerprints; no real device or
// key). Bootstrap (tenants, memberships, starting grants) is FIXTURE setup as every merged suite does it; devices go through the console route.
//   UG-01 devices read: a holder of EnrollDevice or RevokeDevice reads the devices and their own person id; a member without either and a
//         non-member are refused 42501; nothing is written.
//   UG-02 EnrollDevice: the caller enrolls their own device (receipt, ACTIVE, the list shows it as theirs with the fingerprint's first 12
//         characters only); the same key replays it; the same device key or fingerprint again is a conflict with the rule named; a device for
//         another person is refused 42501; a fingerprint that is not 64 small hex characters is refused before the database.
//   UG-03 RevokeDevice: a reason is needed (refused before the database without one); the device is revoked (receipt, REVOKED, queue kept
//         for review, remote wipe not claimed) and the list shows it with the reason; revoking it again is refused (rule named); an unknown
//         device is refused (rule named).
//   UG-04 a member with EnrollDevice only cannot revoke another person's device (42501); nothing is written.
// Usage: node ui/tests/ui-b02g-postgres.mjs <unix-socket-dir> <database>
import {uiHarness} from './lib-ui.mjs';
import {createWorkspaceConsoleRoute} from '../../src/workspace-console-route.ts';
import {createWorkspaceConsole} from '../../src/workspace-console-postgres.ts';

const [socketDir,database]=process.argv.slice(2);
const H=await uiHarness('uig',['owner','staff','clerk','outsider'],{socketDir,database});
const {P,census,delta,test,setup,finish,bearer,verify,key,w}=H;
const empty=d=>Object.keys(d).length===0;
const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
const call=async(who,op,body)=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body});
const fp=c=>c.repeat(64).slice(0,64);
const now=(ms=0)=>new Date(Date.now()+ms).toISOString();
const UNTIL=new Date(Date.now()+90*86_400_000).toISOString(), FROM=new Date(Date.now()-1000).toISOString();
let ok=false;
try{
  const {A}=await setup({A:['owner','staff','clerk'],B:['outsider']});
  await H.normalMode();
  for(const a of ['EnrollDevice','RevokeDevice'])await A.grant('owner',a);
  await A.grant('clerk','EnrollDevice');
  const base={tenant_id:A.T,scope_id:A.R};
  const list=async(who='owner')=>(await call(who,'devices',base)).body.rows??[];
  const enroll=(who,device_key,fingerprint,principal_id,k=key('enroll'))=>call(who,'enroll_device',{...base,input:{principal_id,device_key,public_key_fingerprint:fingerprint,valid_from:FROM,valid_to:UNTIL},idempotency_key:k});
  let device;

  await test('UG-01',async(o,ok)=>{
    const c0=await census();
    const r=await call('owner','devices',base);o.status=r.status;o.rows=r.body.rows;
    ok(r.status===200&&(r.body.rows??[]).some(x=>x.kind==='SELF'&&x.principal_id===P.owner),'holder reads their own person id');
    ok(!(r.body.rows??[]).some(x=>x.kind==='DEVICE'),'no device yet');
    o.clerk=(await call('clerk','devices',base)).status;ok(o.clerk===200,'EnrollDevice alone is enough to read');
    o.staff=(await call('staff','devices',base)).body;ok(o.staff?.code==='not_authorized','member without a device action refused');
    o.outsider=(await call('outsider','devices',base)).body;ok(o.outsider?.code==='not_authorized','non-member refused');
    o.changed=delta(c0,await census());ok(empty(o.changed),'nothing written');
  });

  await test('UG-02',async(o,ok)=>{
    const k=key('enroll');
    const r=await enroll('owner','synthetic-phone-1',fp('a1'),P.owner,k);o.enroll=r.body;
    ok(r.status===200&&r.body.status==='COMMITTED'&&r.body.receipt?.state==='ACTIVE'&&typeof r.body.receipt?.device_id==='string','own device enrolled with a receipt');
    device=r.body.receipt?.device_id;
    const again=await enroll('owner','synthetic-phone-1',fp('a1'),P.owner,k);o.replay=again.body.status;
    ok(again.body.status==='REPLAYED'&&again.body.receipt?.device_id===device,'same key replays');
    const row=(await list()).find(x=>x.kind==='DEVICE'&&x.id===device);o.row=row;
    ok(row?.state==='ACTIVE'&&row.own_device===true&&row.device_key==='synthetic-phone-1'&&row.fingerprint_prefix===fp('a1').slice(0,12),'list shows it as mine, fingerprint cut to 12');
    ok(!JSON.stringify(row).includes(fp('a1')),'the whole fingerprint is not in the list');
    o.dupKey=(await enroll('owner','synthetic-phone-1',fp('b2'),P.owner)).body;
    ok(o.dupKey.code==='conflict'&&o.dupKey.reason==='device_key_already_enrolled','same device key: conflict, rule named');
    o.dupFp=(await enroll('owner','synthetic-phone-2',fp('a1'),P.owner)).body;
    ok(o.dupFp.code==='conflict'&&o.dupFp.reason==='device_fingerprint_already_enrolled','same fingerprint: conflict, rule named');
    o.other=(await enroll('owner','synthetic-phone-3',fp('c3'),P.staff)).body;
    ok(o.other.code==='not_authorized','a device for another person refused');
    o.bad=(await enroll('owner','synthetic-phone-4','NOT-HEX',P.owner)).body;
    ok(o.bad.code==='invalid_request','a fingerprint that is not 64 small hex characters is refused before the database');
  });

  await test('UG-03',async(o,ok)=>{
    o.noReason=(await call('owner','revoke_device',{...base,input:{device_id:device,effective_at:now(-1000)},idempotency_key:key('revoke')})).body;
    ok(o.noReason.code==='invalid_request','no reason: refused before the database');
    const r=await call('owner','revoke_device',{...base,input:{device_id:device,reason:'Phone lost on the bus',effective_at:now(-1000)},idempotency_key:key('revoke')});o.revoke=r.body;
    ok(r.body.status==='COMMITTED'&&r.body.receipt?.state==='REVOKED'&&r.body.receipt?.queue_disposition==='PRESERVED_FOR_REVIEW'&&r.body.receipt?.remote_wipe==='NOT_CLAIMED','revoked; queue kept for review; no wipe claimed');
    const row=(await list()).find(x=>x.kind==='DEVICE'&&x.id===device);o.row=row;
    ok(row?.state==='REVOKED'&&row.reason==='Phone lost on the bus'&&row.remote_wipe==='NOT_CLAIMED'&&row.revoked_at!=null,'list shows it revoked with the reason');
    o.again=(await call('owner','revoke_device',{...base,input:{device_id:device,reason:'again',effective_at:now(-1000)},idempotency_key:key('revoke')})).body;
    ok(o.again.code==='refused_invalid'&&o.again.reason==='device_already_revoked','revoking again refused, rule named');
    o.unknown=(await call('owner','revoke_device',{...base,input:{device_id:'00000000-0000-4000-8000-000000000001',reason:'x',effective_at:now(-1000)},idempotency_key:key('revoke')})).body;
    ok(o.unknown.code==='refused_invalid'&&o.unknown.reason==='device_not_in_tenant','unknown device refused, rule named');
  });

  await test('UG-04',async(o,ok)=>{
    const r=await enroll('owner','synthetic-tablet-1',fp('d4'),P.owner);o.enroll=r.body.status;ok(r.body.status==='COMMITTED','second own device');
    const c0=await census();
    o.clerk=(await call('clerk','revoke_device',{...base,input:{device_id:r.body.receipt?.device_id,reason:'not mine to end',effective_at:now(-1000)},idempotency_key:key('revoke')})).body;
    ok(o.clerk.code==='not_authorized','EnrollDevice alone cannot revoke');
    o.changed=delta(c0,await census());ok(empty(o.changed),'nothing written');
  });
  ok=true;
}finally{
  const pass=await finish('ui_b02g_postgres');
  process.exit(ok&&pass?0:1);
}
