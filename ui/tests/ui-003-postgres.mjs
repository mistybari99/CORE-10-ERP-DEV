// MC04-UI003. Only setup and observations use admin. Actual calls use the bound application login.
import {uiHarness,uuid} from './lib-ui.mjs';
import {createWorkspaceConsoleRoute} from '../../src/workspace-console-route.ts';
import {createWorkspaceConsole} from '../../src/workspace-console-postgres.ts';

const [socketDir,database]=process.argv.slice(2);
const H=await uiHarness('uiev',['owner','viewer','other'],{socketDir,database});
const {w,admin,test,setup,bearer,verify,census,delta,key,OUT}=H;
const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
const op='open_evidence_intent';
try{
  const {A,B}=await setup({A:['owner','viewer'],B:['other']});
  await A.grant('owner','OpenEvidenceIntent');
  const send=async(input,ik=key('open'),who='owner',sc=A.R,t=A.T,operation=op)=>route({
    method:'POST',path:'/api/v1/workspace/'+operation,authorization:await bearer(who),
    body:{tenant_id:t,scope_id:sc,input,idempotency_key:ik}});
  const intent=(over={})=>({intent_kind:'RULE_DEFINITION',intent_key:'demo-'+uuid(),target_key:'APPROVAL',
    version_key:'v1',target_digest:'b'.repeat(64),expires_at:new Date(Date.now()+3600000).toISOString(),...over});
  const unmarked=await send(intent());
  await H.normalMode();
  await test('MC04-UI003-01',async(o,ok)=>{
    const [role]=await w`SELECT current_user,rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user`;
    o.role=role;ok(!role.rolsuper&&!role.rolbypassrls,'restricted role');
    for(const input of [intent(),intent({target_key:'method_version_ref'}),
      intent({intent_kind:'CAPABILITY_BLUEPRINT',target_key:'planned stock count'})]){
      const ik=key('race'), before=await census();
      const replies=await Promise.all([send(input,ik),send(input,ik)]);
      const r=replies.find(x=>x.body.status==='COMMITTED'), replay=replies.find(x=>x.body.status==='REPLAYED');
      const changed=delta(before,await census());
      o[input.target_key]={replies,changed};
      ok(r?.status===200&&replay?.status===200&&JSON.stringify(r.body.receipt)===JSON.stringify(replay.body.receipt),'same key concurrent replay');
      if(!r)continue;
      const receipt=r.body.receipt;
      ok(receipt.state==='RECORDED'&&Object.keys(receipt).sort().join()==='audit_seq,command_receipt_id,intent_id,state','only receipt fields');
      const rows=await admin`SELECT i.id,i.source_receipt_id,a.seq,c.state,c.effect_refs,c.committed_at,
        i.source_payload=${admin.json({...input,scope_id:A.R})}::jsonb AS exact,c.payload_hash=ops.flat_evidence_hash(i.source_payload) AS hashed
        FROM ops.evidence_intent i JOIN ops.command_receipt c ON c.id=i.source_receipt_id AND c.tenant_id=i.tenant_id
        JOIN ops.occurrence x ON x.id=i.occurrence_id AND x.id=c.occurrence_id AND x.tenant_id=i.tenant_id
        JOIN aud.audit_record a ON a.subject_id=i.id AND a.subject_table='ops.evidence_intent' AND a.action_key=c.action_key AND a.tenant_id=i.tenant_id
        WHERE i.tenant_id=${A.T} AND i.scope_id=${A.R} AND c.action_key='OpenEvidenceIntent' AND c.idempotency_key=${ik}`;
      const [stored]=rows;o[input.target_key].stored=stored;
      ok(rows.length===1&&stored.exact&&stored.hashed&&stored.id===receipt.intent_id&&stored.source_receipt_id===receipt.command_receipt_id&&
        stored.seq===receipt.audit_seq&&stored.state==='RECORDED'&&stored.committed_at===null&&stored.effect_refs.length===0,'actual persisted record, receipt and audit');
      for(const table of ['ops.occurrence','ops.evidence_intent','ops.command_receipt','aud.audit_record'])ok(changed[table]===1,table+' once');
      ok(!changed['ops.committed_effect_slot']&&!changed['ops.effect_binding']&&!changed['ops.evidence_artifact'],'no effect or artifact');
      const conflict=await send({...input,version_key:'v2'},ik);
      ok(conflict.status===409&&conflict.body.code==='conflict','same key different input');
    }
  });
  await test('MC04-UI003-02',async(o,ok)=>{
    const before=await census();
    const cases=[
      ['unmarked',unmarked,409,'ENVIRONMENT_NOT_DEMO'],['member',await send(intent(),key('member'),'viewer'),403],
      ['tenant',await send(intent(),key('tenant'),'owner',B.R,B.T),403],['scope',await send(intent(),key('scope'),'owner',B.R),403],
      ['outsider',await send(intent(),key('other'),'other'),403],
      ['digest',await send(intent({target_digest:'A'.repeat(64)})),400],['time',await send(intent({expires_at:'tomorrow'})),400],
      ['past',await send(intent({expires_at:'2020-01-01T00:00:00Z'})),422,'evidence_intent_expiry_not_future'],
      ['kind',await send(intent({intent_kind:'OTHER'})),400],['extra',await send(intent({scope_id:A.R})),400],
      ['bytes',await send(intent({bytes:'forbidden'})),400],
      ['rule',await send(intent({target_key:'formula_ref'})),409,'RULE_DEFINITION_FAMILY_NOT_ADMITTED'],
      ['opening',await send(intent({intent_kind:'OPENING_IMPORT'})),409,'OPENING_INTENT_KIND_NOT_ADMITTED'],
      ['artifact',await send({},key('blocked'),'owner',A.R,A.T,'register_evidence_artifact'),403,'EVIDENCE_PAIR_NOT_ADMITTED']];
    for(const [label,r,status,reason] of cases){
      o[label]=r.body;ok(r.status===status&&(!reason||r.body.reason===reason)&&!r.body.receipt&&r.body.effect_refs.length===0,label);
    }
    o.changed=delta(before,await census());ok(!Object.keys(o.changed).length,'no persistent writes on refusal');
  });
}catch(e){OUT.setup={status:'FAIL',observed:{error:String(e.stack).slice(0,1400)}};}
finally{process.exit(await H.finish('ui_003_postgres')?0:1);}
