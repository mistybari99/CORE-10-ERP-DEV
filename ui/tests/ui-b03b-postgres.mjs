// UI slice B03-B (paper forms and capture, duplicate review, opening import status): UI-05 reads and the console route over the REAL 063
// writers. Real PostgreSQL, an ACTUAL restricted LOGIN role (member of c10_app_writer), SYNTHETIC data only. A paper form version has no
// workspace writer in B03 (PublishFormVersion HELD: FORM_PRINT_MAPPING_HELD; 063 private synthetic publisher under the live marker only), so
// the suite publishes two synthetic forms as FIXTURE setup, exactly as tests/b03-exit-postgres.mjs does; everything after that goes through
// the console route.
//   UE-01 forms and capture: a CaptureOccurrence holder reads the form list (fields, the form hash the writer checks, in force now, capture
//         possible); a member without capture or duplicate authority and a non-member are refused 42501; a form that starts later is listed
//         as not in force and not capturable; a capture commits with a receipt, the same key replays it, the capture list shows it with its
//         facts; a wrong form hash, an unknown form and a future time are refused with the rule named; a sensitive fact is held; publishing
//         a form, capture with evidence and offline replay are held before the database; nothing is written by a refusal.
//   UE-02 duplicate review: a second capture of the same identity from another origin is a CONFLICT with an OPEN case; the case is listed
//         with both origins and times; a capture-only member sees it but may not resolve it; "different events" is held before the database;
//         "same event" with a reason commits and the case shows RESOLVED with the reason; resolving it again is refused with the rule named.
//   UE-03 opening import status: any current member reads it (no batch, no crosswalk: staging is HELD); a non-member is refused; staging,
//         approval and crosswalk registration are held before the database.
// Usage: node ui/tests/ui-b03b-postgres.mjs <unix-socket-dir> <database>
import {uiHarness,uuid} from './lib-ui.mjs';
import {createWorkspaceConsoleRoute} from '../../src/workspace-console-route.ts';
import {createWorkspaceConsole} from '../../src/workspace-console-postgres.ts';

const [socketDir,database]=process.argv.slice(2);
const H=await uiHarness('ueb',['owner','clerk','staff','outsider'],{socketDir,database});
const {admin,w,census,delta,test,setup,finish,bearer,verify,key}=H;
const empty=d=>Object.keys(d).length===0;
const facts=a=>JSON.stringify(a?.map(f=>`${f.label_key}|${f.key}:${f.kind}=${f.value}`));
const onlyDecisions=d=>Object.keys(d).every(t=>t==='iam.scope_decision');
const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
const call=async(who,op,body)=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body});
const field=(k,kind,x={})=>({key:k,kind,label_key:'synthetic.form.'+k,required:false,sensitive:false,...x});
const schema=v=>({schema_version:v,fields:[field('lot','KEY',{required:true}),field('qty','DECIMAL',{required:true,precision:3,unit_key:'kg'}),
  field('note','TEXT',{sensitive:true})],print_template_version_id:uuid(),allowed_action_keys:['CaptureOccurrence'],identity_keys:['lot']});
