// B04 engine, the stock valuation method (migration 133 PROVISIONAL; Center K-158 (4), K-159 (1), K-160 (1) (2) (3), ruled 2026-12-25), receipt
// key b04_vm_postgres: from the paper to the definition in force by public commands only. Real PostgreSQL, SYNTHETIC data only, a throwaway
// database migrated through the whole chain (tests/postgres.py B04 loop, key vm).
//   VM-01  structure: the selected schema, the grantable evidence action, the private functions, and nothing written by the migration.
//   VM-02  the document: exactly the fields of 053 and the method; another method is HELD; the other schemas take no method.
//   VM-03  C/299 takes the paper and only the paper: another version, a wrong document, APPROVAL and a member without the right are refused.
//   VM-04  RecordEvidence is granted on screen, the passed proof is recorded, one platform person reviews the registration and another registers
//          it; the opening stays available.
//   VM-05  the definition: no setting in the workspace, so one independent reviewer decides on the default route, through the console's review.
//   VM-06  which method is in force at a time: none before, one from its first moment, two are both named, another schema is not counted.
//   VM-07  a setting decides as soon as it is adopted: its two reviewers, and an approval of the default route no longer registers.
//   VM-08  the next version: no overlap, and an approval registers once.
//   VM-09  the console's read: who may read it, and that another workspace shows nothing.
//   VM-10  NOT_RUN: what waits for other cards.
//   VM-11  the same route for the method of a recipe and of a transform (B05).
// Fixtures, disclosed: the release identity and the platform grants are rows of the deployment (tests/lib-synthetic-root.mjs); VM-06 plants
// definitions and VM-07 an adoption past the triggers, because only the reading of them is the subject there.
// Usage: node tests/b04-eng-valuation-method-postgres.mjs local <unix-socket-dir> <database>
import {createHash} from 'node:crypto';
import {harness,uuid,refusal,one,AUTH,DAY,ROUTE_MEMBERS} from './lib-b04.mjs';
import {syntheticRoot,platformGrant} from './lib-synthetic-root.mjs';

const H=await harness('b04vm',['maker1','checker','registrar','nob','plain','other']);
const {admin,P,S,key,as,test,notRun,setup,finish}=H;
const ACT='ApproveOpening',SCHEMA='c10.stock-valuation-method.r1',REG='RegisterRuleDefinition',FAM='method_version_ref';
const sha=b=>createHash('sha256').update(b).digest('hex'),hex=c=>c.repeat(64),sleep=ms=>new Promise(r=>setTimeout(r,ms));
const HELD_METHOD='55000:HELD: VALUATION_METHOD_HELD: only MOVING_AVERAGE is admitted as the stock valuation method; re-entry Q-077 (another method with its reviewed engine)';
const INVALID='23514:method_definition_parameters_invalid',ROUTE='23514:review_route_unavailable';
const doc=(version,over={})=>({family_key:FAM,action_key:ACT,version_key:version,handler_key:'api.approve_opening',schema_version:SCHEMA,method:'MOVING_AVERAGE',...over});
const iso=ms=>new Date(Math.floor((Date.now()+ms)/1000)*1000).toISOString().replace('.000Z','Z');

const worlds=await setup({a:[...ROUTE_MEMBERS,'maker','maker1','checker','registrar','nob','plain'],b:[...ROUTE_MEMBERS,'maker1'],c:[...ROUTE_MEMBERS,'maker1','other']},
  {beforePin:async o=>({policy:await H.routePolicy(o.c,'ReserveHeadroom')})});
