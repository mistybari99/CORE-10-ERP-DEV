// B03 catch-up Q-D-063-D37 (MC04 final ruling 2026-12-11 section 3 Q-D, D37 ACCEPT-MODIFIED; H-17, card #115), receipt key b03_d37_postgres.
// Real PostgreSQL, an ACTUAL restricted LOGIN role, SYNTHETIC data only (demo sensitive values, no personal data), a throwaway database.
//   D37-01  authority before any field-specific capture refusal: a sensitive value on a form of the tenant is refused 42501 'authority held'
//           to a tenant member without the CaptureOccurrence grant, exactly as to an outsider, for a known and an unknown form alike, nothing
//           written; a granted member still meets the sensitive-value hold (55000 CAPTURE_SENSITIVE_FACT_HELD), nothing written. Pinned as
//           disclosed (111 header a, the C21-FF-16 rule): an actor granted only at the tenant root gets 42501 for a known form at an ENTITY
//           leaf and 23503 for an unknown form.
//           That distinction never crosses tenants (control ruling H-16.17): a form version of another tenant answers exactly as an unknown id,
//           for a grantee of either tenant, and an actor with no grant in the tenant gets the same 42501 for it.
//   D37-02  the 5 s publish grace cannot supersede a capture already made: a later revision whose effective_from is at or before the
//           occurred_at of a capture on an earlier revision of the same form is refused 23514 form_effective_from_before_capture, nothing
//           written; one that starts after it is accepted. Publish and capture serialize on the form's advisory lock: a publish waits for
//           an uncommitted capture (then refused), and a capture waits for an uncommitted publish (then 23514 form_superseded).
//   D37-03  ENUM fields of a form: allowed_values is required and non-empty, each item has the ENUM value pattern of a captured fact
//           (^[A-Za-z0-9_.:/-]{1,160}$), and allowed_values is refused on any other kind: 23514 form_request_invalid (the private publisher
//           and the C/84 request validation alike); a well-formed ENUM form is accepted.
//   D37-04  the duplicate lookup of CaptureOccurrence (tenant, form version, identity hash, first by created_at, id) has its own partial
//           index on ops.command_receipt, and the planner answers the lookup from it with the body's parameter types (uuid, text, bpchar).
// Usage: node tests/b03-d37-postgres.mjs local <unix-socket-dir> <database>
import {setTimeout as sleep} from 'node:timers/promises';
import {harness,uuid,one,refusal,AUTH} from './lib-b03.mjs';

const H=await harness('d37',['adm','nob','bown']);
const {admin,S,key,as,nw,test,setup,finish}=H;
const empty=c=>Object.keys(c).length===0;
const call=fn=>(who,X,req,ik,conn)=>as(who,tx=>tx.unsafe(`SELECT * FROM api.${fn}($1,$2::uuid,$3::jsonb,$4)`,[S(who),X.T,req,ik]).then(one),conn);
const pubForm=call('publish_form_version'),capture=call('capture_occurrence');
const synth=(T,req,db=admin)=>db`SELECT * FROM api._publish_synthetic_form_version(${T}::uuid,${admin.json(req)}::jsonb)`.then(one);
const hash=async j=>one(await admin`SELECT api._payload_hash(${admin.json(j)}::jsonb) h`).h;
const field=(k,kind,x={})=>({key:k,kind,label_key:'b03.form.'+k,required:false,sensitive:false,...x});
const FIELDS=()=>[field('qty','DECIMAL',{required:true,precision:3}),field('lot','KEY',{required:true}),field('note','TEXT'),
  field('grade','ENUM',{allowed_values:['A','B']}),field('secret','TEXT',{sensitive:true})];
