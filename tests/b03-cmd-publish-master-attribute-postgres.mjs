// B03 catch-up Q-D-060-C168 (migration 112, card #117): C/168 PublishMasterAttribute through the ACTUAL native 052 review-bound request
// (receipt key b03_cmd-publish-master-attribute_postgres). Real PostgreSQL, an ACTUAL restricted LOGIN role, SYNTHETIC data only, a throwaway
// database. Source: MC04 final ruling 2026-12-11 section 3 Q-D (060 C/168 ACCEPT-MODIFIED, BUILD-NOW S2-C168); governance/B03.json
// predecessor_bridge Q-D-060-C168 and command_tests.PublishMasterAttribute.
//   C-01  structure and registry: mdm.attribute_version has no attribute_version_unadmitted CHECK, carries synthetic_marker_id NOT NULL (FK
//         foundation.synthetic_isolation_marker), UNIQUE (tenant, schema, scope, version) and (..., effective_from), version >= 1; the
//         definer reads and writes it only under the live marker (RLS); K-1 PublishMasterAttribute SUPPORTED (112), K-5 MANDATORY (112);
//         the writer is SECURITY DEFINER, owned by c10_definer, executable by c10_app_writer only (no PUBLIC).
//   C-02  unarmed: 55000 ATTRIBUTE_PUBLICATION_SYNTHETIC_ONLY after validation, before authority, nothing written; invalid first (23514).
//   C-03  positive (proven native review and supported branch only): a typed C/5 request, C/7 reviews to the quorum (rev1, rev2), the
//         requester (synthetic curator) adopts it inside the writer: ONE ACTIVE attribute version 1 under the live marker, COMMITTED receipt
//         bound to the request and the version, consumption, request ADOPTED, audit. Idempotency: same key replays (only authority decisions
//         change); same key with another payload 23505; a later approved publication of the same schema and scope is version 2.
//   C-04  refusal (no proven native review, or an unsupported branch), each with nothing written: incomplete quorum 23514
//         request_not_approved; unknown review 42501; reused approval 23505 request_already_adopted; another action's approval 42501
//         adopt_action_mismatch; payload other than the approved one 23514 adopt_effect_digest_mismatch; subject_kind other than the schema's
//         entity_kind, a scope other than the schema's, an effective_from before the schema's, or not after the previous version 23514;
//         unknown schema 23503.
//   C-05  negative, each with nothing written: unauthorized (no PublishMasterAttribute grant) 42501, another member adopting the request
//         42501 adopter_not_requester, cross-tenant (the review of tenant A called for tenant B) 42501, unbound 42501, invalid payload 23514
//         (extra key, bad kind, an instant without an offset, a non-string field); a direct owner insert 55000 ATTRIBUTE_VERSION_PRODUCER_ONLY.
//   C-06  the standard HELD -> SUPPORTED path (control ruling K-130): iam._promote_grantable_action is SECURITY INVOKER, owned by the
//         migration owner, not executable by PUBLIC or any c10_* role; the registry guard preserve_grantable_action is enabled afterwards
//         and a plain UPDATE of the registry is still refused; iam.grantable_action_history holds exactly the 112 row for
//         PublishMasterAttribute (HELD 060 -> SUPPORTED 112) and is itself append-only, forced row security, no PUBLIC, SELECT to c10_definer;
//         promoting a non-HELD key, an unknown key, a wrong handler or a wrong from-migration refuses 55000 with nothing written and the
//         guard still enabled.
// Usage: node tests/b03-cmd-publish-master-attribute-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,one,refusal,UNBOUND,AUTH,ROUTE_MEMBERS} from './lib-b04.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';

const H=await harness('b03c168',['curator','cur2','nogrant']);
const {admin,S,key,as,unbound,census,delta,nw,test,setup,finish}=H;
const empty=c=>Object.keys(c).length===0;
const onlyDecisions=c=>Object.keys(c).every(k=>k==='iam.scope_decision');
const iso=d=>new Date(d).toISOString().replace(/\.\d+Z$/,'Z');
const future=(ms=3_600_000)=>iso(Math.ceil((Date.now()+ms)/1000)*1000);
const until=()=>new Date(Date.now()+86_400_000);
const SYNTH_ONLY='55000:HELD: ATTRIBUTE_PUBLICATION_SYNTHETIC_ONLY: PublishMasterAttribute writes mdm.attribute_version only under a live synthetic isolation context (DEMO, 112; no consumer of mdm.attribute_version exists outside the synthetic context, 060 re-entry); a real attribute publication is Operational Activation';
const PRODUCER_ONLY='55000:HELD: ATTRIBUTE_VERSION_PRODUCER_ONLY: mdm.attribute_version is produced only by the native PublishMasterAttribute writer (api.publish_master_attribute, an adopted 052 typed request) under the live synthetic marker (112, MC04 final ruling 2026-12-11 Q-D)';

