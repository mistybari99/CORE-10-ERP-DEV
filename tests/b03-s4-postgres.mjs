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
//         HELD (no reference registry dispatch); a sensitive value HELD (no privacy / retention rule; after authority since 111, D37);
//         time 23514; no grant 42501.
//   O-06  ResolveDuplicate (C/83) 0.4: UNRESOLVED 23514 (does not resolve); evidence HELD (E-1); DISTINCT_OCCURRENCE with [] HELD
//         DEDUP_DECISION_NOT_PROVEN (MC04 19:53: [] never manufactures a resolution); SAME_OCCURRENCE (proved by the typed identity facts) -> RESOLVED,
//         version 2, occurrence_ids the pair; replay; again 23514; unknown 23503; the definer cannot retarget, the owner cannot update or
//         delete.
//   O-07  ReplayEnvelope (C/82) is not routed (D-35): no api replay function (the B02 pin b03_replay_envelope = 0 holds), no K-1 / K-5 row;
//         T/279 / T/278: no definer insert privilege, the owner refused 55000 OFFLINE_ACTIONS_OFF (OD-A6 OFF, AP02).
//   O-08  registry K-1 / K-5; every receipt of this run uncommitted (RECORDED / CAPTURED, effect_refs [], committed_at NULL).
//   O-09  (lessons 058-062) exact catalog: the constraint set of each table (both sides in code-unit order), CHECK (false)
//         offline_envelope_unadmitted and offline_dependency_unadmitted (no producer: refused also with triggers bypassed), exact
//         triggers and policies, every foreign key led by an index; the trigger functions have no EXECUTE grant; the invoker
//         validators only for the definer; no reader or PUBLIC privilege.
//   O-10  writer census over every schema (source text incl. quoted names and MERGE, or a SQL-body dependency): each table has exactly its
//         S4 writers (offline none); writers definer-owned with a pinned search_path, executable by the app role only; the private
//         publisher by no one but its owner; no new SECURITY DEFINER outside api; the key, form, case and form-revision advisory locks.
//   O-11  exact refusal texts with KEY and re-entry: per-table producer guards, the offline tables with triggers bypassed, every hold.
//   O-12  read committed (C1E03 first) for the writers and the publisher; strict ISO-8601 effective_from and occurred_at with an explicit
//         offset; caller context restored after a capture and after a refused replay; tenant isolation (B cannot capture on A's form or
//         resolve A's case); a tenant that is not ACTIVE refused 55000 HELD: tenant not ACTIVE before authority (and by the publisher).
//   O-13  (review 063 round 1) identity_keys must name required fields (M1); REFERENCE values and DISTINCT_OCCURRENCE HELD before
//         authority (M2, S1); a sensitive value of a member without the grant 42501 like an outsider's (111, MC04 final 3 Q-D D37); identity and origin facts normalised (DECIMAL scale, DATETIME offset; S2); a capture on a
//         superseded revision refused (S3); a key answered by the origin path is not bound (disclosed, pinned; S4); another actor's origin
//         refused (N5); DATETIME at most 6 fractional digits (N4); the validators that cast are STABLE (N2).
//         (round 2) a non-member of the tenant gets 42501 for a known and an unknown form alike (no cross-tenant oracle).
// Usage: node tests/b03-s4-postgres.mjs local <unix-socket-dir> <database>
import {isDeepStrictEqual} from 'node:util';
import {harness,uuid,one,refusal,AUTH} from './lib-b03.mjs';

const H=await harness('s4',['adm','adm2','nob','bown','cown']);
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

