import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {jobSheet,sendAttempt} from '../web/app-actions.js';

const ws={tenant_id:'t',scope_id:'root'};
const receipt=()=>({state:'COMMITTED',grant_id:randomUUID(),command_id:randomUUID()});
const answer=r=>({status:200,body:{status:'COMMITTED',receipt:r}});
function fixture() {
  const rights=[{kind:'SITE',place_id:'s',action_key:'ConfirmReceipt'},
    {kind:'TENANT',place_id:'root',action_key:'RegisterParty'}];
  const job={rights,who:'p',business:'b',until:'2027-01-01T00:00'};
  const member={kind:'MEMBER',principal_id:'p',state:'ACTIVE',part:'REGISTRAR'};
  const data={staff:[member,...rights.map(x=>({kind:'ACTION',action_key:x.action_key,state:'SUPPORTED'}))],
    grant_places:[{scope_kind:'SITE',scope_id:'s',business_id:'b'}]};
  const ops=Object.fromEntries(['grant_authority','grant_authority_below_root'].map(k=>[k,{kind:'command',outcome:'SUPPORTED'}]));
  const ctx={data,ws,catalog:{ops},route:{},state:{job},serverNow:()=> '2026-01-01T00:00:00Z',
    t:k=>k,el:(tag,props,...kids)=>({tag,props,kids}),active:()=>true,dhakaInstant:v=>new Date(v+'Z'),
    redraw(){},changed(){},rightName:x=>x,publicName:x=>x,num:String,attempts:new Map()};
  return {ctx,job,member,data};
}
for (const [name,mutate] of Object.entries({
  sibling:f=>f.data.grant_places[0].business_id='elsewhere',
  tenant:f=>f.job.rights[1].place_id='other-root',
  approver:f=>f.member.part='APPROVER',
  duplicate:f=>f.job.rights.push(f.job.rights[0]),
  revoked:f=>f.member.state='REVOKED',
  unsupported:f=>f.data.staff.pop(),
  valuation:f=>{f.data.staff[2].action_key=f.job.rights[1].action_key='RecordEvidence';},
  truncated:f=>{while(f.data.staff.length<500) f.data.staff.push({kind:'ACTION'});}
})) test('Named Home job refuses '+name,()=>{
  const f=fixture();mutate(f);
  assert.equal(jobSheet(f.ctx).props.role,'alert');
});
for (const r of [{state:'HELD'}, {}, {...receipt(),grant_id:null},{...receipt(),command_id:[]}])
  test('Incomplete or held grant cannot advance the batch '+JSON.stringify(Object.keys(r)),async()=>{
    const {ctx,job}=fixture();let calls=0;
    ctx.post=async()=>{calls++;return answer(r);};
    const button=jobSheet(ctx).kids.find(x=>x?.props?.text==='ap.job.giveAll');
    button.props.onclick();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(calls,1);assert.equal(job.held,undefined);assert.ok(job.error);
  });
test('Leave during the first grant stops the second write',async()=>{
  const {ctx,job}=fixture();let calls=0;
  ctx.post=async()=>{calls++;ctx.active=()=>false;return answer(receipt());};
  ctx.active=()=>calls===0;
  jobSheet(ctx).kids.find(x=>x?.props?.text==='ap.job.giveAll').props.onclick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls,1);assert.equal(job.busy,false);assert.equal(job.held,undefined);
});
test('Unverified Home response retains the key for an explicit retry',async()=>{
  const state={home:{}}, seen=[], attempts=new Map();
  const run=()=>sendAttempt(state,async(_,body)=>{seen.push(body);return answer(seen.length===1?{}:receipt());},
    'grant_authority',ws,{action_key:'RegisterParty'},attempts);
  await run();assert.equal(state.done,undefined);await run();
  assert.equal(state.done,true);assert.deepEqual(seen[0],seen[1]);
});