const SCHEMA=(fields=FIELDS())=>({schema_version:'synthetic-form-v1',fields,print_template_version_id:uuid(),allowed_action_keys:['CaptureOccurrence'],identity_keys:['lot']});
const iso=ms=>new Date(ms).toISOString();
const V=(o={})=>Object.entries({qty:['DECIMAL','1.5'],lot:['KEY','LOT-'+uuid().slice(0,8)],...o}).map(([k,[kind,value]])=>({key:k,kind,value}));
const SECRET={secret:['TEXT','synthetic demo secret']};
// every session blocked on an advisory lock held by the backend `pid` (observed, never inferred from delay)
const blockedBy=pid=>admin`SELECT count(DISTINCT l.pid)::int n FROM pg_locks l WHERE NOT l.granted AND l.locktype='advisory' AND ${pid}::int=ANY(pg_blocking_pids(l.pid))`.then(r=>r[0].n);
const waitBlocked=async pid=>{for(let i=0;i<300;i++){if(await blockedBy(pid)>0)return true;await sleep(15);}return false;};
// an ENTITY leaf of a current legal entity (the b03-s4w / c21ff pattern)
const entityLeaf=async X=>{const E=uuid(),id=uuid();
  await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
    VALUES (${E},${X.T},1,now(),now(),'Synthetic legal entity',NULL,'XTS','ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '30 days')`;
  await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${id},${X.T},'ENTITY',${E},now()-interval '1 day')`;
  return id;};

let A,B;
try{
({A,B}=await setup({A:['adm','nob'],B:['bown']}));
await A.grant('adm','CaptureOccurrence');await A.grant('adm','PublishFormVersion');await B.grant('bown','CaptureOccurrence');
const m=await H.normalMode();
const formReq=(x={})=>({form_id:uuid(),schema_version:'synthetic-form-v1',field_schema:SCHEMA(),scope_id:A.R,effective_from:iso(Date.now()-1000),...x});
const form=async(x={})=>{const q=formReq(x);const f=await synth(A.T,q);return {q,f,id:f.form_version_id,schema:q.field_schema,form_id:q.form_id};};
const req=async(F,x={},v=V())=>({form_version_id:F.id,origin_id:'paper-'+uuid().slice(0,8),occurred_at:iso(Date.now()),
  actual_facts:{form_schema_version_id:F.id,values:v,form_hash:await hash(F.schema)},evidence_ids:[],...x});

await test('D37-01',async(o,ok)=>{
  o.optional=m.optional;
  const F=await form();
  const known=await req(F,{},V(SECRET)),unknown={...known,form_version_id:uuid()};
  for(const [n,who,q] of [['member_without_grant_known_form','nob',known],['member_without_grant_unknown_form','nob',unknown],
                          ['outsider_known_form','bown',known],['outsider_unknown_form','bown',unknown]]){
    const r=await nw(()=>capture(who,A,q,key(n)));o[n]=r.out;
    ok(r.out===AUTH,n+': the same 42501 authority held');ok(empty(r.changed),n+': nothing written');}
  const plain=await nw(async()=>capture('nob',A,await req(F),key('plain')));o.member_without_grant_plain=plain.out;
  ok(plain.out===AUTH&&empty(plain.changed),'member without the grant, no sensitive value: 42501');
  const g=await nw(()=>capture('adm',A,known,key('granted')));o.granted_member=g.out;
  ok(g.out.startsWith('55000:HELD: CAPTURE_SENSITIVE_FACT_HELD: ')&&g.out.includes('OD-A8'),'granted member: the sensitive-value hold, with its re-entry');
  ok(empty(g.changed),'granted member: nothing written');
  const fine=await capture('adm',A,await req(F),key('fine'));o.granted_plain=fine.state;ok(fine.state==='CAPTURED','granted member, no sensitive value: CAPTURED');
  // disclosed, not closed (111 header a): adm holds CaptureOccurrence at the tenant root only
  const L=await form({scope_id:await entityLeaf(A)});
  const leaf=await nw(async()=>capture('adm',A,await req(L,{},V(SECRET)),key('leaf')));o.root_grantee_leaf_form=leaf.out;
  const unk=await nw(async()=>capture('adm',A,{...await req(L),form_version_id:uuid()},key('leafu')));o.root_grantee_unknown_form=unk.out;
  ok(leaf.out===AUTH&&empty(leaf.changed),'root-only grantee, known form at a leaf: 42501, nothing written');
  ok(unk.out==='23503:form_version_unknown'&&empty(unk.changed),'root-only grantee, unknown form: 23503 (disclosed, the C21-FF-16 rule)');
  // control ruling H-16.17 (PR #116, 2026-12-19): the distinction never crosses tenants. A form version of ANOTHER tenant answers exactly
  // as an unknown id, in both directions, and an actor with no grant in the tenant gets 42501 for both.
  const qB=formReq({scope_id:B.R}),FB=await synth(B.T,qB),fb={id:FB.form_version_id,schema:qB.field_schema};
  const otherA={...await req(L),form_version_id:fb.id},unkA={...await req(L),form_version_id:uuid()};
  const xa=await nw(()=>capture('adm',A,otherA,key('xa'))),ua=await nw(()=>capture('adm',A,unkA,key('ua')));
  o.root_grantee_other_tenant_form=xa.out;o.root_grantee_unknown_form_again=ua.out;
  ok(xa.out==='23503:form_version_unknown'&&xa.out===ua.out,'tenant A grantee, a form version of tenant B: the same 23503 as an unknown id');
  ok(empty(xa.changed)&&empty(ua.changed),'tenant A grantee, other tenant or unknown form: nothing written');
  const reqB=async(x={})=>({...await req(fb),...x});
  const xb=await nw(async()=>capture('bown',B,await reqB({form_version_id:F.id}),key('xb'))),ub=await nw(async()=>capture('bown',B,await reqB({form_version_id:uuid()}),key('ub')));
  o.other_side_grantee_tenant_a_form=xb.out;o.other_side_grantee_unknown_form=ub.out;
  ok(xb.out==='23503:form_version_unknown'&&xb.out===ub.out,'tenant B grantee, a form version of tenant A: the same 23503 as an unknown id');
  ok(empty(xb.changed)&&empty(ub.changed),'tenant B grantee, other tenant or unknown form: nothing written');
  const okB=await capture('bown',B,await reqB(),key('okb'));o.other_side_own_form=okB.state;
  ok(okB.state==='CAPTURED','tenant B grantee, its own form: CAPTURED (the control)');
  for(const [n,who,q] of [['member_without_grant_other_tenant_form','nob',otherA],['outsider_other_tenant_form','bown',otherA]]){
    const r=await nw(()=>capture(who,A,q,key(n)));o[n]=r.out;
    ok(r.out===AUTH&&empty(r.changed),n+': no grant in the tenant, the same 42501 authority held, nothing written');}
});

await test('D37-02',async(o,ok)=>{
  // (a) committed capture, then a back-dated later revision. The capture is dated 3 s ahead (inside its 5 s future grace), so every
  // effective_from below lies in the future and the publish grace (5 s into the past) cannot refuse it however slow the runner is.
  const F=await form({effective_from:iso(Date.now()-4000)});
  const c1=await req(F,{occurred_at:iso(Date.now()+3000)});const r1=await capture('adm',A,c1,key('c1'));o.capture=r1.state;
  const back=await nw(()=>synth(A.T,{...F.q,field_schema:F.schema,effective_from:iso(Date.parse(c1.occurred_at)-1000)}));o.back_dated=back.out;
  ok(r1.state==='CAPTURED'&&back.out==='23514:form_effective_from_before_capture','a revision starting before a capture on the earlier revision: 23514');
  ok(empty(back.changed),'refused revision: nothing written');
  const same=await nw(()=>synth(A.T,{...F.q,effective_from:c1.occurred_at}));o.same_instant=same.out;
  ok(same.out==='23514:form_effective_from_before_capture'&&empty(same.changed),'a revision starting at the capture instant: 23514');
  const later=await nw(async()=>{const x=await synth(A.T,{...F.q,effective_from:iso(Date.parse(c1.occurred_at)+1)});return 'revision '+x.revision;});
  o.after_capture=later.out;ok(later.out==='revision 2'&&later.changed['ops.paper_form_version']===1,'a revision starting after the capture: accepted');
  const replay=await capture('adm',A,c1,key('c1'));o.capture_replay=replay.replayed;ok(replay.replayed===true,'the earlier capture still replays');
  // (b) an uncommitted capture holds the form: the publish waits, then sees it and is refused
  const G=await form({effective_from:iso(Date.now()-4000)});
  let pending,waited;
  const cap=await as('adm',async tx=>{
    const q=await req(G,{occurred_at:iso(Date.now()+3000)});const x=one(await tx.unsafe('SELECT * FROM api.capture_occurrence($1,$2::uuid,$3::jsonb,$4)',[S('adm'),A.T,q,key('cb')]));
    const pid=one(await tx`SELECT pg_backend_pid() p`).p;
    pending=refusal(()=>synth(A.T,{...G.q,effective_from:iso(Date.parse(q.occurred_at)-500)}));
    waited=await waitBlocked(pid);return x.state;});
  o.capture_then_publish={capture:cap,publish_waited:waited,publish:await pending};
  ok(cap==='CAPTURED'&&waited,'the publish waited on the uncommitted capture');
  ok(o.capture_then_publish.publish==='23514:form_effective_from_before_capture','then refused: the capture is seen');
  // (c) an uncommitted publish holds the form: the capture waits, then sees the later revision
  const K=await form({effective_from:iso(Date.now()-4000)});
  let pc,cw;
  const before=await H.census();
  await admin.begin(async tx=>{
    const x=await synth(A.T,{...K.q,effective_from:iso(Date.now()-1000)},tx);o.publish_revision=Number(x.revision);
    const pid=one(await tx`SELECT pg_backend_pid() p`).p;
    pc=refusal(async()=>capture('adm',A,await req(K),key('cc')).then(r=>r.state));
    cw=await waitBlocked(pid);});
  o.publish_then_capture={capture_waited:cw,capture:await pc};
  const delta=H.delta(before,await H.census());o.publish_then_capture_changed=delta;
  ok(o.publish_revision===2&&cw,'the capture waited on the uncommitted publish');
  ok(o.publish_then_capture.capture==='23514:form_superseded','then refused: the later revision is in force at its occurred_at');
  ok(!delta['ops.occurrence']&&!delta['ops.command_receipt']&&delta['ops.paper_form_version']===1,'only the revision committed');
});

await test('D37-03',async(o,ok)=>{
  const bad={
    enum_without_values:field('grade','ENUM'),
    enum_empty_values:field('grade','ENUM',{allowed_values:[]}),
    enum_value_with_space:field('grade','ENUM',{allowed_values:['A','B C']}),
    enum_value_too_long:field('grade','ENUM',{allowed_values:['A','x'.repeat(161)]}),
    enum_value_non_ascii:field('grade','ENUM',{allowed_values:['A','ক']}),
    values_on_text:field('note','TEXT',{allowed_values:['A']}),
    values_on_key:field('lot2','KEY',{allowed_values:['A']})};
  for(const [n,f] of Object.entries(bad)){
    const fields=[...FIELDS().filter(x=>x.key!==f.key),f];
    const r=await nw(()=>synth(A.T,formReq({field_schema:SCHEMA(fields)})));o[n]=r.out;
    ok(r.out==='23514:form_request_invalid'&&empty(r.changed),n+': refused 23514, nothing written');}
  const c84=await nw(()=>pubForm('adm',A,formReq({field_schema:SCHEMA([...FIELDS().filter(x=>x.key!=='grade'),bad.enum_without_values])}),key('c84')));
  o.c84_request=c84.out;ok(c84.out==='23514:form_request_invalid'&&empty(c84.changed),'C/84 request validation refuses it too (before its print-mapping hold)');
  const good=[...FIELDS().filter(x=>x.key!=='grade'),field('grade','ENUM',{allowed_values:['A','B.1','c:d/e-f_g','x'.repeat(160)]})];
  const G={...(await form({field_schema:SCHEMA(good)}))};o.well_formed=G.id?'OK':'missing';ok(Boolean(G.id),'a well-formed ENUM form is accepted');
  const inList=await capture('adm',A,await req(G,{},V({grade:['ENUM','c:d/e-f_g']})),key('in'));o.in_list=inList.state;
  const notIn=await refusal(async()=>capture('adm',A,await req(G,{},V({grade:['ENUM','Z']})),key('out')));o.not_in_list=notIn;
  ok(inList.state==='CAPTURED'&&notIn==='23514:capture_facts_invalid','a listed value is captured, an unlisted one refused');
});

await test('D37-04',async(o,ok)=>{
  const ix=await admin`SELECT c.relname n,pg_get_indexdef(i.indexrelid) d,pg_get_expr(i.indpred,i.indrelid) p FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
    WHERE i.indrelid='ops.command_receipt'::regclass AND pg_get_expr(i.indpred,i.indrelid) LIKE '%CaptureOccurrence%'`;
  o.indexes=ix;
  ok(ix.length===1&&ix[0].n==='command_receipt_capture_identity_idx','one partial capture index on ops.command_receipt');
  ok(ix.length===1&&/\(tenant_id, \(\(result_projection ->> 'form_version_id'::text\)\), \(\(result_projection ->> 'identity_hash'::text\)\), created_at, id\)/.test(ix[0].d),'its keys: tenant, form version, identity hash, created_at, id');
  // the body's lookup as a generic plan over its own parameter types: p_tenant uuid, f.id::text, idh char(64)
  const plan=await admin.begin(async tx=>{await tx`SET LOCAL enable_seqscan=off`;await tx`SET LOCAL plan_cache_mode=force_generic_plan`;
    await tx.unsafe(`PREPARE d37_lookup(uuid,text,bpchar) AS SELECT c.occurrence_id FROM ops.command_receipt c WHERE c.tenant_id = $1 AND c.action_key = 'CaptureOccurrence'
      AND c.result_projection->>'form_version_id' = $2 AND c.result_projection->>'identity_hash' = $3 ORDER BY c.created_at, c.id LIMIT 1`);
    const p=(await tx.unsafe(`EXPLAIN (FORMAT JSON) EXECUTE d37_lookup('${A.T}','${uuid()}','${'0'.repeat(64)}')`))[0]['QUERY PLAN'];
    await tx.unsafe('DEALLOCATE d37_lookup');return p;});
  o.plan=JSON.stringify(plan).match(/"Node Type":"[^"]+"|"Index Name":"[^"]+"/g);
  ok(JSON.stringify(plan).includes('"Index Name":"command_receipt_capture_identity_idx"'),'the duplicate lookup is answered from the index');
  const body=one(await admin`SELECT prosrc FROM pg_proc WHERE oid='api.capture_occurrence(text,uuid,jsonb,text)'::regprocedure`).prosrc;
  o.lookup_in_body=body.includes("c.result_projection->>'form_version_id' = f.id::text")&&body.includes("c.result_projection->>'identity_hash' = idh")&&body.includes('ORDER BY c.created_at, c.id LIMIT 1');
  ok(o.lookup_in_body,'CaptureOccurrence still looks the first occurrence up by those keys');
});
}catch(e){H.OUT.setup={status:'FAIL',failed:['exception: '+(e?.message??e)]};}
await finish('b03_d37_postgres');
