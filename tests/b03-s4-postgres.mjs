// B03 pre-build slice S4 (migration 063, provisional): paper forms, capture, duplicates, offline (receipt key b03_s4_postgres).
// Real PostgreSQL, an ACTUAL restricted LOGIN role, SYNTHETIC data only, a throwaway database. Request shapes are the command design
// candidates C/81, C/83, C/84 exactly (02_COMMAND_DESIGN_CANDIDATE commands[81], [83], [84]); tables are R02 T/274, T/278, T/279, T/280.
//   O-01  tables: FORCE RLS, producer guard, no client privilege; T/280, T/279, T/278 append-only; T/274 one row per occurrence pair
//         (unique, first < second) whose only change is the OPEN -> RESOLVED transition; T/280 bound to the synthetic isolation marker
//         (D-34); T/279 device_ref -> iam.enrolled_device (F-S4-1); T/278 states and "receipt required for RESOLVED".
//   O-02  PublishFormVersion (C/84) parent 0.4: the request is validated in full, then every valid request is HELD 55000
//         FORM_PRINT_MAPPING_HELD before authority (field_schema.print_template_version_id is required and no print template registry is
//         admitted: C049 / AP07); the selected branch (selected_form_key) HELD (E-2, OD-A5 NONE); invalid shapes 23514; K-1 HELD, no K-5.
//   O-03  synthetic forms (D-34, the S3a D-28 precedent): the private api._publish_synthetic_form_version refuses in an unarmed database and is
//         not executable by the app; armed: revision 1 and 2, a not-later start 23514, an invalid request 23514; marker death hides forms.
//   O-04  CaptureOccurrence (C/81) parent 0.4: CAPTURED occurrence + CAPTURED no-effect receipt holding the facts; replay; the same origin with
//         the same facts returns the original; the same origin with other facts 23505; another origin with the same identity_keys values:
//         CONFLICT and one OPEN T/274 case (decision UNRESOLVED, version 1); another identity: no case.
//   O-05  CaptureOccurrence refused, nothing written: evidence_ids HELD (E-1) before authority; unknown form 23503; schema-version id or
//         form_hash not agreeing 23514; facts against the typed form 23514; the form not allowing CaptureOccurrence 23514; a REFERENCE value
//         HELD (no reference registry dispatch); a sensitive value HELD (no privacy / retention rule); time 23514; no grant 42501.
//   O-06  ResolveDuplicate (C/83) 0.4: UNRESOLVED 23514 (does not resolve); evidence HELD (E-1); DISTINCT_OCCURRENCE with [] HELD
//         DEDUP_DECISION_NOT_PROVEN (MC04 19:53: [] never manufactures a resolution); SAME_OCCURRENCE (proved by the typed identity facts) -> RESOLVED,
//         version 2, occurrence_ids the pair; replay; again 23514; unknown 23503; the definer cannot retarget, the owner cannot update or
//         delete.
//   O-07  ReplayEnvelope (C/82) is not routed (D-35): no api replay function (the B02 pin b03_replay_envelope = 0 holds), no K-1 / K-5 row;
//         T/279 / T/278: no definer insert privilege, the owner refused 55000 OFFLINE_ACTIONS_OFF (OD-A6 OFF, AP02).
//   O-08  registry K-1 / K-5; every receipt of this run uncommitted (RECORDED / CAPTURED, effect_refs [], committed_at NULL).
// Usage: node tests/b03-s4-postgres.mjs local <unix-socket-dir> <database>
import {isDeepStrictEqual} from 'node:util';
import {harness,uuid,one,refusal,AUTH} from './lib-b03.mjs';