let A,B,C,F1,F1S,FX,FXS;
try{
({A,B,C}=await setup({A:['adm','adm2','nob'],B:['bown'],C:['cown']}));
for(const k of ['adm','adm2'])for(const a of ['PublishFormVersion','CaptureOccurrence','ResolveDuplicate'])await A.grant(k,a);
for(const a of ['CaptureOccurrence','ResolveDuplicate']){await B.grant('bown',a);await C.grant('cown',a);}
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
  const r2=await synth(A.T,formReq({form_id:fid,effective_from:new Date(Date.now()+86_400_000).toISOString()}));o.revision2=Number(r2.revision);ok(o.revision2===2,'revision 2');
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
  o.again=await refusal(()=>resolve('adm',A,req,key('rd2')));ok(o.again==='23514:dedup_case_not_open','resolving again 23514');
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
const TX={"FORM_GUARD": "HELD: FORM_PRODUCER_ONLY: ops.paper_form_version is produced only by the private synthetic form publisher api._publish_synthetic_form_version (PublishFormVersion K-1 HELD, C049); re-entry C049 closed: a CP0023 form-contract reuse proof or a narrow AP07 delta", "DEDUP_GUARD": "HELD: DEDUP_PRODUCER_ONLY: ops.dedup_case is opened only by api.capture_occurrence (C/81) and resolved only by api.resolve_duplicate (C/83); re-entry another producer only with its own K-1 row, K-3 owner and independent review", "OFFLINE_ENVELOPE": "HELD: OFFLINE_ACTIONS_OFF: ops.offline_envelope has no producer in B03 (setting OD-A6 b03.offline.actions_and_paper_books safe default OFF; the AP02 / C033 live-scope and stale-replay proof is HELD); re-entry: OD-A6 set to ENABLED_PER_DEVICE_ROLE_ACTION, the AP02 proof closed, an admitted target owner and the B02 replay pin handover", "OFFLINE_DEPENDENCY": "HELD: OFFLINE_ACTIONS_OFF: ops.offline_dependency has no producer in B03 (setting OD-A6 b03.offline.actions_and_paper_books safe default OFF; the AP02 / C033 live-scope and stale-replay proof is HELD); re-entry: OD-A6 set to ENABLED_PER_DEVICE_ROLE_ACTION, the AP02 proof closed, an admitted target owner and the B02 replay pin handover", "FORM_SELECTED": "HELD: FORM_SELECTED_BRANCH_HELD: PublishFormVersion selected_form_key (selected 0.1-cp0024-r2 scan / measurement form, DENY_NO_BUILD; setting OD-A5 b03.weighed_goods.scheme safe default NONE); re-entry MC04 19:53 Q-2 (TRADE families only after admission; E-2 does not open S4 print mapping) and OD-A5 set to QUALIFIED_SCHEME", "FORM_PRINT_WRITER": "HELD: FORM_PRINT_MAPPING_HELD: PublishFormVersion requires field_schema.print_template_version_id and no print template registry is admitted (C049 AWAIT_DECISION, AP07 form / print reuse); re-entry C049 closed: a CP0023 form-contract reuse proof or a narrow AP07 delta", "CAPTURE_EVIDENCE": "HELD: CAPTURE_EVIDENCE_PAIR_NOT_ADMITTED: CaptureOccurrence evidence_ids (no admitted capture evidence pair; physical evidence stays with the client); re-entry MC04 19:53 Q-1 S4 (HELD): the OPS owner proves an existing sealed capture or a reviewed inert typed capture intent, then the exact pair and native writer; a non-empty array is refused, never discarded", "CAPTURE_REFERENCE": "HELD: CAPTURE_REFERENCE_NOT_ADMITTED: CaptureOccurrence REFERENCE value (no reference-kind registry dispatch admitted in B03); re-entry: a reviewed reference-kind resolution per reference_kind", "CAPTURE_SENSITIVE": "HELD: CAPTURE_SENSITIVE_FACT_HELD: CaptureOccurrence value of a sensitive field (no reviewed privacy / retention rule for captured facts); re-entry: an Owner-approved privacy and retention rule (OD-A8 candidate)", "DEDUP_EVIDENCE": "HELD: DEDUP_EVIDENCE_PAIR_NOT_ADMITTED: ResolveDuplicate evidence_ids (evidence-backed decision; no admitted evidence pair); re-entry MC04 19:53 Q-1 S4 (HELD): the OPS owner proves an existing sealed capture or a reviewed inert typed capture intent, then the exact pair and native writer; a non-empty array is refused, never discarded", "DEDUP_NOT_PROVEN": "HELD: DEDUP_DECISION_NOT_PROVEN: ResolveDuplicate DISTINCT_OCCURRENCE with no evidence (the typed identity facts prove only SAME_OCCURRENCE); re-entry MC04 19:53 Q-1 S4 (HELD): the OPS owner proves an existing sealed capture or a reviewed inert typed capture intent, then the exact pair and native writer"};
const ISO_NO_OFFSET=()=>new Date(Date.now()-1000).toISOString().slice(0,19);
await test('O-09',async(o,ok)=>{
  const CONS={"ops.dedup_case": ["CHECK ((decision = ANY (ARRAY['UNRESOLVED'::text, 'SAME_OCCURRENCE'::text, 'DISTINCT_OCCURRENCE'::text])))", "CHECK ((first_occurrence_id < second_occurrence_id))", "CHECK (isfinite(created_at))", "CHECK ((isfinite(updated_at) AND (updated_at >= created_at)))", "CHECK (((reason IS NULL) OR ((char_length(reason) >= 1) AND (char_length(reason) <= 4000))))", "CHECK ((state = ANY (ARRAY['OPEN'::text, 'RESOLVED'::text])))", "CHECK (((state = 'OPEN'::text) = (decision = 'UNRESOLVED'::text)))", "CHECK (((state = 'OPEN'::text) = (reason IS NULL)))", "CHECK (((state = 'OPEN'::text) = (resolution_receipt_id IS NULL)))", "CHECK (((state = 'OPEN'::text) = (version = 1)))", "CHECK ((version = ANY (ARRAY[(1)::bigint, (2)::bigint])))", "FOREIGN KEY (tenant_id, evidence_ref) REFERENCES ops.evidence_artifact(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, first_occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, opened_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id) REFERENCES sas.tenant(id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, resolution_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, second_occurrence_id) REFERENCES ops.occurrence(tenant_id, id) ON DELETE RESTRICT", "PRIMARY KEY (id)", "UNIQUE (tenant_id, first_occurrence_id, second_occurrence_id)", "UNIQUE (tenant_id, id)"], "ops.offline_dependency": ["CHECK (((dependency_namespace COLLATE \"C\") ~ '^[A-Za-z0-9_.:/-]{1,160}$'::text))", "CHECK ((dependency_state = ANY (ARRAY['WAITING'::text, 'RESOLVED'::text, 'REJECTED'::text])))", "CHECK (((dependency_state = 'RESOLVED'::text) = (predecessor_receipt_id IS NOT NULL)))", "CHECK (false)", "CHECK (((predecessor_origin_key COLLATE \"C\") ~ '^[A-Za-z0-9_.:/-]{1,160}$'::text))", "FOREIGN KEY (tenant_id, envelope_id) REFERENCES ops.offline_envelope(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, predecessor_receipt_id) REFERENCES ops.command_receipt(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id) REFERENCES sas.tenant(id) ON DELETE RESTRICT", "PRIMARY KEY (id)", "UNIQUE (tenant_id, envelope_id, dependency_namespace, predecessor_origin_key)", "UNIQUE (tenant_id, id)"], "ops.offline_envelope": ["CHECK (false)", "CHECK (isfinite(created_at))", "CHECK (isfinite(occurred_at))", "CHECK ((isfinite(updated_at) AND (updated_at >= created_at)))", "CHECK ((jsonb_typeof(payload) = 'object'::text))", "CHECK (((origin_id COLLATE \"C\") ~ '^[A-Za-z0-9_.:/-]{1,160}$'::text))", "CHECK (((payload_hash COLLATE \"C\") ~ '^[0-9a-f]{64}$'::text))", "CHECK (((state COLLATE \"C\") ~ '^[A-Za-z0-9_.:/-]{1,160}$'::text))", "CHECK ((version >= 0))", "FOREIGN KEY (actor_id) REFERENCES iam.principal(id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, device_ref) REFERENCES iam.enrolled_device(tenant_id, id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id) REFERENCES sas.tenant(id) ON DELETE RESTRICT", "PRIMARY KEY (id)", "UNIQUE (tenant_id, device_ref, origin_id)", "UNIQUE (tenant_id, id)"], "ops.paper_form_version": ["CHECK (((form_key COLLATE \"C\") ~ '^[A-Za-z0-9_.:/-]{1,160}$'::text))", "CHECK (isfinite(created_at))", "CHECK (isfinite(effective_from))", "CHECK ((isfinite(updated_at) AND (updated_at >= created_at)))", "CHECK ((jsonb_typeof(field_schema) = 'object'::text))", "CHECK ((revision >= 1))", "CHECK ((state = 'PUBLISHED'::text))", "CHECK ((version >= 0))", "FOREIGN KEY (synthetic_marker_id) REFERENCES foundation.synthetic_isolation_marker(id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id) REFERENCES sas.tenant(id) ON DELETE RESTRICT", "FOREIGN KEY (tenant_id, scope_id) REFERENCES iam.scope_registry(tenant_id, id) ON DELETE RESTRICT", "PRIMARY KEY (id)", "UNIQUE (tenant_id, id)", "UNIQUE (tenant_id, scope_id, form_key, revision)"]},TRIG={"ops.dedup_case": ["guard_b03_dedup_transition:19:ops.guard_b03_dedup_transition", "guard_b03_s4_producer:7:ops.guard_b03_s4_insert", "preserve_b03_s4_history:42:iam.reject_identity_retarget"], "ops.offline_dependency": ["guard_b03_s4_producer:7:ops.guard_b03_s4_insert", "preserve_b03_s4_history:58:iam.reject_identity_retarget"], "ops.offline_envelope": ["guard_b03_s4_producer:7:ops.guard_b03_s4_insert", "preserve_b03_s4_history:58:iam.reject_identity_retarget"], "ops.paper_form_version": ["guard_b03_s4_producer:7:ops.guard_b03_s4_insert", "preserve_b03_s4_history:58:iam.reject_identity_retarget"]},POL={"ops.dedup_case": ["c10_definer_insert:INSERT:{c10_definer}::(tenant_id = aud.rls_tenant())", "c10_definer_select:SELECT:{c10_definer}:(tenant_id = aud.rls_tenant()):", "c10_definer_update:UPDATE:{c10_definer}:(tenant_id = aud.rls_tenant()):(tenant_id = aud.rls_tenant())"], "ops.offline_dependency": ["c10_definer_select:SELECT:{c10_definer}:(tenant_id = aud.rls_tenant()):"], "ops.offline_envelope": ["c10_definer_select:SELECT:{c10_definer}:(tenant_id = aud.rls_tenant()):"], "ops.paper_form_version": ["c10_definer_insert:INSERT:{c10_definer}::((tenant_id = aud.rls_tenant()) AND (synthetic_marker_id = sas.live_synthetic_marker()))", "c10_definer_select:SELECT:{c10_definer}:((tenant_id = aud.rls_tenant()) AND (synthetic_marker_id = ( SELECT sas.live_synthetic_marker() AS live_synthetic_marker))):"]};
  for(const t of TABLES){
    const got=(await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid=to_regclass(${t})`).map(r=>r.d).sort();
    o['constraints:'+t]=got;ok(JSON.stringify(got)===JSON.stringify([...CONS[t]].sort()),`${t}: exact constraint set`);
    const tr=(await admin`SELECT tgname||':'||tgtype||':'||tgfoid::regproc AS t FROM pg_trigger WHERE tgrelid=to_regclass(${t}) AND NOT tgisinternal`).map(r=>r.t).sort();
    o['triggers:'+t]=tr;ok(JSON.stringify(tr)===JSON.stringify([...TRIG[t]].sort()),`${t}: exact triggers`);
    const pr=(await admin`SELECT policyname||':'||cmd||':'||roles::text||':'||coalesce(qual,'')||':'||coalesce(with_check,'') AS p FROM pg_policies WHERE schemaname='ops' AND tablename=${t.split('.')[1]}`).map(r=>r.p).sort();
    o['policies:'+t]=pr;ok(JSON.stringify(pr)===JSON.stringify([...POL[t]].sort()),`${t}: exact policies`);
    const [p]=await admin`SELECT has_table_privilege('c10_app_reader',${t},'SELECT') r, has_table_privilege('public',${t},'SELECT,INSERT') p, has_table_privilege('c10_definer',${t},'INSERT') di`;
    o['privileges:'+t]=p;ok(p.r===false&&p.p===false,`${t}: no reader or PUBLIC privilege`);
    ok(p.di===['ops.paper_form_version','ops.dedup_case'].includes(t),`${t}: definer INSERT only where a producer exists`);}
  o.unadmitted=(await admin`SELECT conrelid::regclass::text||':'||conname AS c FROM pg_constraint WHERE pg_get_constraintdef(oid)='CHECK (false)' AND conrelid=ANY(${TABLES}::regclass[])`).map(r=>r.c).sort();
  ok(JSON.stringify(o.unadmitted)===JSON.stringify(['ops.offline_dependency:offline_dependency_unadmitted','ops.offline_envelope:offline_envelope_unadmitted']),'CHECK (false) on the two offline tables');
  o.unindexed_fk=(await admin`SELECT c.conrelid::regclass::text||':'||c.conname AS f FROM pg_constraint c WHERE c.contype='f' AND c.conrelid=ANY(${TABLES}::regclass[])
      AND NOT EXISTS (SELECT FROM pg_index i WHERE i.indrelid=c.conrelid AND cardinality(i.indkey::int2[])>=cardinality(c.conkey)
        AND (SELECT array_agg(k ORDER BY k) FROM unnest((i.indkey::int2[])[0:cardinality(c.conkey)-1]) k)=(SELECT array_agg(k ORDER BY k) FROM unnest(c.conkey) k))`).map(r=>r.f).sort();
  ok(o.unindexed_fk.length===0,'every foreign key is led by an index');
  for(const f of ['ops.guard_b03_s4_insert()','ops.guard_b03_dedup_transition()']){
    const [g]=await admin`SELECT p.proacl IS NULL OR NOT EXISTS (SELECT FROM aclexplode(p.proacl) a WHERE a.grantee<>p.proowner) AS owner_only,
        has_function_privilege('c10_definer',p.oid,'EXECUTE') AS definer, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') AS app FROM pg_proc p WHERE p.oid=${f}::regprocedure`;
    o[f]=g;ok(g?.owner_only===true&&g.definer===false&&g.app===false,`${f}: no EXECUTE grant`);}
  o.validators=(await admin`SELECT p.oid::regprocedure::text||':'||p.prosecdef||':'||has_function_privilege('c10_definer',p.oid,'EXECUTE')||':'||has_function_privilege('c10_app_writer',p.oid,'EXECUTE')||':'||has_function_privilege('public',p.oid,'EXECUTE') AS v
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='ops' AND p.proname IN ('_s4_key','_s4_uuid','_s4_keys','_form_schema_valid','_form_request_valid','_fact_value_valid','_form_facts_valid')`).map(r=>r.v).sort();
  ok(o.validators.length===7&&o.validators.every(v=>v.endsWith(':false:true:false:false')),'validators: invoker, for the definer only');
});

await test('O-10',async(o,ok)=>{
  const writers=async rel=>(await admin`SELECT DISTINCT n.nspname||'.'||p.proname AS f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname NOT IN ('pg_catalog','information_schema')
        AND (p.prosrc ~* ${'(insert[[:space:]]+into|update|delete[[:space:]]+from|merge[[:space:]]+into)[[:space:]]+"?ops"?[[:space:]]*[.][[:space:]]*"?'+rel+'"?([^a-z0-9_]|$)'}
             OR EXISTS (SELECT FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.refclassid='pg_class'::regclass AND d.refobjid=to_regclass(${'ops.'+rel})))`).map(r=>r.f).sort();
  const want={paper_form_version:['api._publish_synthetic_form_version'],dedup_case:['api.capture_occurrence','api.resolve_duplicate'],offline_envelope:[],offline_dependency:[]};
  for(const [rel,w] of Object.entries(want)){o['writers:'+rel]=await writers(rel);ok(JSON.stringify(o['writers:'+rel])===JSON.stringify(w),`ops.${rel}: writers exactly ${w.join(',')||'none'}`);}
  o.definer_outside_api=(await admin`SELECT p.proname FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname NOT IN ('pg_catalog','information_schema','api') AND p.prosecdef`).map(r=>r.proname).sort();
  ok(JSON.stringify(o.definer_outside_api)===JSON.stringify(['require_enforcement_current','require_settings_audit','require_settings_audit_matches']),'no SECURITY DEFINER outside api');
  for(const f of ['api.publish_form_version(text,uuid,jsonb,text)','api.capture_occurrence(text,uuid,jsonb,text)','api.resolve_duplicate(text,uuid,jsonb,text)']){
    const [x]=await admin`SELECT p.prosecdef AND p.proconfig::text LIKE '%search_path=pg_catalog, pg_temp%' AND pg_get_userbyid(p.proowner)='c10_definer' AS pinned,
        has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') reader, has_function_privilege('public',p.oid,'EXECUTE') pub
      FROM pg_proc p WHERE p.oid=${f}::regprocedure`;
    o[f]=x;ok(x.pinned===true&&x.app===true&&x.reader===false&&x.pub===false,`${f}: definer-owned, pinned, app role only`);}
  const [pp]=await admin`SELECT p.prosecdef AND p.proconfig::text LIKE '%search_path=pg_catalog, pg_temp%' AND pg_get_userbyid(p.proowner)='c10_definer' AS pinned,
      p.proacl IS NULL OR NOT EXISTS (SELECT FROM aclexplode(p.proacl) a WHERE a.grantee<>p.proowner) AS owner_only FROM pg_proc p WHERE p.oid='api._publish_synthetic_form_version(uuid,jsonb)'::regprocedure`;
  o.publisher=pp;ok(pp.pinned===true&&pp.owner_only===true,'private publisher: definer-owned, no other grantee');
  const src=async(f,s)=>(await admin`SELECT strpos(prosrc,${s})>0 AS l FROM pg_proc WHERE oid=${f}::regprocedure`)[0].l;
  o.locks={
    capture_key:await src('api.capture_occurrence(text,uuid,jsonb,text)',"pg_advisory_xact_lock(hashtextextended('ops.capture.key:'||p_tenant::text||':'||p_idempotency_key, 0))"),
    capture_form:await src('api.capture_occurrence(text,uuid,jsonb,text)',"pg_advisory_xact_lock(hashtextextended('ops.capture:'||p_tenant::text||':'||f.id::text, 0))"),
    dedup_key:await src('api.resolve_duplicate(text,uuid,jsonb,text)',"pg_advisory_xact_lock(hashtextextended('ops.dedup_case.key:'||p_tenant::text||':'||p_idempotency_key, 0))"),
    dedup_case:await src('api.resolve_duplicate(text,uuid,jsonb,text)',"pg_advisory_xact_lock(hashtextextended('ops.dedup_case:'||p_tenant::text||':'||k.id::text, 0))"),
    form:await src('api._publish_synthetic_form_version(uuid,jsonb)',"pg_advisory_xact_lock(hashtextextended('ops.paper_form_version:'||p_tenant::text||':'||sc::text||':'||fk, 0))")};
  ok(Object.values(o.locks).every(v=>v===true),'key, form, case and form-revision advisory locks');
});

await test('O-11',async(o,ok)=>{
  const at=new Date();
  const direct={
    form:[tx=>tx`INSERT INTO ops.paper_form_version (id,tenant_id,version,created_at,updated_at,scope_id,form_key,revision,field_schema,effective_from,state,synthetic_marker_id)
      VALUES (${uuid()},${A.T},1,${at},${at},${A.R},'x2',9,'{}'::jsonb,${at},'PUBLISHED',${uuid()})`,TX.FORM_GUARD],
    dedup:[tx=>tx`INSERT INTO ops.dedup_case (id,tenant_id,version,created_at,updated_at,first_occurrence_id,second_occurrence_id,decision,evidence_ref,state,opened_receipt_id)
      VALUES (${uuid()},${A.T},1,${at},${at},${'00000000-0000-4000-8000-000000000001'},${'00000000-0000-4000-8000-000000000002'},'UNRESOLVED',NULL,'OPEN',${uuid()})`,TX.DEDUP_GUARD],
    envelope:[tx=>tx`INSERT INTO ops.offline_envelope (id,tenant_id,version,created_at,updated_at,device_ref,origin_id,actor_id,payload_hash,payload,occurred_at,state)
      VALUES (${uuid()},${A.T},1,${at},${at},${uuid()},'x',${H.P.adm},${'a'.repeat(64)},'{}'::jsonb,${at},'HELD')`,TX.OFFLINE_ENVELOPE],
    dependency:[tx=>tx`INSERT INTO ops.offline_dependency (id,tenant_id,envelope_id,predecessor_receipt_id,predecessor_origin_key,dependency_namespace,dependency_state)
      VALUES (${uuid()},${A.T},${uuid()},NULL,'x','y','WAITING')`,TX.OFFLINE_DEPENDENCY]};
  for(const [n,[f,txt]] of Object.entries(direct)){const r=await nw(()=>admin.begin(f));o[n]=r.out;ok(r.out==='55000:'+txt,`${n}: direct insert refused, exact text with KEY and re-entry`);ok(empty(r.changed),`${n}: nothing written`);}
  for(const [n,f] of Object.entries({offline_envelope:direct.envelope[0],offline_dependency:direct.dependency[0]})){
    const r=await nw(()=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await f(tx);}));
    o['bypass:'+n]=r.out;ok(r.out===`23514:new row for relation "${n}" violates check constraint "${n}_unadmitted"`,`${n}: CHECK (false) with triggers bypassed`);ok(empty(r.changed),'nothing written');}
  const cap=async(x={},v=V())=>({form_version_id:F1.form_version_id,origin_id:'paper-'+uuid().slice(0,8),occurred_at:new Date().toISOString(),actual_facts:await facts(F1S,F1,v),evidence_ids:[],...x});
  const holds={
    selected:[()=>pubForm('adm',A,formReq({selected_form_key:'synthetic-scan'}),key('h')),TX.FORM_SELECTED],
    print:[()=>pubForm('adm',A,formReq(),key('h')),TX.FORM_PRINT_WRITER],
    capture_evidence:[async()=>capture('adm',A,await cap({evidence_ids:[uuid()]}),key('h')),TX.CAPTURE_EVIDENCE],
    capture_reference:[async()=>capture('adm',A,await cap({},V({ref:['REFERENCE',uuid()]})),key('h')),TX.CAPTURE_REFERENCE],
    capture_sensitive:[async()=>capture('adm',A,await cap({},V({secret:['TEXT','synthetic secret']})),key('h')),TX.CAPTURE_SENSITIVE],
    dedup_evidence:[()=>resolve('adm',A,{dedup_case_id:DC,decision:'SAME_OCCURRENCE',reason:'r',evidence_ids:[uuid()]},key('h')),TX.DEDUP_EVIDENCE]};
  for(const [n,[f,txt]] of Object.entries(holds)){const r=await nw(f);o['hold:'+n]=r.out;ok(r.out==='55000:'+txt,`${n}: exact hold text`);ok(onlyDecisions(r.changed),`${n}: nothing but the decision written`);}
  // a fresh OPEN case for the not-proven text
  const lot=['KEY','LOT-'+uuid().slice(0,6)];
  await capture('adm',A,await cap({},V({lot})),key('np1'));const c2=await capture('adm',A,await cap({},V({lot,note:['TEXT','again']})),key('np2'));
  const np=await nw(()=>resolve('adm',A,{dedup_case_id:c2.dedup_case_id,decision:'DISTINCT_OCCURRENCE',reason:'r',evidence_ids:[]},key('np')));
  o['hold:not_proven']=np.out;ok(c2.state==='CONFLICT'&&np.out==='55000:'+TX.DEDUP_NOT_PROVEN&&onlyDecisions(np.changed),'DISTINCT_OCCURRENCE: exact hold text');
});

