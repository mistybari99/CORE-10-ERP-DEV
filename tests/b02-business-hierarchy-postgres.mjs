// B02 slice B: legal entity, business, location, business lifecycle, business hierarchy and locale policy (migration 050).
// Owner decision C10-DEC-0013; MC04 rulings R-05 and R-07 (2026-12-07). Run on real PostgreSQL through an ACTUAL restricted LOGIN role
// (a member of c10_app_writer) and the real api.* functions. Acceptance IDs this suite pins:
//   FG-05/OD-03  ProvisionLegalEntity (C/268): typed legal entity plus its ENTITY scope. R-06 (registration number) stays HELD (55000).
//                Base currency and jurisdiction are caller facts; an absent one is HELD NEEDS_INFORMATION (never a default).
//   FG-06        ProvisionBusiness (C/12, T/282): business + entity association + BUSINESS scope + the first locale policy (R-07) in one
//                transaction. The business has no currency of its own: the stated base currency must equal the entity's.
//   FG-08        org.location (T/288), the LOCATION scope kind (lifted by a new constraint in 050; 001 is unchanged) and ConfigureLocation
//                (C/187): same-site acyclic parents, a custodian that is a verified current member (a link, never a grant).
//   FG-10        TransitionBusinessLifecycle (C/281): PAUSE/RESUME/ARCHIVE with expected version, evidence and append-only history.
//   FG-09        ProvisionBusinessHierarchy (C/291, T/285): validate everything first, write everything in one transaction, one setup receipt
//                with a result manifest built from the committed rows; quick/advanced (same intent) gives one hierarchy; unknown entity holds.
//   FG-11/R-07   PublishLocalePolicy (C/171, T/287): one mode per change, a complete prospective snapshot carrying the other fields from the
//                prior version, never changing currency or jurisdiction (the legal/accounting basis of the entity). BN/ENG_BNG/EN retained.
//   K-4/K-5      lock order (authority graph before scope locks) and sas.resource_admission after authority and before any effect.
// Sections: roles (census), language, legal_entity, business, location, lifecycle, hierarchy, locale, concurrency (one per graph writer and
//           the locale chain), h2 (tenant isolation), read_committed, audit.
// FIXTURES. Native wherever a writer exists. NON-NATIVE rows, each disclosed where it is written:
//   N-1 world(): tenants, root scopes, memberships and root grants (tests/lib-settings-flow.mjs), the house fixture for every suite.
//   N-2 one READY pro.profile_version (no profile writer exists in this slice).
//   N-3 evidence artifacts written through the legitimate B01 path (lib-pg-fixtures seedEvidence, every trigger on).
//   N-4 review decisions: a real ordinary review route and real pol.review_decision rows (tests/b02-synthetic-harness.mjs routePolicy).
//       A PublishLocalePolicy approval REQUEST cannot be opened before slice E admits the action in pol.require_native_request, so the
//       public writer's positive path is NOT RUN here. The locale chain is driven through its internal writer api._publish_locale as
//       c10_definer (the same function the public writer calls after the review check), with a real review decision for the FK only.
// SYNTHETIC principals, tenants and data in a throwaway database. Usage:
//   node tests/b02-business-hierarchy-postgres.mjs local <unix-socket-dir> <database>
import {createHash, randomUUID as uuid} from 'node:crypto';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {SignJWT} from 'jose';
import postgres from 'postgres';
import {seedPlan,world} from './lib-settings-flow.mjs';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {supportHarness} from './b02-synthetic-harness.mjs';
import {createApprovalSettingsService} from '../src/approval-settings.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../src/restricted-runtime-postgres.ts';

const [mode,socketDir,database]=process.argv.slice(2);
if(mode!=='local'||!socketDir||!database)throw new Error('usage: local <socket-dir> <database>');
const admin=postgres({host:socketDir,user:'postgres',database,max:4,onnotice:()=>{}});
const NAMES=['maker','owner','cust','staff','outsider','req','sign','publisher','adopter','rev1','rev2','bowner','bcust'];
const P=Object.fromEntries(NAMES.map(n=>[n,uuid()]));
const PLAN=uuid();
const run=uuid().slice(0,8),W='c10_bh_w_'+run;
await admin.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
const w=postgres({host:socketDir,user:W,database,max:4,onnotice:()=>{}});
const w2=postgres({host:socketDir,user:W,database,max:1,onnotice:()=>{}});
const w3=postgres({host:socketDir,user:W,database,max:1,onnotice:()=>{}});
const verify=async a=>typeof a==='string'&&a.startsWith('sub:')?a.slice(4):null;
const tok=k=>'sub:synthetic-'+k,S=k=>'synthetic-'+k;
const refusal=async f=>{try{const r=await f();return typeof r==='string'?r:'OK';}catch(e){return e?.code?`${e.code}:${e.message}`:String(e?.message);}};
const results={};
const section=async(name,f)=>{const r={};results[name]=r;try{await f(r);}catch(e){r.error=e?.code?`${e.code}:${e.message}`:String(e?.message??e);}};
const sha=s=>createHash('sha256').update(s).digest('hex');
let nk=0;const key=t=>`bh-${t}-${++nk}`;
const live=()=>new Date(Date.now()-20);
const ACTIONS=['ProvisionLegalEntity','ProvisionBusiness','ConfigureLocation','TransitionBusinessLifecycle','ProvisionBusinessHierarchy','PublishLocalePolicy'];
const ROLLBACK=new Error('rollback');
// a transaction that is always rolled back; returns the callback's value or the refusal it raised
const rolledBack=async f=>{let out;try{await admin.begin(async tx=>{out=await f(tx);throw ROLLBACK;});}catch(e){if(e!==ROLLBACK)return e?.code?`${e.code}:${e.message}`:String(e?.message);}return out;};
const settle=(ps)=>Promise.allSettled(ps).then(rs=>rs.map(r=>r.status==='fulfilled'?(r.value?.replayed?'REPLAYED':'OK'):`${r.reason?.code}:${r.reason?.message}`).sort());

// ---- API wrappers (restricted LOGIN role)
const entity=(who,X,o,db=w)=>db`SELECT * FROM api.provision_legal_entity(${S(who)},${X.T}::uuid,${o.scope??X.R}::uuid,${'name' in o?o.name:'Synthetic Legal Name'},
  ${'currency' in o?o.currency:'XTS'},${'jurisdiction' in o?o.jurisdiction:'XJ-SYNTH'},${o.registration??null},${o.key},${o.at??live()}::timestamptz,${o.evidence??null}::uuid)`.then(r=>r[0]);
const business=(who,X,o,db=w)=>db`SELECT * FROM api.provision_business(${S(who)},${X.T}::uuid,${o.scope??X.R}::uuid,${o.entity}::uuid,${'name' in o?o.name:'Synthetic Business'},
  ${o.profile??PROFILE}::uuid,${'locale' in o?o.locale:'EN'},${'currency' in o?o.currency:'XTS'},${'tz' in o?o.tz:'UTC'},${o.key},${o.at??live()}::timestamptz)`.then(r=>r[0]);
const location=(who,X,o,db=w)=>db`SELECT * FROM api.configure_location(${S(who)},${X.T}::uuid,${o.scope??X.R}::uuid,${o.site}::uuid,${o.parent??null}::uuid,${o.code},
  ${'kind' in o?o.kind:'SHELF'},${o.custodian??null}::uuid,${o.at??live()}::timestamptz,${'key' in o?o.key:key('loc')})`.then(r=>r[0]);
const lifecycle=(who,X,o,db=w)=>db`SELECT * FROM api.transition_business_lifecycle(${S(who)},${X.T}::uuid,${o.scope??X.R}::uuid,${o.business}::uuid,${o.transition},
  ${o.at??live()}::timestamptz,${'reason' in o?o.reason:'synthetic reason'},${o.review??fx.review.artifact}::uuid,${o.recon??[fx.recon.artifact]}::uuid[],${o.expected}::bigint,
  ${'key' in o?o.key:key('lc')})`.then(r=>r[0]);
const preflight=(who,X,req,db=w)=>db`SELECT * FROM api.preflight_business_hierarchy(${S(who)},${X.T}::uuid,${X.R}::uuid,${db.json(req)}::jsonb)`.then(r=>r[0]);
const hierarchy=(who,X,req,db=w)=>db`SELECT * FROM api.provision_business_hierarchy(${S(who)},${X.T}::uuid,${X.R}::uuid,${db.json(req)}::jsonb)`.then(r=>r[0]);
const publishLocale=(who,X,o,db=w)=>db`SELECT * FROM api.publish_locale_policy(${S(who)},${X.T}::uuid,${o.scope??X.R}::uuid,${o.policyScope}::uuid,${o.mode},${o.locale??null},
  ${o.tz??null},${o.at??live()}::timestamptz,${o.review}::uuid,${o.expected}::bigint,${'key' in o?o.key:key('lp')})`.then(r=>r[0]);
// the internal locale writer as c10_definer (N-4): authority minted for the actor, tenant context set as the public writer sets it
const internalLocale=(X,who,o,db=admin)=>db.begin(async tx=>{
  await tx`SET LOCAL ROLE c10_definer`;
  const [m]=await tx`SELECT * FROM api._mint(${S(who)},${X.T}::uuid,${X.R}::uuid,'PublishLocalePolicy')`;
  await tx`SELECT set_config('c10.aud_tenant',${X.T},true)`;
  const [r]=await tx`SELECT * FROM api._publish_locale(${X.T}::uuid,${X.R}::uuid,${o.policyScope}::uuid,${o.mode},${o.locale??null},${o.tz??null},${o.at??live()}::timestamptz,
    ${o.review}::uuid,${o.expected}::bigint,${'key' in o?o.key:key('lpi')},${m.actor_id}::uuid,${m.authority_decision_id}::uuid)`;
  return r;});

