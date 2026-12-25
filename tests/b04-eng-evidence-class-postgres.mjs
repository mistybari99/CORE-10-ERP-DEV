// B04 engine, the work class of OpenEvidenceIntent (migration 154 PROVISIONAL; Center K-177 (1)), receipt key b04_ek_postgres: the first step of
// every paper is MANDATORY work. Real PostgreSQL, SYNTHETIC data only, a throwaway database migrated through the whole chain (key ek).
//   EK-01  registry: the one row moved, no action is OPTIONAL any more, the registry refuses update, delete and truncate as before.
//   EK-02  a deployment that measures nothing (no policy, no mode, no binding) opens a paper: one intent, one receipt; a replay adds neither.
//   EK-03  what the command checks itself did not move: no right, another workspace, an unbound subject, an unknown kind, an expiry in the past.
//   EK-04  a measured deployment: NORMAL and CRITICAL admit (CRITICAL with a warning), UNAVAILABLE holds and writes nothing, authority is still
//          asked first, and a newer NORMAL measurement opens the way again.
//   EK-05  under UNAVAILABLE a repeated request is held as well: the admission is asked before the earlier answer is read.
// Usage: node tests/b04-eng-evidence-class-postgres.mjs local <unix-socket-dir> <database>
import {createHash} from 'node:crypto';
import postgres from 'postgres';
import {harness,uuid,one,refusal,UNBOUND,AUTH} from './lib-b03.mjs';