const A=worlds.a,B=worlds.b,C=worlds.c;
const mode=await H.normalMode();
for(const X of [A,B,C]){for(const a of ['OpenEvidenceIntent','RegisterRuleDefinitionEvidence',REG])await X.grant('maker1',a);}
const LOW=uuid(),LE=uuid();
await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
  VALUES (${LE},${A.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE','le-vm','XX',now()-interval '600 days')`;
await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${LOW},${A.T},'ENTITY',${LE},now()-interval '600 days')`;
for(const X of [A,B])for(const k of ['rev1','rev2'])await X.grant(k,'ReviewAction');
await A.grant('maker1','ReviewAction');await A.grant('maker','GrantAuthority');      // maker: the principal the workspace was created for, its Owner
// the deployment's rows: the current release of each workspace and the two platform grants
const root=await syntheticRoot(admin),REL={};
await platformGrant(admin,root,{principal:P.checker,capability:'ReviewCapabilityRegistration'});await platformGrant(admin,root,{principal:P.registrar,capability:'RegisterCapability'});
for(const X of [A,B]){const id=REL[X.T]=uuid(),at=new Date(Date.now()-60000);
  await admin`INSERT INTO aud.release_identity (id,tenant_id,version,created_at,updated_at,release_key,repository_artifact_hash,commit_ref,build_manifest_hash,environment)
    VALUES (${id},${X.T},1,${at},${at},${'vm-'+id.slice(0,8)},${sha('repo'+id)},${sha('commit'+id).slice(0,40)},${sha('build'+id)},'SYNTH-STAGING')`;}

// ---------------------------------------------------------------- the public path
const intentFor=(who,X,version,hash,target=FAM)=>as(who,tx=>tx`SELECT * FROM api.open_evidence_intent(${S(who)},${X.T}::uuid,${tx.json({scope_id:X.R,intent_kind:'RULE_DEFINITION',intent_key:'vm-'+uuid().slice(0,8),
  target_key:target,version_key:version,target_digest:hash,expires_at:iso(DAY)})}::jsonb,${key('intent')})`.then(one));
const artifactFor=(who,X,intent,bytes)=>as(who,tx=>tx`SELECT * FROM api.register_evidence_artifact(${S(who)},${X.T}::uuid,${tx.json({scope_id:X.R,kind:'RULE_DEFINITION_DOCUMENT',subject_kind:'RULE_DEFINITION_INTENT',
  subject_id:intent,quarantined_object_ref:`${X.T}/${uuid()}`,expected_content_hash:sha(bytes),captured_at:iso(-1000),source_description:'SYNTHETIC valuation method document (NOT OPERATIONAL)',
  content_base64:bytes.toString('base64')})}::jsonb,${key('paper')})`.then(one));
const paper=async(X,version,body=doc(version),{who='maker1',target=FAM}={})=>{const bytes=Buffer.from(JSON.stringify(body)),{intent_id}=await intentFor(who,X,version,sha(bytes),target);
  const {artifact_id}=await artifactFor(who,X,intent_id,bytes);return {intent:intent_id,artifact:artifact_id,hash:sha(bytes),version};};
const request=(X,p,{who='maker1',schema=SCHEMA,action=ACT,k=key('ask'),until=new Date(Date.now()+DAY)}={})=>as(who,tx=>tx`SELECT * FROM api.request_method_definition(${S(who)},${X.T}::uuid,${X.R}::uuid,${action}::text,${p.version}::text,${schema}::text,
  ${p.artifact}::uuid,${p.hash}::text,${p.intent}::uuid,${until}::timestamptz,${k}::text)`.then(one));
const read=(who,X,scope=X.R)=>as(who,tx=>tx`SELECT * FROM api.ui_method_definitions(${S(who)},${X.T}::uuid,${scope}::uuid)`);
const kinds=async(who,X,k)=>(await read(who,X)).filter(r=>r.kind===k);
// the console's review: exactly what the queue shows
const review=async(who,X,id,decision='APPROVE')=>{const q=(await as(who,tx=>tx`SELECT * FROM api.ui_review_queue(${S(who)},${X.T}::uuid,${X.R}::uuid)`)).find(r=>r.id===id);
  if(!q)throw new Error('not in the queue of '+who);
  return as(who,tx=>tx`SELECT * FROM api.review_action(${S(who)},${X.T}::uuid,${id}::uuid,${decision}::text,'synthetic independent review'::text,'{}'::uuid[],${q.request_version}::bigint,${q.stage_key}::text,
    ${q.request_payload_hash}::text,${q.route_version_id}::uuid,${q.stage_assignment_id}::uuid,${key('review')}::text)`.then(one));};
const register=(X,approval,{from=new Date(Date.now()+1500),to=null,who='maker1',k=key('register')}={})=>as(who,tx=>tx`SELECT * FROM api.register_method_definition(${S(who)},${X.T}::uuid,${X.R}::uuid,${approval}::uuid,
  ${from}::timestamptz,${to}::timestamptz,${k}::text)`.then(one));
const inForce=(X,at)=>admin`SELECT pol.stock_valuation_method(${X.T}::uuid,${at}::timestamptz) v`.then(r=>r[0].v);
let PAPER,DEF;

await test('VM-01',async(o,ok)=>{
  o.mode=mode.optional;
  o.schema=one(await admin`SELECT handler_key, schema_version, master_ref FROM pol.capability_handler_schema WHERE action_key=${ACT}`);
  ok(o.schema.handler_key==='api.approve_opening'&&o.schema.schema_version===SCHEMA&&o.schema.master_ref==='C/22','the schema is selected for the opening, with its handler');
  o.n=one(await admin`SELECT (SELECT count(*)::int FROM pol.capability_handler_schema) schemas,(SELECT count(*)::int FROM pol.capability_handler_schema WHERE schema_version=${SCHEMA}) mine,(SELECT count(*)::int FROM pol.capability) caps,
    (SELECT count(*)::int FROM pol.registered_definition WHERE family_key=${FAM}) defs,(SELECT count(*)::int FROM pol.capability_registration_review) reviews`);
  ok(o.n.schemas===19&&o.n.mine===1&&o.n.caps===0&&o.n.defs===0&&o.n.reviews===0,'one more schema; the migration wrote no capability, review or definition');
  o.grant=one(await admin`SELECT subject_kind k, handler h, state s, first_owner_default d FROM iam.grantable_action WHERE action_key='RecordEvidence'`);
  ok(o.grant.k==='NONMONETARY'&&o.grant.h==='record_evidence'&&o.grant.s==='SUPPORTED'&&o.grant.d===false,'RecordEvidence can be granted, and is nobody\'s by default');
  o.fns=await admin`SELECT p.oid::regprocedure::text f, p.prosecdef def, p.proconfig::text cfg, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app, has_function_privilege('c10_definer',p.oid,'EXECUTE') d,
      EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) pub FROM pg_proc p
    WHERE p.oid::regprocedure::text ~ '^(pol\\.(stock_valuation_schema|method_document_violation|stock_valuation_method)|api\\.ui_method_definitions)\\(' ORDER BY 1`;
  ok(o.fns.length===5&&o.fns.every(f=>f.d&&!f.pub&&f.cfg==='{"search_path=pg_catalog, pg_temp"}'&&f.app===f.f.startsWith('api.')&&f.def===f.f.startsWith('api.')),'three private functions and one read for the application, with and without the action it is asked for');
});

await test('VM-02',async(o,ok)=>{
  const v=(body,version=ACT+'/1')=>admin`SELECT pol.method_document_violation(${Buffer.isBuffer(body)?body:Buffer.from(JSON.stringify(body))}::bytea,${version}::text) v`.then(r=>r[0].v);
  const good=doc(ACT+'/1'),drop=k=>{const d={...good};delete d[k];return d;};
  o.good=[await v(good),await v(doc(ACT+'/27'),ACT+'/27')];ok(o.good.every(x=>x===null),'the exact document passes');
  o.held=[];for(const method of ['FIFO','STANDARD_COST','moving_average',''])o.held.push(await v({...good,method}));ok(o.held.every(x=>x==='HELD'),'any other method is HELD');
  o.bad=[];for(const k of Object.keys(good))o.bad.push(await v(drop(k)));
  for(const over of [{extra:'x'},{method:null},{method:1},{method:['MOVING_AVERAGE']},{family_key:'APPROVAL'},{handler_key:'api.stage_opening'},{schema_version:'v1'},{version_key:ACT+'/2'},{action_key:REG},{action_key:'NoSuchAction'}])o.bad.push(await v({...good,...over}));
  for(const x of [[good],'text',null,Buffer.from([0xff,0xfe]),Buffer.from('{')])o.bad.push(await v(x));
  o.bad.push(await v({...good,version_key:'ApproveOpeninG/1'},'ApproveOpeninG/1'));
  o.bad.push(await v({...drop('method'),action_key:'NoSuchAction',version_key:'NoSuchAction/1',handler_key:null,schema_version:null},'NoSuchAction/1'));
  for(const version of [null,ACT,ACT+'/',ACT+'/0',ACT+'/01',ACT+'/x','X'+ACT+'/1',ACT+'/1/2'])o.bad.push(await v({...good,version_key:version},version));
  ok(o.bad.length===31&&o.bad.every(x=>x==='INVALID'),'a missing, extra or wrong field, another content and another version form are not that document');
  const other={family_key:FAM,action_key:REG,version_key:REG+'/1',handler_key:'api.request_definition_registration',schema_version:'0.11-part02-e10-design-candidate'};
  o.other=[await v(other,REG+'/1'),await v({...other,method:'MOVING_AVERAGE'},REG+'/1')];ok(o.other[0]===null&&o.other[1]==='INVALID','the other schemas keep their five fields and take no method');
});

await test('VM-03',async(o,ok)=>{
  const n=()=>admin`SELECT count(*)::int n FROM ops.evidence_artifact WHERE tenant_id=${A.T}`.then(r=>r[0].n),before=await n();
  o.held=await refusal(()=>paper(A,ACT+'/1',doc(ACT+'/1',{method:'FIFO'})));ok(o.held===HELD_METHOD,'another method is HELD at the paper already');
  o.bad=[await refusal(()=>paper(A,ACT+'/1',doc(ACT+'/2'))),await refusal(()=>paper(A,ACT+'/1',{capability_proof:'x'})),await refusal(()=>paper(A,'v1',doc('v1')))];
  ok(o.bad.every(x=>x===INVALID),'the document of another version, any other content and a version key of another form are refused');
  o.approval=await refusal(()=>paper(A,'v1',{x:1},{target:'APPROVAL'}));ok(o.approval.startsWith('55000:HELD: RULE_DEFINITION_FAMILY_NOT_ADMITTED:'),'the paper of an approval setting stays HELD');
  await A.grant('plain','OpenEvidenceIntent');o.right=await refusal(()=>paper(A,ACT+'/1',doc(ACT+'/1'),{who:'plain'}));ok(o.right===AUTH,'without the right to register evidence: 42501');
  ok(await n()===before,'nothing was stored by a refusal');
  PAPER=await paper(A,ACT+'/1');
  const [a]=await admin`SELECT state s, content_hash::text h, object_bytes b FROM ops.evidence_artifact WHERE id=${PAPER.artifact}`;o.stored=a.s;
  ok(a.h===PAPER.hash&&sha(a.b)===PAPER.hash&&await n()===before+1,'the paper is stored with its bytes');
  const pr=await kinds('maker1',A,'PAPER');ok(pr.length===1&&pr[0].id===PAPER.artifact&&pr[0].intent_id===PAPER.intent&&pr[0].digest===PAPER.hash&&pr[0].version_key===ACT+'/1'&&pr[0].state==='READY','the read names the paper, its intent and its digest');
  // a paper of another action is a paper too, but not a valuation method's
  const op=await paper(A,REG+'/1',{family_key:FAM,action_key:REG,version_key:REG+'/1',handler_key:'api.request_definition_registration',schema_version:'0.11-part02-e10-design-candidate'});
  ok(op.artifact&&(await kinds('maker1',A,'PAPER')).length===1,'the paper of another action is taken with its own five fields and not listed here');
  o.twice=await refusal(()=>artifactFor('maker1',A,PAPER.intent,Buffer.from(JSON.stringify(doc(ACT+'/1')))));ok(o.twice==='23505:evidence_intent_already_consumed','one paper per intent');
});

await test('VM-04',async(o,ok)=>{
  const record=(X,p,who='maker1',result='PASS')=>as(who,tx=>tx`SELECT * FROM api.record_evidence(${S(who)},${X.T}::uuid,${X.R}::uuid,'aud.release_identity',${REL[X.T]}::uuid,'SYNTH-STAGING',${p.hash}::text,
    ${'vm-'+uuid().slice(0,8)}::text,${result}::text,${p.artifact}::uuid,${key('proof')}::text)`.then(one));
  o.early=await refusal(()=>request(A,PAPER));ok(o.early===`55000:HELD: action ${ACT} has no reconciled synthetic capability; a method version needs one`,'no definition before the capability');
  o.no_right=await refusal(()=>record(A,PAPER));ok(o.no_right===AUTH,'without the grant no proof');
  const g=await as('maker',tx=>tx`SELECT * FROM api.grant_authority(${S('maker')},${A.T}::uuid,${tx.json({subject_id:P.maker1,action_key:'RecordEvidence',scope_id:A.R,
    valid_from:new Date(Date.now()-50).toISOString(),valid_to:new Date(Date.now()+DAY).toISOString(),effect:'ALLOW',delegable:false,record_selector_kind:'SCOPE_ALL',field_mode:'REGISTERED_ACTION_DEFAULT'})}::jsonb,${key('grant')})`.then(one));
  o.granted=g.state;ok(Boolean(g.grant_id),'the owner grants RecordEvidence with the ordinary command');const proof=await record(A,PAPER);await record(A,PAPER,'maker1','FAIL');
  const row=(await kinds('maker1',A,'PROOF'));o.proofs=row.length;ok(row.length===1&&row[0].id===proof.evidence_receipt_id&&/^[0-9a-f]{64}$/.test(row[0].digest),'only the passed proof counts, with the digest to review');
  const rel=(await kinds('maker1',A,'RELEASE'));ok(rel.length===1&&rel[0].id===REL[A.T]&&rel[0].environment==='SYNTH-STAGING','the read names the release to prove');
  const digest=row[0].digest;
  const rv=(who,decision='APPROVE',dg=digest)=>as(who,tx=>tx`SELECT * FROM api.review_capability_registration(${S(who)},${dg}::text,${decision}::text,'synthetic capability review'::text,${new Date(Date.now()+3600000)}::timestamptz,${key('cap-review')}::text)`.then(one));
  const reg=(who,id)=>as(who,tx=>tx`SELECT * FROM api.register_capability(${S(who)},${ACT}::text,'api.approve_opening'::text,${SCHEMA}::text,'{}'::uuid[],${proof.evidence_receipt_id}::uuid,${A.T}::uuid,${id}::uuid,${key('cap')}::text)`.then(one));
  o.member_reviews=await refusal(()=>rv('maker1'));ok(o.member_reviews==='42501:platform_authority_not_current','a member without the platform grant does not review');
  const no=await rv('checker','REJECT');o.rejected=await refusal(()=>reg('registrar',no.review_id));ok(o.rejected==='42501:capability_review_not_independent_synthetic_approval','a rejected registration does not go in');
  const yes=await rv('checker');await rv('checker','APPROVE',hex('e'));const seen=await kinds('registrar',A,'REVIEW');o.reviews=seen.map(r=>r.state).sort();
  ok(seen.length===2&&seen.some(r=>r.id===yes.review_id&&r.state==='APPROVE'),'the person who registers sees the reviews of that proof and of no other');
  o.wrong_person=await refusal(()=>reg('checker',yes.review_id));ok(o.wrong_person==='42501:platform_authority_not_current','the reviewer does not register');
  o.state=(await reg('registrar',yes.review_id)).state;
  o.after=one(await admin`SELECT pol.capability_reconciliation(${ACT}) c, iam.action_registration_state(${A.T}::uuid,${ACT}) a`);
  ok(o.state==='REGISTERED'&&o.after.c==='RECONCILED'&&o.after.a==='MONETARY','the capability is reconciled and the opening stays a money action that can be used');
});

await test('VM-05',async(o,ok)=>{
  const s=one(await kinds('maker1',A,'SCHEMA'));o.schema={next:s.version_key,state:s.state,handler:s.handler_key,schema:s.schema_version};
  ok(s.action_key===ACT&&s.version_key===ACT+'/1'&&s.state==='RECONCILED'&&s.handler_key==='api.approve_opening'&&s.schema_version===SCHEMA,'the read names the next version, the handler and the schema');
  o.schema_other=await refusal(()=>request(A,PAPER,{schema:'v1'}));ok(o.schema_other==='23514:method_definition_schema_not_selected','another schema is refused');
  // the document is read again at the request: a paper that reached the table past C/299 does not pass
  const bad=Buffer.from(JSON.stringify(doc(ACT+'/1',{method:'FIFO'}))),forged=await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;const [i]=await tx`SELECT * FROM ops.evidence_intent WHERE id=${PAPER.intent}`,
      [a]=await tx`SELECT * FROM ops.evidence_artifact WHERE id=${PAPER.artifact}`,[p]=await tx`SELECT * FROM ops.artifact_provenance WHERE artifact_id=${PAPER.artifact}`,[t]=await tx`SELECT * FROM ops.artifact_typed_subject WHERE provenance_id=${p.id}`;
    const id={i:uuid(),a:uuid(),p:uuid()};delete i.source_hash;delete p.source_hash;delete p.intent_kind;delete t.subject_ref;delete t.subject_kind;await tx`INSERT INTO ops.evidence_intent ${tx({...i,id:id.i,intent_key:'vm-forged',target_digest:sha(bad),source_receipt_id:uuid(),source_payload:tx.json(i.source_payload)})}`;
    await tx`INSERT INTO ops.evidence_artifact ${tx({...a,id:id.a,object_ref:`${A.T}/${id.a}`,content_hash:sha(bad),object_bytes:bad})}`;
    await tx`INSERT INTO ops.artifact_provenance ${tx({...p,id:id.p,artifact_id:id.a,producer_receipt_id:uuid(),subject_ref:id.i,content_hash:sha(bad),source_payload:tx.json(p.source_payload)})}`;
    await tx`INSERT INTO ops.artifact_typed_subject ${tx({...t,id:uuid(),provenance_id:id.p,rule_definition_intent_id:id.i})}`;return {intent:id.i,artifact:id.a,hash:sha(bad),version:ACT+'/1'};});
  o.forged=await refusal(()=>request(A,forged));ok(o.forged===HELD_METHOD,'the request reads the document again');
  const k=key('ask'),until=new Date(Date.now()+DAY),q=await request(A,PAPER,{k,until}),st=one(await admin`SELECT * FROM pol.approval_stage_assignment WHERE request_id=${q.request_id}`),rt=one(await admin`SELECT * FROM pol.default_approval_route WHERE tenant_id=${A.T}`);
  o.stage={required:q.required_reviewers,default_route:st.default_route_id===rt.id,policy:st.policy_version_id};
  ok(q.required_reviewers===1&&st.default_route_id===rt.id&&st.policy_version_id===null&&st.genesis_route_id===null&&Number(st.required_reviewer_count)===1,'no setting in this workspace: the default route, one reviewer');
  const again=await request(A,PAPER,{k,until});ok(again.replayed===true&&again.request_id===q.request_id,'the same request again is the same request');
  o.self=[await refusal(()=>review('maker1',A,q.request_id)),await refusal(()=>as('maker1',tx=>tx`SELECT * FROM api.cast_review(${S('maker1')},${A.T}::uuid,${q.request_id}::uuid,'APPROVE','my own request')`))];
  ok(o.self[0]==='not in the queue of maker1'&&o.self[1]==='23514:the requester cannot review their own request','the requester does not review: not in the queue, and refused');
  ok(one((await kinds('maker1',A,'REQUEST')).filter(r=>r.id===q.request_id)).approval_id===null,'an open request has nothing to register on');
  const d=await review('rev1',A,q.request_id);o.review=d.request_status;ok(d.request_status==='APPROVED','one independent approval in the console decides');
  const shown=one((await kinds('maker1',A,'REQUEST')).filter(r=>r.id===q.request_id));ok(shown.state==='APPROVED'&&shown.approval_id===d.review_id&&shown.version_key===ACT+'/1','the read gives the approval to register on');
  o.other=await refusal(()=>register(A,d.review_id,{who:'rev1'}));ok(o.other===AUTH,'nobody else registers it');
  const from=new Date(Date.now()+1500);DEF={...(await register(A,d.review_id,{from})),from};o.state=DEF.state;
  const row=one(await admin`SELECT * FROM pol.registered_definition WHERE id=${DEF.definition_id}`);
  ok(row.schema_version===SCHEMA&&row.version_key===ACT+'/1'&&row.definition_artifact_id===PAPER.artifact&&row.approval_id===d.review_id&&row.scope_id===A.R,'registered with its paper and its approval');
  const now=await kinds('maker1',A,'DEFINITION');o.read=now.map(r=>r.state);ok(now.length===1&&now[0].state==='FUTURE','not yet in force');
  ok(one((await kinds('maker1',A,'REQUEST')).filter(r=>r.id===q.request_id)).approval_id===null,'a used approval is no longer offered');
  ok(one(await kinds('maker1',A,'SCHEMA')).version_key===ACT+'/2','and the next version is the second');
  ok(one((await kinds('maker1',A,'PAPER')).filter(r=>r.id===PAPER.artifact)).state==='REGISTERED','its paper is used');
});

await test('VM-06',async(o,ok)=>{
  await sleep(Math.max(0,DEF.from.getTime()-Date.now()+50));
  o.at={before:await inForce(A,new Date(DEF.from.getTime()-1)),first:await inForce(A,DEF.from),later:await inForce(A,new Date(DEF.from.getTime()+1e9))};
  ok(o.at.before===null&&o.at.first?.length===1&&o.at.first[0]===DEF.definition_id&&o.at.later?.[0]===DEF.definition_id,'in force from its first moment, and not before');
  ok((await kinds('maker1',A,'DEFINITION'))[0].state==='IN_FORCE','the read says so');
  const plant=async(X,over)=>{const id=uuid();await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
    await tx`INSERT INTO pol.registered_definition (id,tenant_id,family_key,version_key,scope_id,schema_version,definition_artifact_id,definition_hash,approval_id,effective_from,effective_to)
      VALUES (${id},${X.T},${over.family??FAM},${over.version??ACT+'/'+(over.n??1)},${X.R},${over.schema??SCHEMA},${uuid()},${hex('d')},${uuid()},${over.from},${over.to??null})`;});return id;};
  const t=d=>new Date(Date.UTC(2026,0,d));
  await plant(C,{schema:'0.11-part02-e10-design-candidate',version:REG+'/1',from:t(1)});await plant(C,{family:'APPROVAL',version:'x/1',from:t(1)});
  o.other_schema=await inForce(C,t(5));ok(o.other_schema===null,'a method of another schema is not a valuation method');
  const one1=await plant(C,{n:1,from:t(1),to:t(10)}),two=await plant(C,{n:2,from:t(8)});
  o.window=[(await inForce(C,t(5)))?.join(),(await inForce(C,t(9)))?.join(),(await inForce(C,t(10)))?.join()];
  ok(o.window[0]===one1&&o.window[1]===[one1,two].join()&&o.window[2]===two,'the end is not part of the window; two in force are both named');
  ok(!(await inForce(B,new Date())),'another workspace has none');
  const c=await kinds('maker1',C,'DEFINITION');o.c=c.map(r=>r.version_key+' '+r.state).sort();ok(o.c.join()===[ACT+'/1 ENDED',ACT+'/2 IN_FORCE'].join(),'the read lists valuation methods only, the ended one as ended');
  ok(one(await kinds('maker1',C,'SCHEMA')).version_key===ACT+'/3','the next version counts them all');
});

await test('VM-07',async(o,ok)=>{
  // world c adopted a setting through the real pipeline: its reviewers decide, not the default route
  const p=await paper(C,ACT+'/3'),q=await request(C,p),st=one(await admin`SELECT * FROM pol.approval_stage_assignment WHERE request_id=${q.request_id}`);o.setting={required:q.required_reviewers,policy:st.policy_version_id===worlds.extra.policy.policyVersionId};
  ok(q.required_reviewers===2&&st.default_route_id===null&&o.setting.policy,'a workspace with a setting: the setting\'s two reviewers');
  const asked=async()=>one((await kinds('maker1',C,'REQUEST')).filter(r=>r.id===q.request_id));
  await review('rev1',C,q.request_id);o.one_of_two=(await asked()).approval_id;ok(o.one_of_two===null,'one of two votes is no approval to register on');
  const last=await review('rev2',C,q.request_id);ok(last.request_status==='APPROVED'&&(await asked()).approval_id!==null,'the second vote is');
  o.setting_registers=await refusal(()=>register(C,last.review_id));ok(o.setting_registers==='23514:method_version_overlaps_an_applicable_version','an approval of the setting is taken; only the planted version in force stops it');
  // world b: approved on the default route, then a setting is adopted (planted: only its effect here is the subject)
  const pb=await paper(B,ACT+'/1'),qb=await request(B,pb),d=await review('rev1',B,qb.request_id),pb2=await paper(B,ACT+'/2');
  await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`INSERT INTO pol.settings_adoption (id,tenant_id,scope_id,action_key,publication_id,assigned_scope_id,assignment_digest,adopted_by,authority_decision_id,observed_at)
    VALUES (${uuid()},${B.T},${B.R},'ReserveHeadroom',${uuid()},${B.R},${hex('a')},${P.adopter},${uuid()},'1')`;});
  o.superseded=await refusal(()=>register(B,d.review_id));ok(o.superseded.startsWith('55000:HELD: METHOD_APPROVAL_ROUTE_SUPERSEDED:'),'the default approval no longer registers');
  o.no_default=await refusal(()=>request(B,pb2));ok(o.no_default===ROUTE,'and there is no default route for a new request');
  ok((await admin`SELECT count(*)::int n FROM pol.registered_definition WHERE tenant_id=${B.T}`)[0].n===0,'nothing was registered');
});

await test('VM-08',async(o,ok)=>{
  const p=await paper(A,ACT+'/2'),q=await request(A,p);
  o.open=one((await kinds('maker1',A,'REQUEST')).filter(r=>r.id===q.request_id)).approval_id;const d=await review('rev2',A,q.request_id);
  o.overlap=await refusal(()=>register(A,d.review_id));ok(o.overlap==='23514:method_version_overlaps_an_applicable_version','a second version in the same time is refused');
  const p1=await paper(A,ACT+'/1');o.same=await refusal(()=>request(A,p1));ok(o.same==='23505:method_version_already_registered','a version exists once');
  const [{a}]=await admin`SELECT approval_id a FROM pol.registered_definition WHERE id=${DEF.definition_id}`;o.used=await refusal(()=>register(A,a));ok(o.used==='23505:approval_already_consumed','an approval registers once');
});

await test('VM-09',async(o,ok)=>{
  // only the right to record a proof is enough to read; an expired paper says so
  await A.grant('nob','RecordEvidence');ok((await read('nob',A)).length>5,'the person who records the proof reads it');
  const ex=await paper(A,ACT+'/9');await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await tx`UPDATE ops.evidence_intent SET recorded_at=recorded_at-interval '1 hour',expires_at=recorded_at-interval '1 minute' WHERE id=${ex.intent}`;});
  ok(one((await kinds('maker1',A,'PAPER')).filter(r=>r.id===ex.artifact)).state==='EXPIRED','an expired paper is not ready');
  o.context=await as('maker1',async tx=>{await tx`SELECT set_config('c10.aud_tenant','before',true)`;await tx`SELECT * FROM api.ui_method_definitions(${S('maker1')},${A.T}::uuid,${A.R}::uuid)`;
    return (await tx`SELECT current_setting('c10.aud_tenant',true) v`)[0].v;});ok(o.context==='before','the read leaves the audit context as it found it');
  o.unbound=await refusal(()=>H.unbound(tx=>tx`SELECT * FROM api.ui_method_definitions(${S('maker1')},${A.T}::uuid,${A.R}::uuid)`));ok(o.unbound!=='OK','without the signed subject no read');
  o.nob=await refusal(()=>read('other',A));o.plain=await refusal(()=>read('plain',A));ok(o.nob===AUTH&&o.plain===AUTH,'no right, no read');
  o.who={};for(const k of ['maker','maker1','checker','registrar'])o.who[k]=(await read(k,A)).length;ok(Object.values(o.who).every(n=>n===o.who.maker&&n>5),'the owner, the maker and the two platform people see the same path');
  o.outside=[await refusal(()=>read('checker',B)),await refusal(()=>read('maker1',A,uuid())),await refusal(()=>read('maker1',A,B.R)),await refusal(()=>read('maker',A,LOW))];ok(o.outside.every(x=>x===AUTH),'a platform grant opens no workspace the person is not a member of; only the root scope');
  const b=await read('maker1',B);o.b=b.map(r=>r.kind).sort();const own=(await admin`SELECT id FROM ops.evidence_artifact WHERE tenant_id=${B.T} UNION ALL SELECT id FROM pol.action_request WHERE tenant_id=${B.T} UNION ALL SELECT ${REL[B.T]}::uuid`).map(r=>r.id);
  ok(b.length===5&&b.every(r=>r.kind==='SCHEMA'||own.includes(r.id)),'another workspace shows its own rows only');
  ok(!JSON.stringify(await read('maker',A)).includes('MOVING_AVERAGE'),'the document itself is not in the list');
});
notRun('VM-10','Not possible in this suite',['the opening, the receipt and the direct purchase on a definition made this way: the slice 1 test of C10-FLOW and the suite of each command','another valuation method: Q-077']);
// the native route serves every method of a command, with the five fields of its document and no valuation: the recipe's and the transform's (K-157 (3))
await test('VM-11',async(o,ok)=>{
  for(const [action,schema,handler] of [['PublishRecipeBOM','c10.recipe-method/1','api.publish_recipe_bom'],['TransformLot','c10.transform-method/1','api.transform_lot']]){
    const version=action+'/1',body={family_key:FAM,action_key:action,version_key:version,handler_key:handler,schema_version:schema};
    o[action+'_with_valuation']=await refusal(()=>paper(A,version,{...body,method:'MOVING_AVERAGE'}));ok(o[action+'_with_valuation']===INVALID,action+': its document names no valuation');
    const p=await paper(A,version,body),d1=new Date(Date.now()+3600000);
    const ev=await as('maker1',tx=>tx`SELECT * FROM api.record_evidence(${S('maker1')},${A.T}::uuid,${A.R}::uuid,'aud.release_identity',${REL[A.T]}::uuid,'SYNTH-STAGING',${p.hash}::text,${'vm-'+uuid().slice(0,8)}::text,'PASS'::text,${p.artifact}::uuid,${key('proof')}::text)`.then(one));
    const [{d:digest}]=await admin`SELECT api._capability_request_digest(${action},${handler},${schema},'{}'::uuid[],${ev.evidence_receipt_id}::uuid,${A.T}::uuid)::text d`;
    const rv=await as('checker',tx=>tx`SELECT * FROM api.review_capability_registration(${S('checker')},${digest}::text,'APPROVE'::text,'synthetic capability review'::text,${d1}::timestamptz,${key('cap-review')}::text)`.then(one));
    await as('registrar',tx=>tx`SELECT * FROM api.register_capability(${S('registrar')},${action}::text,${handler}::text,${schema}::text,'{}'::uuid[],${ev.evidence_receipt_id}::uuid,${A.T}::uuid,${rv.review_id}::uuid,${key('cap')}::text)`.then(one));
    const q=await request(A,p,{action,schema}),d=await review('rev1',A,q.request_id),r=await register(A,d.review_id,{from:new Date(Date.now()+300)});await sleep(500);
    const f=await admin`SELECT d.id FROM pol.registered_definition d WHERE d.tenant_id=${A.T} AND d.family_key='method_version_ref' AND d.schema_version=${schema} AND d.effective_from<=now() AND (d.effective_to IS NULL OR d.effective_to>now())`;
    ok(f.length===1&&f[0].id===r.definition_id,action+': requested, reviewed by one other person, registered and in force');}
  ok((await inForce(A,new Date()))?.join()===DEF.definition_id,'the stock keeps its one valuation method');
});

await finish('b04_vm_postgres');
