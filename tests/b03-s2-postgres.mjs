// B03 pre-build slice S2 (migration 059, provisional): parties, roles, contacts, master attribute publication, AP04 consent table held
// (receipt key b03_s2_postgres). Real PostgreSQL, an ACTUAL restricted LOGIN role, SYNTHETIC data only.
//   P-01  tables T/245 mdm.party, T/247 mdm.party_role, T/236 mdm.attribute_version, T/246 mdm.party_contact, T/55 com.consent_record: FORCE
//         RLS, append-only, producer guard, no client privilege; AP04-D2 contact -> consent FK carries party_id; T/437 not created (e21r held).
//   P-02  RegisterParty: party + roles at two scopes, RECORDED no-effect receipt, occurrence, audit; party_code server-derived; result ids.
//   P-03  RegisterParty replay (only the authority decisions), changed payload / other actor 23505, nothing else written.
//   P-04  RegisterParty HELD before authority, nothing written, key reusable: attribute_values (e21r), contact_ref (AP04/Q-1), alias (T/239, Q-1).
//   P-05  RegisterParty invalid: no roles, 33 roles, duplicate role, bad role key, valid_to <= valid_from, back-dated, empty name, extra field.
//   P-06  RegisterParty authority: unbound, no grant, grant at one role scope only, other tenant scope: refused, nothing written.
//   P-07  RegisterPartyContact: ACTIVE contact without consent (consent_state NOT_ASSERTED, never opt-in; OD-A4 safe default); replay; the
//         consent_ref branch HELD 55000 CONSENT_REF_HELD (Q-1); unknown / other-tenant party 23503; duplicate 23505; invalid 23514; no grant 42501.
//   P-08  RecordConsent (C/125) is not built: no function, no K-1 row; com.consent_record refuses even the owner 55000
//         CONSENT_EVIDENCE_PAIR_NOT_ADMITTED; decision CHECK GRANT/WITHDRAW only (probe).
//   P-09  PublishMasterAttribute: OPTIONAL work held by the default resource mode; then (NORMAL mode) unknown schema, schema of another
//         entity kind, scope outside the schema scope, unknown / non-approving / self / other-action review: refused, nothing written.
//         NOT RUN: the accepted publication with a real 052 review (needs the request/review route harness; re-entry at integration).
//   P-10  producer guard: a direct owner insert into mdm.party / party_role / party_contact / attribute_version is 55000.
//   P-11  registry: K-1 RegisterParty, RegisterPartyContact, PublishMasterAttribute SUPPORTED (059); K-5 MANDATORY, MANDATORY, OPTIONAL;
//         no K-1 row for RecordConsent; every receipt of this run RECORDED with effect_refs [] and committed_at NULL.
// Usage: node tests/b03-s2-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,one,refusal,UNBOUND,AUTH} from './lib-b03.mjs';

const H=await harness('s2',['adm','adm2','half','nob','bown']);
const {admin,S,key,as,unbound,nw,test,setup,finish}=H;
const empty=c=>Object.keys(c).length===0;
const onlyDecisions=c=>Object.keys(c).every(k=>k==='iam.scope_decision');
const HELD_KEY=(m,k)=>m.startsWith('55000:HELD: '+k+':');
const call=fn=>(who,X,req,ik,conn)=>as(who,tx=>tx.unsafe(`SELECT * FROM api.${fn}($1,$2::uuid,$3::jsonb,$4)`,[S(who),X.T,req,ik]).then(one),conn);
const regParty=call('register_party'),regContact=call('register_party_contact'),pubAttr=call('publish_master_attribute');
const TABLES=['mdm.party','mdm.party_role','mdm.attribute_version','mdm.party_contact','com.consent_record'];