await test('O-12',async(o,ok)=>{
  for(const fn of ['publish_form_version','capture_occurrence','resolve_duplicate']){
    const rr=await nw(()=>H.w.begin('isolation level repeatable read',tx=>tx.unsafe(`SELECT * FROM api.${fn}($1,$2::uuid,$3::jsonb,$4)`,[S('adm'),A.T,{},key('rr')])));
    o['repeatable_read:'+fn]=rr.out;ok(rr.out.startsWith('C1E03:'),fn+': REPEATABLE READ refused C1E03 first');ok(empty(rr.changed),fn+': nothing written');}
  const prr=await nw(()=>admin.begin('isolation level repeatable read',tx=>tx`SELECT * FROM api._publish_synthetic_form_version(${A.T}::uuid,${admin.json(formReq())}::jsonb)`));
  o['repeatable_read:publisher']=prr.out;ok(prr.out.startsWith('C1E03:')&&empty(prr.changed),'publisher: REPEATABLE READ refused C1E03');
  // strict instants
  const nf=await nw(()=>pubForm('adm',A,formReq({effective_from:ISO_NO_OFFSET()}),key('si')));o.form_no_offset=nf.out;
  ok(nf.out==='23514:form_request_invalid'&&empty(nf.changed),'PublishFormVersion effective_from without offset 23514');
  const sp=await nw(()=>synth(A.T,formReq({effective_from:new Date(Date.now()+86_400_000).toISOString().slice(0,10)})));o.publisher_date_only=sp.out;
  ok(sp.out==='23514:form_request_invalid'&&empty(sp.changed),'publisher effective_from date only 23514');
  const cap=async(x={})=>({form_version_id:F1.form_version_id,origin_id:'paper-'+uuid().slice(0,8),occurred_at:new Date().toISOString(),actual_facts:await facts(F1S,F1,V({lot:['KEY','LOT-'+uuid().slice(0,6)]})),evidence_ids:[],...x});
  for(const [n,v] of Object.entries({no_offset:ISO_NO_OFFSET(),space:ISO_NO_OFFSET().replace('T',' ')+'Z',date_only:ISO_NO_OFFSET().slice(0,10),now:'now'})){
    const r=await nw(async()=>capture('adm',A,await cap({occurred_at:v}),key('so')));o['occurred_at:'+n]=r.out;ok(r.out==='23514:capture_request_invalid'&&empty(r.changed),`occurred_at ${n}: 23514, nothing written`);}
  const off=new Date(Date.now()+6*3_600_000).toISOString().slice(0,23)+'+06:00';
  const oo=await nw(async()=>capture('adm',A,await cap({occurred_at:off}),key('soo')));o['occurred_at:offset']=oo.out;ok(oo.out==='OK'&&oo.changed['ops.occurrence']===1,'explicit offset accepted');
  // caller context restored
  const X=uuid(),creq=await cap(),ik=key('ctx');
  o.ctx=await as('adm',async tx=>{await tx`SELECT set_config('c10.aud_tenant',${X},true)`;
    await tx.unsafe(`SELECT * FROM api.capture_occurrence($1,$2::uuid,$3::jsonb,$4)`,[S('adm'),A.T,creq,ik]);const a=(await tx`SELECT current_setting('c10.aud_tenant',true) c`)[0].c;
    let dup;try{await tx.savepoint(sp=>sp.unsafe(`SELECT * FROM api.capture_occurrence($1,$2::uuid,$3::jsonb,$4)`,[S('adm'),A.T,{...creq,origin_id:'paper-other'},ik]));}catch(e){dup=e.code;}
    const b=(await tx`SELECT current_setting('c10.aud_tenant',true) c`)[0].c;return {a,b,dup};});
  ok(o.ctx?.a===X&&o.ctx?.b===X&&o.ctx?.dup==='23505','caller context restored after a capture and after a refused replay');
  // tenant isolation
  const bc=await nw(async()=>capture('bown',B,await cap(),key('bc')));o.b_captures_on_a_form=bc.out;ok(bc.out==='23503:form_version_unknown'&&onlyDecisions(bc.changed),'B cannot capture on A\'s form');
  const br=await nw(()=>resolve('bown',B,{dedup_case_id:DC,decision:'SAME_OCCURRENCE',reason:'r',evidence_ids:[]},key('br')));o.b_resolves_a_case=br.out;
  ok(br.out==='23503:dedup_case_unknown'&&onlyDecisions(br.changed),'B cannot resolve A\'s case');
  // tenant not ACTIVE (tenant C, suspended for the rest of this run)
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE sas.tenant SET state='SUSPENDED' WHERE id=${C.T}`;});
  const cases={capture:async()=>capture('cown',C,await cap(),key('c1')),
    resolve:()=>resolve('cown',C,{dedup_case_id:uuid(),decision:'SAME_OCCURRENCE',reason:'r',evidence_ids:[]},key('c2')),
    publisher:()=>synth(C.T,formReq({scope_id:C.R}))};
  for(const [n,f] of Object.entries(cases)){const r=await nw(f);o['suspended:'+n]=r.out;ok(r.out==='55000:HELD: tenant not ACTIVE','not ACTIVE: '+n);ok(empty(r.changed),`${n}: nothing written`);}
});
await test('O-13',async(o,ok)=>{
  const at0=Date.now();
  // M1: an identity key must name a required field
  const optId=await nw(()=>synth(A.T,formReq({field_schema:SCHEMA({identity_keys:['note']})})));o.identity_optional=optId.out;
  ok(optId.out==='23514:form_request_invalid'&&empty(optId.changed),'identity key on an optional field refused');
  const mixId=await nw(()=>synth(A.T,formReq({field_schema:SCHEMA({identity_keys:['lot','note']})})));o.identity_mixed=mixId.out;
  ok(mixId.out==='23514:form_request_invalid'&&empty(mixId.changed),'identity keys with one optional field refused');
  // M2 / S1: holds before authority, for an actor without the grant
  const cap=async(x={},v=V({lot:['KEY','LOT-'+uuid().slice(0,6)]}),F=F1,FS=F1S)=>({form_version_id:F.form_version_id,origin_id:'paper-'+uuid().slice(0,8),
    occurred_at:new Date().toISOString(),actual_facts:await facts(FS,F,v),evidence_ids:[],...x});
  const rn=await nw(async()=>capture('nob',A,await cap({},V({ref:['REFERENCE',uuid()]})),key('rn')));o.reference_nob=rn.out;
  ok(rn.out==='55000:'+TX.CAPTURE_REFERENCE&&empty(rn.changed),'REFERENCE HELD before authority');
  const sn=await nw(async()=>capture('nob',A,await cap({},V({secret:['TEXT','synthetic secret']})),key('sn')));o.sensitive_nob=sn.out;
  ok(sn.out===AUTH&&empty(sn.changed),'sensitive value of a member without the grant: 42501 (authority first, 111 D37)');
  // review 063 round 2 M1: a non-member of the tenant learns nothing from the sensitive hold (no cross-tenant form oracle; since 111 the hold follows authority)
  const xs=await nw(async()=>capture('bown',A,await cap({},V({secret:['TEXT','synthetic secret']})),key('xs')));o.sensitive_non_member=xs.out;
  const xu=await nw(async()=>capture('bown',A,await cap({form_version_id:uuid()},V({secret:['TEXT','synthetic secret']})),key('xu')));o.sensitive_non_member_unknown_form=xu.out;
  ok(xs.out===AUTH&&xu.out===AUTH&&empty(xs.changed)&&empty(xu.changed),'non-member: the same 42501 for a known and an unknown form');
  const rq={dedup_case_id:DC,decision:'DISTINCT_OCCURRENCE',reason:'r',evidence_ids:[]};
  for(const [n,who,q] of [['distinct_nob','nob',rq],['distinct_unknown_case','adm',{...rq,dedup_case_id:uuid()}],['distinct_resolved_case','adm',rq]]){
    const x=await nw(()=>resolve(who,A,q,key('dn')));o[n]=x.out;ok(x.out==='55000:'+TX.DEDUP_NOT_PROVEN&&empty(x.changed),n+': HELD before authority');}
  // S2: identity and origin facts normalised
  const NS=SCHEMA({fields:[...SCHEMA().fields,field('when','DATETIME',{required:true})],identity_keys:['lot','qty','when']});
  const NF=await synth(A.T,formReq({field_schema:NS}));
  const lot=['KEY','LOT-'+uuid().slice(0,6)];
  const n1=await cap({},V({lot,qty:['DECIMAL','12.5'],when:['DATETIME','2026-12-01T10:00:00Z']}),NF,NS);
  const c1=await capture('adm',A,n1,key('n1'));
  const n2=await nw(async()=>{const x=await capture('adm',A,await cap({},V({lot,qty:['DECIMAL','12.50'],when:['DATETIME','2026-12-01T16:00:00.000+06:00']}),NF,NS),key('n2'));return x.state;});
  o.normalised_identity=n2.out;ok(c1.state==='CAPTURED'&&n2.out==='CONFLICT','12.50 at +06:00 is the same identity as 12.5 at Z');
  const n3=await nw(async()=>{const x=await capture('adm',A,{...n1,actual_facts:await facts(NS,NF,V({lot,qty:['DECIMAL','12.500'],when:['DATETIME','2026-12-01T10:00:00+00:00']}))},key('n3'));
    return x.replayed===true&&x.occurrence_id===c1.occurrence_id?'REPLAYED':'NEW';});
  o.normalised_origin=n3.out;ok(n3.out==='REPLAYED'&&onlyDecisions(n3.changed),'same origin, the same facts written differently: the original');
  // N4: DATETIME at most 6 fractional digits
  const n4=await nw(async()=>capture('adm',A,await cap({},V({lot,when:['DATETIME','2026-12-01T10:00:00.1234567Z']}),NF,NS),key('n4')));o.datetime_7=n4.out;
  ok(n4.out==='23514:capture_request_invalid'&&empty(n4.changed),'DATETIME with 7 fractional digits refused');
  // S3: a superseded revision is refused once the later revision is in force
  const gid=uuid(),t0=new Date(Date.now()-2000).toISOString();
  const G1=await synth(A.T,formReq({form_id:gid,field_schema:F1S,effective_from:new Date(Date.now()-3000).toISOString()}));
  await synth(A.T,formReq({form_id:gid,field_schema:F1S,effective_from:new Date(Date.now()+1500).toISOString()}));
  await new Promise(r=>setTimeout(r,2500));
  const sup=await nw(async()=>capture('adm',A,await cap({},undefined,G1,F1S),key('sup')));o.superseded=sup.out;
  ok(sup.out==='23514:form_superseded'&&onlyDecisions(sup.changed),'capture on a superseded revision refused');
  const bef=await nw(async()=>capture('adm',A,await cap({occurred_at:t0},undefined,G1,F1S),key('bef')).then(x=>x.state));o.before_supersession=bef.out;
  ok(bef.out==='CAPTURED','a capture that occurred before the later revision took effect is accepted');
  // S4 (disclosed): a key answered by the origin path is not bound; N5: another actor's origin is refused
  const oq=await cap(),k1=key('o1'),k2=key('o2');const first=await capture('adm',A,oq,k1);
  const viaOrigin=await capture('adm',A,oq,k2);
  o.k2_receipts=one(await admin`SELECT count(*)::int n FROM ops.command_receipt WHERE tenant_id=${A.T} AND action_key='CaptureOccurrence' AND idempotency_key=${k2}`).n;
  ok(viaOrigin.replayed===true&&viaOrigin.occurrence_id===first.occurrence_id&&o.k2_receipts===0,'origin replay under another key returns the original, binds no receipt');
  const oa=await nw(()=>capture('adm2',A,oq,key('o3')));o.origin_other_actor=oa.out;
  ok(oa.out==='23505:occurrence_origin_captured_by_another_actor'&&onlyDecisions(oa.changed),'another actor\'s origin refused');
  // N2: the validators that cast text to a time are STABLE
  o.volatility=(await admin`SELECT proname||':'||provolatile::text AS v FROM pg_proc WHERE pronamespace='ops'::regnamespace AND proname IN ('_form_request_valid','_fact_value_valid') ORDER BY 1`).map(r=>r.v);
  ok(JSON.stringify(o.volatility)===JSON.stringify(['_fact_value_valid:s','_form_request_valid:s']),'casting validators are STABLE');
  o.elapsed_ms=Date.now()-at0;
});
}catch(e){H.OUT.setup={status:'FAIL',failed:['exception: '+(e?.message??e)]};}
await finish('b03_s4_postgres');