const H=await harness('s4',['adm','adm2','nob']);
const {admin,S,key,as,nw,test,setup,finish}=H;
const empty=c=>Object.keys(c).length===0;
const onlyDecisions=c=>Object.keys(c).every(k=>k==='iam.scope_decision');
const HELD_KEY=(m,k)=>m.startsWith('55000:HELD: '+k+':');
const call=fn=>(who,X,req,ik)=>as(who,tx=>tx.unsafe(`SELECT * FROM api.${fn}($1,$2::uuid,$3::jsonb,$4)`,[S(who),X.T,req,ik]).then(one));
const pubForm=call('publish_form_version'),capture=call('capture_occurrence'),resolve=call('resolve_duplicate');
const synth=(T,req)=>admin`SELECT * FROM api._publish_synthetic_form_version(${T}::uuid,${admin.json(req)}::jsonb)`.then(one);
const asDefiner=(T,f)=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${T},true)`;return f(tx);});
const hash=async j=>one(await admin`SELECT api._payload_hash(${admin.json(j)}::jsonb) h`).h;
const TABLES=['ops.paper_form_version','ops.offline_envelope','ops.offline_dependency','ops.dedup_case'];
const field=(k,kind,x={})=>({key:k,kind,label_key:'b03.form.'+k,required:false,sensitive:false,...x});
const SCHEMA=(x={})=>({schema_version:'synthetic-form-v1',fields:[field('qty','DECIMAL',{required:true,precision:3}),field('lot','KEY',{required:true}),
  field('note','TEXT'),field('grade','ENUM',{allowed_values:['A','B']}),field('ref','REFERENCE',{reference_kind:'mdm.item'}),field('secret','TEXT',{sensitive:true})],
  print_template_version_id:uuid(),allowed_action_keys:['CaptureOccurrence'],identity_keys:['lot'],...x});

let A,F1,F1S,FX,FXS;
try{
({A}=await setup({A:['adm','adm2','nob']}));
for(const k of ['adm','adm2'])for(const a of ['PublishFormVersion','CaptureOccurrence','ResolveDuplicate'])await A.grant(k,a);
const formReq=(x={})=>({form_id:uuid(),schema_version:'synthetic-form-v1',field_schema:SCHEMA(),scope_id:A.R,effective_from:new Date(Date.now()-1000).toISOString(),...x});

await test('O-01',async(o,ok)=>{
  for(const t of TABLES){
    const [x]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity AS rls,
      EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND NOT g.tgisinternal AND (g.tgtype&1)=0 AND (g.tgtype&56)=56) AS append_only,
      EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND NOT g.tgisinternal AND (g.tgtype&1)=0 AND (g.tgtype&40)=40) AS no_delete,
      EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND g.tgname LIKE 'guard_b03_%') AS guard,
      EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND g.tgname='guard_b03_dedup_transition') AS transition,
      has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS client
      FROM pg_class c WHERE c.oid=to_regclass(${t})`;
    o[t]=x;ok(x&&x.rls&&x.guard&&!x.client,`${t}: RLS, guard, no client privilege`);
    ok(x&&(t==='ops.dedup_case'?(x.no_delete&&!x.append_only&&x.transition):(x.append_only&&!x.transition)),`${t}: history rule`);
  }
  const cons=t=>admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid=to_regclass(${t})`.then(r=>r.map(x=>x.d));
  const env=await cons('ops.offline_envelope'),dc=await cons('ops.dedup_case'),dep=await cons('ops.offline_dependency'),pf=await cons('ops.paper_form_version');
  o.dedup_constraints=dc;
  ok(env.includes('FOREIGN KEY (tenant_id, device_ref) REFERENCES iam.enrolled_device(tenant_id, id) ON DELETE RESTRICT'),'envelope device FK');
  ok(dc.includes('CHECK ((first_occurrence_id < second_occurrence_id))')&&dc.includes('UNIQUE (tenant_id, first_occurrence_id, second_occurrence_id)'),'one row per ordered pair');
  ok(dep.some(d=>d.includes("'WAITING'")&&d.includes("'RESOLVED'")&&d.includes("'REJECTED'"))&&dep.includes("CHECK (((dependency_state = 'RESOLVED'::text) = (predecessor_receipt_id IS NOT NULL)))"),'dependency states');
  ok(pf.includes('FOREIGN KEY (synthetic_marker_id) REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT')&&pf.includes('UNIQUE (tenant_id, scope_id, form_key, revision)'),'form marker FK, revision key');
});

await test('O-02',async(o,ok)=>{
  const v=await nw(()=>pubForm('adm',A,formReq(),key('pf')));const n=await refusal(()=>pubForm('nob',A,formReq(),key('pfn')));
  o.valid=v.out;o.ungranted=n;
  ok(HELD_KEY(v.out,'FORM_PRINT_MAPPING_HELD')&&v.out.includes('C049')&&HELD_KEY(n,'FORM_PRINT_MAPPING_HELD')&&empty(v.changed),'valid request HELD before authority, nothing written');
  const sel=await nw(()=>pubForm('nob',A,formReq({selected_form_key:'synthetic-scan'}),key('pfs')));o.selected=sel.out;
  ok(HELD_KEY(sel.out,'FORM_SELECTED_BRANCH_HELD')&&sel.out.includes('OD-A5')&&empty(sel.changed),'selected branch HELD');
  const f0=SCHEMA().fields;
  const bad={no_print:formReq({field_schema:(({print_template_version_id,...r})=>r)(SCHEMA())}),bad_kind:formReq({field_schema:SCHEMA({fields:[{...f0[0],kind:'BLOB'}]})}),
    dup_key:formReq({field_schema:SCHEMA({fields:[f0[0],f0[0]]})}),identity_undeclared:formReq({field_schema:SCHEMA({identity_keys:['colour']})}),
    no_fields:formReq({field_schema:SCHEMA({fields:[]})}),extra:formReq({extra:1}),no_actions:formReq({field_schema:SCHEMA({allowed_action_keys:[]})}),
    field_extra:formReq({field_schema:SCHEMA({fields:[{...f0[0],colour:'x'}]})}),no_sensitive:formReq({field_schema:SCHEMA({fields:[(({sensitive,...r})=>r)(f0[0])]})})};
  for(const [k,q] of Object.entries(bad)){const x=await nw(()=>pubForm('adm',A,q,key('pfb')));o[k]=x.out;ok(x.out==='23514:form_request_invalid'&&empty(x.changed),`${k}: 23514`);}
  const [r]=await admin`SELECT state,handler_migration m,(SELECT count(*)::int FROM sas.action_work_class w WHERE w.action_key=g.action_key) k5 FROM iam.grantable_action g WHERE action_key='PublishFormVersion'`;
  o.registry=r;ok(r?.state==='HELD'&&r.m==='063'&&r.k5===0,'K-1 HELD, no K-5');
});

await test('O-03',async(o,ok)=>{
  o.unarmed=await refusal(()=>synth(A.T,formReq()));ok(HELD_KEY(o.unarmed,'FORM_PRINT_MAPPING_HELD'),'unarmed: refused');
  o.app_execute=one(await admin`SELECT has_function_privilege('c10_app_writer','api._publish_synthetic_form_version(uuid,jsonb)','EXECUTE') e`).e;
  o.public_execute=one(await admin`SELECT has_function_privilege('public','api._publish_synthetic_form_version(uuid,jsonb)','EXECUTE') e`).e;
  ok(o.app_execute===false&&o.public_execute===false,'private publisher');
  const m=await H.normalMode();o.optional=m.optional;
  const fid=uuid();F1S=SCHEMA();
  const r=await nw(async()=>{F1=await synth(A.T,formReq({form_id:fid,field_schema:F1S}));return 'OK';});o.out=r.out;o.changed=r.changed;
  ok(r.out==='OK'&&Number(F1.revision)===1&&r.changed['ops.paper_form_version']===1&&Object.keys(r.changed).length===1,'revision 1, one row');
  const r2=await synth(A.T,formReq({form_id:fid,effective_from:new Date(Date.now()+60_000).toISOString()}));o.revision2=Number(r2.revision);ok(o.revision2===2,'revision 2');
  o.not_later=await refusal(()=>synth(A.T,formReq({form_id:fid,effective_from:new Date(Date.now()+30_000).toISOString()})));ok(o.not_later==='23514:form_effective_from_not_later','not later 23514');
  o.invalid=await refusal(()=>synth(A.T,formReq({extra:1})));ok(o.invalid==='23514:form_request_invalid','invalid 23514');
  o.selected=await refusal(()=>synth(A.T,formReq({selected_form_key:'x'})));ok(o.selected==='23514:form_request_invalid','no selected branch in the private publisher');
  o.past=await refusal(()=>synth(A.T,formReq({effective_from:'2020-01-01T00:00:00Z'})));ok(o.past==='23514:effective_time_not_live','past start 23514');
  FXS=SCHEMA({allowed_action_keys:['ReplayEnvelope']});FX=await synth(A.T,formReq({field_schema:FXS}));
  const seen=()=>asDefiner(A.T,async tx=>one(await tx`SELECT count(*)::int n FROM ops.paper_form_version`).n);
  o.live_seen=await seen();
  await admin.unsafe('ALTER ROLE c10_synthetic_provisioner LOGIN');
  try{o.dead_seen=await seen();}finally{await admin.unsafe('ALTER ROLE c10_synthetic_provisioner NOLOGIN');}
  ok(o.live_seen===3&&o.dead_seen===0,'forms hidden under a dead marker');
});

const facts=async(schema,form,values,x={})=>({form_schema_version_id:form.form_version_id,values,form_hash:await hash(schema),...x});
const V=(o={})=>Object.entries({qty:['DECIMAL','12.5'],lot:['KEY','LOT-1'],...o}).map(([k,[kind,value]])=>({key:k,kind,value}));
let O1,DC;
await test('O-04',async(o,ok)=>{
  const at=new Date().toISOString(),af=await facts(F1S,F1,V({note:['TEXT','synthetic']}));
  const c=(x={})=>({form_version_id:F1.form_version_id,origin_id:'paper-'+uuid().slice(0,8),occurred_at:at,actual_facts:af,evidence_ids:[],...x});
  const req=c(),ik=key('cap');
  const r=await nw(async()=>{O1=await capture('adm',A,req,ik);return 'OK';});o.out=r.out;o.changed=r.changed;o.result=O1;
  ok(r.out==='OK'&&O1.state==='CAPTURED'&&O1.dedup_case_id===null&&r.changed['ops.occurrence']===1&&r.changed['ops.command_receipt']===1&&!r.changed['ops.dedup_case'],'CAPTURED');
  const [rc]=await admin`SELECT state,effect_refs,committed_at,result_projection p FROM ops.command_receipt WHERE id=${O1.receipt_id}`;
  o.receipt={state:rc.state,values:rc.p.actual_facts?.values};
  ok(rc.state==='CAPTURED'&&JSON.stringify(rc.effect_refs)==='[]'&&rc.committed_at===null&&isDeepStrictEqual(rc.p.actual_facts,af),'no-effect receipt holds the facts');
  const rp=await nw(async()=>{const x=await capture('adm',A,req,ik);o.replayed=x.replayed&&x.occurrence_id===O1.occurrence_id;return 'OK';});ok(o.replayed&&onlyDecisions(rp.changed),'replay');
  const same=await nw(async()=>{const x=await capture('adm',A,req,key('cap-same'));o.same_origin=x.replayed&&x.occurrence_id===O1.occurrence_id;return 'OK';});
  ok(o.same_origin&&onlyDecisions(same.changed),'same origin, same facts: the original');
  o.origin_conflict=await refusal(async()=>capture('adm',A,{...req,actual_facts:await facts(F1S,F1,V({qty:['DECIMAL','13']}))},key('cap-oc')));
  ok(o.origin_conflict==='23505:occurrence_origin_conflict','same origin, other facts 23505');
  const dupReq=c({actual_facts:await facts(F1S,F1,V({note:['TEXT','typed again']}))});
  const dup=await nw(async()=>{o.dup=await capture('adm2',A,dupReq,key('cap-dup'));return 'OK';});o.dup_changed=dup.changed;
  ok(dup.out==='OK'&&o.dup.state==='CONFLICT'&&o.dup.dedup_case_id&&dup.changed['ops.dedup_case']===1&&dup.changed['ops.occurrence']===1,'same identity: CONFLICT and an OPEN case');
  DC=o.dup.dedup_case_id;const [dc]=await admin`SELECT state,decision,version,first_occurrence_id f,second_occurrence_id s FROM ops.dedup_case WHERE id=${DC}`;
  o.case={state:dc.state,decision:dc.decision,version:Number(dc.version)};
  ok(dc.state==='OPEN'&&dc.decision==='UNRESOLVED'&&Number(dc.version)===1&&[dc.f,dc.s].sort().join()===[O1.occurrence_id,o.dup.occurrence_id].sort().join(),'case OPEN on the pair');
  const other=await nw(async()=>{o.other=await capture('adm',A,c({actual_facts:await facts(F1S,F1,V({lot:['KEY','LOT-2']}))}),key('cap-other'));return 'OK';});
  ok(other.out==='OK'&&o.other.state==='CAPTURED'&&!other.changed['ops.dedup_case'],'another identity: no case');
});

await test('O-05',async(o,ok)=>{
  const c=async(x={},v=V())=>({form_version_id:F1.form_version_id,origin_id:'paper-'+uuid().slice(0,8),occurred_at:new Date().toISOString(),actual_facts:await facts(F1S,F1,v),evidence_ids:[],...x});
  const ev=await nw(async()=>capture('adm',A,await c({evidence_ids:[uuid()]}),key('ce')));const evn=await refusal(async()=>capture('nob',A,await c({evidence_ids:[uuid()]}),key('cen')));
  o.evidence=ev.out;ok(HELD_KEY(ev.out,'CAPTURE_EVIDENCE_PAIR_NOT_ADMITTED')&&ev.out.includes('Q-1')&&HELD_KEY(evn,'CAPTURE_EVIDENCE_PAIR_NOT_ADMITTED')&&empty(ev.changed),'evidence HELD before authority');
  const base=await c();
  const cases={
    unknown_form:[{...base,form_version_id:uuid()},'23503:form_version_unknown'],
    schema_id:[{...base,actual_facts:{...base.actual_facts,form_schema_version_id:uuid()}},'23514:capture_form_mismatch'],
    form_hash:[{...base,actual_facts:{...base.actual_facts,form_hash:'0'.repeat(64)}},'23514:capture_form_mismatch'],
    undeclared:[await c({},V({colour:['TEXT','red']})),'23514:capture_facts_invalid'],
    missing:[await c({},V().filter(x=>x.key!=='lot')),'23514:capture_facts_invalid'],
    wrong_kind:[await c({},V({qty:['TEXT','12']})),'23514:capture_facts_invalid'],
    precision:[await c({},V({qty:['DECIMAL','1.2345']})),'23514:capture_facts_invalid'],
    enum:[await c({},V({grade:['ENUM','C']})),'23514:capture_facts_invalid'],
    dup_key:[await c({},[...V(),{key:'lot',kind:'KEY',value:'LOT-9'}]),'23514:capture_facts_invalid'],
    reference:[await c({},V({ref:['REFERENCE',uuid()]})),'55000:HELD: CAPTURE_REFERENCE_NOT_ADMITTED:'],
    sensitive:[await c({},V({secret:['TEXT','synthetic secret']})),'55000:HELD: CAPTURE_SENSITIVE_FACT_HELD:'],
    not_allowed:[{...base,form_version_id:FX.form_version_id,actual_facts:await facts(FXS,FX,V())},'23514:form_action_not_allowed'],
    future:[await c({occurred_at:new Date(Date.now()+3_600_000).toISOString()}),'23514:occurred_at_in_future'],
    before_form:[await c({occurred_at:'2020-01-01T00:00:00Z'}),'23514:form_not_in_force'],
    shape:[{...base,evidence_ids:'x'},'23514:capture_request_invalid'],
    values_empty:[{...base,actual_facts:{...base.actual_facts,values:[]}},'23514:capture_request_invalid']};
  for(const [n,[q,e]] of Object.entries(cases)){const x=await nw(()=>capture('adm',A,q,key('cx')));o[n]=x.out;ok(x.out.startsWith(e),`${n}: ${e}`);ok(onlyDecisions(x.changed),`${n}: nothing written`);}
  const n=await nw(()=>capture('nob',A,base,key('cn')));o.no_grant=n.out;ok(n.out===AUTH&&empty(n.changed),'no grant');
});

await test('O-06',async(o,ok)=>{
  const req={dedup_case_id:DC,decision:'SAME_OCCURRENCE',reason:'synthetic double entry',evidence_ids:[]},ik=key('rd');
  const un=await nw(()=>resolve('nob',A,{...req,decision:'UNRESOLVED'},key('rdu0')));o.unresolved=un.out;ok(un.out==='23514:dedup_decision_not_resolving'&&empty(un.changed),'UNRESOLVED 23514');
  const ev=await nw(()=>resolve('nob',A,{...req,evidence_ids:[uuid()]},key('rde')));o.evidence=ev.out;ok(HELD_KEY(ev.out,'DEDUP_EVIDENCE_PAIR_NOT_ADMITTED')&&empty(ev.changed),'evidence HELD before authority');
  const dis=await nw(()=>resolve('adm',A,{...req,decision:'DISTINCT_OCCURRENCE'},key('rdd')));o.distinct=dis.out;
  ok(HELD_KEY(dis.out,'DEDUP_DECISION_NOT_PROVEN')&&dis.out.includes('Q-1 S4')&&onlyDecisions(dis.changed),'DISTINCT_OCCURRENCE with [] HELD (C/83: [] proves nothing distinct)');
  const r=await nw(async()=>{o.result=await resolve('adm',A,req,ik);return 'OK';});o.out=r.out;o.changed=r.changed;
  ok(r.out==='OK'&&o.result.dedup_case_id===DC&&o.result.state==='RESOLVED'&&Number(o.result.version)===2&&o.result.occurrence_ids?.length===2,'RESOLVED in place, version 2');
  ok(!r.changed['ops.dedup_case']&&r.changed['ops.command_receipt']===1,'no new case row');
  const [row]=await admin`SELECT state,decision,version,resolution_receipt_id r FROM ops.dedup_case WHERE id=${DC}`;o.row={state:row.state,decision:row.decision,version:Number(row.version)};
  ok(row.state==='RESOLVED'&&row.decision==='SAME_OCCURRENCE'&&row.r===o.result.receipt_id,'row resolved, linked receipt');
  const rp=await nw(async()=>{const x=await resolve('adm',A,req,ik);o.replayed=x.replayed&&x.dedup_case_id===DC;return 'OK';});ok(o.replayed&&onlyDecisions(rp.changed),'replay');
  o.again=await refusal(()=>resolve('adm',A,{...req,decision:'DISTINCT_OCCURRENCE'},key('rd2')));ok(o.again==='23514:dedup_case_not_open','resolving again 23514');
  o.unknown=await refusal(()=>resolve('adm',A,{...req,dedup_case_id:uuid()},key('rdx')));ok(o.unknown==='23503:dedup_case_unknown','unknown 23503');
  o.bad=await refusal(()=>resolve('adm',A,{...req,decision:'MERGE'},key('rdb')));ok(o.bad==='23514:dedup_request_invalid','bad decision 23514');
  o.retarget=await refusal(()=>asDefiner(A.T,tx=>tx`UPDATE ops.dedup_case SET first_occurrence_id=second_occurrence_id WHERE id=${DC}`));
  o.reopen=await refusal(()=>asDefiner(A.T,tx=>tx`UPDATE ops.dedup_case SET state='OPEN',decision='UNRESOLVED',version=1,resolution_receipt_id=NULL WHERE id=${DC}`));
  o.owner_update=await refusal(()=>admin`UPDATE ops.dedup_case SET decision='DISTINCT_OCCURRENCE' WHERE id=${DC}`);
  o.owner_delete=await refusal(()=>admin`DELETE FROM ops.dedup_case WHERE id=${DC}`);
  ok(o.retarget.startsWith('42501:'),'definer cannot retarget (no column privilege)');
  ok(o.reopen==='23514:dedup_case transition refused','definer cannot reopen');
  ok(o.owner_update==='23514:dedup_case transition refused'&&o.owner_delete==='23514:dedup_case identity is immutable','owner cannot change or delete');
});

await test('O-07',async(o,ok)=>{
  o.api_replay=one(await admin`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api' AND p.proname ILIKE '%replay%'`).n;
  ok(o.api_replay===0,'no api replay function (B02 pin b03_replay_envelope = 0 holds)');
  o.registry=one(await admin`SELECT (SELECT count(*) FROM iam.grantable_action WHERE action_key='ReplayEnvelope')::int k1,(SELECT count(*) FROM sas.action_work_class WHERE action_key='ReplayEnvelope')::int k5`);
  ok(o.registry.k1===0&&o.registry.k5===0,'no K-1 / K-5 row');
  const at=new Date();
  o.definer=await refusal(()=>asDefiner(A.T,tx=>tx`INSERT INTO ops.offline_envelope (id,tenant_id,version,created_at,updated_at,device_ref,origin_id,actor_id,payload_hash,payload,occurred_at,state)
      VALUES (${uuid()},${A.T},1,${at},${at},${uuid()},'x',${H.P.adm},${'a'.repeat(64)},'{}'::jsonb,${at},'HELD')`));
  ok(o.definer.startsWith('42501:permission denied'),'the definer has no insert privilege');
  const ins={envelope:tx=>tx`INSERT INTO ops.offline_envelope (id,tenant_id,version,created_at,updated_at,device_ref,origin_id,actor_id,payload_hash,payload,occurred_at,state)
      VALUES (${uuid()},${A.T},1,${at},${at},${uuid()},'x',${H.P.adm},${'a'.repeat(64)},'{}'::jsonb,${at},'HELD')`,
    dependency:tx=>tx`INSERT INTO ops.offline_dependency (id,tenant_id,envelope_id,predecessor_receipt_id,predecessor_origin_key,dependency_namespace,dependency_state)
      VALUES (${uuid()},${A.T},${uuid()},NULL,'x','y','WAITING')`,
    form:tx=>tx`INSERT INTO ops.paper_form_version (id,tenant_id,version,created_at,updated_at,scope_id,form_key,revision,field_schema,effective_from,state,synthetic_marker_id)
      VALUES (${uuid()},${A.T},1,${at},${at},${A.R},'x',9,'{}'::jsonb,${at},'PUBLISHED',${uuid()})`,
    dedup:tx=>tx`INSERT INTO ops.dedup_case (id,tenant_id,version,created_at,updated_at,first_occurrence_id,second_occurrence_id,decision,evidence_ref,state,opened_receipt_id)
      VALUES (${uuid()},${A.T},1,${at},${at},${uuid()},${uuid()},'UNRESOLVED',NULL,'OPEN',${uuid()})`};
  for(const [n,f] of Object.entries(ins)){const r=await nw(()=>admin.begin(f));o[n]=r.out;ok(r.out.startsWith('55000:HELD: '),`${n}: direct insert refused`);ok(empty(r.changed),'nothing written');}
  ok(HELD_KEY(o.envelope,'OFFLINE_ACTIONS_OFF')&&HELD_KEY(o.dependency,'OFFLINE_ACTIONS_OFF')&&o.envelope.includes('OD-A6')&&o.envelope.includes('AP02'),'offline tables have no producer');
  o.app=await refusal(()=>as('adm',tx=>tx`SELECT count(*) FROM ops.offline_envelope`));ok(o.app.startsWith('42501:'),'no client read');
});