const [, , , socketDir, database]=process.argv,TAG='b04ek';
const H=await harness(TAG,['clerk','nob','stranger']);
const {admin,S,key,as,unbound,nw,test,setup,finish}=H;
const ENV='synthetic-dev',PROV='synthetic-provider',PROJ='proj-'+TAG;
const sha=s=>createHash('sha256').update(s).digest('hex');
const at=ms=>new Date(Date.now()+ms).toISOString().replace(/\.\d+Z$/,'Z');
const intent=(X,o={})=>({scope_id:X.R,intent_kind:'RULE_DEFINITION',intent_key:'ik-'+uuid().slice(0,8),target_key:'APPROVAL',version_key:'v1',target_digest:sha('d'+uuid()),expires_at:at(3_600_000),...o});
const call=(tx,who,X,q,k)=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json(q)}::jsonb,${k})`.then(one);
const open=(who,X,q=intent(X),k=key('open'),conn)=>as(who,tx=>call(tx,who,X,q,k),conn);
const usage=u=>as('evaluator',async tx=>{const t=new Date(Date.now()-1000),id=uuid(),b=Buffer.from(JSON.stringify({project:PROJ,fixture:uuid()}));
  await admin`INSERT INTO sas.resource_measurement_evidence (id,environment,provider,project_ref,content_hash,media_type,object_bytes,isolation_marker_id,recorded_at)
    VALUES (${id},${ENV},${PROV},${PROJ},${createHash('sha256').update(b).digest('hex')},'application/json',${b},NULL,now())`;
  return tx`SELECT * FROM api.evaluate_resource_budget(${S('evaluator')},${ENV},${PROV},${PROJ},${t},${tx.json([{metric_key:'storage',measurement_status:'MEASURED',unit:'bytes',
    window_start:new Date(t.getTime()-1_800_000).toISOString(),window_end:new Date(t.getTime()-500).toISOString(),evidence_ref:id,usage:String(u),quota:'100'}])},${key('eval')})`.then(r=>one(r).resource_mode);});
const HELD='55000:HELD: resource admission: OpenEvidenceIntent is MANDATORY work and the resource mode of this deployment holds it';
const WROTE='{"ops.command_receipt":1,"ops.evidence_intent":1,"ops.occurrence":1}';
const wrote=c=>JSON.stringify(Object.fromEntries(Object.entries(c).filter(([k])=>k.startsWith('ops.')).sort()));

try{
const {a:A,b:B}=await setup({a:['clerk','nob'],b:['stranger']});
await A.grant('clerk','OpenEvidenceIntent');await B.grant('stranger','OpenEvidenceIntent');

await test('EK-01',async(o,ok)=>{
  const rows=await admin`SELECT action_key,work_class,handlers,handler_migration,rationale FROM sas.action_work_class ORDER BY 1`;
  const mine=rows.filter(r=>r.action_key==='OpenEvidenceIntent');o.row=mine[0];
  ok(mine.length===1&&mine[0].work_class==='MANDATORY'&&mine[0].handlers.join()==='open_evidence_intent'&&mine[0].handler_migration==='058'&&mine[0].rationale.includes('K-177'),'the row of 058, now MANDATORY');
  o.optional=rows.filter(r=>r.work_class==='OPTIONAL').map(r=>r.action_key);ok(o.optional.length===0,'no action of the registry is OPTIONAL');
  o.guard=one(await admin`SELECT tgenabled::text e FROM pg_trigger WHERE tgrelid='sas.action_work_class'::regclass AND tgname='preserve_registry'`)?.e;ok(o.guard==='O','the guard of the registry is on');
  o.refused=[await refusal(()=>admin`UPDATE sas.action_work_class SET work_class='CONTROL' WHERE action_key='OpenEvidenceIntent'`),await refusal(()=>admin`DELETE FROM sas.action_work_class WHERE action_key='OpenEvidenceIntent'`),
    await refusal(()=>admin`TRUNCATE sas.action_work_class`)];ok(o.refused.every(x=>x.endsWith('identity is immutable')),'update, delete and truncate are refused');
});

await test('EK-02',async(o,ok)=>{
  o.nothing=one(await admin`SELECT (SELECT count(*) FROM sas.resource_project_binding)::int b,(SELECT count(*) FROM sas.resource_budget)::int r,(SELECT count(*) FROM sas.resource_mode_history)::int m`);
  ok(o.nothing.b===0&&o.nothing.r===0&&o.nothing.m===0,'nothing is measured here');
  const q=intent(A),k=key('first');const r=await nw(async()=>{const x=await open('clerk',A,q,k);o.replayed=x.replayed;return 'OK';});o.out=r.out;o.wrote=wrote(r.changed);
  ok(r.out==='OK'&&o.wrote===WROTE,'one intent with its receipt');
  const again=await nw(async()=>{o.again=(await open('clerk',A,q,k)).replayed;return 'OK';});ok(again.out==='OK'&&o.replayed===false&&o.again===true&&wrote(again.changed)==='{}','the same request again: the first answer, no second intent or receipt');
});

await test('EK-03',async(o,ok)=>{
  const no=async(n,want,f)=>{const r=await nw(f);o[n]=r.out;ok((typeof want==='string'?r.out===want:want.test(r.out))&&Object.keys(r.changed).length===0,`${n}: ${r.out}`);};
  await no('no_right',AUTH,()=>open('nob',A));
  await no('another_workspace',/^42501:/,()=>open('stranger',A));
  await no('unbound',UNBOUND,()=>unbound(tx=>call(tx,'clerk',A,intent(A),key('u'))));
  await no('unknown_kind',/^(22023|23514|55000):/,()=>open('clerk',A,intent(A,{intent_kind:'ANYTHING'})));
  await no('expired',/^(22023|23514):/,()=>open('clerk',A,intent(A,{expires_at:at(-60_000)})));
});

await test('EK-04',async(o,ok)=>{
  const mode=await H.normalMode();o.normal=mode.evaluated;ok(o.normal==='NORMAL'&&(await refusal(()=>open('clerk',A)))!==HELD,'NORMAL admits');
  const notes=[],loud=postgres({host:socketDir,user:'postgres',database,max:1,onnotice:n=>notes.push(n.severity+': '+n.message)});
  try{o.critical=await usage(95);const r=await nw(()=>open('clerk',A,intent(A),key('c'),loud).then(()=>'OK'));o.critical_out=r.out;o.warned=notes.filter(n=>n.startsWith('WARNING: resource admission: OpenEvidenceIntent')).length;
    ok(o.critical==='CRITICAL'&&r.out==='OK'&&wrote(r.changed)===WROTE&&o.warned===1,'CRITICAL admits with a warning');}finally{await loud.end();}
  o.full=await usage(100);const h=await nw(()=>open('clerk',A));o.held=h.out;ok(o.full==='UNAVAILABLE'&&h.out===HELD&&Object.keys(h.changed).length===0,'UNAVAILABLE holds it: '+h.out);
  o.no_right=await refusal(()=>open('nob',A));ok(o.no_right===AUTH,'authority is asked before the admission');
});

await test('EK-05',async(o,ok)=>{
  const q=intent(A),k=key('late');o.back=await usage(10);await open('clerk',A,q,k);ok(o.back==='NORMAL','a newer measurement opens the way again');
  o.full=await usage(100);const r=await nw(()=>open('clerk',A,q,k));o.replay=r.out;ok(o.full==='UNAVAILABLE'&&r.out===HELD&&Object.keys(r.changed).length===0,'a repeated request is held too');
});
}catch(e){H.OUT.setup={status:'FAIL',failed:[String(e?.stack??e)]};}
await finish('b04_ek_postgres');
