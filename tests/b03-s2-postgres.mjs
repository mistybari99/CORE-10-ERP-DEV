// B03 pre-build slice S2 (migration 060, provisional, revised for the MC04 ruling of 2026-12-08 16:08): parties, roles, attribute
// versions; contacts and consent HELD (receipt key b03_s2_postgres). Real PostgreSQL, an ACTUAL restricted LOGIN role, SYNTHETIC data only.
//   P-01  tables T/245 mdm.party, T/247 mdm.party_role, T/236 mdm.attribute_version, T/246 mdm.party_contact: FORCE RLS, append-only,
//         producer guard, no client, reader or PUBLIC privilege; the guard trigger function has no EXECUTE grant (as 058, 059);
//         mdm.party_contact is also physically held: with triggers bypassed a valid row violates CHECK party_contact_unadmitted; MC04 C1 FE-081 HELD: consent_ref CHECK IS NULL with no FK, T/55 com.consent_record and the
//         com schema only for the B05 cards that are built (168 on; no pull-forward); T/437 not created (e21r held).
//   P-02  RegisterParty: party + roles at two scopes, RECORDED no-effect receipt, occurrence, audit; party_code server-derived; result ids.
//   P-03  RegisterParty replay (only the authority decisions) returns the same party AND the same role_ids in request order (6 roles), also
//         when an instant is written with another explicit offset; changed payload / other actor 23505, nothing else written.
//   P-04  RegisterParty HELD before authority, nothing written, key reusable: attribute_values (e21r), contact_ref (AP04/Q-1), alias (T/239, Q-1),
//         and every party_kind other than ORGANIZATION (C034 HELD: natural-person parties wait for the selected kind / consent schema).
//   P-05  RegisterParty invalid, exact refusal: no roles, 33 roles, duplicate role, bad role key, valid_to <= valid_from, empty name, extra
//         field, an instant without an explicit offset or in a special form ('tomorrow') 23514 party_request_invalid; back-dated 23514
//         effective_time_not_live.
//   P-06  RegisterParty authority: unbound, no grant, grant at one role scope only, other tenant scope: refused, nothing written.
//   P-07  RegisterPartyContact (MC04 C1 FE-081 HELD; OD-A4 safe default CONSENT_REQUIRED): unbound refused; invalid 23514 first; then
//         consent_ref CONSENT_REF_HELD, otherwise CONTACT_CONSENT_HELD, 55000 before authority (with and without a grant); nothing written.
//   P-08  RecordConsent (C/125) is not built: no function, no K-1 / K-5 row, no consent table; com holds only the tables of the B05 cards.
//   P-09  PublishMasterAttribute (060 stub, replaced by the 112 writer, card #117 / Q-D-060-C168): invalid 23514 first; then, on this
//         never-armed database, 55000 ATTRIBUTE_PUBLICATION_SYNTHETIC_ONLY before authority, admission or any write, with and without a grant. The positive, refusal, negative and idempotency proof is tests/b03-c168-postgres.mjs.
//   P-10  producer guard: a direct owner insert into mdm.party / party_role is 55000 HELD; into mdm.party_contact 55000 CONTACT_CONSENT_HELD;
//         into mdm.attribute_version 55000 ATTRIBUTE_VERSION_PRODUCER_ONLY (112); with triggers bypassed a version row without its synthetic
//         marker violates NOT NULL (112 dropped the 060 physical hold) and a non-ORGANIZATION party violates party_kind_admitted.
//   P-11  registry: K-1 RegisterParty SUPPORTED and RegisterPartyContact HELD (060), PublishMasterAttribute SUPPORTED (112); K-5 RegisterParty
//         MANDATORY (060) and PublishMasterAttribute MANDATORY (112); no K-1 row for RecordConsent; every K-1 / K-5 row with handler_migration
//         060 pinned exactly (no stray row); every receipt of this run RECORDED with effect_refs [] and committed_at NULL.
//   P-12  R-06 (MC04 ruling, OD-R06 safe default ABSENT_UNVERIFIED): ProvisionLegalEntity with a registration_ref is 55000 R-06 before any
//         write; no org.legal_entity row carries a registration_ref; no other function in api/mdm/ops/rpt mentions registration_ref.
// Usage: node tests/b03-s2-postgres.mjs local <unix-socket-dir> <database>
import {harness,uuid,one,refusal,UNBOUND,AUTH} from './lib-b03.mjs';