let A,B,SUB;
try{
({A,B}=await setup({A:['adm','adm2','half','nob'],B:['bown']}));
// a second scope under the tenant root: a SYNTHETIC legal entity and business through the 050 writers (the BUSINESS scope), as the
// configuration-engine suite (owner-written SYNTHETIC profile fixture; grants are owner-written fixture rows as in every B02 suite)
const grantAt=async(k,action,scope)=>admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,
  parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect) VALUES (${uuid()},${A.T},1,${A.vf},${A.vf},${A.m[k]},${action},${scope},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
for(const a of ['ProvisionLegalEntity','ProvisionBusiness'])await A.grant('adm',a);
const PROFILE=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'synthetic-s2-'+H.run},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'c'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
    parameters:{profile_key:'synthetic-s2-'+H.run,required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
{
  const e1=one(await as('adm',tx=>tx`SELECT * FROM api.provision_legal_entity(${S('adm')},${A.T}::uuid,${A.R}::uuid,'Synthetic Legal Name','XTS','XJ-SYNTH',NULL,${key('e1')},${new Date()}::timestamptz,NULL)`));
  const b1=one(await as('adm',tx=>tx`SELECT * FROM api.provision_business(${S('adm')},${A.T}::uuid,${A.R}::uuid,${e1.entity_id}::uuid,'Synthetic Business S2',${PROFILE}::uuid,'EN','XTS','UTC',${key('b1')},${new Date()}::timestamptz)`));
  SUB=b1.business_scope_id;
}
for(const k of ['adm','adm2'])for(const a of ['RegisterParty','RegisterPartyContact','PublishMasterAttribute']){await A.grant(k,a);}
for(const k of ['adm','adm2'])for(const a of ['RegisterParty','PublishMasterAttribute'])await grantAt(k,a,SUB);
await grantAt('adm','DefineAttribute',SUB);
await A.grant('half','RegisterParty');
await B.grant('bown','RegisterParty');
const party=(o={})=>({party_name:'Synthetic Party '+uuid().slice(0,6),party_kind:'ORGANIZATION',roles:[{scope_id:A.R,role_key:'customer'}],...o});

await test('P-01',async(o,ok)=>{
  for(const t of TABLES){
    const [x]=await admin`SELECT c.relrowsecurity AND c.relforcerowsecurity AS rls,
      EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND NOT g.tgisinternal AND (g.tgtype&1)=0 AND (g.tgtype&56)=56) AS append_only,
      EXISTS(SELECT FROM pg_trigger g WHERE g.tgrelid=c.oid AND g.tgname LIKE 'guard_b03_%') AS guard,
      has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS client
      FROM pg_class c WHERE c.oid=to_regclass(${t})`;
    o[t]=x;ok(x&&x.rls&&x.append_only&&x.guard&&!x.client,`${t}: RLS, append-only, guard, no client privilege`);
  }
  const [fk]=await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid='mdm.party_contact'::regclass AND contype='f'
    AND pg_get_constraintdef(oid) LIKE '%consent_record%'`;
  o.consent_fk=fk?.d;ok(fk?.d?.startsWith('FOREIGN KEY (tenant_id, consent_ref, party_id) REFERENCES com.consent_record(tenant_id, id, party_id)'),'AP04-D2 composite FK');
  ok((await admin`SELECT to_regclass('mdm.party_initial_attribute_value') IS NULL AS n`)[0].n,'T/437 not created (e21r held)');
});

let P1;
await test('P-02',async(o,ok)=>{
  const ik=key('party');const req=party({roles:[{scope_id:A.R,role_key:'customer'},{scope_id:SUB,role_key:'supplier'}]});
  const r=await nw(async()=>{P1=await regParty('adm',A,req,ik);return 'OK';});
  o.out=r.out;o.changed=r.changed;ok(r.out==='OK','party registered');
  ok(r.changed['mdm.party']===1&&r.changed['mdm.party_role']===2&&r.changed['ops.command_receipt']===1&&r.changed['ops.occurrence']===1&&r.changed['aud.audit_record']===1,'party, 2 roles, receipt, occurrence, audit');
  const [p]=await admin`SELECT * FROM mdm.party WHERE id=${P1.party_id}`;
  o.party={code:p.party_code,state:p.state,kind:p.party_kind};ok(p.party_code==='P-'+P1.party_id.replace(/-/g,'')&&p.state==='ACTIVE','server-derived code, ACTIVE');
  ok(Array.isArray(P1.role_ids)&&P1.role_ids.length===2,'two role ids');
  const [c]=await admin`SELECT state,effect_refs,committed_at,contract_version FROM ops.command_receipt WHERE id=${P1.command_receipt_id}`;
  o.receipt=c;ok(c.state==='RECORDED'&&JSON.stringify(c.effect_refs)==='[]'&&c.committed_at===null,'RECORDED no-effect receipt');
  o.replay_key=ik;o.req=req;
});

await test('P-03',async(o,ok)=>{
  const {replay_key:ik,req}=H.OUT['P-02'].observed;
  const r=await nw(async()=>{const x=await regParty('adm',A,req,ik);o.same=x.party_id===P1.party_id&&x.replayed===true;return 'OK';});
  o.changed=r.changed;ok(o.same,'same party, replayed');ok(onlyDecisions(r.changed),'replay writes only authority decisions');
  o.changed_payload=await refusal(()=>regParty('adm',A,{...req,party_name:'Other'},ik));o.other_actor=await refusal(()=>regParty('adm2',A,req,ik));
  ok(o.changed_payload==='23505:idempotency_key_reused_with_different_payload'&&o.other_actor==='23505:idempotency_key_reused_by_another_actor','23505');
});

await test('P-04',async(o,ok)=>{
  const cases={attribute_values:[{attribute_values:[{attribute_key:'a',value:'x'}]},'PARTY_INITIAL_ATTRIBUTE_HELD'],
    contact_ref:[{contact_ref:uuid()},'PARTY_CONTACT_REF_HELD'],alias:[{alias:'syn-alias'},'PARTY_ALIAS_HELD']};
  for(const [n,[over,k]] of Object.entries(cases)){const ik=key('h-'+n);
    const r=await nw(()=>regParty('adm',A,party(over),ik));const nob=await refusal(()=>regParty('nob',A,party(over),key('hn')));
    o[n]={out:r.out,ungranted:nob};ok(HELD_KEY(r.out,k)&&r.out.includes('re-entry'),`${n}: 55000 ${k}`);ok(HELD_KEY(nob,k),`${n}: before authority`);
    ok(empty(r.changed),`${n}: nothing written`);ok(await refusal(()=>regParty('adm',A,party(),ik))==='OK',`${n}: key reusable`);}
});

await test('P-05',async(o,ok)=>{
  const many=Array.from({length:33},(_,i)=>({scope_id:A.R,role_key:'r'+i}));
  const cases={no_roles:party({roles:[]}),too_many:party({roles:many}),dup_role:party({roles:[{scope_id:A.R,role_key:'c'},{scope_id:A.R,role_key:'c'}]}),
    bad_role_key:party({roles:[{scope_id:A.R,role_key:'bad key'}]}),
    bad_interval:party({roles:[{scope_id:A.R,role_key:'c',valid_from:new Date(Date.now()+60_000).toISOString(),valid_to:new Date(Date.now()+30_000).toISOString()}]}),
    backdated:party({roles:[{scope_id:A.R,role_key:'c',valid_from:'2020-01-01T00:00:00Z'}]}),empty_name:party({party_name:''}),
    bad_kind:party({party_kind:'a b'}),extra:{...party(),extra:1}};
  for(const [n,req] of Object.entries(cases)){const r=await nw(()=>regParty('adm',A,req,key('bad')));o[n]=r.out;
    ok(r.out.startsWith('23514:'),`${n}: 23514`);ok(empty(r.changed),`${n}: nothing written`);}
});

await test('P-06',async(o,ok)=>{
  const two=party({roles:[{scope_id:A.R,role_key:'c'},{scope_id:SUB,role_key:'s'}]});
  const u=await nw(()=>unbound(tx=>tx.unsafe(`SELECT * FROM api.register_party($1,$2::uuid,$3::jsonb,$4)`,[S('adm'),A.T,party(),key('u')])));
  const nob=await nw(()=>regParty('nob',A,party(),key('n')));const half=await nw(()=>regParty('half',A,two,key('h')));
  const cross=await nw(()=>regParty('adm',A,party({roles:[{scope_id:B.R,role_key:'c'}]}),key('x')));
  const other=await nw(()=>regParty('bown',A,party(),key('o')));
  Object.assign(o,{unbound:u.out,no_grant:nob.out,one_scope_only:half.out,other_tenant_scope:cross.out,other_tenant_actor:other.out});
  ok(u.out===UNBOUND,'unbound');ok(nob.out===AUTH&&half.out===AUTH,'no grant / grant at one scope only');
  ok(cross.out.startsWith('42501:')&&other.out.startsWith('42501:'),'other tenant refused');
  for(const x of [u,nob,cross,other])ok(empty(x.changed),'nothing written');ok(onlyDecisions(half.changed),'half: only the first decision rolls back');
});

await test('P-07',async(o,ok)=>{
  const c=(o2={})=>({party_id:P1.party_id,contact_kind:'PHONE',contact_value:'+000-synthetic-'+uuid().slice(0,4),role_key:'billing',
    effective_from:new Date(Date.now()+1000).toISOString(),...o2});
  const req=c(),ik=key('contact');
  const r=await nw(async()=>{o.result=await regContact('adm',A,req,ik);return 'OK';});o.out=r.out;o.changed=r.changed;
  ok(r.out==='OK'&&o.result.state==='ACTIVE'&&o.result.consent_state==='NOT_ASSERTED','ACTIVE, consent NOT_ASSERTED');
  ok(r.changed['mdm.party_contact']===1&&r.changed['ops.command_receipt']===1,'contact and receipt');
  const [row]=await admin`SELECT consent_ref,state FROM mdm.party_contact WHERE id=${o.result.contact_id}`;ok(row.consent_ref===null,'no consent asserted');
  const rp=await nw(async()=>{const x=await regContact('adm',A,req,ik);o.replayed=x.replayed&&x.contact_id===o.result.contact_id;return 'OK';});
  ok(o.replayed&&onlyDecisions(rp.changed),'replay');
  const held=await nw(()=>regContact('adm',A,c({consent_ref:uuid()}),key('cr')));o.consent_ref=held.out;
  ok(HELD_KEY(held.out,'CONSENT_REF_HELD')&&held.out.includes('Q-1'),'consent_ref HELD');ok(empty(held.changed),'nothing written');
  o.held_no_grant=await refusal(()=>regContact('nob',A,c({consent_ref:uuid()}),key('crn')));ok(HELD_KEY(o.held_no_grant,'CONSENT_REF_HELD'),'held before authority');
  o.unknown_party=await refusal(()=>regContact('adm',A,c({party_id:uuid()}),key('up')));ok(o.unknown_party==='23503:party_unknown','unknown party');
  const [bp]=await admin`SELECT id FROM mdm.party WHERE tenant_id<>${A.T} LIMIT 1`;void bp;
  o.duplicate=await refusal(()=>regContact('adm',A,{...req},key('dup')));ok(o.duplicate==='23505:party_contact_exists','duplicate 23505');
  o.invalid=await refusal(()=>regContact('adm',A,c({contact_value:''}),key('inv')));ok(o.invalid.startsWith('23514:'),'invalid 23514');
  o.backdated=await refusal(()=>regContact('adm',A,c({effective_from:'2020-01-01T00:00:00Z'}),key('bd')));ok(o.backdated.startsWith('23514:'),'back-dated 23514');
  o.no_grant=await refusal(()=>regContact('nob',A,c(),key('ng')));ok(o.no_grant===AUTH,'no grant');
});

await test('P-08',async(o,ok)=>{
  o.function=(await admin`SELECT count(*)::int n FROM pg_proc WHERE proname='record_consent'`)[0].n;ok(o.function===0,'RecordConsent not built');
  o.k1=(await admin`SELECT count(*)::int n FROM iam.grantable_action WHERE action_key='RecordConsent'`)[0].n;ok(o.k1===0,'no K-1 row');
  const ins=d=>admin.begin(tx=>tx`INSERT INTO com.consent_record (id,tenant_id,occurrence_id,version,created_at,state,party_id,purpose,channel,decision,actual_at,evidence_id)
    VALUES (${uuid()},${A.T},NULL,1,now(),'ACTIVE',${P1.party_id},'marketing','sms',${d},now(),${uuid()})`);
  const r=await nw(()=>ins('GRANT'));o.owner_insert=r.out;ok(HELD_KEY(r.out,'CONSENT_EVIDENCE_PAIR_NOT_ADMITTED'),'owner insert held');ok(empty(r.changed),'nothing written');
  o.bad_decision=await refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
    await tx`INSERT INTO com.consent_record (id,tenant_id,occurrence_id,version,created_at,state,party_id,purpose,channel,decision,actual_at,evidence_id)
      VALUES (${uuid()},${A.T},NULL,1,now(),'ACTIVE',${P1.party_id},'marketing','sms','IMPLICIT',now(),${uuid()})`;throw new Error('rollback');}));
  ok(o.bad_decision.startsWith('23514:'),'decision GRANT/WITHDRAW only');
});

await test('P-09',async(o,ok)=>{
  const req=(o2={})=>({attribute_schema_id:uuid(),subject_kind:'mdm.party',scope_id:A.R,effective_from:new Date(Date.now()+2000).toISOString(),review_id:uuid(),...o2});
  const d=await nw(()=>pubAttr('adm',A,req(),key('pa')));o.default_mode=d.out;
  ok(d.out==='55000:HELD: resource admission: PublishMasterAttribute is OPTIONAL work and the resource mode of this deployment holds it','OPTIONAL held by default mode');
  ok(onlyDecisions(d.changed),'nothing but the decision');
  const m=await H.normalMode();o.mode=m.optional;ok(m.optional==='ADMIT','NORMAL mode armed');
  await A.grant('adm','DefineAttribute');
  const def=await as('adm',tx=>tx`SELECT * FROM api.define_attribute(${S('adm')},${A.T}::uuid,${A.R}::uuid,'mdm.party','tier','TEXT','internal',NULL,NULL,NULL,NULL,
    ${new Date(Date.now()-20)}::timestamptz,NULL,${key('def')})`.then(one));
  const defItem=await as('adm',tx=>tx`SELECT * FROM api.define_attribute(${S('adm')},${A.T}::uuid,${SUB}::uuid,'mdm.item_variant','colour','TEXT','internal',NULL,NULL,NULL,NULL,
    ${new Date(Date.now()-20)}::timestamptz,NULL,${key('def2')})`.then(one));
  const cases={unknown_schema:req(),wrong_kind:req({attribute_schema_id:defItem.attribute_schema_id,scope_id:SUB}),
    outside_scope:req({attribute_schema_id:defItem.attribute_schema_id,subject_kind:'mdm.item_variant',scope_id:A.R}),
    unknown_review:req({attribute_schema_id:def.attribute_schema_id}),
    bad_subject:req({attribute_schema_id:def.attribute_schema_id,subject_kind:'mdm.unit'}),
    backdated:req({attribute_schema_id:def.attribute_schema_id,effective_from:'2020-01-01T00:00:00Z'})};
  for(const [n,r0] of Object.entries(cases)){const r=await nw(()=>pubAttr('adm',A,r0,key('pa-'+n)));o[n]=r.out;ok(onlyDecisions(r.changed),`${n}: nothing written`);}
  ok(o.unknown_schema==='23503:attribute_schema_unknown','unknown schema');ok(o.wrong_kind==='23514:attribute_subject_kind_mismatch','other entity kind');
  ok(o.outside_scope==='23514:attribute_scope_outside_schema_scope','scope outside schema scope');ok(o.unknown_review==='23503:review_decision_unknown','unknown review');
  ok(o.bad_subject.startsWith('23514:')&&o.backdated.startsWith('23514:'),'shape refused');
  o.not_run='accepted publication with a real 052 ReviewAction APPROVE of a PublishMasterAttribute request: needs the request/review route harness (tests/b02-synthetic-harness.mjs); re-entry at integration';
});

await test('P-10',async(o,ok)=>{
  const at=new Date();
  const ins={party:tx=>tx`INSERT INTO mdm.party (id,tenant_id,version,created_at,updated_at,party_code,name,party_kind,state,command_receipt_id)
      VALUES (${uuid()},${A.T},1,${at},${at},'X1','x','ORGANIZATION','ACTIVE',${uuid()})`,
    role:tx=>tx`INSERT INTO mdm.party_role (id,tenant_id,version,created_at,updated_at,party_id,scope_id,role_key,valid_from,valid_to,command_receipt_id)
      VALUES (${uuid()},${A.T},1,${at},${at},${P1.party_id},${A.R},'x',${at},NULL,${uuid()})`};
  for(const [n,f] of Object.entries(ins)){const r=await nw(()=>admin.begin(f));o[n]=r.out;ok(r.out.startsWith('55000:HELD: mdm.'),`${n}: direct insert refused`);ok(empty(r.changed),'nothing written');}
});

await test('P-11',async(o,ok)=>{
  o.k1=(await admin`SELECT action_key||':'||state||':'||handler_migration AS r FROM iam.grantable_action WHERE action_key IN
    ('RegisterParty','RegisterPartyContact','PublishMasterAttribute','RecordConsent') ORDER BY action_key COLLATE "C"`).map(r=>r.r);
  o.k5=(await admin`SELECT action_key||':'||work_class AS r FROM sas.action_work_class WHERE action_key IN ('RegisterParty','RegisterPartyContact','PublishMasterAttribute') ORDER BY action_key COLLATE "C"`).map(r=>r.r);
  ok(JSON.stringify(o.k1)===JSON.stringify(['PublishMasterAttribute:SUPPORTED:059','RegisterParty:SUPPORTED:059','RegisterPartyContact:SUPPORTED:059']),'K-1');
  ok(JSON.stringify(o.k5)===JSON.stringify(['PublishMasterAttribute:OPTIONAL','RegisterParty:MANDATORY','RegisterPartyContact:MANDATORY']),'K-5');
  const [r]=await admin`SELECT count(*)::int n,count(*) FILTER (WHERE state<>'RECORDED' OR effect_refs<>'[]'::jsonb OR committed_at IS NOT NULL)::int bad
    FROM ops.command_receipt WHERE action_key IN ('RegisterParty','RegisterPartyContact','PublishMasterAttribute')`;
  o.receipts=r;ok(r.n>=3&&r.bad===0,'no false committed receipt');
});
}catch(e){H.OUT.setup={status:'FAIL',failed:['exception: '+(e?.message??e)]};}
await finish('b03_s2_postgres');