await test('O-08',async(o,ok)=>{
  o.k1=(await admin`SELECT action_key||':'||state||':'||handler_migration AS r FROM iam.grantable_action WHERE handler_migration='063' ORDER BY action_key COLLATE "C"`).map(r=>r.r);
  o.k5=(await admin`SELECT action_key||':'||work_class AS r FROM sas.action_work_class WHERE handler_migration='063' ORDER BY action_key COLLATE "C"`).map(r=>r.r);
  ok(JSON.stringify(o.k1)===JSON.stringify(['CaptureOccurrence:SUPPORTED:063','PublishFormVersion:HELD:063','ResolveDuplicate:SUPPORTED:063']),'K-1');
  ok(JSON.stringify(o.k5)===JSON.stringify(['CaptureOccurrence:MANDATORY','ResolveDuplicate:MANDATORY']),'K-5');
  const [r]=await admin`SELECT count(*)::int n,count(*) FILTER (WHERE state NOT IN ('RECORDED','CAPTURED') OR effect_refs<>'[]'::jsonb OR committed_at IS NOT NULL)::int bad
    FROM ops.command_receipt WHERE action_key IN ('CaptureOccurrence','PublishFormVersion','ResolveDuplicate')`;
  o.receipts=r;ok(r.n>=4&&r.bad===0,'no false committed receipt');
});
}catch(e){H.OUT.setup={status:'FAIL',failed:['exception: '+(e?.message??e)]};}
await finish('b03_s4_postgres');