const pick=(r,ks)=>r&&Object.fromEntries(ks.map(k=>[k,r[k]]));
const iso=d=>d.toISOString();
let A,B,PROFILE=uuid(),fx={},ent={},biz={},site={},loc={},REVIEW,BREVIEW;
try {
// ================================================================= world =================================================================
await seedPlan(admin,P,PLAN);
A=await world(admin,P,PLAN,'bh-a',['owner','cust','staff','req','sign','publisher','adopter','rev1','rev2']);
B=await world(admin,P,PLAN,'bh-b',['bowner','bcust']);
for(const a of [...ACTIONS,'CreateSite']){await A.grant('owner',a);await B.grant('bowner',a);}
// N-2
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'synthetic-bh-'+run},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
    parameters:{profile_key:'synthetic-bh-'+run,required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
const DRAFT=uuid();
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${DRAFT},1,now(),now(),${'synthetic-bh-draft-'+run},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'b'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
    parameters:{profile_key:'synthetic-bh-draft-'+run,required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'DRAFT')`;
// N-3
const old=new Date(Date.now()-3600_000);
const fA=makeFixtures(admin,P.maker);
for(const t of ['review','recon','recon2','legal'])fx[t]=await fA.seedEvidence(A.T,A.R,old,{key:'bh-'+t+'-'+run,body:JSON.stringify({bh:t,run})});
fx.foreign=await fA.seedEvidence(B.T,B.R,old,{key:'bh-foreign-'+run,body:JSON.stringify({bh:'foreign',run})});
// N-4: a real ordinary review route at A's root and its real review decisions
const rt={store:createRestrictedSettingsStore(w,verify),authority:createRestrictedSettingsAuthority(w,verify),life:createRestrictedLifecycle(w,verify)};
const service=createApprovalSettingsService(rt.store,rt.authority);
results.fixture={};
try{
  await supportHarness({admin,rt,service,seedEvidence:fA.seedEvidence,tok,P,A}).routePolicy({quorum:2});
  REVIEW=(await admin`SELECT id FROM pol.review_decision WHERE tenant_id=${A.T} AND decision='APPROVE' ORDER BY reviewed_at DESC LIMIT 1`)[0]?.id;
  results.fixture.review=REVIEW?'real':'none';
}catch(e){results.fixture.review=`${e.code}:${e.message}`;}

// ================================================================= roles =================================================================
await section('roles',async ro=>{
  const FNS=['api.provision_legal_entity(text,uuid,uuid,text,text,text,text,text,timestamptz,uuid)',
    'api.provision_business(text,uuid,uuid,uuid,text,uuid,text,text,text,text,timestamptz)',
    'api.configure_location(text,uuid,uuid,uuid,uuid,text,text,uuid,timestamptz,text)',
    'api.transition_business_lifecycle(text,uuid,uuid,uuid,text,timestamptz,text,uuid,uuid[],bigint,text)',
    'api.preflight_business_hierarchy(text,uuid,uuid,jsonb)',
    'api.provision_business_hierarchy(text,uuid,uuid,jsonb)',
    'api.publish_locale_policy(text,uuid,uuid,uuid,text,text,text,timestamptz,uuid,bigint,text)'];
  const WRITERS=FNS.filter(f=>!f.startsWith('api.preflight'));
  const INTERNAL=['api._provision_business(uuid,uuid,text,uuid,text,text,text,timestamptz,uuid,uuid,uuid)',
    'api._create_location(uuid,uuid,uuid,text,text,uuid,timestamptz,uuid,uuid,uuid)',
    'api._publish_locale(uuid,uuid,uuid,text,text,text,timestamptz,uuid,bigint,text,uuid,uuid)'];
  const ORGFNS=['org.language_profile_digest(text,text,text,text,text)','org.hierarchy_intent(jsonb)'];
  const TABLES=['org.language_profile','org.locale_policy','org.location','org.location_custodian','org.business_lifecycle','org.hierarchy_setup_receipt'];
  const exists=(await admin`SELECT count(*)::int n FROM unnest(${[...FNS,...INTERNAL,...ORGFNS]}::text[]) f WHERE to_regprocedure(f) IS NOT NULL`)[0].n;
  ro.functions_present=exists;
  ro.tables_present=(await admin`SELECT count(*)::int n FROM unnest(${TABLES}::text[]) t WHERE to_regclass(t) IS NOT NULL`)[0].n;
  if(exists<FNS.length+INTERNAL.length+ORGFNS.length||ro.tables_present<TABLES.length)throw new Error('slice-B objects absent');
  for(const r of ['c10_app_writer','c10_app_reader']){
    ro[r]={public_functions:(await admin`SELECT count(*)::int n FROM unnest(${FNS}::text[]) f WHERE has_function_privilege(${r},f::regprocedure,'EXECUTE')`)[0].n,
      internal:(await admin`SELECT count(*)::int n FROM unnest(${[...INTERNAL,...ORGFNS]}::text[]) f WHERE has_function_privilege(${r},f::regprocedure,'EXECUTE')`)[0].n,
      tables:(await admin`SELECT count(*)::int n FROM unnest(${TABLES}::text[]) t, unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p WHERE has_table_privilege(${r},t,p)`)[0].n};
  }
  ro.public_execute=(await admin`SELECT count(*)::int n FROM unnest(${[...FNS,...INTERNAL,...ORGFNS]}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure
    WHERE p.proacl IS NULL OR EXISTS (SELECT FROM aclexplode(p.proacl) a WHERE a.grantee=0)`)[0].n;
  ro.writers_definer_owned_pinned=(await admin`SELECT count(*)::int n FROM unnest(${FNS}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure
    WHERE pg_get_userbyid(p.proowner)='c10_definer' AND p.prosecdef AND p.proconfig = ARRAY['search_path=pg_catalog, pg_temp']`)[0].n;
  ro.internal_definer_owned_pinned_invoker=(await admin`SELECT count(*)::int n FROM unnest(${INTERNAL}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure
    WHERE pg_get_userbyid(p.proowner)='c10_definer' AND NOT p.prosecdef AND p.proconfig = ARRAY['search_path=pg_catalog, pg_temp']`)[0].n;
  ro.no_custom_set_clause=(await admin`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname IN ('api','org') AND EXISTS (SELECT FROM unnest(p.proconfig) c WHERE c LIKE 'c10.%')`)[0].n;
  ro.security_definer_outside_api=(await admin`SELECT array_agg(n.nspname||'.'||p.proname ORDER BY n.nspname||'.'||p.proname) f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.prosecdef AND n.nspname<>'api'`)[0].f;
  ro.forced_rls=(await admin`SELECT count(*)::int n FROM unnest(${TABLES}::text[]) t JOIN pg_class c ON c.oid=t::regclass WHERE c.relrowsecurity AND c.relforcerowsecurity`)[0].n;
  ro.tenant_scoped_policies=(await admin`SELECT count(DISTINCT tablename)::int n FROM pg_policies WHERE schemaname='org' AND tablename = ANY(${TABLES.map(t=>t.split('.')[1])}::text[])
    AND roles=ARRAY['c10_definer']::name[] AND coalesce(qual,with_check) LIKE '%rls_tenant()%'`)[0].n;
  ro.unscoped_new_policies=(await admin`SELECT array_agg(tablename||':'||cmd ORDER BY tablename) a FROM pg_policies WHERE schemaname='org' AND tablename = ANY(${TABLES.map(t=>t.split('.')[1])}::text[])
    AND coalesce(qual,'')||coalesce(with_check,'') NOT LIKE '%rls_tenant()%'`)[0].a;
  ro.writer_context_reset=(await admin`SELECT count(*)::int n FROM unnest(${WRITERS}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure
    WHERE p.prosrc LIKE '%ctx0 text := current_setting(''c10.aud_tenant'', true)%' AND p.prosrc LIKE '%PERFORM set_config(''c10.aud_tenant'', '''', true)%'
      AND (length(p.prosrc)-length(replace(p.prosrc,'RETURN;','')))/7 + 1
          = (length(p.prosrc)-length(replace(p.prosrc,'set_config(''c10.aud_tenant'', coalesce(ctx0, ''''), true)','')))/length('set_config(''c10.aud_tenant'', coalesce(ctx0, ''''), true)')`)[0].n;
  // guard order: verified subject first, READ COMMITTED next; authority (_mint) before resource admission; admission before the first INSERT
  ro.guard_order=(await admin`SELECT count(*)::int n FROM unnest(${WRITERS}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure
    WHERE strpos(p.prosrc,'api._require_verified_subject(p_subject)')>0 AND strpos(p.prosrc,'api._require_verified_subject(p_subject)')<strpos(p.prosrc,'pol.require_read_committed()')
      AND strpos(p.prosrc,'api._mint(')>0 AND strpos(p.prosrc,'api._mint(')<strpos(p.prosrc,'sas.resource_admission(')`)[0].n;
  ro.admission_before_effects=(await admin`SELECT count(*)::int n FROM unnest(${[...WRITERS,...INTERNAL]}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure
    WHERE strpos(p.prosrc,'INSERT INTO')=0 OR (strpos(p.prosrc,'sas.resource_admission(')>0 AND strpos(p.prosrc,'sas.resource_admission(')<strpos(p.prosrc,'INSERT INTO'))
      OR (p.proname LIKE '\\_%' AND strpos(p.prosrc,'sas.resource_admission(')=0)`)[0].n;
  // K-4: scope writers take the exclusive authority-graph lock before any other lock
  ro.graph_lock_first=(await admin`SELECT array_agg(p.proname ORDER BY p.proname) a FROM unnest(${WRITERS}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure
    WHERE strpos(p.prosrc,'pol.take_authority_barrier(p_tenant)')>0 AND strpos(p.prosrc,'pol.take_authority_barrier(p_tenant)')<strpos(p.prosrc,'api._mint(')
      AND strpos(p.prosrc,'pol.take_authority_barrier(p_tenant)')<strpos(p.prosrc,'pg_advisory_xact_lock')`)[0].a;
  ro.scope_constraints=(await admin`SELECT array_agg(conname::text ORDER BY conname) a FROM pg_constraint WHERE conrelid='iam.scope_registry'::regclass
    AND conname IN ('scope_registry_scope_kind_check','scope_registry_location_id_check','tenant_entity_business_site_shape','tenant_entity_business_site_location_shape',
                    'business_scope_coverage','scope_location_fk','location_scope_no_overlap')`)[0].a;
  ro.definer_scope_policies=(await admin`SELECT array_agg(policyname||':'||cmd ORDER BY policyname) a FROM pg_policies WHERE schemaname='iam' AND tablename='scope_registry'`)[0].a;
  ro.writer_reads_table=await refusal(()=>w`SELECT count(*) FROM org.location`);
  ro.writer_calls_internal=await refusal(()=>w`SELECT api._publish_locale(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)`);
});

// ================================================================= language ===============================================================
await section('language',async l=>{
  l.profiles=(await admin`SELECT array_agg(profile_key||':'||lang||':'||formatter||':'||numbering||':'||bundle_version ORDER BY profile_key) a FROM org.language_profile`)[0].a;
  l.digest_matches=(await admin`SELECT bool_and(manifest_digest=org.language_profile_digest(profile_key,lang,formatter,numbering,bundle_version)) ok FROM org.language_profile`)[0].ok;
  l.terminology=(await admin`SELECT array_agg(DISTINCT terminology_bundle_digest) a FROM org.language_profile`)[0].a;
  l.update=await refusal(()=>admin`UPDATE org.language_profile SET formatter='en' WHERE profile_key='BN'`);
  l.delete=await refusal(()=>admin`DELETE FROM org.language_profile WHERE profile_key='EN'`);
  l.wrong_digest=await refusal(()=>admin`INSERT INTO org.language_profile (profile_key,lang,formatter,numbering,bundle_version,manifest_digest,terminology_bundle_digest,fallback_profile_keys)
    VALUES ('XX','xx','xx','latn','b02-language-2',${'0'.repeat(64)},${'0'.repeat(64)},ARRAY['EN'])`);
});

// ================================================================= legal entity (FG-05) ===================================================
await section('legal_entity',async e=>{
  const ok=r=>r&&{replayed:r.replayed,scope:!!r.entity_scope_id,audit:Number(r.audit_seq)>0};
  const at=live(),r1=await entity('owner',A,{key:'le-1',evidence:fx.legal.artifact,at});
  ent.a1=r1.entity_id;ent.a1scope=r1.entity_scope_id;e.created=ok(r1);
  e.replay=ok(await entity('owner',A,{key:'le-1',evidence:fx.legal.artifact,at}));
  e.replay_same_entity=(await entity('owner',A,{key:'le-1',evidence:fx.legal.artifact,at})).entity_id===ent.a1;
  e.same_key_other_payload=await refusal(()=>entity('owner',A,{key:'le-1',evidence:fx.legal.artifact,currency:'XTT',at}));
  e.registration_held=await refusal(()=>entity('owner',A,{key:'le-reg',registration:'REG-123'}));
  e.currency_absent=await refusal(()=>entity('owner',A,{key:'le-nc',currency:null}));
  e.jurisdiction_absent=await refusal(()=>entity('owner',A,{key:'le-nj',jurisdiction:null}));
  e.currency_invalid=await refusal(()=>entity('owner',A,{key:'le-ic',currency:'tk'}));
  e.name_absent=await refusal(()=>entity('owner',A,{key:'le-nn',name:null}));
  e.key_invalid=await refusal(()=>entity('owner',A,{key:'bad key'}));
  e.not_live=await refusal(()=>entity('owner',A,{key:'le-old',at:new Date(Date.now()-60_000)}));
  e.future=await refusal(()=>entity('owner',A,{key:'le-fut',at:new Date(Date.now()+60_000)}));
  e.foreign_evidence=await refusal(()=>entity('owner',A,{key:'le-fe',evidence:fx.foreign.artifact}));
  e.no_grant=await refusal(()=>entity('staff',A,{key:'le-ng'}));
  e.non_member=await refusal(()=>entity('outsider',A,{key:'le-nm'}));
  e.foreign_scope=await refusal(()=>entity('owner',A,{key:'le-fs',scope:B.R}));
  const [s]=await admin`SELECT l.legal_name, l.base_currency, l.jurisdiction_key, l.registration_ref, l.state, l.setup_key, s.scope_kind, s.valid_to IS NULL open,
      s.valid_from=l.effective_from same_from, c.action_key, c.contract_version, c.state rstate, c.idempotency_key, c.result_projection->>'evidence_id'=${fx.legal.artifact} ev,
      (SELECT count(*)::int FROM aud.audit_record a WHERE a.tenant_id=l.tenant_id AND a.subject_table='org.legal_entity' AND a.subject_id=l.id) audits,
      org.current_entity_scope(l.tenant_id,l.id)=s.id current
    FROM org.legal_entity l JOIN iam.scope_registry s ON (s.tenant_id,s.entity_id,s.scope_kind)=(l.tenant_id,l.id,'ENTITY')
    JOIN ops.command_receipt c ON (c.tenant_id,c.action_key,c.idempotency_key)=(l.tenant_id,'ProvisionLegalEntity','le-1') WHERE l.id=${ent.a1}`;
  e.stored=s;
  e.nothing_written_on_refusal=(await admin`SELECT count(*)::int n FROM org.legal_entity WHERE tenant_id=${A.T}`)[0].n;
  e.owner_registration_insert=await refusal(()=>admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
    await tx`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
      VALUES (${uuid()},${A.T},1,now(),now(),'x','REG-1','XTS','ACTIVE','le-direct','XJ-SYNTH',now())`;}));
  ent.a2=(await entity('owner',A,{key:'le-2',currency:'XTT',jurisdiction:'XJ-OTHER',name:'Second Synthetic Entity'})).entity_id;
  ent.b1=(await entity('bowner',B,{key:'le-b1'})).entity_id;
});

// ================================================================= business (FG-06) =======================================================
await section('business',async b=>{
  const at=live(),r1=await business('owner',A,{entity:ent.a1,key:'bz-1',locale:'BN',tz:'Asia/Dhaka',at});
  biz.a1=r1.business_id;biz.a1scope=r1.business_scope_id;biz.a1locale=r1.locale_policy_id;
  b.created={replayed:r1.replayed,assoc:!!r1.association_id,scope:!!r1.business_scope_id,locale:!!r1.locale_policy_id};
  b.replay=(await business('owner',A,{entity:ent.a1,key:'bz-1',locale:'BN',tz:'Asia/Dhaka',at})).replayed;
  b.same_key_other_payload=await refusal(()=>business('owner',A,{entity:ent.a1,key:'bz-1',locale:'EN',tz:'Asia/Dhaka',at}));
  b.locale_absent=await refusal(()=>business('owner',A,{entity:ent.a1,key:'bz-nl',locale:null}));
  b.timezone_absent=await refusal(()=>business('owner',A,{entity:ent.a1,key:'bz-nt',tz:null}));
  b.currency_absent=await refusal(()=>business('owner',A,{entity:ent.a1,key:'bz-nc',currency:null}));
  b.currency_not_entity=await refusal(()=>business('owner',A,{entity:ent.a1,key:'bz-wc',currency:'XTT'}));
  b.locale_unknown=await refusal(()=>business('owner',A,{entity:ent.a1,key:'bz-ul',locale:'bn-BD'}));
  b.timezone_unknown=await refusal(()=>business('owner',A,{entity:ent.a1,key:'bz-ut',tz:'Mars/Olympus'}));
  b.profile_not_ready=await refusal(()=>business('owner',A,{entity:ent.a1,key:'bz-pd',profile:DRAFT}));
  b.profile_unknown=await refusal(()=>business('owner',A,{entity:ent.a1,key:'bz-pu',profile:uuid()}));
  b.entity_unknown=await refusal(()=>business('owner',A,{entity:uuid(),key:'bz-eu'}));
  b.entity_other_tenant=await refusal(()=>business('owner',A,{entity:ent.b1,key:'bz-eb'}));
  b.no_grant=await refusal(()=>business('staff',A,{entity:ent.a1,key:'bz-ng'}));
  b.name_invalid=await refusal(()=>business('owner',A,{entity:ent.a1,key:'bz-ni',name:''}));
  const [s]=await admin`SELECT x.state, x.version, x.name, x.setup_key, e.entity_id=${ent.a1} assoc_entity, e.valid_to IS NULL assoc_open,
      s.scope_kind, s.entity_id=${ent.a1} scope_entity, org.current_business_scope(x.tenant_id,${ent.a1}::uuid,x.id)=s.id current,
      lp.version lp_version, lp.change_mode, lp.locale, lp.language_profile_key, lp.timezone, lp.currency, lp.jurisdiction, lp.review_id IS NULL no_review,
      lp.language_resource_manifest_digest=(SELECT manifest_digest FROM org.language_profile WHERE profile_key='BN') manifest,
      lp.fallback_profile_keys, lp.scope_id=s.id lp_scope, c.action_key, c.contract_version
    FROM org.business x JOIN org.business_entity e ON (e.tenant_id,e.business_id)=(x.tenant_id,x.id)
    JOIN iam.scope_registry s ON (s.tenant_id,s.business_id,s.scope_kind)=(x.tenant_id,x.id,'BUSINESS')
    JOIN org.locale_policy lp ON (lp.tenant_id,lp.id)=(x.tenant_id,${biz.a1locale}::uuid)
    JOIN ops.command_receipt c ON (c.tenant_id,c.action_key,c.idempotency_key)=(x.tenant_id,'ProvisionBusiness','bz-1') WHERE x.id=${biz.a1}`;
  b.stored=s;
  b.business_has_no_currency_column=(await admin`SELECT count(*)::int n FROM pg_attribute WHERE attrelid='org.business'::regclass AND attname LIKE '%currency%' AND NOT attisdropped`)[0].n;
  b.counts=(await admin`SELECT (SELECT count(*) FROM org.business WHERE tenant_id=${A.T})::int businesses, (SELECT count(*) FROM org.locale_policy WHERE tenant_id=${A.T})::int policies`)[0];
  // the second entity (other currency and jurisdiction) carries its own facts into its business's first policy
  const r2=await business('owner',A,{entity:ent.a2,key:'bz-2',locale:'ENG_BNG',currency:'XTT',tz:'UTC'});
  biz.a2=r2.business_id;biz.a2scope=r2.business_scope_id;
  b.second=(await admin`SELECT currency, jurisdiction, locale, language_profile_key FROM org.locale_policy WHERE id=${r2.locale_policy_id}`)[0];
  biz.a3=(await business('owner',A,{entity:ent.a1,key:'bz-3',name:'Synthetic Archive Target'})).business_id;
  biz.b1=(await business('bowner',B,{entity:ent.b1,key:'bz-b1'})).business_id;
});

// ================================================================= location (FG-08) =======================================================
await section('location',async l=>{
  const mk=async(tag,b)=>(await w`SELECT * FROM api.create_site(${S('owner')},${A.T},${A.R},${b},${'Synthetic '+tag},'SHOP',${live()},${'S-'+tag+'-'+run},${key('site')})`)[0];
  site.a1=(await mk('a1',biz.a1)).site_id;site.a2=(await mk('a2',biz.a1)).site_id;
  site.b1=(await w`SELECT * FROM api.create_site(${S('bowner')},${B.T},${B.R},${biz.b1},'Synthetic B','SHOP',${live()},${'S-b1-'+run},${key('site')})`)[0].site_id;
  const at=live(),r1=await location('owner',A,{site:site.a1,code:'L-ROOT',kind:'STORE_ROOM',custodian:P.cust,key:'loc-1',at});
  loc.root=r1.location_id;l.root={replayed:r1.replayed,scope:!!r1.location_scope_id,custodian:!!r1.custodian_link_id};
  l.replay=(await location('owner',A,{site:site.a1,code:'L-ROOT',kind:'STORE_ROOM',custodian:P.cust,key:'loc-1',at})).replayed;
  l.same_key_other_payload=await refusal(()=>location('owner',A,{site:site.a1,code:'L-ROOT',kind:'SHELF',custodian:P.cust,key:'loc-1',at}));
  const r2=await location('owner',A,{site:site.a1,parent:loc.root,code:'L-SHELF-1'});
  loc.shelf=r2.location_id;l.child={replayed:r2.replayed,custodian:r2.custodian_link_id};
  loc.bin=(await location('owner',A,{site:site.a1,parent:loc.shelf,code:'L-BIN-1',kind:'BIN'})).location_id;
  l.code_reused=await refusal(()=>location('owner',A,{site:site.a1,code:'L-ROOT'}));
  l.same_code_other_site=(await location('owner',A,{site:site.a2,code:'L-ROOT'})).replayed;
  l.parent_other_site=await refusal(()=>location('owner',A,{site:site.a2,parent:loc.root,code:'L-X'}));
  l.parent_unknown=await refusal(()=>location('owner',A,{site:site.a1,parent:uuid(),code:'L-Y'}));
  l.site_unknown=await refusal(()=>location('owner',A,{site:uuid(),code:'L-Z'}));
  l.site_other_tenant=await refusal(()=>location('owner',A,{site:site.b1,code:'L-Z'}));
  l.custodian_not_member=await refusal(()=>location('owner',A,{site:site.a1,code:'L-C1',custodian:P.outsider}));
  l.custodian_other_tenant=await refusal(()=>location('owner',A,{site:site.a1,code:'L-C2',custodian:P.bcust}));
  l.custodian_unknown=await refusal(()=>location('owner',A,{site:site.a1,code:'L-C3',custodian:uuid()}));
  l.code_invalid=await refusal(()=>location('owner',A,{site:site.a1,code:'bad code'}));
  l.kind_absent=await refusal(()=>location('owner',A,{site:site.a1,code:'L-K',kind:null}));
  l.no_grant=await refusal(()=>location('staff',A,{site:site.a1,code:'L-NG'}));
  // custody is a link, not a grant (R-05): the custodian gains no authority grant and no membership
  l.custodian_grants=(await admin`SELECT count(*)::int n FROM iam.authority_grant g JOIN iam.membership m ON (m.tenant_id,m.id)=(g.tenant_id,g.membership_id) WHERE m.principal_id=${P.cust}`)[0].n;
  l.custodian_link=(await admin`SELECT c.custodian_principal_id=${P.cust} who, m.principal_id=${P.cust} via_membership, m.state FROM org.location_custodian c
    JOIN iam.membership m ON (m.tenant_id,m.id)=(c.tenant_id,c.membership_id) WHERE c.location_id=${loc.root}`)[0];
  l.scopes=(await admin`SELECT array_agg(l.location_code||':'||s.scope_kind||':'||(s.site_id=l.site_id)||':'||(s.business_id=${biz.a1})||':'||(s.valid_to IS NOT DISTINCT FROM ss.valid_to) ORDER BY l.location_code) a
    FROM org.location l JOIN iam.scope_registry s ON (s.tenant_id,s.location_id)=(l.tenant_id,l.id) JOIN iam.scope_registry ss ON (ss.tenant_id,ss.site_id,ss.scope_kind)=(l.tenant_id,l.site_id,'SITE') WHERE l.site_id=${site.a1}`)[0].a;
  // acyclic and immutable: a row may not be its own parent, may not be retargeted, and an owner cycle is refused
  l.own_parent=await refusal(()=>admin.begin(async tx=>{const id=uuid();const [c]=await tx`SELECT * FROM org.location WHERE id=${loc.root}`;
    await tx`INSERT INTO org.location (id,tenant_id,version,created_at,updated_at,site_id,location_code,kind,state,parent_location_id,effective_from,actor_id,authority_decision_id,occurrence_id)
      VALUES (${id},${A.T},1,now(),now(),${site.a1},'L-SELF','BIN','ACTIVE',${id},now(),${c.actor_id},${c.authority_decision_id},${c.occurrence_id})`;}));
  l.retarget_parent=await refusal(()=>admin`UPDATE org.location SET parent_location_id=${loc.bin} WHERE id=${loc.root}`);
  l.delete=await refusal(()=>admin`DELETE FROM org.location WHERE id=${loc.bin}`);
  l.scope_outside_site=await refusal(()=>admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,site_id,location_id,valid_from)
    SELECT ${uuid()},${A.T},'LOCATION',${ent.a1},${biz.a1},${site.a1},${loc.bin},now()-interval '1 day'`);
  l.scope_wrong_site=await rolledBack(async tx=>{await tx`UPDATE iam.scope_registry SET valid_to=now()+interval '1 second' WHERE scope_kind='LOCATION' AND location_id=${loc.bin}`;
    return refusal(()=>tx.savepoint(sp=>sp`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,site_id,location_id,valid_from)
      SELECT ${uuid()},${A.T},'LOCATION',${ent.a1},${biz.a1},${site.a2},${loc.bin},now()+interval '2 seconds'`));});
  l.scope_shape=await refusal(()=>admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,business_id,site_id,location_id,valid_from)
    SELECT ${uuid()},${A.T},'SITE',${ent.a1},${biz.a1},${site.a1},${loc.bin},now()`);
  // ending a SITE scope caps its LOCATION scopes at the same instant (kept inside the site)
  l.cap=await rolledBack(async tx=>{await tx`UPDATE iam.scope_registry SET valid_to=now()+interval '1 hour' WHERE scope_kind='SITE' AND site_id=${site.a1}`;
    return (await tx`SELECT bool_and(l.valid_to=s.valid_to) ok, count(*)::int n FROM iam.scope_registry l JOIN iam.scope_registry s ON (s.tenant_id,s.site_id,s.scope_kind)=(l.tenant_id,l.site_id,'SITE')
      WHERE l.scope_kind='LOCATION' AND l.site_id=${site.a1}`)[0];});
});

// ================================================================= lifecycle (FG-10) ======================================================
await section('lifecycle',async c=>{
  c.stale=await refusal(()=>lifecycle('owner',A,{business:biz.a3,transition:'PAUSE',expected:7}));
  c.resume_active=await refusal(()=>lifecycle('owner',A,{business:biz.a3,transition:'RESUME',expected:1}));
  c.invalid_transition=await refusal(()=>lifecycle('owner',A,{business:biz.a3,transition:'DELETE',expected:1}));
  c.no_reconciliation=await refusal(()=>lifecycle('owner',A,{business:biz.a3,transition:'PAUSE',expected:1,recon:[]}));
  c.duplicate_reconciliation=await refusal(()=>lifecycle('owner',A,{business:biz.a3,transition:'PAUSE',expected:1,recon:[fx.recon.artifact,fx.recon.artifact]}));
  c.foreign_review=await refusal(()=>lifecycle('owner',A,{business:biz.a3,transition:'PAUSE',expected:1,review:fx.foreign.artifact}));
  c.foreign_business=await refusal(()=>lifecycle('owner',A,{business:biz.b1,transition:'PAUSE',expected:1}));
  c.no_grant=await refusal(()=>lifecycle('staff',A,{business:biz.a3,transition:'PAUSE',expected:1}));
  c.reason_absent=await refusal(()=>lifecycle('owner',A,{business:biz.a3,transition:'PAUSE',expected:1,reason:null}));
  const at=live(),p=await lifecycle('owner',A,{business:biz.a3,transition:'PAUSE',expected:1,key:'lc-pause',at});
  c.pause=pick(p,['state','version','replayed']);
  c.pause_replay=pick(await lifecycle('owner',A,{business:biz.a3,transition:'PAUSE',expected:1,key:'lc-pause',at}),['state','version','replayed']);
  c.paused_scope_not_current=(await admin`SELECT org.current_business_scope(${A.T}::uuid,${ent.a1}::uuid,${biz.a3}::uuid) IS NULL n`)[0].n;
  c.site_under_paused=await refusal(()=>w`SELECT * FROM api.create_site(${S('owner')},${A.T},${A.R},${biz.a3},'Synthetic P','SHOP',${live()},${'S-p-'+run},${key('site')})`);
  c.pause_again=await refusal(()=>lifecycle('owner',A,{business:biz.a3,transition:'PAUSE',expected:2}));
  c.resume=pick(await lifecycle('owner',A,{business:biz.a3,transition:'RESUME',expected:2,recon:[fx.recon.artifact,fx.recon2.artifact]}),['state','version','replayed']);
  c.other_business_untouched=(await admin`SELECT state||':'||version s FROM org.business WHERE id=${biz.a1}`)[0].s;
  c.archive_with_site=await refusal(()=>lifecycle('owner',A,{business:biz.a1,transition:'ARCHIVE',expected:1}));
  c.archive=pick(await lifecycle('owner',A,{business:biz.a3,transition:'ARCHIVE',expected:3}),['state','version','replayed']);
  c.archived_scope_ended=(await admin`SELECT valid_to IS NOT NULL AND valid_to<=clock_timestamp() ended FROM iam.scope_registry WHERE scope_kind='BUSINESS' AND business_id=${biz.a3}`)[0].ended;
  c.resume_archived=await refusal(()=>lifecycle('owner',A,{business:biz.a3,transition:'RESUME',expected:4}));
  c.history=(await admin`SELECT string_agg(transition||':'||from_state||'>'||to_state||':'||result_version,',' ORDER BY result_version) h FROM org.business_lifecycle WHERE business_id=${biz.a3}`)[0].h;
  c.history_update=await refusal(()=>admin`UPDATE org.business_lifecycle SET reason='rewritten' WHERE business_id=${biz.a3}`);
  c.history_delete=await refusal(()=>admin`DELETE FROM org.business_lifecycle WHERE business_id=${biz.a3}`);
  // the definer may move the business row only to a state and version that a lifecycle row records
  c.definer_state_without_history=await rolledBack(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
    return (await tx`UPDATE org.business SET state='PAUSED', version=version+1 WHERE id=${biz.a2}`).count;});
});

// ================================================================= hierarchy (FG-09) ======================================================
const H1=(o={})=>({entity_selector:{entity_id:o.entity??ent.a1},setup_key:o.key??'hier-1',effective_from:iso(o.at??live()),
  businesses:o.businesses??[{business_key:'shop',business_name:'Synthetic Hierarchy Shop',profile_version_id:PROFILE,locale:'ENG_BNG',timezone:'Asia/Dhaka',
    sites:[{site_code:'HS-1-'+run,site_name:'Synthetic Hierarchy Site',site_kind:'SHOP',
      locations:[{location_code:'H-BIN',location_kind:'BIN',parent_location_code:'H-ROOM'},{location_code:'H-ROOM',location_kind:'STORE_ROOM'}]}]}]});
const withDigest=async(req,X=A)=>({...req,preflight_digest:(await preflight('owner',X,req)).intent_digest});
await section('hierarchy',async h=>{
  const pf=await preflight('owner',A,H1());
  h.preflight=pick(pf,['business_count','site_count','location_count']);
  h.preflight_order_independent=(await preflight('owner',A,H1({businesses:[{...H1().businesses[0],sites:[{...H1().businesses[0].sites[0],
    locations:[...H1().businesses[0].sites[0].locations].reverse()}]}]}))).intent_digest===pf.intent_digest;
  h.preflight_no_grant=await refusal(()=>preflight('staff',A,H1()));
  h.digest_mismatch=await refusal(()=>hierarchy('owner',A,{...H1(),preflight_digest:'0'.repeat(64)}));
  h.new_entity_intent=await refusal(async()=>{const r={...H1()};r.entity_selector={new_entity_intent_ref:uuid()};return hierarchy('owner',A,await withDigest(r));});
  h.unknown_entity=await refusal(async()=>hierarchy('owner',A,await withDigest(H1({entity:uuid()}))));
  h.timezone_absent=await refusal(async()=>{const r=H1();delete r.businesses[0].timezone;return hierarchy('owner',A,await withDigest(r));});
  h.locale_absent=await refusal(async()=>{const r=H1();delete r.businesses[0].locale;return hierarchy('owner',A,await withDigest(r));});
  h.site_kind_absent=await refusal(async()=>{const r=H1();delete r.businesses[0].sites[0].site_kind;return hierarchy('owner',A,await withDigest(r));});
  h.cycle=await refusal(async()=>{const r=H1();r.businesses[0].sites[0].locations=[{location_code:'C-A',location_kind:'BIN',parent_location_code:'C-B'},
    {location_code:'C-B',location_kind:'BIN',parent_location_code:'C-A'}];return hierarchy('owner',A,await withDigest(r));});
  h.self_parent=await refusal(async()=>{const r=H1();r.businesses[0].sites[0].locations=[{location_code:'C-A',location_kind:'BIN',parent_location_code:'C-A'}];
    return hierarchy('owner',A,await withDigest(r));});
  h.unknown_parent_code=await refusal(async()=>{const r=H1();r.businesses[0].sites[0].locations=[{location_code:'C-A',location_kind:'BIN',parent_location_code:'C-Z'}];
    return hierarchy('owner',A,await withDigest(r));});
  h.duplicate_location_code=await refusal(async()=>{const r=H1();r.businesses[0].sites[0].locations=[{location_code:'C-A',location_kind:'BIN'},{location_code:'C-A',location_kind:'BIN'}];
    return hierarchy('owner',A,await withDigest(r));});
  h.site_code_used=await refusal(async()=>{const r=H1();r.businesses[0].sites[0].site_code='S-a1-'+run;return hierarchy('owner',A,await withDigest(r));});
  h.profile_not_ready=await refusal(async()=>{const r=H1();r.businesses[0].profile_version_id=DRAFT;return hierarchy('owner',A,await withDigest(r));});
  h.unknown_property=await refusal(async()=>hierarchy('owner',A,{...(await withDigest(H1())),tenant_hint:'x'}));
  h.no_grant=await refusal(async()=>hierarchy('staff',A,await withDigest(H1())));
  h.nothing_written=(await admin`SELECT (SELECT count(*) FROM org.hierarchy_setup_receipt WHERE tenant_id=${A.T})::int receipts,
    (SELECT count(*) FROM org.site WHERE tenant_id=${A.T} AND site_code=${'HS-1-'+run})::int sites`)[0];
  // a failure after the site rows are written rolls the whole hierarchy back (fault injected on org.location inside a savepoint)
  const req=await withDigest(H1());
  h.fault_after_site=await rolledBack(async tx=>{
    await tx`CREATE FUNCTION pg_temp.bh_fault() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected fault after site insert' USING ERRCODE='P0001'; END $$`;
    await tx`CREATE TRIGGER bh_fault BEFORE INSERT ON org.location FOR EACH ROW EXECUTE FUNCTION pg_temp.bh_fault()`;
    await tx.unsafe('SET LOCAL ROLE '+W);
    const r=await refusal(()=>tx.savepoint(sp=>sp`SELECT * FROM api.provision_business_hierarchy(${S('owner')},${A.T}::uuid,${A.R}::uuid,${tx.json(req)}::jsonb)`));
    await tx`RESET ROLE`;
    const [n]=await tx`SELECT (SELECT count(*) FROM org.site WHERE site_code=${'HS-1-'+run})::int sites, (SELECT count(*) FROM org.business WHERE setup_key LIKE 'hier-1:%')::int businesses,
      (SELECT count(*) FROM ops.command_receipt WHERE action_key='ProvisionBusinessHierarchy')::int receipts`;
    return {refusal:r,...n};});
  const c1=await hierarchy('owner',A,req);
  h.created={replayed:c1.replayed,businesses:c1.business_ids.length,sites:c1.site_ids.length,locations:c1.location_ids.length};
  h.replay=(await hierarchy('owner',A,req)).replayed;
  // quick/advanced: the same intent under another setup key (and another start) is the same hierarchy
  const quick=await hierarchy('owner',A,await withDigest(H1({key:'hier-quick'})));
  h.same_intent_other_key={replayed:quick.replayed,same:quick.setup_receipt_id===c1.setup_receipt_id};
  h.same_intent_other_actor=await refusal(async()=>{await A.grant('cust','ProvisionBusinessHierarchy');return hierarchy('cust',A,await withDigest(H1({key:'hier-cust'})));});
  h.same_key_other_intent=await refusal(async()=>{const r=H1();r.businesses[0].business_name='Changed';return hierarchy('owner',A,await withDigest(r));});
  const [m]=await admin`SELECT r.intent_digest=${pf.intent_digest} intent, r.result_manifest_digest=encode(sha256(convert_to(r.result_manifest::text,'UTF8')),'hex') manifest_hash,
      r.result_manifest_ref IS NULL ref_held, r.entity_id=${ent.a1} entity, jsonb_array_length(r.result_manifest->'businesses') nb,
      (SELECT array_agg(l.location_code||'<'||coalesce(p.location_code,'-') ORDER BY l.location_code) FROM org.location l LEFT JOIN org.location p ON p.id=l.parent_location_id
         WHERE l.site_id=${c1.site_ids[0]}) tree,
      (SELECT count(*)::int FROM iam.scope_registry s WHERE s.tenant_id=r.tenant_id AND (s.business_id=ANY(${c1.business_ids}::uuid[]))) scopes,
      (SELECT lp.language_profile_key||':'||lp.timezone||':'||lp.currency||':'||lp.jurisdiction FROM org.locale_policy lp WHERE lp.tenant_id=r.tenant_id AND lp.business_id=${c1.business_ids[0]}) locale,
      (SELECT count(*)::int FROM ops.command_receipt c WHERE c.tenant_id=r.tenant_id AND c.action_key='ProvisionBusinessHierarchy') receipts,
      (SELECT count(*)::int FROM aud.audit_record a WHERE a.tenant_id=r.tenant_id AND a.action_key='ProvisionBusinessHierarchy') audits
    FROM org.hierarchy_setup_receipt r WHERE r.id=${c1.setup_receipt_id}`;
  h.stored=m;
  h.manifest_matches_rows=(await admin`SELECT r.result_manifest @> jsonb_build_object('businesses',jsonb_build_array(jsonb_build_object('business_id',${c1.business_ids[0]}::text))) ok
    FROM org.hierarchy_setup_receipt r WHERE r.id=${c1.setup_receipt_id}`)[0].ok;
  h.receipt_update=await refusal(()=>admin`UPDATE org.hierarchy_setup_receipt SET intent_digest=${'1'.repeat(64)} WHERE id=${c1.setup_receipt_id}`);
  h.forged_manifest=await refusal(()=>admin.begin(async tx=>{const [r]=await tx`SELECT * FROM org.hierarchy_setup_receipt WHERE id=${c1.setup_receipt_id}`;
    await tx`INSERT INTO org.hierarchy_setup_receipt (id,tenant_id,setup_key,intent_digest,entity_id,result_manifest,result_manifest_digest,result_manifest_ref,occurrence_id,
      command_receipt_id,actor_id,authority_decision_id,payload_hash,effective_from,created_at)
      VALUES (${uuid()},${A.T},'forged',${'2'.repeat(64)},${ent.a1},${tx.json({businesses:[]})},${'3'.repeat(64)},NULL,${r.occurrence_id},${r.command_receipt_id},${r.actor_id},
        ${r.authority_decision_id},${r.payload_hash},now(),now())`;}));
});

// ================================================================= locale (FG-11/R-07) ====================================================
await section('locale',async lc=>{
  const ver=async s=>(await admin`SELECT max(version)::int v FROM org.locale_policy WHERE scope_id=${s}`)[0].v;
  const head=async s=>(await admin`SELECT version, change_mode, locale, language_profile_key, timezone, currency, jurisdiction, review_id IS NOT NULL reviewed,
    prior_id IS NOT NULL has_prior FROM org.locale_policy WHERE scope_id=${s} ORDER BY version DESC LIMIT 1`)[0];
  const snap=async()=>(await admin`SELECT (SELECT row_to_json(l)::text FROM org.legal_entity l WHERE id=${ent.a1}) entity, (SELECT row_to_json(b)::text FROM org.business b WHERE id=${biz.a1}) business,
    (SELECT row_to_json(p)::text FROM org.locale_policy p WHERE id=${biz.a1locale}) first`)[0];
  lc.initial=await head(biz.a1scope);
  // public writer: request shape (one mode per change; partial input), scope, review binding
  const pub=o=>refusal(()=>publishLocale('owner',A,{policyScope:biz.a1scope,review:REVIEW,expected:1,...o}));
  lc.locale_with_timezone=await pub({mode:'DISPLAY_LOCALE',locale:'EN',tz:'UTC'});
  lc.timezone_with_locale=await pub({mode:'BUSINESS_TIMEZONE',locale:'EN',tz:'UTC'});
  lc.locale_missing=await pub({mode:'DISPLAY_LOCALE'});
  lc.timezone_missing=await pub({mode:'BUSINESS_TIMEZONE'});
  lc.mode_invalid=await pub({mode:'CURRENCY',locale:'EN'});
  lc.review_missing=await pub({mode:'DISPLAY_LOCALE',locale:'EN',review:null});
  lc.scope_not_business=await pub({mode:'DISPLAY_LOCALE',locale:'EN',policyScope:A.R});
  lc.scope_other_tenant=await pub({mode:'DISPLAY_LOCALE',locale:'EN',policyScope:uuid()});
  lc.review_other_action=await pub({mode:'DISPLAY_LOCALE',locale:'EN'});
  lc.review_unknown=await pub({mode:'DISPLAY_LOCALE',locale:'EN',review:uuid()});
  lc.no_grant=await refusal(()=>publishLocale('staff',A,{policyScope:biz.a1scope,mode:'DISPLAY_LOCALE',locale:'EN',review:REVIEW,expected:1}));
  lc.public_writer_positive_path='NOT_RUN: PublishLocalePolicy approval requests open in slice E';
  // internal writer (N-4): the snapshot chain
  const s0=await snap();
  const i=(o)=>internalLocale(A,'owner',{policyScope:biz.a1scope,review:REVIEW,...o});
  lc.unchanged=await refusal(()=>i({mode:'DISPLAY_LOCALE',locale:'BN',expected:1}));
  lc.stale=await refusal(()=>i({mode:'DISPLAY_LOCALE',locale:'EN',expected:5}));
  lc.locale_unknown=await refusal(()=>i({mode:'DISPLAY_LOCALE',locale:'en-US',expected:1}));
  lc.timezone_unknown=await refusal(()=>i({mode:'BUSINESS_TIMEZONE',tz:'Mars/Olympus',expected:1}));
  const at=live(),v2=await i({mode:'DISPLAY_LOCALE',locale:'EN',expected:1,key:'lpi-v2',at});
  lc.locale_only={version:Number(v2.version),replayed:v2.replayed};
  lc.locale_only_head=await head(biz.a1scope);
  const s1=await snap();
  lc.locale_only_invariant={entity:s1.entity===s0.entity,business:s1.business===s0.business,first:s1.first===s0.first};
  lc.replay=(await i({mode:'DISPLAY_LOCALE',locale:'EN',expected:1,key:'lpi-v2',at})).replayed;
  const v3=await i({mode:'BUSINESS_TIMEZONE',tz:'UTC',expected:2});
  lc.timezone_only={version:Number(v3.version),replayed:v3.replayed};
  lc.timezone_only_head=await head(biz.a1scope);
  const s2=await snap();
  lc.timezone_only_invariant={entity:s2.entity===s0.entity,business:s2.business===s0.business,first:s2.first===s0.first};
  lc.history=(await admin`SELECT string_agg(version||':'||change_mode||':'||language_profile_key||':'||timezone||':'||currency||':'||jurisdiction,',' ORDER BY version) h FROM org.locale_policy WHERE scope_id=${biz.a1scope}`)[0].h;
  lc.chain_linked=(await admin`SELECT bool_and(p.id IS NOT NULL) ok FROM org.locale_policy c LEFT JOIN org.locale_policy p ON (p.tenant_id,p.id,p.version)=(c.tenant_id,c.prior_id,c.version-1)
    WHERE c.scope_id=${biz.a1scope} AND c.version>1`)[0].ok;
  // the table refuses a snapshot that changes the legal/accounting basis, a second field, or breaks the chain (owner, every trigger on)
  const forge=o=>refusal(()=>admin.begin(async tx=>{const [h]=await tx`SELECT * FROM org.locale_policy WHERE scope_id=${biz.a1scope} ORDER BY version DESC LIMIT 1`;
    const row={...h,id:uuid(),version:Number(h.version)+1,prior_id:h.id,created_at:new Date(),effective_from:new Date(),change_mode:'BUSINESS_TIMEZONE',timezone:'Asia/Tokyo',...o};
    await tx`INSERT INTO org.locale_policy ${tx(row)}`;}));
  lc.forge_currency=await forge({currency:'XTT'});
  lc.forge_jurisdiction=await forge({jurisdiction:'XJ-OTHER'});
  lc.forge_two_fields=await forge({language_profile_key:'BN',locale:'bn-BD',language_resource_manifest_digest:(await admin`SELECT manifest_digest d FROM org.language_profile WHERE profile_key='BN'`)[0].d});
  lc.forge_fork=await forge({version:2});
  lc.forge_retroactive=await forge({effective_from:new Date(Date.now()-86400_000)});
  lc.forge_without_review=await forge({review_id:null});
  lc.forge_wrong_entity=await forge({entity_id:ent.a2});
  lc.update=await refusal(()=>admin`UPDATE org.locale_policy SET timezone='UTC' WHERE id=${biz.a1locale}`);
  lc.delete=await refusal(()=>admin`DELETE FROM org.locale_policy WHERE id=${biz.a1locale}`);
  lc.final_version=await ver(biz.a1scope);
});

// ================================================================= concurrency ============================================================
await section('concurrency',async c=>{
  const at=live();
  c.legal_entity=await settle([entity('owner',A,{key:'cc-le',at},w2),entity('owner',A,{key:'cc-le',at},w3)]);
  c.legal_entity_rows=(await admin`SELECT count(*)::int n FROM org.legal_entity WHERE tenant_id=${A.T} AND setup_key='cc-le'`)[0].n;
  const at2=live();
  c.business=await settle([business('owner',A,{entity:ent.a1,key:'cc-bz',at:at2},w2),business('owner',A,{entity:ent.a1,key:'cc-bz',at:at2},w3)]);
  c.business_rows=(await admin`SELECT count(*)::int n FROM org.business WHERE tenant_id=${A.T} AND setup_key='cc-bz'`)[0].n;
  c.location=await settle([location('owner',A,{site:site.a2,code:'CC-L'},w2),location('owner',A,{site:site.a2,code:'CC-L'},w3)]);
  c.location_rows=(await admin`SELECT count(*)::int n FROM org.location WHERE site_id=${site.a2} AND location_code='CC-L'`)[0].n;
  c.lifecycle=await settle([lifecycle('owner',A,{business:biz.a2,transition:'PAUSE',expected:1},w2),lifecycle('owner',A,{business:biz.a2,transition:'PAUSE',expected:1},w3)]);
  c.lifecycle_rows=(await admin`SELECT count(*)::int n FROM org.business_lifecycle WHERE business_id=${biz.a2}`)[0].n;
  const req=await withDigest(H1({key:'cc-hier',businesses:[{business_key:'cc',business_name:'Synthetic Concurrent',profile_version_id:PROFILE,locale:'EN',timezone:'UTC',
    sites:[{site_code:'CC-S-'+run,site_name:'Synthetic CC',site_kind:'SHOP',locations:[{location_code:'CC-1',location_kind:'BIN'}]}]}]}));
  c.hierarchy=await settle([hierarchy('owner',A,req,w2),hierarchy('owner',A,req,w3)]);
  c.hierarchy_rows=(await admin`SELECT count(*)::int n FROM org.hierarchy_setup_receipt WHERE tenant_id=${A.T} AND setup_key='cc-hier'`)[0].n;
  const v=(await admin`SELECT max(version)::int v FROM org.locale_policy WHERE scope_id=${biz.a1scope}`)[0].v;
  const l2=postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}}),l3=postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
  try{c.locale=await settle([internalLocale(A,'owner',{policyScope:biz.a1scope,review:REVIEW,mode:'DISPLAY_LOCALE',locale:'BN',expected:v},l2),
    internalLocale(A,'owner',{policyScope:biz.a1scope,review:REVIEW,mode:'BUSINESS_TIMEZONE',tz:'Asia/Dhaka',expected:v},l3)]);}
  finally{await l2.end();await l3.end();}
  c.locale_versions=(await admin`SELECT count(*)::int n FROM org.locale_policy WHERE scope_id=${biz.a1scope} AND version=${v+1}`)[0].n;
  c.audit_chain=(await admin`SELECT ok, first_broken_seq FROM aud.verify_audit_chain(${A.T}::uuid)`)[0];
});

// ================================================================= h2 =====================================================================
await section('h2',async h=>{
  h.preset_context=await refusal(()=>w.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${B.T},true)`;
    const r=await location('owner',A,{site:site.b1,code:'H2-L'},tx);return r;}));
  h.context_after_call=await w.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant','caller-value',true)`;
    await location('owner',A,{site:site.a2,code:'H2-CTX'},tx);return (await tx`SELECT current_setting('c10.aud_tenant',true) v`)[0].v;});
  const probe=(ctx)=>rolledBack(async tx=>{await tx`SET LOCAL ROLE c10_definer`;if(ctx)await tx`SELECT set_config('c10.aud_tenant',${ctx},true)`;
    const o={};for(const t of ['locale_policy','location','location_custodian','business_lifecycle','hierarchy_setup_receipt'])
      o[t]=(await tx.unsafe(`SELECT count(*)::int n FROM org.${t} WHERE tenant_id='${A.T}'`))[0].n;return JSON.stringify(o);});
  h.definer_no_context=JSON.parse(await probe(null));
  h.definer_context_B=JSON.parse(await probe(B.T));
  h.definer_context_A_own=JSON.parse(await probe(A.T));
  h.definer_insert_A_under_B=await rolledBack(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${B.T},true)`;
    const [c]=await tx`SELECT * FROM org.business_lifecycle LIMIT 1`;return c?'visible':'invisible';});
  h.definer_entity_scope_other_tenant=await rolledBack(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${B.T},true)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${uuid()},${A.T},'ENTITY',${ent.a2},now()+interval '10 years')`;return 'inserted';});
  h.definer_tenant_scope=await rolledBack(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
    await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from) VALUES (${uuid()},${A.T},'TENANT',now()+interval '10 years')`;return 'inserted';});
  h.definer_business_other_tenant=await rolledBack(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${B.T},true)`;
    return (await tx`UPDATE org.business SET state='PAUSED' WHERE id=${biz.a1}`).count;});
  h.lifecycle_other_tenant_business=await refusal(()=>lifecycle('bowner',B,{business:biz.a1,transition:'PAUSE',expected:1,review:fx.foreign.artifact,recon:[fx.foreign.artifact]}));
  h.location_other_tenant_parent=await refusal(()=>location('bowner',B,{site:site.b1,parent:loc.root,code:'H2-P'}));
  h.business_other_tenant_entity=await refusal(()=>business('bowner',B,{entity:ent.a1,key:'h2-bz'}));
  h.locale_other_tenant_scope=await refusal(()=>publishLocale('bowner',B,{policyScope:biz.a1scope,mode:'DISPLAY_LOCALE',locale:'EN',review:REVIEW,expected:1}));
});

// ================================================================= read committed =========================================================
await section('read_committed',async r=>{
  const iso_=(lvl,f)=>refusal(()=>w.begin(lvl,f));
  r.entity_repeatable_read=await iso_('ISOLATION LEVEL REPEATABLE READ',tx=>entity('owner',A,{key:'rc-le'},tx));
  r.business_serializable=await iso_('ISOLATION LEVEL SERIALIZABLE',tx=>business('owner',A,{entity:ent.a1,key:'rc-bz'},tx));
  r.location_repeatable_read=await iso_('ISOLATION LEVEL REPEATABLE READ',tx=>location('owner',A,{site:site.a1,code:'RC-L'},tx));
  r.lifecycle_serializable=await iso_('ISOLATION LEVEL SERIALIZABLE',tx=>lifecycle('owner',A,{business:biz.a1,transition:'PAUSE',expected:1},tx));
  r.hierarchy_repeatable_read=await iso_('ISOLATION LEVEL REPEATABLE READ',tx=>hierarchy('owner',A,{...H1(),preflight_digest:'0'.repeat(64)},tx));
  r.locale_serializable=await iso_('ISOLATION LEVEL SERIALIZABLE',tx=>publishLocale('owner',A,{policyScope:biz.a1scope,mode:'DISPLAY_LOCALE',locale:'EN',review:REVIEW,expected:1},tx));
});

// ================================================================= audit ==================================================================
await section('audit',async a=>{
  a.chain_A=(await admin`SELECT ok, first_broken_seq FROM aud.verify_audit_chain(${A.T}::uuid)`)[0];
  a.chain_B=(await admin`SELECT ok, first_broken_seq FROM aud.verify_audit_chain(${B.T}::uuid)`)[0];
  // exactly one audit record per new command receipt of each slice-B action; a replay adds none
  a.one_per_receipt=(await admin`SELECT array_agg(c.action_key||'='||(SELECT count(*) FROM aud.audit_record x WHERE x.tenant_id=c.tenant_id AND x.action_key=c.action_key AND x.occurrence_id=c.occurrence_id) ORDER BY c.action_key)
    FILTER (WHERE (SELECT count(*) FROM aud.audit_record x WHERE x.tenant_id=c.tenant_id AND x.action_key=c.action_key AND x.occurrence_id=c.occurrence_id)<>1) bad
    FROM ops.command_receipt c WHERE c.tenant_id IN (${A.T},${B.T}) AND c.action_key = ANY(${ACTIONS}::text[])`)[0].bad;
  a.actions=(await admin`SELECT array_agg(DISTINCT action_key ORDER BY action_key) a FROM aud.audit_record WHERE tenant_id=${A.T} AND action_key = ANY(${ACTIONS}::text[])`)[0].a;
});

// C-172 / FG-11: the public approval request is a different boundary from
// publish_locale_policy's review checks. Keep the fixed hierarchy receipt intact.
// Run last so the disposable provider key cannot change the earlier unbound cases.
{
  const action='PublishLocalePolicy',subject=S('owner');
  const [facts]=await admin`SELECT iam.root_grant_fact(${subject},${A.T},${A.R},${action}) AS grant_fact,
    pol.action_kind_in_force(${A.T},${A.R},${action}) AS kind, f.principal_id, f.fact
    FROM iam.resolve_scope_fact(${subject},${A.T},${A.R},${action}) f`;
  assert.deepEqual(facts,{grant_fact:'ROOT_ALLOW_FACT',kind:null,principal_id:P.owner,fact:'ACTION_NOT_REGISTERED'});
  const [current]=await admin`SELECT p.version,p.language_profile_key,p.currency,p.jurisdiction
    FROM org.locale_policy p JOIN org.legal_entity e ON (e.tenant_id,e.id)=(p.tenant_id,p.entity_id)
    WHERE p.tenant_id=${A.T} AND p.scope_id=${biz.a1scope} AND p.business_id=${biz.a1} AND e.id=${ent.a1}
      AND p.scope_id=org.current_business_scope(p.tenant_id,p.entity_id,p.business_id)
      AND (p.currency,p.jurisdiction)=(e.base_currency,e.jurisdiction_key) ORDER BY p.version DESC LIMIT 1`;
  assert.deepEqual([current.currency,current.jurisdiction],['XTS','XJ-SYNTH']);
  const change={scope_id:biz.a1scope,mode:'DISPLAY_LOCALE',locale:current.language_profile_key==='BN'?'EN':'BN'};

  // Same synthetic ES256 binding as the subject suite, with the existing owner's
  // subject and restricted writer. No action registration or authority grant.
  const issuer='https://synthetic-idp.invalid/auth/v1',audience='authenticated',kid=uuid();
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'P-256'});
  const {x,y}=publicKey.export({format:'jwk'});
  await admin`INSERT INTO iam.subject_trust_key (issuer,audience,kid,algorithm,public_x,public_y)
    VALUES (${issuer},${audience},${kid},'ES256',${Buffer.from(x,'base64url')},${Buffer.from(y,'base64url')})`;
  const token=await new SignJWT({session_id:uuid()}).setProtectedHeader({alg:'ES256',kid})
    .setIssuer(issuer).setAudience(audience).setSubject(subject).setIssuedAt().setExpirationTime('5m').sign(privateKey);

  // Compare complete rows in a stable order, not just totals or the latest version.
  const tables=['org.locale_policy','org.legal_entity','org.business','org.business_entity','iam.scope_decision',
    'pol.action_request','pol.review_intent_binding','pol.approval_stage_assignment','pol.review_decision',
    'ops.occurrence','ops.command_receipt','aud.audit_record'];
  const snapshot=async()=>Promise.all(tables.map(async table=>{
    const [r]=await admin`SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id)::text AS rows FROM ${admin(table)} t`;
    return r.rows;
  }));
  const before=await snapshot();
  await assert.rejects(w.begin(async tx=>{
    const [bound]=await tx`SELECT subject FROM api.bind_subject(${token})`;
    assert.equal(bound.subject,subject);
    return tx`SELECT * FROM api.request_action(${subject},${A.T}::uuid,${A.R}::uuid,${action},${tx.json(change)}::jsonb,
      'Synthetic display language change',ARRAY[]::uuid[],${current.version}::bigint,${new Date(Date.now()+3600000)}::timestamptz,${key('locale-request')})`;
  }),{code:'23514',message:'action_not_registered'});
  const after=await snapshot();
  for(const [i,table] of tables.entries())assert.ok(after[i]===before[i],`C-172 refusal changed ${table}`);
  console.error('C-172: signed public request refused with 23514 action_not_registered, all effect snapshots unchanged');
}
} finally {
  await w.end();await w2.end();await w3.end();
  try{await admin.unsafe(`DROP OWNED BY ${W}`);await admin.unsafe(`DROP ROLE ${W}`);}catch{}
  await admin.end();
}
process.stdout.write(JSON.stringify(results,null,1)+'\n');

// Fail loudly on the load-bearing outcomes (the JSON above is the receipt).
const get=p=>p.split('.').reduce((o,k)=>o?.[k],results);
const H42='42501:authority held',LIVE='23514:effective_time_not_live';
const RC='C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current authority';
const EXPECT=[
  ['fixture.review','real'],
  ['roles.c10_app_writer',{public_functions:7,internal:0,tables:0}],['roles.c10_app_reader',{public_functions:0,internal:0,tables:0}],['roles.public_execute',0],
  ['roles.writers_definer_owned_pinned',7],['roles.internal_definer_owned_pinned_invoker',3],['roles.no_custom_set_clause',0],
  ['roles.security_definer_outside_api',['pol.require_enforcement_current','pol.require_settings_audit','pol.require_settings_audit_matches']],
  ['roles.forced_rls',6],['roles.tenant_scoped_policies',5],['roles.unscoped_new_policies',['language_profile:SELECT']],['roles.writer_context_reset',6],
  ['roles.guard_order',6],['roles.admission_before_effects',9],
  ['roles.graph_lock_first',['configure_location','provision_business','provision_business_hierarchy','provision_legal_entity','transition_business_lifecycle']],
  ['roles.scope_constraints',['business_scope_coverage','location_scope_no_overlap','scope_location_fk','scope_registry_scope_kind_check','tenant_entity_business_site_location_shape']],
  ['roles.definer_scope_policies',['c10_definer_end_business_scope:UPDATE','c10_definer_end_location_scope:UPDATE','c10_definer_end_site_scope:UPDATE',
    'c10_definer_insert_org_scope:INSERT','c10_definer_insert_site_scope:INSERT','c10_definer_select:SELECT']],
  ['roles.writer_reads_table','42501:permission denied for schema org'],['roles.writer_calls_internal','42501:permission denied for function _publish_locale'],
  ['language.profiles',['BN:bn:bn-BD:latn:b02-language-2','EN:en:en:latn:b02-language-2','ENG_BNG:bn:bn-BD:latn:b02-language-2']],['language.digest_matches',true],
  ['language.terminology',['900e2343b3e99f1e67118ff2ace6b3b861a30759a589f54514596ba081e81c16']],
  ['language.update','23514:language_profile identity is immutable'],['language.delete','23514:language_profile identity is immutable'],
  ['language.wrong_digest',s=>s.startsWith('23514:new row for relation "language_profile" violates check constraint')],
  ['legal_entity.created',{replayed:false,scope:true,audit:true}],['legal_entity.replay',{replayed:true,scope:true,audit:true}],['legal_entity.replay_same_entity',true],
  ['legal_entity.same_key_other_payload','23505:idempotency_key_reused_with_different_payload'],
  ['legal_entity.registration_held','55000:HELD: R-06 legal registration number rules are not decided; registration_ref must be absent'],
  ['legal_entity.currency_absent','55000:HELD: NEEDS_INFORMATION base_currency'],['legal_entity.jurisdiction_absent','55000:HELD: NEEDS_INFORMATION jurisdiction_key'],
  ['legal_entity.currency_invalid','23514:legal_entity_request_invalid'],['legal_entity.name_absent','23514:legal_entity_request_invalid'],
  ['legal_entity.key_invalid','23514:legal_entity_request_invalid'],['legal_entity.not_live',LIVE],['legal_entity.future',LIVE],
  ['legal_entity.foreign_evidence','23503:evidence_reference_not_in_tenant'],['legal_entity.no_grant',H42],['legal_entity.non_member',H42],['legal_entity.foreign_scope',H42],
  ['legal_entity.stored',{legal_name:'Synthetic Legal Name',base_currency:'XTS',jurisdiction_key:'XJ-SYNTH',registration_ref:null,state:'ACTIVE',setup_key:'le-1',scope_kind:'ENTITY',
    open:true,same_from:true,action_key:'ProvisionLegalEntity',contract_version:'0.4-semantic-audit-candidate',rstate:'RECORDED',idempotency_key:'le-1',ev:true,audits:1,current:true}],
  ['legal_entity.nothing_written_on_refusal',1],
  ['legal_entity.owner_registration_insert','42501:new row violates row-level security policy for table "legal_entity"'],
  ['business.created',{replayed:false,assoc:true,scope:true,locale:true}],['business.replay',true],
  ['business.same_key_other_payload','23505:idempotency_key_reused_with_different_payload'],
  ['business.locale_absent','55000:HELD: NEEDS_INFORMATION locale'],['business.timezone_absent','55000:HELD: NEEDS_INFORMATION timezone'],
  ['business.currency_absent','55000:HELD: NEEDS_INFORMATION base_currency'],['business.currency_not_entity','23514:business_currency_not_entity_currency'],
  ['business.locale_unknown','23514:locale_profile_unknown'],['business.timezone_unknown','23514:timezone_unknown'],
  ['business.profile_not_ready','23503:business_profile_not_ready'],['business.profile_unknown','23503:business_profile_not_ready'],
  ['business.entity_unknown','23503:business_entity_not_current_in_tenant'],['business.entity_other_tenant','23503:business_entity_not_current_in_tenant'],
  ['business.no_grant',H42],['business.name_invalid','23514:business_request_invalid'],
  ['business.stored',{state:'ACTIVE',version:'1',name:'Synthetic Business',setup_key:'bz-1',assoc_entity:true,assoc_open:true,scope_kind:'BUSINESS',scope_entity:true,current:true,
    lp_version:'1',change_mode:'BOOTSTRAP',locale:'bn-BD',language_profile_key:'BN',timezone:'Asia/Dhaka',currency:'XTS',jurisdiction:'XJ-SYNTH',no_review:true,manifest:true,
    fallback_profile_keys:['EN','BN'],lp_scope:true,action_key:'ProvisionBusiness',contract_version:'0.4-semantic-audit-candidate'}],
  ['business.business_has_no_currency_column',0],['business.counts',{businesses:1,policies:1}],
  ['business.second',{currency:'XTT',jurisdiction:'XJ-OTHER',locale:'bn-BD',language_profile_key:'ENG_BNG'}],
  ['location.root',{replayed:false,scope:true,custodian:true}],['location.replay',true],
  ['location.same_key_other_payload','23505:idempotency_key_reused_with_different_payload'],['location.child',{replayed:false,custodian:null}],
  ['location.code_reused','23505:location_code_already_used'],['location.same_code_other_site',false],
  ['location.parent_other_site','23503:location_parent_not_in_site'],['location.parent_unknown','23503:location_parent_not_in_site'],
  ['location.site_unknown','23503:location_site_not_active_in_tenant'],['location.site_other_tenant','23503:location_site_not_active_in_tenant'],
  ['location.custodian_not_member','23514:location_custodian_not_current_member'],['location.custodian_other_tenant','23514:location_custodian_not_current_member'],
  ['location.custodian_unknown','23514:location_custodian_not_current_member'],['location.code_invalid','23514:location_request_invalid'],
  ['location.kind_absent','23514:location_request_invalid'],['location.no_grant',H42],['location.custodian_grants',0],
  ['location.custodian_link',{who:true,via_membership:true,state:'ACTIVE'}],
  ['location.scopes',['L-BIN-1:LOCATION:true:true:true','L-ROOT:LOCATION:true:true:true','L-SHELF-1:LOCATION:true:true:true']],
  ['location.own_parent','23514:new row for relation "location" violates check constraint "location_not_own_parent"'],
  ['location.retarget_parent','23514:location identity is immutable'],['location.delete','23514:location identity is immutable'],
  ['location.scope_outside_site','23514:location_scope_outside_site_scope'],['location.scope_wrong_site','23503:insert or update on table "scope_registry" violates foreign key constraint "scope_location_fk"'],
  ['location.scope_shape','23514:new row for relation "scope_registry" violates check constraint "tenant_entity_business_site_location_shape"'],
  ['location.cap',{ok:true,n:3}],
  ['lifecycle.stale','23514:business_version_conflict'],['lifecycle.resume_active','23514:business_state_does_not_allow_resume'],
  ['lifecycle.invalid_transition','23514:business_lifecycle_request_invalid'],['lifecycle.no_reconciliation','23514:business_lifecycle_request_invalid'],
  ['lifecycle.duplicate_reconciliation','23514:business_lifecycle_request_invalid'],['lifecycle.foreign_review','23503:evidence_reference_not_in_tenant'],
  ['lifecycle.foreign_business','23503:business_not_in_tenant'],['lifecycle.no_grant',H42],['lifecycle.reason_absent','23514:business_lifecycle_request_invalid'],
  ['lifecycle.pause',{state:'PAUSED',version:'2',replayed:false}],['lifecycle.pause_replay',{state:'PAUSED',version:'2',replayed:true}],
  ['lifecycle.paused_scope_not_current',true],['lifecycle.site_under_paused','23503:site_business_not_active_in_tenant'],
  ['lifecycle.pause_again','23514:business_state_does_not_allow_pause'],['lifecycle.resume',{state:'ACTIVE',version:'3',replayed:false}],
  ['lifecycle.other_business_untouched','ACTIVE:1'],['lifecycle.archive_with_site','23514:business_archive_requires_closed_sites'],
  ['lifecycle.archive',{state:'ARCHIVED',version:'4',replayed:false}],['lifecycle.archived_scope_ended',true],
  ['lifecycle.resume_archived','23514:business_state_does_not_allow_resume'],
  ['lifecycle.history','PAUSE:ACTIVE>PAUSED:2,RESUME:PAUSED>ACTIVE:3,ARCHIVE:ACTIVE>ARCHIVED:4'],
  ['lifecycle.history_update','23514:business_lifecycle identity is immutable'],['lifecycle.history_delete','23514:business_lifecycle identity is immutable'],
  ['lifecycle.definer_state_without_history','42501:new row violates row-level security policy for table "business"'],
  ['hierarchy.preflight',{business_count:1,site_count:1,location_count:2}],['hierarchy.preflight_order_independent',true],['hierarchy.preflight_no_grant',H42],
  ['hierarchy.digest_mismatch','23514:hierarchy_preflight_digest_mismatch'],
  ['hierarchy.new_entity_intent','55000:HELD: a new legal entity intent is not supported here; provision the legal entity first (ProvisionLegalEntity)'],
  ['hierarchy.unknown_entity','55000:HELD: the hierarchy entity is not a current legal entity of this tenant'],
  ['hierarchy.timezone_absent','55000:HELD: NEEDS_INFORMATION businesses[0].timezone'],['hierarchy.locale_absent','55000:HELD: NEEDS_INFORMATION businesses[0].locale'],
  ['hierarchy.site_kind_absent','55000:HELD: NEEDS_INFORMATION businesses[0].sites[0].site_kind'],
  ['hierarchy.cycle','23514:hierarchy_location_cycle'],['hierarchy.self_parent','23514:hierarchy_location_cycle'],
  ['hierarchy.unknown_parent_code','23514:hierarchy_request_invalid: businesses[0].sites[0].locations[0].parent_location_code'],
  ['hierarchy.duplicate_location_code','23514:hierarchy_request_invalid: businesses[0].sites[0].locations[1].location_code'],
  ['hierarchy.site_code_used','23505:hierarchy_site_code_already_used'],['hierarchy.profile_not_ready','23503:business_profile_not_ready'],
  ['hierarchy.unknown_property','23514:hierarchy_request_invalid: tenant_hint'],['hierarchy.no_grant',H42],['hierarchy.nothing_written',{receipts:0,sites:0}],
  ['hierarchy.fault_after_site',{refusal:'P0001:injected fault after site insert',sites:0,businesses:0,receipts:0}],
  ['hierarchy.created',{replayed:false,businesses:1,sites:1,locations:2}],['hierarchy.replay',true],
  ['hierarchy.same_intent_other_key',{replayed:true,same:true}],['hierarchy.same_intent_other_actor','23505:hierarchy_intent_already_provisioned'],
  ['hierarchy.same_key_other_intent','23505:idempotency_key_reused_with_different_payload'],
  ['hierarchy.stored',{intent:true,manifest_hash:true,ref_held:true,entity:true,nb:1,tree:['H-BIN<H-ROOM','H-ROOM<-'],scopes:4,locale:'ENG_BNG:Asia/Dhaka:XTS:XJ-SYNTH',receipts:1,audits:1}],
  ['hierarchy.manifest_matches_rows',true],['hierarchy.receipt_update','23514:hierarchy_setup_receipt identity is immutable'],
  ['hierarchy.forged_manifest',s=>s.startsWith('23514:new row for relation "hierarchy_setup_receipt" violates check constraint')],
  ['locale.initial',{version:'1',change_mode:'BOOTSTRAP',locale:'bn-BD',language_profile_key:'BN',timezone:'Asia/Dhaka',currency:'XTS',jurisdiction:'XJ-SYNTH',reviewed:false,has_prior:false}],
  ['locale.locale_with_timezone','23514:locale_policy_request_invalid'],['locale.timezone_with_locale','23514:locale_policy_request_invalid'],
  ['locale.locale_missing','23514:locale_policy_request_invalid'],['locale.timezone_missing','23514:locale_policy_request_invalid'],
  ['locale.mode_invalid','23514:locale_policy_request_invalid'],['locale.review_missing','23514:locale_policy_request_invalid'],
  ['locale.scope_not_business','23503:locale_policy_scope_not_current_business'],['locale.scope_other_tenant','23503:locale_policy_scope_not_current_business'],
  ['locale.review_other_action','42501:locale_policy_review_not_an_approval_of_this_change'],['locale.review_unknown','23503:locale_policy_review_not_in_tenant'],
  ['locale.no_grant',H42],
  ['locale.unchanged','23514:locale_policy_unchanged'],['locale.stale','23514:locale_policy_version_conflict'],
  ['locale.locale_unknown','23514:locale_profile_unknown'],['locale.timezone_unknown','23514:timezone_unknown'],
  ['locale.locale_only',{version:2,replayed:false}],
  ['locale.locale_only_head',{version:'2',change_mode:'DISPLAY_LOCALE',locale:'en',language_profile_key:'EN',timezone:'Asia/Dhaka',currency:'XTS',jurisdiction:'XJ-SYNTH',reviewed:true,has_prior:true}],
  ['locale.locale_only_invariant',{entity:true,business:true,first:true}],['locale.replay',true],
  ['locale.timezone_only',{version:3,replayed:false}],
  ['locale.timezone_only_head',{version:'3',change_mode:'BUSINESS_TIMEZONE',locale:'en',language_profile_key:'EN',timezone:'UTC',currency:'XTS',jurisdiction:'XJ-SYNTH',reviewed:true,has_prior:true}],
  ['locale.timezone_only_invariant',{entity:true,business:true,first:true}],
  ['locale.history','1:BOOTSTRAP:BN:Asia/Dhaka:XTS:XJ-SYNTH,2:DISPLAY_LOCALE:EN:Asia/Dhaka:XTS:XJ-SYNTH,3:BUSINESS_TIMEZONE:EN:UTC:XTS:XJ-SYNTH'],
  ['locale.chain_linked',true],
  ['locale.forge_currency','23514:locale_policy_legal_basis_mismatch'],['locale.forge_jurisdiction','23514:locale_policy_legal_basis_mismatch'],
  ['locale.forge_two_fields','23514:locale_policy_mode_changes_other_field'],['locale.forge_fork',s=>s.startsWith('23505:')||s==='23514:locale_policy_chain_mismatch'],
  ['locale.forge_retroactive','23514:locale_policy_not_prospective'],
  ['locale.forge_without_review',s=>s.startsWith('23514:new row for relation "locale_policy" violates check constraint')],
  ['locale.forge_wrong_entity','23514:locale_policy_scope_mismatch'],
  ['locale.update','23514:locale_policy identity is immutable'],['locale.delete','23514:locale_policy identity is immutable'],['locale.final_version',3],
  ['concurrency.legal_entity',['OK','REPLAYED']],['concurrency.legal_entity_rows',1],['concurrency.business',['OK','REPLAYED']],['concurrency.business_rows',1],
  ['concurrency.location',['23505:location_code_already_used','OK']],['concurrency.location_rows',1],
  ['concurrency.lifecycle',['23514:business_version_conflict','OK']],['concurrency.lifecycle_rows',1],
  ['concurrency.hierarchy',['OK','REPLAYED']],['concurrency.hierarchy_rows',1],
  ['concurrency.locale',['23514:locale_policy_version_conflict','OK']],['concurrency.locale_versions',1],
  ['concurrency.audit_chain',{ok:true,first_broken_seq:null}],
  ['h2.preset_context','23503:location_site_not_active_in_tenant'],['h2.context_after_call','caller-value'],
  ['h2.definer_no_context',{locale_policy:0,location:0,location_custodian:0,business_lifecycle:0,hierarchy_setup_receipt:0}],
  ['h2.definer_context_B',{locale_policy:0,location:0,location_custodian:0,business_lifecycle:0,hierarchy_setup_receipt:0}],
  ['h2.definer_context_A_own',o=>{try{const x=JSON.parse(o);return Object.values(x).every(n=>n>0);}catch{return false;}}],
  ['h2.definer_insert_A_under_B','invisible'],
  ['h2.definer_entity_scope_other_tenant','42501:new row violates row-level security policy for table "scope_registry"'],
  ['h2.definer_tenant_scope','42501:new row violates row-level security policy for table "scope_registry"'],
  ['h2.definer_business_other_tenant',0],
  ['h2.lifecycle_other_tenant_business','23503:business_not_in_tenant'],['h2.location_other_tenant_parent','23503:location_parent_not_in_site'],
  ['h2.business_other_tenant_entity','23503:business_entity_not_current_in_tenant'],['h2.locale_other_tenant_scope','23503:locale_policy_scope_not_current_business'],
  ...['entity_repeatable_read','business_serializable','location_repeatable_read','lifecycle_serializable','hierarchy_repeatable_read','locale_serializable'].map(k=>['read_committed.'+k,RC]),
  ['audit.chain_A',{ok:true,first_broken_seq:null}],['audit.chain_B',{ok:true,first_broken_seq:null}],['audit.one_per_receipt',null],
  ['audit.actions',['ConfigureLocation','ProvisionBusiness','ProvisionBusinessHierarchy','ProvisionLegalEntity','PublishLocalePolicy','TransitionBusinessLifecycle']]];
const val=p=>{const v=get(p);return typeof v==='object'&&v!==null?JSON.stringify(v):String(v);};
const bad=EXPECT.filter(([p,v])=>typeof v==='function'?!v(val(p)):JSON.stringify(get(p))!==JSON.stringify(v));
const errors=Object.entries(results).filter(([,r])=>r&&r.error).map(([k,r])=>({section:k,error:r.error}));
if(bad.length||errors.length){console.error('UNEXPECTED: '+JSON.stringify({errors,mismatches:bad.map(([p,v])=>({path:p,expected:typeof v==='function'?'predicate':v,got:get(p)}))}));process.exitCode=1;}
else console.error(`OK: ${EXPECT.length} pinned outcomes`);