const SCHEMA=schema('synthetic-goods-in-v1'),LATER_SCHEMA=schema('synthetic-count-sheet-v1');
const hash=async j=>(await admin`SELECT api._payload_hash(${admin.json(j)}::jsonb) h`)[0].h;
let ok=false;
try{
  const {A}=await setup({A:['owner','clerk','staff'],B:['outsider']});
  await H.normalMode();
  for(const a of ['CaptureOccurrence','ResolveDuplicate'])await A.grant('owner',a);
  await A.grant('clerk','CaptureOccurrence');
  const base={tenant_id:A.T,scope_id:A.R};
  const form=req=>admin`SELECT * FROM api._publish_synthetic_form_version(${A.T}::uuid,${admin.json(req)}::jsonb)`.then(r=>r[0]);
  const F=await form({form_id:uuid(),schema_version:SCHEMA.schema_version,field_schema:SCHEMA,scope_id:A.R,effective_from:new Date(Date.now()-1000).toISOString()});
  const LATER=await form({form_id:uuid(),schema_version:LATER_SCHEMA.schema_version,field_schema:LATER_SCHEMA,scope_id:A.R,effective_from:new Date(Date.now()+86_400_000).toISOString()});
  const FH=await hash(SCHEMA);
  const held=async(who,op,reason,o)=>{const c=await census();const r=await call(who,op,{...base,input:{},idempotency_key:key('h')});
    o[op]=r.body;return r.status===403&&r.body.code==='held'&&r.body.reason===reason&&empty(delta(c,await census()));};
  const V=(lot,qty='5')=>[{key:'lot',kind:'KEY',value:lot},{key:'qty',kind:'DECIMAL',value:qty}];
  const cap=(o={})=>({form_version_id:F.form_version_id,form_hash:FH,origin_id:'paper-'+uuid().slice(0,8),occurred_at:new Date().toISOString(),values:V('LOT-1'),...o});
  let FIRST;

  await test('UE-01',async(o,ok)=>{
    const c0=await census();
    const r=await call('owner','forms',base);
    const fr=r.body.rows?.find(x=>x.kind==='FORM'&&x.id===F.form_version_id),lr=r.body.rows?.find(x=>x.kind==='FORM'&&x.id===LATER.form_version_id);o.form=fr;o.later=lr;
    ok(r.status===200&&fr?.form_name==='synthetic-goods-in-v1'&&fr.revision===1&&typeof fr.form_key==='string'&&fr.scope_id===A.R,'the form is listed');
    ok(fr?.form_hash===FH,'with the hash the writer checks');
    ok(JSON.stringify(fr?.fields?.map(f=>`${f.key}:${f.kind}:${f.required}:${f.sensitive}`))==='["lot:KEY:true:false","qty:DECIMAL:true:false","note:TEXT:false:true"]','with its typed fields');
    ok(fr?.in_force===true&&fr.can_capture===true,'in force now, capture possible');
    ok(lr?.in_force===false&&lr.can_capture===false,'a form starting later: not in force, no capture');
    o.staff=(await call('staff','forms',base)).body;ok(o.staff?.code==='not_authorized','member without capture authority refused');
    o.outsider=(await call('outsider','forms',base)).body;ok(o.outsider?.code==='not_authorized','non-member refused');
    ok(empty(delta(c0,await census())),'reads write nothing');
    const input=cap(),k=key('cap');
    const p=await call('owner','capture_occurrence',{...base,input,idempotency_key:k});o.capture=p.body;
    ok(p.status===200&&p.body.status==='COMMITTED'&&p.body.receipt?.state==='CAPTURED'&&p.body.receipt?.dedup_case_id===null,'capture committed');
    FIRST=input.origin_id;
    const c1=await census();
    const again=await call('owner','capture_occurrence',{...base,input,idempotency_key:k});o.replay=again.body.status;
    ok(again.body.status==='REPLAYED'&&again.body.receipt?.occurrence_id===p.body.receipt?.occurrence_id,'same key replays');
    ok(onlyDecisions(delta(c1,await census())),'replay writes nothing but the decision record');
    const row=(await call('owner','forms',base)).body.rows?.find(x=>x.kind==='CAPTURE'&&x.id===p.body.receipt?.occurrence_id);o.row=row;
    ok(row?.origin_id===FIRST&&row.form_name==='synthetic-goods-in-v1'&&row.capture_state==='CAPTURED'&&row.dedup_case_id===null,'capture listed');
    ok(facts(row?.facts)==='["synthetic.form.lot|lot:KEY=LOT-1","synthetic.form.qty|qty:DECIMAL=5"]',
      'with its facts, in form order');
    const c2=await census();
    o.badHash=(await call('owner','capture_occurrence',{...base,input:cap({form_hash:'0'.repeat(64)}),idempotency_key:key('cap')})).body;
    ok(o.badHash.code==='refused_invalid'&&o.badHash.reason==='capture_form_mismatch','wrong form hash refused, rule named');
    o.unknown=(await call('owner','capture_occurrence',{...base,input:cap({form_version_id:uuid()}),idempotency_key:key('cap')})).body;
    ok(o.unknown.code==='refused_invalid'&&o.unknown.reason==='form_version_unknown','unknown form refused, rule named');
    o.future=(await call('owner','capture_occurrence',{...base,input:cap({occurred_at:new Date(Date.now()+3_600_000).toISOString()}),idempotency_key:key('cap')})).body;
    ok(o.future.code==='refused_invalid'&&o.future.reason==='occurred_at_in_future','a future time refused, rule named');
    o.notInForce=(await call('owner','capture_occurrence',{...base,input:cap({form_version_id:LATER.form_version_id}),idempotency_key:key('cap')})).body;
    ok(o.notInForce.code==='refused_invalid'&&o.notInForce.reason==='form_not_in_force','a form not yet in force refused, rule named');
    o.sensitive=(await call('owner','capture_occurrence',{...base,input:cap({values:[...V('LOT-9'),{key:'note',kind:'TEXT',value:'synthetic'}]}),idempotency_key:key('cap')})).body;
    ok(o.sensitive.code==='held'&&o.sensitive.reason==='CAPTURE_SENSITIVE_FACT_HELD','a sensitive fact is held');
    ok(onlyDecisions(delta(c2,await census())),'refusals wrote nothing');
    for(const [op,r] of [['publish_form_version','FORM_PRINT_MAPPING_HELD'],['capture_with_evidence','CAPTURE_EVIDENCE_PAIR_NOT_ADMITTED'],['offline_replay','OFFLINE_ACTIONS_OFF']])
      ok(await held('owner',op,r,o),`${op} held (${r}) before the database`);
  });

  await test('UE-02',async(o,ok)=>{
    const second=cap({origin_id:'online-'+uuid().slice(0,8),values:V('LOT-1','5.000')});
    const r=await call('clerk','capture_occurrence',{...base,input:second,idempotency_key:key('cap')});o.capture=r.body;
    ok(r.status===200&&r.body.receipt?.state==='CONFLICT'&&typeof r.body.receipt?.dedup_case_id==='string','same identity, another origin: CONFLICT with a case');
    const DC=r.body.receipt?.dedup_case_id;
    const l=await call('owner','duplicates',base);const row=l.body.rows?.find(x=>x.id===DC);o.row=row;
    ok(l.status===200&&row?.state==='OPEN'&&row.decision==='UNRESOLVED'&&row.form_name==='synthetic-goods-in-v1','the case is listed OPEN');
    ok(new Set([row?.first_origin,row?.second_origin]).size===2&&[row?.first_origin,row?.second_origin].includes(FIRST)&&[row?.first_origin,row?.second_origin].includes(second.origin_id),
      'with both origins');
    ok(!Number.isNaN(Date.parse(row?.first_at))&&!Number.isNaN(Date.parse(row?.second_at))&&row.can_resolve===true,'with both times; the holder may resolve');
    ok(facts(row?.identity)==='["synthetic.form.lot|lot:KEY=LOT-1"]','the shared identity facts');
    const cl=(await call('clerk','duplicates',base)).body.rows?.find(x=>x.id===DC);o.clerk=cl?.can_resolve;
    ok(cl?.can_resolve===false,'a capture-only member sees the case but may not resolve it');
    o.staff=(await call('staff','duplicates',base)).body;ok(o.staff?.code==='not_authorized','member without capture or duplicate authority refused');
    ok(await held('owner','resolve_duplicate_distinct','DEDUP_DECISION_NOT_PROVEN',o),'"different events" held before the database');
    const c=await census();
    o.clerkResolve=(await call('clerk','resolve_duplicate',{...base,input:{dedup_case_id:DC,decision:'SAME_OCCURRENCE',reason:'synthetic'},idempotency_key:key('rd')})).body;
    ok(o.clerkResolve.code==='not_authorized'&&empty(delta(c,await census())),'the capture-only member is refused, nothing written');
    const s=await call('owner','resolve_duplicate',{...base,input:{dedup_case_id:DC,decision:'SAME_OCCURRENCE',reason:'Synthetic: the paper and the online entry are one delivery'},idempotency_key:key('rd')});
    o.resolve=s.body;ok(s.status===200&&s.body.status==='COMMITTED'&&s.body.receipt?.state==='RESOLVED'&&s.body.receipt?.decision==='SAME_OCCURRENCE','resolved as the same event');
    const after=(await call('owner','duplicates',base)).body.rows?.find(x=>x.id===DC);o.after=after;
    ok(after?.state==='RESOLVED'&&after.decision==='SAME_OCCURRENCE'&&after.reason==='Synthetic: the paper and the online entry are one delivery'&&after.can_resolve===false,'listed RESOLVED with the reason');
    const c2=await census();
    o.again=(await call('owner','resolve_duplicate',{...base,input:{dedup_case_id:DC,decision:'SAME_OCCURRENCE',reason:'again'},idempotency_key:key('rd')})).body;
    ok(o.again.code==='refused_invalid'&&o.again.reason==='dedup_case_not_open','resolving again refused, rule named');
    ok(onlyDecisions(delta(c2,await census())),'nothing written');
  });

  await test('UE-03',async(o,ok)=>{
    const c=await census();
    const r=await call('staff','openings',base);o.read=r.body;
    ok(r.status===200&&Array.isArray(r.body.rows)&&r.body.rows.length===0,'a member reads: no batch, no crosswalk');
    o.outsider=(await call('outsider','openings',base)).body;ok(o.outsider?.code==='not_authorized','non-member refused');
    ok(empty(delta(c,await census())),'reads write nothing');
    for(const [op,r] of [['stage_opening','OPENING_EVIDENCE_PAIR_NOT_ADMITTED'],['approve_opening','OPENING_POSTING_HELD'],['register_identity_crosswalk','CROSSWALK_HELD']])
      ok(await held('owner',op,r,o),`${op} held (${r}) before the database`);
  });
  ok=true;
}catch(e){H.OUT.setup={status:'FAIL',failed:['exception: '+String(e?.stack??e)]};}
process.exitCode=(await finish('ui_b03b_postgres'))&&ok?0:1;