const H=await harness('s2',['adm','adm2','half','nob','bown']);
const {admin,S,key,as,unbound,nw,test,setup,finish}=H;
const empty=c=>Object.keys(c).length===0;
const onlyDecisions=c=>Object.keys(c).every(k=>k==='iam.scope_decision');
const HELD_KEY=(m,k)=>m.startsWith('55000:HELD: '+k+':');
const call=fn=>(who,X,req,ik,conn)=>as(who,tx=>tx.unsafe(`SELECT * FROM api.${fn}($1,$2::uuid,$3::jsonb,$4)`,[S(who),X.T,req,ik]).then(one),conn);
const regParty=call('register_party'),regContact=call('register_party_contact'),pubAttr=call('publish_master_attribute');
// B05-1, B05-3, B05-5, B5-7 and B5-8 (168 to 177). A new B05 card adds its tables here; consent_record comes only with RecordConsent.
const COM=['customer_order','order_cancellation','order_line','price_draft','price_line','price_rule','return_case','return_line','sales_setting','sales_setting_site'];
const TABLES=['mdm.party','mdm.party_role','mdm.attribute_version','mdm.party_contact'];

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
      has_table_privilege('c10_app_writer',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') OR has_table_privilege('c10_app_reader',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
        OR has_table_privilege('public',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS client
      FROM pg_class c WHERE c.oid=to_regclass(${t})`;
    o[t]=x;ok(x&&x.rls&&x.append_only&&x.guard&&!x.client,`${t}: RLS, append-only, guard, no client privilege`);
  }
  o.guard_execute=(await admin`SELECT has_function_privilege('c10_definer','mdm.guard_b03_mdm_insert()','EXECUTE')
    OR has_function_privilege('c10_app_writer','mdm.guard_b03_mdm_insert()','EXECUTE') OR has_function_privilege('public','mdm.guard_b03_mdm_insert()','EXECUTE') e`)[0].e;
  ok(o.guard_execute===false,'trigger function: no EXECUTE grant (as 058, 059)');
  o.schema_usage=(await admin`SELECT has_schema_privilege('c10_app_writer','mdm','USAGE') OR has_schema_privilege('c10_app_reader','mdm','USAGE') e`)[0].e;
  ok(o.schema_usage===false,'no client schema access');
  const at=new Date();
  o.contact_physical=await refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
    await tx`INSERT INTO mdm.party_contact (id,tenant_id,occurrence_id,version,created_at,state,party_id,contact_kind,contact_value,role_key,consent_ref,effective_from)
      VALUES (${uuid()},${A.T},NULL,1,${at},'ACTIVE',${uuid()},'PHONE','+000-synthetic','billing',NULL,${at})`;throw new Error('rollback');}));
  ok(o.contact_physical.startsWith('23514:')&&o.contact_physical.includes('"party_contact_unadmitted"'),'party_contact: with triggers bypassed, CHECK party_contact_unadmitted refuses');
  o.consent_fk=(await admin`SELECT count(*)::int n FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey)
    WHERE c.conrelid='mdm.party_contact'::regclass AND c.contype='f' AND a.attname='consent_ref'`)[0].n;
  ok(o.consent_fk===0,'FE-081: no FK on consent_ref');
  o.consent_check=(await admin`SELECT pg_get_constraintdef(oid) d FROM pg_constraint WHERE conrelid='mdm.party_contact'::regclass AND contype='c'
    AND pg_get_constraintdef(oid) LIKE '%consent_ref%'`).map(r=>r.d);
  ok(o.consent_check.includes('CHECK ((consent_ref IS NULL))'),'FE-081: consent_ref CHECK IS NULL');
  const [n]=await admin`SELECT to_regclass('com.consent_record') IS NULL AS t,NOT EXISTS (SELECT FROM pg_class c WHERE c.relnamespace=to_regnamespace('com') AND c.relkind IN ('r','p') AND c.relname <> ALL (${COM})) AS s`;o.consent_absent=n;
  ok(n.t&&n.s,'T/55 com.consent_record not created; com holds only the tables of the built B05 cards (no pull-forward)');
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
  const t0=new Date(Math.ceil((Date.now()+60_000)/1000)*1000);
  const six=party({roles:['zeta','alpha','mid','beta','omega','gamma'].map((k,i)=>({scope_id:i%2?SUB:A.R,role_key:k,valid_from:t0.toISOString()}))});
  const ik6=key('six');const first=await regParty('adm',A,six,ik6);
  const asOffset={...six,roles:six.roles.map(r=>({...r,valid_from:new Date(t0.getTime()+6*3600_000).toISOString().replace('Z','').replace(/\.\d+$/,'')+'+06:00'}))};
  const again=await nw(async()=>{const x=await regParty('adm',A,asOffset,ik6);o.six={first:first.role_ids,again:x.role_ids,replayed:x.replayed};return 'OK';});
  ok(again.out==='OK'&&o.six.replayed===true&&JSON.stringify(o.six.again)===JSON.stringify(o.six.first),'replay: same role_ids in request order, same instant under another offset');
  ok(onlyDecisions(again.changed),'replay writes only authority decisions');
  const [rp]=await admin`SELECT result_projection FROM ops.command_receipt WHERE id=${first.command_receipt_id}`;
  o.projection=rp.result_projection;ok(JSON.stringify(rp.result_projection.role_ids)===JSON.stringify(first.role_ids),'receipt projection carries role_ids');
});

await test('P-04',async(o,ok)=>{
  const cases={attribute_values:[{attribute_values:[{attribute_key:'a',value:'x'}]},'PARTY_INITIAL_ATTRIBUTE_HELD'],
    contact_ref:[{contact_ref:uuid()},'PARTY_CONTACT_REF_HELD'],alias:[{alias:'syn-alias'},'PARTY_ALIAS_HELD'],
    person:[{party_kind:'PERSON'},'PARTY_KIND_HELD'],individual:[{party_kind:'INDIVIDUAL'},'PARTY_KIND_HELD']};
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
    bad_kind:party({party_kind:'a b'}),extra:{...party(),extra:1},
    special_time:party({roles:[{scope_id:A.R,role_key:'c',valid_from:'tomorrow'}]}),
    no_offset:party({roles:[{scope_id:A.R,role_key:'c',valid_from:'2030-01-01 00:00'}]}),
    no_offset_to:party({roles:[{scope_id:A.R,role_key:'c',valid_to:'2030-01-01T00:00:00'}]})};
  for(const [n,req] of Object.entries(cases)){const r=await nw(()=>regParty('adm',A,req,key('bad')));o[n]=r.out;
    ok(r.out===(n==='backdated'?'23514:effective_time_not_live':'23514:party_request_invalid'),`${n}: exact 23514`);ok(empty(r.changed),`${n}: nothing written`);}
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
  for(const x of [u,nob,cross,other,half])ok(empty(x.changed),'nothing written (half: the first scope decision rolls back with the refusal)');
});

await test('P-07',async(o,ok)=>{
  const c=(o2={})=>({party_id:P1.party_id,contact_kind:'PHONE',contact_value:'+000-synthetic-'+uuid().slice(0,4),role_key:'billing',
    effective_from:new Date(Date.now()+1000).toISOString(),...o2});
  const u=await nw(()=>unbound(tx=>tx.unsafe(`SELECT * FROM api.register_party_contact($1,$2::uuid,$3::jsonb,$4)`,[S('adm'),A.T,c(),key('cu')])));
  o.unbound=u.out;ok(u.out===UNBOUND,'unbound refused');ok(empty(u.changed),'nothing written');
  for(const [n,r0] of Object.entries({empty_value:c({contact_value:''}),extra:{...c(),extra:1},bad_party:c({party_id:'x'}),bad_consent:c({consent_ref:'x'})})){
    const r=await nw(()=>regContact('adm',A,r0,key('inv-'+n)));o['invalid_'+n]=r.out;ok(r.out==='23514:party_contact_request_invalid',`${n}: 23514 first`);ok(empty(r.changed),`${n}: nothing written`);}
  for(const who of ['adm','nob']){
    const h1=await nw(()=>regContact(who,A,c(),key('c-'+who)));const h2=await nw(()=>regContact(who,A,c({consent_ref:uuid()}),key('cr-'+who)));
    o[who]={no_consent:h1.out,consent_ref:h2.out};
    ok(HELD_KEY(h1.out,'CONTACT_CONSENT_HELD')&&h1.out.includes('FE-081')&&h1.out.includes('re-entry'),`${who}: CONTACT_CONSENT_HELD`);
    ok(HELD_KEY(h2.out,'CONSENT_REF_HELD')&&h2.out.includes('FE-081')&&h2.out.includes('re-entry'),`${who}: CONSENT_REF_HELD`);
    ok(empty(h1.changed)&&empty(h2.changed),`${who}: nothing written, not even an authority decision`);}
  o.unknown_party=(await nw(()=>regContact('adm',A,c({party_id:uuid()}),key('up')))).out;ok(HELD_KEY(o.unknown_party,'CONTACT_CONSENT_HELD'),'held before any lookup');
  o.rows=(await admin`SELECT count(*)::int n FROM mdm.party_contact`)[0].n;ok(o.rows===0,'mdm.party_contact has no row');
});

await test('P-08',async(o,ok)=>{
  o.function=(await admin`SELECT count(*)::int n FROM pg_proc WHERE proname='record_consent'`)[0].n;ok(o.function===0,'RecordConsent not built');
  o.k1=(await admin`SELECT count(*)::int n FROM iam.grantable_action WHERE action_key='RecordConsent'`)[0].n;ok(o.k1===0,'no K-1 row');
  o.k5=(await admin`SELECT count(*)::int n FROM sas.action_work_class WHERE action_key='RecordConsent'`)[0].n;ok(o.k5===0,'no K-5 row');
  const [n]=await admin`SELECT to_regclass('com.consent_record') IS NULL AS t,NOT EXISTS (SELECT FROM pg_class c WHERE c.relnamespace=to_regnamespace('com') AND c.relkind IN ('r','p') AND c.relname <> ALL (${COM})) AS s`;o.absent=n;ok(n.t&&n.s,'no consent table; com holds only the tables of the built B05 cards');
});

await test('P-09',async(o,ok)=>{
  const req=(o2={})=>({attribute_schema_id:uuid(),subject_kind:'mdm.party',scope_id:A.R,effective_from:new Date(Date.now()+2000).toISOString(),review_id:uuid(),...o2});
  for(const [n,r0] of Object.entries({extra:{...req(),extra:'x'},bad_subject:req({subject_kind:'mdm.unit'}),bad_time:req({effective_from:'tomorrow'})})){
    const r=await nw(()=>pubAttr('adm',A,r0,key('pi-'+n)));o['invalid_'+n]=r.out;ok(r.out==='23514:attribute_publication_request_invalid',`${n}: 23514 first`);ok(empty(r.changed),`${n}: nothing written`);}
  for(const who of ['adm','nob']){const r=await nw(()=>pubAttr(who,A,req(),key('ph-'+who)));o[who]=r.out;
    ok(HELD_KEY(r.out,'ATTRIBUTE_PUBLICATION_SYNTHETIC_ONLY'),`${who}: 55000 ATTRIBUTE_PUBLICATION_SYNTHETIC_ONLY (the s2 database is never armed)`);
    ok(empty(r.changed),`${who}: refused before authority, admission or any write (not even a decision)`);}
  o.rows=(await admin`SELECT count(*)::int n FROM mdm.attribute_version`)[0].n;ok(o.rows===0,'mdm.attribute_version has no row');
  o.native=(await admin`SELECT prosrc ~ 'pol\.review_decision' AND prosrc ~ 'api\._adopt_request' AS r FROM pg_proc WHERE oid='api.publish_master_attribute(text,uuid,jsonb,text)'::regprocedure`)[0].r;
  ok(o.native===true,'the 112 writer reads the 052 review and adopts through api._adopt_request');
});

await test('P-10',async(o,ok)=>{
  const at=new Date();
  const ins={party:tx=>tx`INSERT INTO mdm.party (id,tenant_id,version,created_at,updated_at,party_code,name,party_kind,state,command_receipt_id)
      VALUES (${uuid()},${A.T},1,${at},${at},'X1','x','ORGANIZATION','ACTIVE',${uuid()})`,
    role:tx=>tx`INSERT INTO mdm.party_role (id,tenant_id,version,created_at,updated_at,party_id,scope_id,role_key,valid_from,valid_to,command_receipt_id)
      VALUES (${uuid()},${A.T},1,${at},${at},${P1.party_id},${A.R},'x',${at},NULL,${uuid()})`};
  for(const [n,f] of Object.entries(ins)){const r=await nw(()=>admin.begin(f));o[n]=r.out;ok(r.out.startsWith('55000:HELD: mdm.'),`${n}: direct insert refused`);ok(empty(r.changed),'nothing written');}
  const r=await nw(()=>admin.begin(tx=>tx`INSERT INTO mdm.party_contact (id,tenant_id,occurrence_id,version,created_at,state,party_id,contact_kind,contact_value,role_key,
      consent_ref,effective_from) VALUES (${uuid()},${A.T},NULL,1,${at},'ACTIVE',${P1.party_id},'PHONE','+000-synthetic','billing',NULL,${at})`));
  o.contact=r.out;ok(HELD_KEY(r.out,'CONTACT_CONSENT_HELD'),'party_contact: owner insert CONTACT_CONSENT_HELD');ok(empty(r.changed),'nothing written');
  const av=tx=>tx`INSERT INTO mdm.attribute_version (id,tenant_id,occurrence_id,version,created_at,state,attribute_schema_id,subject_kind,scope_id,effective_from,review_id)
      VALUES (${uuid()},${A.T},NULL,1,${at},'ACTIVE',${uuid()},'mdm.party',${A.R},${at},${uuid()})`;
  const a=await nw(()=>admin.begin(av));o.attribute_version=a.out;ok(HELD_KEY(a.out,'ATTRIBUTE_VERSION_PRODUCER_ONLY'),'attribute_version: owner insert ATTRIBUTE_VERSION_PRODUCER_ONLY (112)');ok(empty(a.changed),'nothing written');
  const replica=f=>refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;await f(tx);throw new Error('rollback');}));
  o.av_physical=await replica(av);ok(o.av_physical.startsWith('23502:')&&o.av_physical.includes('"synthetic_marker_id"'),'attribute_version: with triggers bypassed a row without its synthetic marker violates NOT NULL (112)');
  o.person_physical=await replica(tx=>tx`INSERT INTO mdm.party (id,tenant_id,version,created_at,updated_at,party_code,name,party_kind,state,command_receipt_id)
      VALUES (${uuid()},${A.T},1,${at},${at},'X2','Synthetic Person','PERSON','ACTIVE',${uuid()})`);
  ok(o.person_physical.startsWith('23514:')&&o.person_physical.includes('"party_kind_admitted"'),'party: CHECK party_kind_admitted with triggers bypassed');
});

await test('P-11',async(o,ok)=>{
  o.k1=(await admin`SELECT action_key||':'||state||':'||handler_migration AS r FROM iam.grantable_action WHERE action_key IN
    ('RegisterParty','RegisterPartyContact','PublishMasterAttribute','RecordConsent') ORDER BY action_key COLLATE "C"`).map(r=>r.r);
  o.k5=(await admin`SELECT action_key||':'||work_class AS r FROM sas.action_work_class WHERE action_key IN ('RegisterParty','RegisterPartyContact','PublishMasterAttribute') ORDER BY action_key COLLATE "C"`).map(r=>r.r);
  ok(JSON.stringify(o.k1)===JSON.stringify(['PublishMasterAttribute:SUPPORTED:112','RegisterParty:SUPPORTED:060','RegisterPartyContact:HELD:060']),'K-1 (PublishMasterAttribute moved by 112)');
  ok(JSON.stringify(o.k5)===JSON.stringify(['PublishMasterAttribute:MANDATORY','RegisterParty:MANDATORY']),'K-5 (no row for a HELD writer)');
  o.k1_060=(await admin`SELECT action_key||':'||state AS r FROM iam.grantable_action WHERE handler_migration='060'`).map(r=>r.r).sort();
  o.k5_060=(await admin`SELECT action_key||':'||work_class AS r FROM sas.action_work_class WHERE handler_migration='060'`).map(r=>r.r).sort();
  ok(JSON.stringify(o.k1_060)==='["RegisterParty:SUPPORTED","RegisterPartyContact:HELD"]','K-1 rows still from 060: exactly these two (PublishMasterAttribute is 112 now)');
  ok(JSON.stringify(o.k5_060)==='["RegisterParty:MANDATORY"]','K-5 rows from 060: exactly this one');
  const [r]=await admin`SELECT count(*)::int n,count(*) FILTER (WHERE state<>'RECORDED' OR effect_refs<>'[]'::jsonb OR committed_at IS NOT NULL)::int bad
    FROM ops.command_receipt WHERE action_key IN ('RegisterParty','RegisterPartyContact','PublishMasterAttribute')`;
  o.receipts=r;ok(r.n>=3&&r.bad===0,'no false committed receipt');
});
await test('P-12',async(o,ok)=>{
  const r=await nw(()=>as('adm',tx=>tx`SELECT * FROM api.provision_legal_entity(${S('adm')},${A.T}::uuid,${A.R}::uuid,'Synthetic Legal Name R06','XTS','XJ-SYNTH',
    'REG-SYN-1',${key('r06')},${new Date()}::timestamptz,NULL)`));
  o.out=r.out;ok(r.out==='55000:HELD: R-06 legal registration number rules are not decided; registration_ref must be absent','registration_ref refused 55000 R-06');
  ok(empty(r.changed),'nothing written');
  o.rows=(await admin`SELECT count(*)::int n FROM org.legal_entity WHERE registration_ref IS NOT NULL`)[0].n;ok(o.rows===0,'no registration_ref stored');
  o.writers=(await admin`SELECT n.nspname||'.'||p.proname AS f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('api','mdm','ops','rpt')
    AND p.prosrc ILIKE '%registration_ref%' AND p.proname<>'provision_legal_entity' ORDER BY 1`).map(x=>x.f);
  ok(o.writers.length===0,'no other function mentions registration_ref');
});
}catch(e){H.OUT.setup={status:'FAIL',failed:['exception: '+(e?.message??e)]};}
await finish('b03_s2_postgres');