// a typed request needs the tenant root's published review route (036 pol.review_route): the B02 restricted policy pipeline publishes
// and adopts it at A's root BEFORE the key pin (as tests/b04-s1-postgres.mjs does)
const worlds=await setup({a:[...ROUTE_MEMBERS,'curator','cur2','nogrant'],b:[...ROUTE_MEMBERS,'curator']},{beforePin:async o=>({route:await H.routePolicy(o.a,'PostJournal')})});
const A=worlds.a,B=worlds.b;
for(const a of ['PublishMasterAttribute','DefineAttribute','DefineFiscalPeriod'])await A.grant('curator',a);
await A.grant('cur2','PublishMasterAttribute');await B.grant('curator','PublishMasterAttribute');
const REG=await refusal(()=>as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'PublishMasterAttribute'::text,'NONMONETARY'::text)`));
const REG_DEF=await refusal(()=>as('owner',tx=>tx`SELECT api.register_action(${S('owner')},${A.T}::uuid,${A.R}::uuid,'DefineFiscalPeriod'::text,'NONMONETARY'::text)`));

const reqAction=(who,action,payload,scope=A.R)=>as(who,tx=>tx`SELECT * FROM api.request_action(${S(who)},${A.T}::uuid,${scope}::uuid,${action}::text,${tx.json(payload)}::jsonb,
  'synthetic request'::text,'{}'::uuid[],NULL::bigint,${until()}::timestamptz,${key('ra')}::text)`.then(one));
const info=async id=>(await admin`SELECT r.version::int v, r.payload_hash::text h, s.id stage, s.stage_key sk, s.policy_version_id route
    FROM pol.action_request r JOIN pol.approval_stage_assignment s ON (s.tenant_id,s.request_id)=(r.tenant_id,r.id) WHERE r.id=${id} ORDER BY s.stage_order LIMIT 1`)[0];
const reviewT=async(who,id)=>{const i=await info(id);return as(who,tx=>tx`SELECT * FROM api.review_action(${S(who)},${A.T}::uuid,${id}::uuid,'APPROVE','synthetic review',
  '{}'::uuid[],${i.v}::bigint,${i.sk},${i.h},${i.route}::uuid,${i.stage}::uuid,${key('rv')})`.then(one));};
const approved=async(action,payload,who='curator')=>{const r=await reqAction(who,action,payload);await reviewT('rev1',r.request_id);const v=await reviewT('rev2',r.request_id);
  return {request:r.request_id,review:v.review_id};};
const publish=(who,req,k=key('pma'),T=A.T)=>as(who,tx=>tx`SELECT * FROM api.publish_master_attribute(${S(who)},${T}::uuid,${tx.json(req)},${k})`.then(one));
const counted=async f=>{const a=await census();const r=await f();return {r,changed:delta(a,await census())};};
// a synthetic attribute schema at A's root through the native DefineAttribute writer (055)
const SCHEMA_FROM=future(60_000);
const defineSchema=async(attrKey,ek='mdm.party')=>(await as('curator',tx=>tx`SELECT * FROM api.define_attribute(${S('curator')},${A.T}::uuid,${A.R}::uuid,${ek},${attrKey},
  'TEXT','internal',NULL::text[],NULL::text,NULL::integer,NULL::text,${SCHEMA_FROM}::timestamptz,NULL::bigint,${key('def')})`.then(one))).attribute_schema_id;

// ======================================================================== C-01 structure and registry
await test('C-01',async(o,ok)=>{
  const cons=(await admin`SELECT conname n, pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid='mdm.attribute_version'::regclass`).map(r=>r.n+' '+r.d);o.constraints=cons;
  ok(!cons.some(c=>c.startsWith('attribute_version_unadmitted')),'the 060 physical hold is gone');
  ok(cons.includes('attribute_version_number UNIQUE (tenant_id, attribute_schema_id, scope_id, version)'),'versions numbered per schema and scope');
  ok(cons.includes('attribute_version_start UNIQUE (tenant_id, attribute_schema_id, scope_id, effective_from)'),'one start per schema and scope');
  ok(cons.includes('attribute_version_first_is_one CHECK ((version >= 1))'),'version >= 1');
  ok(cons.some(c=>c.startsWith('attribute_version_synthetic_marker_id_fkey FOREIGN KEY (synthetic_marker_id) REFERENCES foundation.synthetic_isolation_marker(id)')),'marker FK');
  const [col]=await admin`SELECT attnotnull nn FROM pg_attribute WHERE attrelid='mdm.attribute_version'::regclass AND attname='synthetic_marker_id'`;ok(col?.nn===true,'synthetic_marker_id NOT NULL');
  const pol=(await admin`SELECT polname n, pg_get_expr(polqual,polrelid) q, pg_get_expr(polwithcheck,polrelid) c FROM pg_policy WHERE polrelid='mdm.attribute_version'::regclass ORDER BY 1`);o.policies=pol;
  ok(pol.length===2&&pol.every(p=>(p.q??p.c).includes('live_synthetic_marker()')),'definer select and insert bound to the live marker');
  o.k1=(await admin`SELECT state||':'||handler_migration r FROM iam.grantable_action WHERE action_key='PublishMasterAttribute'`)[0]?.r;ok(o.k1==='SUPPORTED:112','K-1 SUPPORTED (112)');
  o.k5=(await admin`SELECT work_class||':'||handler_migration r FROM sas.action_work_class WHERE action_key='PublishMasterAttribute'`)[0]?.r;ok(o.k5==='MANDATORY:112','K-5 MANDATORY (112)');
  const [f]=await admin`SELECT prosecdef d, proowner::regrole::text o, has_function_privilege('c10_app_writer',oid,'EXECUTE') app, has_function_privilege('public',oid,'EXECUTE') pub
    FROM pg_proc WHERE oid='api.publish_master_attribute(text,uuid,jsonb,text)'::regprocedure`;o.writer=f;
  ok(f.d&&f.o==='c10_definer'&&f.app&&!f.pub,'writer: definer, owned by c10_definer, app-executable, no PUBLIC');
  o.trigger_guard=(await admin`SELECT tgenabled e FROM pg_trigger WHERE tgname='preserve_grantable_action'`)[0]?.e;ok(o.trigger_guard==='O','K-1 history guard enabled again');
});

// ======================================================================== C-02 unarmed
const [{m:pre}]=await admin`SELECT foundation.live_synthetic_marker() AS m`;
await test('C-02',async(o,ok)=>{
  o.armed_before=Boolean(pre);ok(!pre,'the database is not armed yet');
  const req={attribute_schema_id:uuid(),subject_kind:'mdm.party',scope_id:A.R,effective_from:future(),review_id:uuid()};
  const bad=await nw(()=>publish('curator',{...req,extra:'x'}));o.invalid=bad.out;ok(bad.out==='23514:attribute_publication_request_invalid'&&empty(bad.changed),'invalid first: 23514');
  const r=await nw(()=>publish('curator',req));o.unarmed=r.out;ok(r.out===SYNTH_ONLY&&empty(r.changed),'unarmed: 55000 SYNTHETIC_ONLY before authority, nothing written');
});
const MK=pre??await provisionIsolation(admin,process.argv[4]);
const SCH=await defineSchema('synthetic_grade'),SCH_ITEM=await defineSchema('synthetic_colour','mdm.item_variant');
const pl=(o2={})=>({attribute_schema_id:SCH,subject_kind:'mdm.party',scope_id:A.R,effective_from:future(),...o2});

// ======================================================================== C-03 positive and idempotency
let V1;
await test('C-03',async(o,ok)=>{
  o.registered=REG;ok(REG==='OK','PublishMasterAttribute registered NONMONETARY at the tenant root');
  const p=pl();const ap=await approved('PublishMasterAttribute',p);const k=key('pma');
  const x=await counted(()=>publish('curator',{...p,review_id:ap.review},k));o.first=x.r;o.changed=x.changed;V1=x.r.subject_ref;
  ok(x.r.state==='ACTIVE'&&x.r.replayed===false&&JSON.stringify(x.r.evidence_ids)==='[]','ACTIVE version written, not a replay');
  ok(x.changed['mdm.attribute_version']===1&&x.changed['ops.command_receipt']===1&&x.changed['pol.review_intent_consumption']===1&&x.changed['aud.audit_record']===2,
    'one version, one receipt, one consumption, two audit rows (adoption, version)');
  const [v]=await admin`SELECT version::int v,attribute_schema_id s,subject_kind k,scope_id sc,effective_from f,review_id r,synthetic_marker_id m FROM mdm.attribute_version WHERE id=${V1}`;o.version=v;
  ok(v&&v.v===1&&v.s===SCH&&v.k==='mdm.party'&&v.sc===A.R&&iso(v.f)===p.effective_from&&v.r===ap.review&&v.m===MK,'version 1: schema, kind, scope, start, review, live marker');
  const [rc]=await admin`SELECT action_key,state,request_ref,effect_refs FROM ops.command_receipt WHERE id=${x.r.command_receipt_id}`;o.receipt=rc;
  ok(rc&&rc.action_key==='PublishMasterAttribute'&&rc.state==='COMMITTED'&&rc.request_ref===ap.request&&JSON.stringify(rc.effect_refs)===JSON.stringify([V1]),'COMMITTED receipt bound to the request and the version');
  o.request_state=(await admin`SELECT state FROM pol.action_request WHERE id=${ap.request}`)[0].state;ok(o.request_state==='ADOPTED','request ADOPTED');
  const [au]=await admin`SELECT count(*)::int n FROM aud.audit_record WHERE subject_table='mdm.attribute_version' AND subject_id=${V1} AND action_key='PublishMasterAttribute'`;ok(au.n===1,'audit row for the version');
  const y=await counted(()=>publish('curator',{...p,review_id:ap.review},k));o.replay=y.r;o.replay_changed=y.changed;
  ok(y.r.subject_ref===V1&&y.r.replayed===true&&y.r.command_receipt_id===x.r.command_receipt_id&&onlyDecisions(y.changed),'same key: replay, nothing written');
  const z=await nw(()=>publish('curator',{...p,effective_from:future(7_200_000),review_id:ap.review},k));o.changed_payload=z.out;
  ok(z.out==='23505:idempotency_key_reused_with_different_payload'&&empty(z.changed),'same key, changed payload: 23505');
  const p2=pl({effective_from:future(10_800_000)});const a2=await approved('PublishMasterAttribute',p2);
  const s=await counted(()=>publish('curator',{...p2,review_id:a2.review}));o.second=s.r;
  const [v2]=await admin`SELECT version::int v FROM mdm.attribute_version WHERE id=${s.r.subject_ref}`;
  ok(s.changed['mdm.attribute_version']===1&&v2?.v===2,'a later approved publication of the same schema and scope is version 2; version 1 is unchanged');
  o.v1_unchanged=(await admin`SELECT count(*)::int n FROM mdm.attribute_version WHERE id=${V1} AND version=1`)[0].n;ok(o.v1_unchanged===1,'version 1 still as written');
});

// ======================================================================== C-04 refusals: no proven native review, unsupported branch
await test('C-04',async(o,ok)=>{
  const half=pl({effective_from:future(14_400_000)});const hr=await reqAction('curator','PublishMasterAttribute',half);const hv=await reviewT('rev1',hr.request_id);
  const na=await nw(()=>publish('curator',{...half,review_id:hv.review_id}));o.not_approved=na.out;ok(na.out==='23514:request_not_approved'&&empty(na.changed),'incomplete quorum: 23514');
  const ur=await nw(()=>publish('curator',{...pl(),review_id:uuid()}));o.unknown_review=ur.out;ok(ur.out===AUTH&&empty(ur.changed),'unknown review: 42501');
  const p=pl({effective_from:future(18_000_000)});const ap=await approved('PublishMasterAttribute',p);
  await publish('curator',{...p,review_id:ap.review});
  const reuse=await nw(()=>publish('curator',{...p,review_id:ap.review}));o.reused=reuse.out;ok(reuse.out==='23505:request_already_adopted'&&empty(reuse.changed),'an adopted approval is never used again');
  o.registered_other=REG_DEF;
  const oth=pl({effective_from:future(21_600_000)});const oa=await approved('DefineFiscalPeriod',oth);
  const am=await nw(()=>publish('curator',{...oth,review_id:oa.review}));o.action_mismatch=am.out;ok(REG_DEF==='OK'&&am.out==='42501:adopt_action_mismatch'&&empty(am.changed),'an approval of another action is refused');
  const dp=pl({effective_from:future(25_200_000)});const da=await approved('PublishMasterAttribute',dp);
  const dm=await nw(()=>publish('curator',{...dp,effective_from:future(25_260_000),review_id:da.review}));o.digest=dm.out;
  ok(dm.out==='23514:adopt_effect_digest_mismatch'&&empty(dm.changed),'not the approved payload: 23514');
  const branch=async(n,payload,want)=>{const b=await approved('PublishMasterAttribute',payload);const r=await nw(()=>publish('curator',{...payload,review_id:b.review}));
    o['branch_'+n]=r.out;ok(r.out===want&&empty(r.changed),`${n}: ${want}`);};
  await branch('kind_mismatch',pl({subject_kind:'mdm.item_variant',effective_from:future(28_800_000)}),'23514:attribute_publication_branch_unsupported');
  await branch('scope_mismatch',pl({attribute_schema_id:SCH_ITEM,subject_kind:'mdm.item_variant',scope_id:uuid(),effective_from:future(28_800_000)}),'23514:attribute_publication_branch_unsupported');
  await branch('before_schema',pl({attribute_schema_id:SCH_ITEM,subject_kind:'mdm.item_variant',effective_from:iso(new Date(SCHEMA_FROM).getTime()-1000)}),'23514:attribute_publication_branch_unsupported');
  await branch('not_after_previous',pl({effective_from:future(3_600_000)}),'23514:attribute_version_not_after_previous');
  await branch('unknown_schema',pl({attribute_schema_id:uuid(),effective_from:future(28_800_000)}),'23503:attribute_schema_unknown');
});

// ======================================================================== C-05 negative
await test('C-05',async(o,ok)=>{
  const p=pl({effective_from:future(32_400_000)});const ap=await approved('PublishMasterAttribute',p);const req={...p,review_id:ap.review};
  const ng=await nw(()=>publish('nogrant',req));o.no_grant=ng.out;ok(ng.out===AUTH&&empty(ng.changed),'no PublishMasterAttribute grant: 42501');
  const other=await nw(()=>publish('cur2',req));o.other_adopter=other.out;ok(other.out==='42501:adopter_not_requester'&&empty(other.changed),'another member cannot adopt the request');
  const xt=await nw(()=>publish('curator',req,key('pma'),B.T));o.cross_tenant=xt.out;ok(xt.out===AUTH&&empty(xt.changed),'the review of tenant A called for tenant B: 42501');
  const ub=await nw(()=>unbound(tx=>tx`SELECT * FROM api.publish_master_attribute(${S('curator')},${A.T}::uuid,${tx.json(req)},${key('pma')})`));o.unbound=ub.out;
  ok(ub.out===UNBOUND&&empty(ub.changed),'unbound: 42501');
  for(const [n,r0] of [['extra',{...req,extra:'x'}],['kind',{...req,subject_kind:'mdm.unit'}],['no_offset',{...req,effective_from:p.effective_from.replace('Z','')}],
      ['not_string',{...req,scope_id:1}],['missing',{attribute_schema_id:SCH,subject_kind:'mdm.party',scope_id:A.R,review_id:ap.review}]]){
    const r=await nw(()=>publish('curator',r0));o['invalid_'+n]=r.out;ok(r.out==='23514:attribute_publication_request_invalid'&&empty(r.changed),`malformed (${n}): 23514`);}
  const ins=await nw(()=>admin.begin(tx=>tx`INSERT INTO mdm.attribute_version (id,tenant_id,occurrence_id,version,created_at,state,attribute_schema_id,subject_kind,scope_id,effective_from,
      review_id,synthetic_marker_id) VALUES (${uuid()},${A.T},NULL,9,now(),'ACTIVE',${SCH},'mdm.party',${A.R},now()+interval '9 days',${ap.review},${MK})`));
  o.owner_insert=ins.out;ok(ins.out===PRODUCER_ONLY&&empty(ins.changed),'a direct owner insert: 55000 ATTRIBUTE_VERSION_PRODUCER_ONLY');
});

// ======================================================================== C-06 the K-130 standard promotion path
await test('C-06',async(o,ok)=>{
  const [f]=await admin`SELECT prosecdef d, pg_get_userbyid(proowner) o, has_function_privilege('public',oid,'EXECUTE') pub,
      (SELECT coalesce(array_agg(r.rolname ORDER BY r.rolname),'{}') FROM pg_roles r WHERE r.rolname LIKE 'c10\\_%' AND has_function_privilege(r.oid,p.oid,'EXECUTE')) app
    FROM pg_proc p WHERE oid='iam._promote_grantable_action(text,text,text,text)'::regprocedure`;o.fn=f;
  const [tbl]=await admin`SELECT pg_get_userbyid(relowner) o FROM pg_class WHERE oid='iam.grantable_action'::regclass`;
  ok(f&&!f.d&&f.o===tbl.o&&!f.pub&&f.app.length===0,'promotion function: invoker, owned by the migration owner, no PUBLIC or c10_* execute');
  const guard=async()=>(await admin`SELECT tgenabled e FROM pg_trigger WHERE tgrelid='iam.grantable_action'::regclass AND tgname='preserve_grantable_action'`)[0]?.e;
  o.guard=await guard();ok(o.guard==='O','registry guard enabled after 112');
  o.plain_update=await refusal(()=>admin`UPDATE iam.grantable_action SET state='SUPPORTED' WHERE action_key='PublishMasterAttribute'`);
  ok(o.plain_update==='23514:grantable_action identity is immutable','a plain UPDATE of the registry is still refused');
  o.history=(await admin`SELECT action_key||':'||from_state||':'||from_migration||'->'||to_state||':'||to_migration r FROM iam.grantable_action_history ORDER BY action_key`).map(r=>r.r);
  ok(JSON.stringify(o.history)===JSON.stringify(['PublishMasterAttribute:HELD:060->SUPPORTED:112']),'history: exactly the 112 promotion');
  const [h]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity rls, has_table_privilege('public',c.oid,'SELECT') pub, has_table_privilege('c10_definer',c.oid,'SELECT') def,
      has_table_privilege('c10_definer',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE') defw,
      EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND g.tgname='preserve_grantable_action_history' AND g.tgenabled='O' AND g.tgfoid='iam.reject_identity_retarget'::regproc) keep
    FROM pg_class c WHERE c.oid='iam.grantable_action_history'::regclass`;o.history_table=h;
  ok(h&&h.rls&&!h.pub&&h.def&&!h.defw&&h.keep,'history: forced row security, no PUBLIC, SELECT to c10_definer only, preserve trigger enabled');
  o.history_delete=await refusal(()=>admin`DELETE FROM iam.grantable_action_history`);
  ok(o.history_delete==='23514:grantable_action_history identity is immutable','history is append-only');
  const snap=async()=>(await admin`SELECT md5(string_agg(row_to_json(g)::text,'|' ORDER BY action_key)) m FROM iam.grantable_action g`)[0].m+
    (await admin`SELECT count(*)::int n FROM iam.grantable_action_history`)[0].n;
  const before=await snap();
  const [{k:held}]=await admin`SELECT action_key k FROM iam.grantable_action WHERE state='HELD' ORDER BY action_key LIMIT 1`;
  const [hr]=await admin`SELECT handler h, handler_migration m FROM iam.grantable_action WHERE action_key=${held}`;
  const promote=(a,h,f,t)=>refusal(()=>admin.begin(tx=>tx`SELECT iam._promote_grantable_action(${a},${h},${f},${t})`));
  o.refused={
    supported:await promote('PublishMasterAttribute','publish_master_attribute','112','113'),
    unknown:await promote('NoSuchAction','no_such_action','060','113'),
    wrong_handler:await promote(held,'not_its_handler',hr.m,'999'),
    wrong_from:await promote(held,hr.h,hr.m==='001'?'002':'001','999'),
    backwards:await promote(held,hr.h,hr.m,hr.m)};
  ok(o.refused.supported==='55000:grantable_action_not_held: PublishMasterAttribute','a SUPPORTED key is never promoted again (or moved back)');
  ok(o.refused.unknown==='55000:grantable_action_not_held: NoSuchAction','an unknown key refuses');
  ok(o.refused.wrong_handler.startsWith('55000:grantable_action_not_held')&&o.refused.wrong_from.startsWith('55000:grantable_action_not_held'),'a wrong handler or from-migration refuses');
  ok(o.refused.backwards==='23514:grantable_action_promotion_invalid','the target migration must be later');
  ok(await snap()===before,'nothing written by any refusal');
  o.guard_after=await guard();ok(o.guard_after==='O','guard still enabled after the refusals');
  o.app_call=await refusal(()=>as('curator',tx=>tx`SELECT iam._promote_grantable_action(${held},${hr.h},${hr.m},'999')`));
  ok(o.app_call.startsWith('42501:'),'the app role cannot execute it');
});

await finish('b03_cmd-publish-master-attribute_postgres');
