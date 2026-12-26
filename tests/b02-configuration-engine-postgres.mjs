// Slice G (migration 055, configuration engine; Owner partial start 2026-12-08, governance/B02.json
// foundation_closure_register.owner_decision_g_partial_start_2026_12_08 and mc04_rulings_2026_12_08) on real PostgreSQL through an ACTUAL
// restricted LOGIN role (member of c10_app_writer). The frozen G design (Revision 3, independent review round 2: FREEZE) lists 76 tests; code review G round 1 adds D07 (P): 77;
// round 1 also adds an ungranted actor to A01/G07/G08 and pins the A14 TRUNCATE refusal (exact text, trigger tgtype, rolled-back CASCADE):
//   P  PASS-in-G (53)        runs and passes in G
//   H  HELD-refusal (11)     asserts 55000, the exact hold key and its Owner/source re-entry phrase, the nothing-written census and key reuse
//   N  NOT-RUN-re-entry (13) written for a re-entry; recorded as not_run_reentry with its TR item or re-entry, never as a pass
// What G builds: DefineAttribute on pol.attribute_schema (TEXT, DECIMAL, INTEGER, BOOLEAN, DATE, ENUM at TENANT and BUSINESS), the CURRENT view
// of ResolveEffectiveConfiguration (attribute.schema rows; tracking.dimension always BLOCKED ["HELD","TRACKING_MANDATORY_SOURCE_ABSENT"]; the
// other 57 setting keys UNSUPPORTED), EnableTracking that refuses every request (55000 PREVIEW_CHAIN_HELD after validation), three 55000 stubs
// (CreateImpactPreview, PublishConfigurationAssignment, ResetConfigurationAssignment) and the nine tables of the Owner's G-4 list.
// NOTHING-WRITTEN census (NW): the row count of EVERY table in the database (superuser, so RLS does not hide rows) before and after the call;
// only iam.subject_binding (the H1 binding row api.bind_subject writes for each bound transaction) is excluded. Key reuse: no command receipt
// exists for (tenant, action, key) after a refusal, and the key is usable afterwards.
// FIXTURES (non-native rows, disclosed): world() tenants/root scopes/memberships (tests/lib-settings-flow.mjs); one READY pro.profile_version;
// grants written by the database owner at the root AND below it (the 051 resolver reads them like any grant; native api.grant_authority /
// api.revoke_authority are used where an authority revision or a revocation is under test: F11, D04); a SYNTHETIC ES256 provider key; the
// synthetic platform root, isolation marker, resource policy and budget evaluations of the guards suite (tests/b02-guards-postgres.mjs) for the
// UNAVAILABLE resource mode; constraint probes (A15, G09) run as the table owner inside a rolled-back transaction with
// session_replication_role=replica, which turns off the 055 producer guard triggers and FK triggers so that each CHECK is exercised on its own.
// SYNTHETIC principals, tenants, keys and data only, in a throwaway database this suite arms itself (requires a FRESH, UNARMED database).
// Usage: node tests/b02-configuration-engine-postgres.mjs local <unix-socket-dir> <database>
import {createHash,generateKeyPairSync,randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import postgres from 'postgres';
import {SignJWT,importJWK} from 'jose';
import {seedPlan,world} from './lib-settings-flow.mjs';
import {provisionIsolation,syntheticRoot,platformGrant} from './lib-synthetic-root.mjs';

const [mode,socketDir,database]=process.argv.slice(2);
if(mode!=='local'||!socketDir||!database)throw new Error('usage: local <socket-dir> <database>');
const admin=postgres({host:socketDir,user:'postgres',database,max:4,onnotice:()=>{}});
const NAMES=['maker','owner','adm','adm2','nob','rootOnly','sib','rev','trk','f11','bown','bnob',
  'cfg','rev1','rev2','evaluator'];
const P=Object.fromEntries(NAMES.map(n=>[n,uuid()]));
const PLAN=uuid(),PROFILE=uuid();
const run=uuid().slice(0,8),W='c10_ge_w_'+run;
await admin.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
const w=postgres({host:socketDir,user:W,database,max:4,onnotice:()=>{}});
const w2=postgres({host:socketDir,user:W,database,max:2,onnotice:()=>{}});
const S=k=>'synthetic-'+k;
const fmt=e=>e?.code?`${e.code}:${e.message}`:String(e?.message??e);
const refusal=async f=>{try{const r=await f();return typeof r==='string'?r:'OK';}catch(e){return fmt(e);}};
const caught=async f=>{try{await f();return null;}catch(e){return e;}};
const one=r=>r[0];
const MIN=60_000,HOUR=3_600_000,DAY=86_400_000;
const ago=ms=>new Date(Date.now()-ms);
const live=()=>new Date(Date.now()-20);
let nk=0;const key=t=>`ge-${t}-${run}-${++nk}`;
const ROLLBACK=new Error('rollback');
const ENV='synthetic-dev',PROV='synthetic-provider',PROJ='proj-config';

// ---- expected texts (frozen design: attribute_delta.rev3.md 5.4, tracking_delta.rev3.md 4.3 / 8, g_write_set_and_tests.rev3.md 3.4-3.6)
const H1_HELD='55000:HELD: provider-signed subject binding is not configured',UNBOUND='42501:subject is not verified in this transaction';
const AUTH='42501:authority held';
const ADMISSION_HELD=a=>`55000:HELD: resource admission: ${a} is MANDATORY work and the resource mode of this deployment holds it`;
const HOLD={
  REFERENCE:{key:'ATTRIBUTE_REFERENCE_TARGET_NOT_APPROVED',phrases:['B03 S3b']},
  RULE:{key:'ATTRIBUTE_RULE_HANDLER_NOT_CERTIFIED',phrases:['B03 S3a','C/301 -> C/299 -> POL review -> C/278']},
  UNITS:{key:'ATTRIBUTE_UNIT_REGISTRY_NOT_ADMITTED',phrases:['B03 S3a','T248 mdm.unit']},
  SUBJECT:{key:'ATTRIBUTE_SUBJECT_REGISTRY_NOT_FOUND',phrases:['B03 S3b']},
  TRACKING:{key:'PREVIEW_CHAIN_HELD',phrases:['EnableTracking commit','before B04 admission','TR-01..TR-08']},
  // B03 held work HW6 (070 PROVISIONAL, MC04 final ruling TR-04 / TR-06): C/8 and C/300 are admitted, synthetic only; outside a live synthetic
  // isolation context (this suite) each refuses with its synthetic-only hold, before any authority read
  TRACKING_SYNTHETIC:{key:'TRACKING_SYNTHETIC_ONLY',phrases:['EnableTracking','REAL-ONLY R5 / R6']},
  PREVIEW_SYNTHETIC:{key:'SYNTHETIC_CONTEXT_REQUIRED',phrases:['CreateImpactPreview','TR-04','OA-R5']},
  ITEM:{key:'TRACKING_SELECTOR_ITEM_PARENT_NOT_ADMITTED',phrases:['T/241 mdm.item']},
  ITEM_CLASS:{key:'TRACKING_SELECTOR_ITEM_CLASS_PARENT_NOT_ADMITTED',phrases:['CATEGORY/KNOWLEDGE']},
  PREVIEW:{key:'PREVIEW_CHAIN_HELD',phrases:['CreateImpactPreview','formula_version_ref']},
  PUBLISH:{key:'PUBLISH_SET_SOURCE_MEMBER_HELD',phrases:['PublishConfigurationAssignment','after Build GO']},
  RESET:{key:'PREVIEW_CHAIN_HELD',phrases:['ResetConfigurationAssignment','after PublishConfigurationAssignment']},
  HISTORICAL:{key:'RESOLVE_HISTORICAL_VIEW_HELD',phrases:['AUTHORIZED_HISTORICAL','its own action key in a later approved delta']}};
const isHold=(r,h)=>typeof r==='string'&&r.startsWith(`55000:HELD: ${h.key}: `)&&h.phrases.every(p=>r.includes(p));
const SETTING_KEYS=["accounting.chart","accounting.consolidation","accounting.fx","accounting.tax","agreement.marketing_contribution","agreement.rebate",
  "agreement.royalty","agriculture.method","ai.cost","approval.threshold","asset.warranty_terms","assets.maintenance","attribute.schema","audit.evidence",
  "authority.action_grant","business.timezone","cash.custody_policy","commerce.remedy","customer.consent","customer.subscription_terms","entity.currency",
  "entity.jurisdiction","finance.period_control","hr.competency_policy","hr.exit_clearance","hr.recruitment_policy","inventory.count_tolerance",
  "inventory.eligibility","inventory.fefo","inventory.replenishment","inventory.valuation","item.uom_conversion","locale.display","offline.form",
  "production.recipe","profile.capabilities","project.boq","project.retention","provider.connection","quality.inspection_method","recovery.retention",
  "report.metric","sales.channel","sales.credit","sales.discount","sales.menu","sales.price","simulation.assumptions","supplier.qualification",
  "support.sla","tender.methods","tracking.dimension","treasury.budget","workforce.calendar","workforce.compensation","workforce.leave",
  "workforce.overtime","workforce.shift","workspace.presentation"];
const NINE=['pol.attribute_schema','pol.tracking_version','pol.configuration_assignment_event','sim.impact_preview','sim.simulation_run','sim.scenario',
  'sim.assumption_set','ops.configuration_source_member','ops.configuration_consumption_receipt'];
const API_FNS={define_attribute:'api.define_attribute(text,uuid,uuid,text,text,text,text,text[],text,integer,text,timestamptz,bigint,text)',
  resolve_effective_configuration:'api.resolve_effective_configuration(text,uuid,text,jsonb,timestamptz,text,uuid)',
  enable_tracking:'api.enable_tracking(text,uuid,jsonb,text)',create_impact_preview:'api.create_impact_preview(text,uuid,jsonb,text)',
  publish_configuration_assignment:'api.publish_configuration_assignment(text,uuid,jsonb,text)',
  reset_configuration_assignment:'api.reset_configuration_assignment(text,uuid,jsonb,text)'};
const HELPERS=[['pol','valid_attribute_definition'],['api','_resolve_attribute_schema'],['api','_resolve_tracking_dimension']];
const ATTR_DV='0.5-g055-fnd24-attribute-schema',TRK_DV='0.5-g055-ap03-tracking-selector';
const RESULT_KEYS=['state','setting_key','definition_version','effective_value_ref','effective_presentation','origin_scope_ref','assignment_ref','policy_epoch','reason_keys','valid_until'];

// ---- H1 binding: none until a SYNTHETIC ES256 key is pinned; every api call goes through as() so it binds once a key exists
let signKey=null;const ISS='https://synthetic-idp.invalid/auth/v1',AUD='authenticated',KID='ge-'+run;
const token=async k=>new SignJWT({session_id:uuid()}).setProtectedHeader({alg:'ES256',kid:KID}).setIssuer(ISS).setAudience(AUD).setSubject(S(k)).setIssuedAt().setExpirationTime('5m').sign(signKey);
const as=(k,f,conn=w)=>conn.begin(async tx=>{if(signKey)await tx`SELECT * FROM api.bind_subject(${await token(k)})`;return f(tx);});

// ---- API wrappers (restricted LOGIN role)
const defineIn=(tx,who,X,o)=>tx`SELECT * FROM api.define_attribute(${S(who)},${X?X.T:null}::uuid,${o.scope}::uuid,${'ek' in o?o.ek:'mdm.party'},${'key' in o?o.key:'attr'},
  ${'vt' in o?o.vt:'TEXT'},${'sens' in o?o.sens:'internal'},${o.av??null}::text[],${o.units??null}::text,${o.prec??null}::integer,${o.rh??null}::text,
  ${'from' in o?o.from:live()}::timestamptz,${o.ev??null}::bigint,${'ik' in o?o.ik:key('def')})`.then(one);
const define=(who,X,o,conn)=>as(who,tx=>defineIn(tx,who,X,o),conn);
const resolveIn=(tx,who,X,o)=>tx`SELECT api.resolve_effective_configuration(${S(who)},${X?X.T:null}::uuid,${'key' in o?o.key:'attribute.schema'},
  ${o.ctx===null?null:tx.json(o.ctx)}::jsonb,${'asOf' in o?o.asOf:new Date()}::timestamptz,${'mode' in o?o.mode:'CURRENT'},${o.occ??null}::uuid) AS r`.then(r=>r[0].r);
const resolve=(who,X,o,conn)=>as(who,tx=>resolveIn(tx,who,X,o),conn);
const jcall=(fn)=>(who,X,req,ik,conn)=>as(who,tx=>tx.unsafe(`SELECT * FROM api.${fn}($1,$2::uuid,$3::jsonb,$4)`,[S(who),X?X.T:null,req,ik]).then(one),conn);
const enableTracking=jcall('enable_tracking'),createPreview=jcall('create_impact_preview'),publish=jcall('publish_configuration_assignment'),
  resetCfg=jcall('reset_configuration_assignment');
const ctxAttr=(scope,ref)=>({scope_ref:scope,selectors:[{kind:'attribute_key',record_ref:ref}]});
const ctxTrk=(scope,ref=uuid())=>({scope_ref:scope,selectors:[{kind:'dimension',record_ref:ref}]});

// ---- census
const census=async()=>{const rows=await admin`SELECT n.nspname||'.'||c.relname AS t,
    (xpath('/row/c/text()',query_to_xml(format('SELECT count(*) AS c FROM %I.%I',n.nspname,c.relname),false,true,'')))[1]::text::bigint AS n
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','p') AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast')`;
  return Object.fromEntries(rows.map(r=>[r.t,Number(r.n)]));};
const delta=(a,b)=>{const d={};for(const k of new Set([...Object.keys(a),...Object.keys(b)])){if(k==='iam.subject_binding')continue;const x=(b[k]??0)-(a[k]??0);if(x)d[k]=x;}return d;};
const nw=async f=>{const a=await census();const out=await refusal(f);const b=await census();return {out,changed:delta(a,b)};};
const receipts=async(X,action,ik)=>(await admin`SELECT count(*)::int n FROM ops.command_receipt WHERE tenant_id=${X.T} AND action_key=${action} AND idempotency_key=${ik}`)[0].n;
const empty=o=>o&&typeof o==='object'&&Object.keys(o).length===0;

// ---- the test runner: every test is recorded; an exception is a failure; N tests are recorded as not run
const OUT={};const ORDER=[];
const NOT_RUN={A04:'TR-01 (dimension list / floor class lookup)',A06:'TR-06 (EnableTracking authority at an ancestor or sibling scope)',
  A07:'TR-01 (policy_version_id foreign / not in force / wrong kind, S10)',A08:'TR-06 (EnableTracking scope kind TENANT, ENTITY, LOCATION)',
  D06:'TR-04 (EnableTracking preview binding through G03 TrackingCoverageOutcome reuse)',F01:'TR-06 (tracking SITE > BUSINESS precedence)',
  F02:'TR-01 (optional dimension with no row: NO_CURRENT_EFFECT NO_SOURCE_ROW_AT_AS_OF)',F04:'TR-01 (MANDATORY dimension with mode OPTIONAL or UNTRACKED)',
  F05:'TR-01/TR-05 (floor re-applied on read; result expression)',H02:'re-entry of PublishConfigurationAssignment (generic-family precedence)',
  H03:'re-entry of PublishConfigurationAssignment (T/476 non-overlap through the writer)',H07:'TR-04 (Q-C no-effect comparison needs a preview)',
  H08:'first UI surface, K-6 (b02.config.* keys in BN, ENG_BNG, EN)'};
const CLASS={};
for(const id of ['R01','R02','R03','H1-01','H1-02','O01','A02','A03','A05','A09','A10','A11','A12','A13','A14','A15','A16','A17','B01','B02','B03','B04',
  'B05','B06','C01','C03','C04','D01','D02','D03','D04','D05','D07','E02','E03','E04','F03','F06','F07','F08','F09','F10','F11','G05','G06','G09','H01','H04',
  'H05','H06','H09','K01','K02'])CLASS[id]='P';
for(const id of ['A01','C02','E01','G01','G02','G03','G04','G07','G08','G10','G11'])CLASS[id]='H';
for(const id of Object.keys(NOT_RUN))CLASS[id]='N';
const CANON=['R01','R02','R03','H1-01','H1-02','O01','A01','A02','A03','A04','A05','A06','A07','A08','A09','A10','A11','A12','A13','A14','A15','A16','A17',
  'B01','B02','B03','B04','B05','B06','C01','C02','C03','C04','D01','D02','D03','D04','D05','D06','D07','E01','E02','E03','E04','F01','F02','F03','F04','F05',
  'F06','F07','F08','F09','F10','F11','G01','G02','G03','G04','G05','G06','G07','G08','G09','G10','G11','H01','H02','H03','H04','H05','H06','H07','H08',
  'H09','K01','K02'];
const test=async(id,f)=>{
  const obs=OUT[id]?.observed??{},fails=OUT[id]?.failed??[];
  const ok=(c,label)=>{if(!c)fails.push(label);};
  try{await f(obs,ok);}catch(e){fails.push('exception: '+fmt(e));}
  OUT[id]={class:CLASS[id],status:fails.length?'FAIL':'PASS',observed:obs,...(fails.length?{failed:fails}:{})};
};

let A,B,H={};const setup={};
const grantAt=async(X,who,action,scope)=>{const id=uuid();
  await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
    VALUES (${id},${X.T},1,${X.vf},${X.vf},${X.m[who]},${action},${scope},NULL,NULL,${X.vf},NULL,NULL,'ALLOW')`;return id;};
const greq=(o)=>({subject_id:P[o.to],action_key:o.action,scope_id:o.scope,valid_from:new Date(Date.now()-1000).toISOString(),
  valid_to:new Date(Date.now()+DAY).toISOString(),effect:'ALLOW',delegable:false,record_selector_kind:'SCOPE_ALL',field_mode:'REGISTERED_ACTION_DEFAULT'});
const grantAuth=(who,X,req,k)=>as(who,tx=>tx`SELECT * FROM api.grant_authority(${S(who)},${X.T}::uuid,${tx.json(req)}::jsonb,${k})`.then(one));
const epochOf=async(X,scope)=>Number((await admin`SELECT coalesce(max(epoch),0) AS e FROM iam.authority_revision WHERE tenant_id=${X.T} AND scope_id=${scope}`)[0].e);

try {
const [{m:pre}]=await admin`SELECT foundation.live_synthetic_marker() AS m`;
if(pre)throw new Error('this suite needs a fresh, unarmed database');
// ================================================================= world =================================================================
await seedPlan(admin,P,PLAN);
A=await world(admin,P,PLAN,'ge-a',['owner','adm','adm2','nob','rootOnly','sib','rev','trk','f11']);
B=await world(admin,P,PLAN,'ge-b',['bown','bnob']);
for(const a of ['ProvisionLegalEntity','ProvisionBusiness','CreateSite','ConfigureLocation','GrantAuthority','RevokeAuthority'])await A.grant('owner',a);
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'synthetic-ge-'+run},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'c'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
    parameters:{profile_key:'synthetic-ge-'+run,required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
// the business hierarchy through the 050 and 038 writers (compatibility stage: their guard is a no-op until a key is pinned)
{
  const e1=one(await w`SELECT * FROM api.provision_legal_entity(${S('owner')},${A.T}::uuid,${A.R}::uuid,'Synthetic Legal Name','XTS','XJ-SYNTH',NULL,'ge-e1',${live()}::timestamptz,NULL)`);
  H.E1=e1.entity_id;H.E1s=e1.entity_scope_id;
  const mkB=async k=>one(await w`SELECT * FROM api.provision_business(${S('owner')},${A.T}::uuid,${A.R}::uuid,${H.E1}::uuid,${'Synthetic Business '+k},${PROFILE}::uuid,'EN','XTS','UTC',${k},${live()}::timestamptz)`);
  const b1=await mkB('ge-b1');H.B1=b1.business_id;H.B1s=b1.business_scope_id;
  const b2=await mkB('ge-b2');H.B2=b2.business_id;H.B2s=b2.business_scope_id;
  const s1=one(await w`SELECT * FROM api.create_site(${S('owner')},${A.T}::uuid,${A.R}::uuid,${H.B1}::uuid,'Synthetic S1','SHOP',${live()}::timestamptz,${'S1-'+run},${key('site')})`);
  H.S1=s1.site_id;H.S1s=s1.site_scope_id;
  const l1=one(await w`SELECT * FROM api.configure_location(${S('owner')},${A.T}::uuid,${A.R}::uuid,${H.S1}::uuid,NULL,'L1','SHELF',NULL,${live()}::timestamptz,${key('loc')})`);
  H.L1=l1.location_id;H.L1s=l1.location_scope_id;
}
// grants (owner-written fixture rows; see header). In the fail-first run (no 055) these rows are written for unregistered actions too.
{
  const ALL=[A.R,H.E1s,H.B1s,H.B2s,H.S1s,H.L1s];
  for(const s of ALL){await grantAt(A,'adm','DefineAttribute',s);await grantAt(A,'adm','ResolveEffectiveConfiguration',s);}
  for(const s of [A.R,H.B1s,H.B2s]){await grantAt(A,'adm2','DefineAttribute',s);await grantAt(A,'adm2','ResolveEffectiveConfiguration',s);}
  await grantAt(A,'rootOnly','DefineAttribute',A.R);
  await grantAt(A,'sib','DefineAttribute',H.B2s);
  for(const s of [H.B1s,H.S1s])await grantAt(A,'trk','EnableTracking',s);
  await grantAt(B,'bown','DefineAttribute',B.R);await grantAt(B,'bown','ResolveEffectiveConfiguration',B.R);
}
setup.hierarchy=Object.keys(H).length;

// ================================================================= roles =================================================================
await test('R01',async(o,ok)=>{
  const sigs=Object.values(API_FNS);
  const [r]=await admin`WITH f AS (SELECT p.oid,p.prosecdef,p.proconfig,p.proacl,pg_get_userbyid(p.proowner) AS owner FROM pg_proc p
      WHERE p.oid IN (SELECT to_regprocedure(s) FROM unnest(${sigs}::text[]) s WHERE to_regprocedure(s) IS NOT NULL))
    SELECT (SELECT count(*)::int FROM f) AS functions,
      (SELECT count(*)::int FROM f WHERE prosecdef AND owner='c10_definer' AND proconfig::text LIKE '%search_path=pg_catalog, pg_temp%') AS definer_owned_pinned,
      (SELECT count(*)::int FROM f WHERE has_function_privilege('c10_app_writer',oid,'EXECUTE')) AS app_writer_executable,
      (SELECT count(*)::int FROM f WHERE has_function_privilege('c10_app_reader',oid,'EXECUTE')) AS app_reader_executable,
      (SELECT count(*)::int FROM f WHERE proacl IS NULL OR EXISTS (SELECT 1 FROM aclexplode(proacl) a WHERE a.grantee=0)) AS public_execute,
      (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.prosecdef AND n.nspname<>'api') AS definer_outside_api`;
  Object.assign(o,r);
  ok(r.functions===6,'six api functions');ok(r.definer_owned_pinned===6,'definer-owned, pinned');ok(r.app_writer_executable===6,'app writer EXECUTE');
  ok(r.app_reader_executable===0,'no app reader EXECUTE');ok(r.public_execute===0,'no PUBLIC EXECUTE');ok(r.definer_outside_api===3,'security_definer_outside_api stays 3');
});
await test('R02',async(o,ok)=>{
  const h=await admin`SELECT n.nspname||'.'||p.proname AS f, p.prosecdef, has_function_privilege('c10_app_writer',p.oid,'EXECUTE') AS app,
      has_function_privilege('c10_app_reader',p.oid,'EXECUTE') AS reader, (p.proacl IS NULL OR EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee=0)) AS pub
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE (n.nspname,p.proname) IN (('pol','valid_attribute_definition'),('api','_resolve_attribute_schema'),('api','_resolve_tracking_dimension'))
    ORDER BY 1`;
  o.helpers=h.map(x=>`${x.f}:${x.prosecdef?'DEFINER':'INVOKER'}:${x.app||x.reader?'APP':'-'}:${x.pub?'PUBLIC':'-'}`);
  ok(h.length===3,'three private helpers');ok(h.every(x=>!x.prosecdef&&!x.app&&!x.reader&&!x.pub),'helpers INVOKER, not app or PUBLIC executable');
  o.app_call=await refusal(()=>w`SELECT api._resolve_tracking_dimension(0::bigint)`);
  ok(o.app_call.startsWith('42501:'),'app writer refused a helper (42501)');
  const [t]=await admin`SELECT (SELECT count(*)::int FROM unnest(${NINE}::text[]) t, unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) k
        WHERE to_regclass(t) IS NOT NULL AND (has_table_privilege('c10_app_writer',t,k) OR has_table_privilege('c10_app_reader',t,k))) AS app_table_privileges,
      (SELECT count(*)::int FROM pg_class WHERE oid IN (SELECT to_regclass(t) FROM unnest(${NINE}::text[]) t) AND relrowsecurity AND relforcerowsecurity) AS forced_rls,
      (SELECT count(*)::int FROM unnest(${NINE}::text[]) t WHERE to_regclass(t) IS NOT NULL) AS tables`;
  Object.assign(o,t);ok(t.tables===9,'nine tables exist');ok(t.app_table_privileges===0,'no app privilege on the nine');ok(t.forced_rls===9,'FORCE RLS on all nine');
});
await test('R03',async(o,ok)=>{
  const [r]=await admin`SELECT (SELECT string_agg(t||':'||k,',' ORDER BY t,k) FROM unnest(${NINE}::text[]) t, unnest(ARRAY['INSERT','UPDATE','DELETE','TRUNCATE']) k
        WHERE to_regclass(t) IS NOT NULL AND has_table_privilege('c10_definer',t,k)) AS definer_table_writes,
      (SELECT count(*)::int FROM unnest(${NINE}::text[]) t WHERE to_regclass(t) IS NOT NULL AND has_table_privilege('c10_definer',t,'SELECT')) AS definer_select`;
  Object.assign(o,r);
  // B03 held work HW3 (067 PROVISIONAL, K-3 HW3): the C/8 commit path's native writer of pol.tracking_version (behind pol.tracking_chain_admission, HELD as shipped)
  // B03 held work HW6 (070 PROVISIONAL, TR-04): the native C/78 / C/300 producers of the four sim tables
  ok(r.definer_table_writes==='pol.attribute_schema:INSERT,pol.tracking_version:INSERT,sim.assumption_set:INSERT,sim.impact_preview:INSERT,sim.scenario:INSERT,sim.simulation_run:INSERT',
    'definer writes on the nine are exactly INSERT on pol.attribute_schema, pol.tracking_version (HW3) and the four sim tables (HW6)');ok(r.definer_select===9,'definer SELECT on the nine');
});
// ================================================================= registry ==============================================================
await test('K01',async(o,ok)=>{
  o.rows=(await admin`SELECT action_key||':'||subject_kind||':'||handler||':'||handler_migration||':'||state||':'||first_owner_default AS r FROM iam.grantable_action
    WHERE handler_migration='055' ORDER BY action_key`).map(r=>r.r);
  ok(JSON.stringify(o.rows)===JSON.stringify(['DefineAttribute:NONMONETARY:define_attribute:055:SUPPORTED:false','EnableTracking:NONMONETARY:enable_tracking:055:SUPPORTED:false',
    'ResolveEffectiveConfiguration:NONMONETARY:resolve_effective_configuration:055:SUPPORTED:false']),'three K-1 rows');
  o.absent=(await admin`SELECT count(*)::int n FROM iam.grantable_action WHERE action_key IN ('PublishConfigurationAssignment','ResetConfigurationAssignment','ResolveEffectiveConfiguration.historical')`)[0].n;
  ok(o.absent===0,'no row for the stubs or a historical-view key');
  // B03 held work HW6 (070 PROVISIONAL, TR-04): CreateImpactPreview has its native producer and its own K-1 row
  o.preview=(await admin`SELECT action_key||':'||subject_kind||':'||handler||':'||handler_migration||':'||state AS r FROM iam.grantable_action WHERE action_key='CreateImpactPreview'`).map(r=>r.r);
  ok(JSON.stringify(o.preview)==='["CreateImpactPreview:NONMONETARY:create_impact_preview:070:SUPPORTED"]','CreateImpactPreview K-1 row (070)');
  o.check={};for(const a of ['DefineAttribute','ResolveEffectiveConfiguration','EnableTracking'])o.check[a]=await refusal(async()=>(await admin`SELECT iam.grantable_action_check(${A.T}::uuid,${a}) c`)[0].c);
  ok(Object.values(o.check).every(v=>v==='NONMONETARY'),'grantable_action_check NONMONETARY');
  // 39 through 057; 108 (K-3 B04-H135-SETUP-ACTIONS, #104) adds the four 050 setup actions with handler_migration '050': 43
  o.total=(await admin`SELECT count(*)::int n FROM iam.grantable_action WHERE handler_migration<'058'`)[0].n;ok(o.total===44,'total 44');
});
await test('K02',async(o,ok)=>{
  const rows=await admin`SELECT action_key,work_class,handlers,handler_migration FROM sas.action_work_class ORDER BY action_key`;
  o.rows=rows.filter(r=>r.handler_migration==='055').map(r=>`${r.action_key}:${r.work_class}:${r.handlers.join('+')}:${r.handler_migration}`);
  ok(JSON.stringify(o.rows)===JSON.stringify(['DefineAttribute:MANDATORY:define_attribute:055','ResolveEffectiveConfiguration:MANDATORY:resolve_effective_configuration:055']),'two K-5 rows');
  // the guards-suite predicates (tests/b02-guards-postgres.mjs registry section), on this database
  o.unregistered_admitting_writers=(await admin`SELECT DISTINCT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='api' AND (p.prosrc ~* 'resource_admission"?[[:space:]]*[(]'
        OR p.oid IN (SELECT d.objid FROM pg_depend d JOIN pg_proc r ON r.oid=d.refobjid JOIN pg_namespace rn ON rn.oid=r.pronamespace
                     WHERE d.classid='pg_proc'::regclass AND rn.nspname='sas' AND r.proname='resource_admission')) ORDER BY 1`)
    .map(r=>r.proname).filter(f=>f!=='resource_mode_status'&&!rows.some(r=>r.handlers.includes(f)));
  o.missing_handlers=(await Promise.all(rows.flatMap(r=>r.handlers).map(async h=>(await admin`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api' AND p.proname=${h}`)[0].n?null:h))).filter(Boolean);
  ok(o.unregistered_admitting_writers.length===0,'unregistered_admitting_writers = []');ok(o.missing_handlers.length===0,'missing_handlers = []');
});
await test('H09',async(o,ok)=>{
  const src=async f=>(await admin`SELECT string_agg(p.prosrc,'') s FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api' AND p.proname=${f}`)[0].s??'';
  const d=await src('define_attribute'),r=await src('resolve_effective_configuration');
  const pos=(s,x)=>s.indexOf(x);
  o.define_order=[pos(d,'api._mint_scoped('),pos(d,"sas.resource_admission('DefineAttribute')"),pos(d,"'pol.attribute_schema.key:'")];
  ok(o.define_order[0]>0&&o.define_order[0]<o.define_order[1]&&o.define_order[1]<o.define_order[2],'define_attribute: authority < admission < key lock');
  o.resolve_order=[pos(r,'api._prove_scoped('),pos(r,"sas.resource_admission('ResolveEffectiveConfiguration')")];
  ok(o.resolve_order[0]>0&&o.resolve_order[0]<o.resolve_order[1],'resolve: authority < admission');
  o.no_admission={};
  // B03 held work HW6 (070 PROVISIONAL): create_impact_preview is no longer a stub (TR-04); the two remaining stubs
  for(const f of ['publish_configuration_assignment','reset_configuration_assignment']){
    const s=await src(f);o.no_admission[f]=s.length>0&&!/resource_admission"?\s*\(/i.test(s);}
  ok(Object.values(o.no_admission).every(Boolean),'the stubs contain no admission call');
  const c=await src('create_impact_preview');o.preview_order=[pos(c,'sas.live_synthetic_marker()'),pos(c,'api._mint_scoped('),pos(c,"sas.resource_admission('CreateImpactPreview')"),pos(c,"'sim.impact_preview.key:'")];
  ok(o.preview_order[0]>0&&o.preview_order.every((x,i,a)=>i===0||a[i-1]<x),'create_impact_preview: synthetic context < authority < admission < key lock');
  // B03 held work HW3 (067 PROVISIONAL): EnableTracking's commit path is behind the chain admission point (HELD as shipped), then authority < admission < key lock
  const e=await src('enable_tracking');o.enable_order=[pos(e,"pol.tracking_chain_admission('EnableTracking')"),pos(e,'api._mint_scoped('),pos(e,"sas.resource_admission('EnableTracking')"),pos(e,"'pol.tracking_version.key:'")];
  ok(o.enable_order[0]>0&&o.enable_order[0]<o.enable_order[1]&&o.enable_order[1]<o.enable_order[2]&&o.enable_order[2]<o.enable_order[3],'enable_tracking: chain admission < authority < admission < key lock');
  // K-3 (proxy here; the runtime backstop is tests/postgres.py function_ownership): no function outside the 055 set refers to a G table or function
  o.k3_foreign_refs=(await admin`SELECT n.nspname||'.'||p.proname AS f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
     WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND p.prosrc ~ '(pol\\.attribute_schema|pol\\.tracking_version|pol\\.configuration_assignment_event|\\msim\\.|ops\\.configuration_source_member|ops\\.configuration_consumption_receipt|api\\.define_attribute|api\\.resolve_effective_configuration|api\\.enable_tracking|api\\.create_impact_preview|api\\.publish_configuration_assignment|api\\.reset_configuration_assignment)'
       AND NOT ((n.nspname='api' AND p.proname IN ('define_attribute','resolve_effective_configuration','enable_tracking','create_impact_preview','publish_configuration_assignment','reset_configuration_assignment','_resolve_attribute_schema','_resolve_tracking_dimension'))
                OR (n.nspname='pol' AND p.proname IN ('valid_attribute_definition','guard_configuration_insert'))
                -- TR-001 (071). Only the exact private T317 reader, with its body pinned.
                OR (p.oid=to_regprocedure('pol.read_tracking_requirement(uuid,uuid,text,timestamptz)')
                    AND NOT p.prosecdef AND p.provolatile='v' AND p.proconfig=ARRAY['search_path=pg_catalog']
                    AND has_function_privilege('c10_definer',p.oid,'EXECUTE')
                    AND NOT has_function_privilege('public',p.oid,'EXECUTE')
                    AND NOT has_function_privilege('c10_app_reader',p.oid,'EXECUTE')
                    AND NOT has_function_privilege('c10_app_writer',p.oid,'EXECUTE')
                    AND md5(p.prosrc)='4113932459d1f96fea8a4a763725b25a')
                -- B03 held work HW6 (070 PROVISIONAL, MC04 final ruling TR-04): C/78 RunScenario, the native producer of sim.scenario /
                -- sim.assumption_set / sim.simulation_run; exactly this signature, definer, owned by c10_definer (b03-hw6 HW6-06)
                OR (p.oid=to_regprocedure('api.run_scenario(text,uuid,jsonb,text)') AND p.prosecdef AND pg_get_userbyid(p.proowner)='c10_definer')
                -- B03 held work HW2 (066, TR-01, MC04 tracking ruling 2026-12-08 s7.2): the EnableTracking source pins name the G table
                -- pol.tracking_version as source data (G03_39 /exact_projection/binding) and as the T/317 source label; immutable, invoker, definer-only,
                -- no write (b03-hw2 HW2-05). Exactly this signature and this body (md5 of prosrc pinned; review round 1 S1): an overload or a
                -- rewritten body is reported again.
                OR (p.oid=to_regprocedure('pol.tracking_model_source()') AND NOT p.prosecdef AND p.provolatile='i'
                    AND md5(p.prosrc)='1209f09d4c872fd5196071c894cf7881')
                -- H-21.12 (114 supersedes UI-03 069): the console read api.ui_attribute_schemas selects the pol.attribute_schema rows of one
                -- scope after the Owner check or ResolveEffectiveConfiguration proof, and asks the 055 owner's helper api._resolve_attribute_schema for the effective state (K-3: a later slice calls the
                -- owner's helper); it defines no G behaviour and writes nothing. Exactly this signature and body (md5 of prosrc pinned),
                -- SECURITY DEFINER owned by c10_definer, volatile, no write keyword: an overload or a rewritten body is reported again.
                OR (p.oid=to_regprocedure('api.ui_attribute_schemas(text,uuid,uuid)') AND p.prosecdef AND p.provolatile='v'
                    AND pg_get_userbyid(p.proowner)='c10_definer' AND p.prosrc !~* '[[:<:]](insert|update|delete|truncate|merge)[[:>:]]'
                    AND md5(p.prosrc)='7815da439daa08fc2ba04d313d808164')
                -- B03 catch-up Q-D-060-C168 (112, card #117, K-3 slice B03-C168): C/168 PublishMasterAttribute reads the 055 owner's
                -- pol.attribute_schema row (state, entity kind, scope, start) to admit its supported branch and writes only mdm.attribute_version;
                -- it defines no G behaviour. Exactly this signature and body (md5 of prosrc pinned), SECURITY DEFINER owned by c10_definer.
                OR (p.oid=to_regprocedure('api.publish_master_attribute(text,uuid,jsonb,text)') AND p.prosecdef AND p.provolatile='v'
                    AND pg_get_userbyid(p.proowner)='c10_definer' AND md5(p.prosrc)='d25bab30c402e1ce8845245393ea0bfa')) ORDER BY 1`).map(r=>r.f);
  ok(o.k3_foreign_refs.length===0,'no earlier function refers to a G object');
  ok(d.length>0&&r.length>0,'functions exist');
});

// ================================================================= h1 (no provider key pinned) ===========================================
await test('H1-01',async(o,ok)=>{
  const a=await census();
  o.calls={define:await refusal(()=>defineIn(w,'adm',A,{scope:A.R,key:'h1'})),
    resolve:await refusal(()=>resolveIn(w,'adm',A,{ctx:ctxAttr(A.R,uuid())})),
    enable_tracking:await refusal(()=>w.unsafe(`SELECT * FROM api.enable_tracking($1,$2::uuid,$3::jsonb,$4)`,[S('trk'),A.T,JSON.stringify({}),'h1-et'])),
    create_impact_preview:await refusal(()=>w.unsafe(`SELECT * FROM api.create_impact_preview($1,$2::uuid,$3::jsonb,$4)`,[S('adm'),A.T,'{}','h1-p'])),
    publish:await refusal(()=>w.unsafe(`SELECT * FROM api.publish_configuration_assignment($1,$2::uuid,$3::jsonb,$4)`,[S('adm'),A.T,'{}','h1-pub'])),
    reset:await refusal(()=>w.unsafe(`SELECT * FROM api.reset_configuration_assignment($1,$2::uuid,$3::jsonb,$4)`,[S('adm'),A.T,'{}','h1-rs']))};
  o.changed=delta(a,await census());
  ok(Object.values(o.calls).every(v=>v===H1_HELD),'all six HELD before a provider key');ok(empty(o.changed),'NW census');
});
{
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'P-256'});const j=publicKey.export({format:'jwk'});
  await admin`INSERT INTO iam.subject_trust_key (issuer,audience,kid,algorithm,public_x,public_y) VALUES (${ISS},${AUD},${KID},'ES256',${Buffer.from(j.x,'base64url')},${Buffer.from(j.y,'base64url')})`;
  signKey=await importJWK({...privateKey.export({format:'jwk'}),alg:'ES256'},'ES256');
}
await test('H1-02',async(o,ok)=>{
  const a=await census();
  const other=f=>w.begin(async tx=>{await tx`SELECT * FROM api.bind_subject(${await token('adm2')})`;return f(tx);});
  const calls={define:tx=>defineIn(tx,'adm',A,{scope:A.R,key:'h1b'}),resolve:tx=>resolveIn(tx,'adm',A,{ctx:ctxAttr(A.R,uuid())}),
    enable_tracking:tx=>tx.unsafe(`SELECT * FROM api.enable_tracking($1,$2::uuid,$3::jsonb,$4)`,[S('adm'),A.T,'{}','h1b-et']),
    create_impact_preview:tx=>tx.unsafe(`SELECT * FROM api.create_impact_preview($1,$2::uuid,$3::jsonb,$4)`,[S('adm'),A.T,'{}','h1b-p']),
    publish:tx=>tx.unsafe(`SELECT * FROM api.publish_configuration_assignment($1,$2::uuid,$3::jsonb,$4)`,[S('adm'),A.T,'{}','h1b-pub']),
    reset:tx=>tx.unsafe(`SELECT * FROM api.reset_configuration_assignment($1,$2::uuid,$3::jsonb,$4)`,[S('adm'),A.T,'{}','h1b-rs'])};
  o.unbound={};o.other_subject={};
  for(const [k,f] of Object.entries(calls)){o.unbound[k]=await refusal(()=>w.begin(tx=>f(tx)));o.other_subject[k]=await refusal(()=>other(f));}
  o.changed=delta(a,await census());
  ok(Object.values(o.unbound).every(v=>v===UNBOUND),'unbound refused');ok(Object.values(o.other_subject).every(v=>v===UNBOUND),'other bound subject refused');
  ok(empty(o.changed),'NW census');
});

// ================================================================= A: EnableTracking shape and holds ======================================
const trkReq=(scope,o={})=>({scope_id:scope,dimension:'synthetic.lot',mode:'REQUIRED',effective_from:new Date(Date.now()+HOUR).toISOString(),policy_version_id:uuid(),...o});
await test('A01',async(o,ok)=>{
  o.cases={};
  // trk holds EnableTracking at B1s and S1s; nob holds no grant: the hold comes before any authority read (review G round 1)
  for(const who of ['trk','nob'])
  for(const [base,req] of [['v04_business',trkReq(H.B1s)],['v05_business',trkReq(H.B1s,{selector:{kind:'SCOPE'},expected_version:0})],
                           ['v04_site',trkReq(H.S1s)],['v05_site',trkReq(H.S1s,{selector:{kind:'SCOPE'}})]]){
    const name=who+'.'+base,ik=key('a01');const r=await nw(()=>enableTracking(who,A,req,ik));
    const again=await nw(()=>enableTracking(who,A,{...req,mode:'OPTIONAL'},ik));
    o.cases[name]={out:r.out,changed:r.changed,receipts:await receipts(A,'EnableTracking',ik),reuse:again.out,reuse_changed:again.changed};
    ok(isHold(r.out,HOLD.TRACKING_SYNTHETIC),name+': [HW6] admitted, synthetic only: TRACKING_SYNTHETIC_ONLY outside the isolation context');ok(empty(r.changed),name+': NW census');
    ok(o.cases[name].receipts===0&&again.out===r.out&&empty(again.changed),name+': key reuse');
  }
  ok(['v04_business','v05_business','v04_site','v05_site'].every(n=>o.cases['nob.'+n].out===o.cases['trk.'+n].out),'ungranted text identical to granted text');
});
await test('A02',async(o,ok)=>{
  const base=trkReq(H.B1s);const {mode:_m,...missing}=base;
  o.cases={};
  for(const [name,req] of [['extra_property',{...base,extra:1}],['missing_field',missing],['mode_outside_enum',{...base,mode:'SOMETIMES'}],
     ['bad_dimension',{...base,dimension:'bad dimension'}],['negative_expected_version',{...base,expected_version:-1}],['long_dimension',{...base,dimension:'d'.repeat(161)}],
     ['bad_effective_from',{...base,effective_from:'not-a-time'}],['request_not_object',[1]]]){
    const r=await nw(()=>enableTracking('trk',A,req,key('a02')));o.cases[name]=r.out;
    ok(r.out==='23514:tracking_request_invalid',name+': 23514');ok(empty(r.changed),name+': NW census');}
});
await test('A03',async(o,ok)=>{
  o.cases={};
  for(const [name,sel] of [['scope_with_target',{kind:'SCOPE',item_id:uuid()}],['item_without_item_id',{kind:'ITEM'}],['item_class_with_item_id',{kind:'ITEM_CLASS',item_id:uuid()}],
     ['item_with_class_ref',{kind:'ITEM',item_id:uuid(),item_class_version_ref:uuid()}],['unknown_kind',{kind:'LOT'}]]){
    o.cases[name]=await refusal(()=>enableTracking('trk',A,trkReq(H.B1s,{selector:sel}),key('a03')));ok(o.cases[name]==='23514:tracking_request_invalid',name);}
});
await test('G07',async(o,ok)=>{
  o.cases={};
  for(const who of ['trk','nob'])
  for(const [base,id] of [['valid',uuid()],['unknown',uuid()],['foreign',B.R]]){
    const name=who+'.'+base,ik=key('g07');const r=await nw(()=>enableTracking(who,A,trkReq(H.S1s,{selector:{kind:'ITEM',item_id:id}}),ik));
    const again=await refusal(()=>enableTracking(who,A,trkReq(H.S1s,{selector:{kind:'ITEM',item_id:uuid()},mode:'OPTIONAL'}),ik));
    o.cases[name]={out:r.out,changed:r.changed,receipts:await receipts(A,'EnableTracking',ik),reuse:again};
    ok(isHold(r.out,HOLD.ITEM),name+': ITEM hold');ok(empty(r.changed),name+': NW');ok(o.cases[name].receipts===0&&again===r.out,name+': key reuse');}
  ok(new Set(Object.values(o.cases).map(c=>c.out)).size===1,'identical text in every case, granted (trk) and ungranted (nob)');
});
await test('G08',async(o,ok)=>{
  o.cases={};
  for(const who of ['trk','nob']){
    const ik=key('g08');const r=await nw(()=>enableTracking(who,A,trkReq(H.B1s,{selector:{kind:'ITEM_CLASS',item_class_version_ref:uuid()}}),ik));
    const again=await refusal(()=>enableTracking(who,A,trkReq(H.B1s,{selector:{kind:'ITEM_CLASS',item_class_version_ref:uuid()}}),ik));
    const c=o.cases[who]={out:r.out,changed:r.changed,receipts:await receipts(A,'EnableTracking',ik),reuse:again};
    ok(isHold(c.out,HOLD.ITEM_CLASS),who+': ITEM_CLASS hold');ok(empty(c.changed),who+': NW');ok(c.receipts===0&&again===c.out,who+': key reuse');}
  ok(o.cases.nob.out===o.cases.trk.out,'ungranted (nob) text identical to granted (trk) text');
});

// ================================================================= E/G: stubs ============================================================
const pubReq=(o={})=>({setting_key:'sales.price',definition_version:'synthetic.v1',context:{scope_ref:H.B1s,selectors:[]},value_state:'OVERRIDE_REFERENCE',
  authoritative_version_id:uuid(),valid_from:new Date(Date.now()+HOUR).toISOString(),reason:'synthetic',review_ref:uuid(),expected_version:0,preview_ref:uuid(),
  source_member_id:uuid(),...o});
const resetReq=(o={})=>({assignment_ref:uuid(),effective_at:new Date(Date.now()+HOUR).toISOString(),reason:'synthetic',expected_version:1,review_ref:uuid(),preview_ref:uuid(),...o});
await test('E01',async(o,ok)=>{
  // B03 held work HW6 (070 PROVISIONAL, TR-04): the C/300 request shape (run, target payload); outside the synthetic context HELD
  const ik=key('e01'),tp={scope_id:H.B1s,dimension:'synthetic.lot',mode:'REQUIRED',effective_from:new Date(Date.now()+HOUR).toISOString(),policy_version_id:uuid()};
  const r=await nw(()=>createPreview('adm',A,{scope_id:H.B1s,run_id:uuid(),target_action_key:'EnableTracking',target_payload:tp},ik));
  const again=await refusal(()=>createPreview('adm',A,{scope_id:H.B1s,run_id:uuid(),target_action_key:'EnableTracking',target_payload:{...tp,mode:'OPTIONAL'}},ik));
  o.legacy_shape=await refusal(()=>createPreview('adm',A,{target_action_key:'EnableTracking',scope_ref:H.B1s},key('e01')));ok(o.legacy_shape==='23514:impact_preview_request_invalid','the 055 placeholder shape is invalid');
  Object.assign(o,{out:r.out,changed:r.changed,receipts:await receipts(A,'CreateImpactPreview',ik),reuse:again,
    shape:{not_object:await refusal(()=>createPreview('adm',A,[1],key('e01'))),bad_key:await refusal(()=>createPreview('adm',A,{},'bad key')),no_tenant:await refusal(()=>createPreview('adm',null,{},key('e01')))}});
  ok(isHold(r.out,HOLD.PREVIEW_SYNTHETIC),'CreateImpactPreview HELD (synthetic only, HW6)');ok(empty(r.changed),'NW (incl. the four SIM tables and T/456)');
  ok(o.receipts===0&&again===r.out,'key reuse');ok(Object.values(o.shape).every(v=>v.startsWith('23514:')),'shape refused 23514 first');
});
await test('E04',async(o,ok)=>{
  o.tracking=await refusal(()=>publish('adm',A,pubReq({setting_key:'tracking.dimension'}),key('e04')));
  o.attribute=await refusal(()=>publish('adm',A,pubReq({setting_key:'attribute.schema'}),key('e04')));
  ok(o.tracking==='23514:generic_assignment_not_allowed','tracking.dimension refused before HELD');ok(o.attribute==='23514:generic_assignment_not_allowed','attribute.schema refused before HELD');
});
const g10=async(o,ok,tag)=>{
  const cases={};
  for(const [name,req] of [['set',pubReq()],['fixture_source_member',pubReq({source_member_id:uuid()})],['stale_review',pubReq({review_ref:uuid(),expected_version:7})]]){
    const ik=key('g10');const r=await nw(()=>publish('adm',A,req,ik));const again=await refusal(()=>publish('adm',A,pubReq({setting_key:'sales.discount'}),ik));
    cases[name]={out:r.out,changed:r.changed,receipts:await receipts(A,'PublishConfigurationAssignment',ik),reuse:again};
    ok(isHold(r.out,HOLD.PUBLISH),`${tag}/${name}: PUBLISH_SET_SOURCE_MEMBER_HELD`);ok(empty(r.changed),`${tag}/${name}: NW (incl. T/476, T/466, T/456)`);
    ok(cases[name].receipts===0&&again===r.out,`${tag}/${name}: key reuse`);}
  cases.shape={outside_59:await refusal(()=>publish('adm',A,pubReq({setting_key:'no.such.key'}),key('g10'))),
    missing_preview:await refusal(()=>{const {preview_ref:_p,...q}=pubReq();return publish('adm',A,q,key('g10'));})};
  ok(Object.values(cases.shape).every(v=>v.startsWith('23514:')),`${tag}: shape errors 23514`);
  o[tag]=cases;
};
await test('G10',async(o,ok)=>{const [{m}]=await admin`SELECT foundation.live_synthetic_marker() AS m`;o.unarmed_marker=m;await g10(o,ok,'without_live_marker');});
await test('G11',async(o,ok)=>{
  o.cases={};
  for(const [name,req] of [['nonexistent',resetReq()],['random',resetReq({assignment_ref:uuid(),expected_version:0})]]){
    const ik=key('g11');const r=await nw(()=>resetCfg('adm',A,req,ik));const again=await refusal(()=>resetCfg('adm',A,resetReq(),ik));
    o.cases[name]={out:r.out,changed:r.changed,receipts:await receipts(A,'ResetConfigurationAssignment',ik),reuse:again};
    ok(isHold(r.out,HOLD.RESET),name+': PREVIEW_CHAIN_HELD (Reset)');ok(empty(r.changed),name+': NW');ok(o.cases[name].receipts===0&&again===r.out,name+': key reuse');}
  o.shape=await refusal(()=>resetCfg('adm',A,resetReq({assignment_ref:'x'}),key('g11')));ok(o.shape.startsWith('23514:'),'assignment_ref shape 23514');
});

// ================================================================= A: DefineAttribute =====================================================
await test('A05',async(o,ok)=>{
  const r1=await nw(()=>define('rootOnly',A,{scope:H.B1s,key:'a05.root'}));const r2=await nw(()=>define('sib',A,{scope:H.B1s,key:'a05.sib'}));
  Object.assign(o,{root_only:r1,sibling:r2});
  ok(r1.out===AUTH&&empty(r1.changed),'grant only at the root: 42501, NW');ok(r2.out===AUTH&&empty(r2.changed),'grant only at a sibling: 42501, NW');
});
const row=async id=>(await admin`SELECT *, api._payload_hash(definition) AS recomputed, api._payload_hash((definition::text)::jsonb) AS restored FROM pol.attribute_schema WHERE id=${id}`)[0];
await test('A09',async(o,ok)=>{
  o.rows={};const ids={};
  for(const [scope,sn] of [[A.R,'tenant'],[H.B1s,'business']])for(const vt of ['TEXT','DECIMAL','INTEGER','BOOLEAN','DATE','ENUM']){
    const k=`a09.${vt.toLowerCase()}.${sn}`;
    const r=await define('adm',A,{scope,key:k,vt,av:vt==='ENUM'?['red','green']:null,prec:vt==='DECIMAL'?2:null,ek:sn==='tenant'?'mdm.party':'mdm.item_variant'});
    const x=await row(r.attribute_schema_id);ids[k]=x;
    const p=x.definition.parameters;
    o.rows[k]={version:Number(r.version),value_type:x.value_type,params:Object.keys(p).sort().join(','),hash_ok:x.definition_hash===x.recomputed&&r.definition_hash===x.definition_hash,
      restore_stable:x.restored===x.definition_hash};
    ok(Number(r.version)===1,k+': version 1');
    ok(p.entity_kind===x.entity_kind&&p.attribute_key===x.attribute_key&&p.value_type===x.value_type&&p.scope_id===x.scope_id&&p.sensitivity===x.sensitivity,k+': parameters equal typed columns');
    ok(('precision' in p)===(vt==='DECIMAL')&&('allowed_values' in p)===(vt==='ENUM')&&!('units' in p)&&!('rule_handler' in p),k+': precision only DECIMAL, allowed_values only ENUM, never units/rule_handler');
    ok(o.rows[k].hash_ok,k+': definition_hash = api._payload_hash(definition)');ok(o.rows[k].restore_stable,k+': hash stable through text round trip (dump/restore)');
    ok(x.definition.family==='ATTRIBUTE'&&x.definition.schema_version===ATTR_DV&&x.definition.artifact_hash===(await admin`SELECT api._payload_hash(${admin.json(p)}::jsonb) h`)[0].h,k+': family, schema_version, artifact_hash');
  }
  ok(Object.keys(o.rows).length===12,'twelve rows');
  const d1=await define('adm',A,{scope:H.B2s,key:'a09.dec.p2',vt:'DECIMAL',prec:2}),d2=await define('adm',A,{scope:H.B2s,key:'a09.dec.p3',vt:'DECIMAL',prec:3});
  const h1=(await row(d1.attribute_schema_id)).definition.parameters,h2=(await row(d2.attribute_schema_id)).definition.parameters;
  o.precision_hash={h1:d1.definition_hash,h2:d2.definition_hash,p1:h1.precision,p2:h2.precision};
  ok(d1.definition_hash!==d2.definition_hash,'two DECIMAL schemas differing in precision hash differently');
});
await test('A10',async(o,ok)=>{
  const big=Array.from({length:1000},(_,i)=>'v'+i);
  o.p0=(await refusal(()=>define('adm',A,{scope:H.B1s,key:'a10.p0',vt:'DECIMAL',prec:0})));
  o.p13=(await refusal(()=>define('adm',A,{scope:H.B1s,key:'a10.p13',vt:'DECIMAL',prec:13})));
  o.v4000=(await refusal(()=>define('adm',A,{scope:H.B1s,key:'a10.v4000',vt:'ENUM',av:['x'.repeat(4000)]})));
  o.space=(await refusal(()=>define('adm',A,{scope:H.B1s,key:'a10.space',vt:'ENUM',av:['dark red','light blue']})));
  o.n1000=(await refusal(()=>define('adm',A,{scope:H.B1s,key:'a10.n1000',vt:'ENUM',av:big})));
  ok(Object.values(o).every(v=>v==='OK'),'source limits accepted');
});
await test('A11',async(o,ok)=>{
  const c={empty_value:{vt:'ENUM',av:['']},v4001:{vt:'ENUM',av:['x'.repeat(4001)]},duplicates:{vt:'ENUM',av:['a','a']},n1001:{vt:'ENUM',av:Array.from({length:1001},(_,i)=>'v'+i)},
    precision_negative:{vt:'DECIMAL',prec:-1},null_value:{vt:'ENUM',av:['a',null]}};
  for(const [n,x] of Object.entries(c)){const r=await nw(()=>define('adm',A,{scope:H.B1s,key:'a11.'+n,...x}));o[n]=r.out;ok(r.out==='23514:attribute_request_invalid'&&empty(r.changed),n+': 23514, NW');}
});
await test('A12',async(o,ok)=>{
  const c={precision_on_text:{vt:'TEXT',prec:2},precision_on_integer:{vt:'INTEGER',prec:0},enum_without_values:{vt:'ENUM'},enum_with_empty_array:{vt:'ENUM',av:[]},
    values_on_text:{vt:'TEXT',av:['a']}};
  for(const [n,x] of Object.entries(c)){const r=await nw(()=>define('adm',A,{scope:H.B1s,key:'a12.'+n,...x}));o[n]=r.out;ok(r.out==='23514:attribute_type_incoherent'&&empty(r.changed),n+': 23514 attribute_type_incoherent, NW');}
});
await test('A13',async(o,ok)=>{
  // should-fix 5: the actor holds DefineAttribute AT the refused scope, so authority passes and the scope-kind refusal is observed
  for(const [n,s] of [['entity',H.E1s],['site',H.S1s],['location',H.L1s]]){const r=await nw(()=>define('adm',A,{scope:s,key:'a13.'+n}));o[n]=r;
    ok(r.out==='23514:attribute_scope_kind_not_allowed'&&empty(r.changed),n+': 23514, NW');}
});
await test('A14',async(o,ok)=>{
  o.app={};o.owner={};o.trigger={};o.cascade={};
  for(const t of NINE){
    o.app[t]=[await refusal(()=>w.unsafe(`INSERT INTO ${t} (id) VALUES (gen_random_uuid())`)),await refusal(()=>w.unsafe(`UPDATE ${t} SET id=id`)),
      await refusal(()=>w.unsafe(`DELETE FROM ${t}`)),await refusal(()=>w.unsafe(`TRUNCATE ${t}`))];
    o.owner[t]=[await refusal(()=>admin.unsafe(`INSERT INTO ${t} (id) VALUES (gen_random_uuid())`)),await refusal(()=>admin.unsafe(`UPDATE ${t} SET id=id`)),
      await refusal(()=>admin.unsafe(`DELETE FROM ${t}`)),await refusal(()=>admin.unsafe(`TRUNCATE ${t}`))];
    ok(o.app[t].every(v=>v.startsWith('42501:')),t+': app writer refused (42501)');
    ok(o.owner[t][0].startsWith('55000:HELD:'),t+': owner INSERT refused by the producer guard');
    ok(o.owner[t].slice(1,3).every(v=>v.startsWith('23514:')&&v.endsWith('identity is immutable')),t+': owner UPDATE/DELETE refused (append-only trigger)');
    ok(o.owner[t][3]==='0A000:cannot truncate a table referenced in a foreign key constraint'||(o.owner[t][3].startsWith('23514:')&&o.owner[t][3].endsWith('identity is immutable')),
      t+': owner TRUNCATE refused by exactly the FK reference check (which PostgreSQL runs first) or the append-only trigger');
    // the FK check cannot hide the trigger: the trigger carries the TRUNCATE bit, and TRUNCATE ... CASCADE (rolled back) passes the FK check and must hit it
    o.trigger[t]=(await admin.unsafe(`SELECT tgname,tgtype FROM pg_trigger WHERE tgrelid=$1::regclass AND NOT tgisinternal AND tgfoid='iam.reject_identity_retarget'::regproc`,[t]))
      .map(r=>({name:r.tgname,tgtype:Number(r.tgtype)}));
    ok(o.trigger[t].length===1&&o.trigger[t][0].name==='preserve_configuration_history'&&(o.trigger[t][0].tgtype&(32|16|8|2))===(32|16|8|2)&&(o.trigger[t][0].tgtype&1)===0,
      t+': append-only trigger is BEFORE UPDATE OR DELETE OR TRUNCATE, FOR EACH STATEMENT (tgtype bits)');
    let cascade;try{await admin.begin(async tx=>{try{await tx.unsafe(`TRUNCATE ${t} CASCADE`);cascade='OK';}catch(e){cascade=fmt(e);}throw ROLLBACK;});}catch(e){if(e!==ROLLBACK)cascade=fmt(e);}
    o.cascade[t]=cascade;
    ok(cascade.startsWith('23514:')&&cascade.endsWith('identity is immutable'),t+': owner TRUNCATE ... CASCADE (rolled back) refused by the append-only trigger');}
});
// constraint probes: table owner, rolled back, session_replication_role=replica (producer guard and FK triggers off; CHECKs on)
const probe=async(sql,params=[])=>{let out;try{await admin.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
  try{await tx.unsafe(sql,params);out='OK';}catch(e){out=fmt(e);}throw ROLLBACK;});}catch(e){if(e!==ROLLBACK)out=fmt(e);}return out;};
const H64='a'.repeat(64);
const memberSql=(cols)=>{const base={id:'gen_random_uuid()',tenant_id:`'${A.T}'`,receipt_id:'gen_random_uuid()',member_ordinal:'1',source_kind:"'pol.tracking_version'",
  role:"'VERSION_OR_VERIFIED_BASIS'",observed_version_digest:`'${H64}'`,projection_digest:`'${H64}'`,projection_schema_key:"'synthetic.v1'",observed_at:'now()',effective_at:'now()',
  source_snapshot_ref:"'synthetic-ref'",snapshot_provenance_id:'gen_random_uuid()',...cols};
  return `INSERT INTO ops.configuration_source_member (${Object.keys(base).join(',')}) VALUES (${Object.values(base).join(',')})`;};
await test('A15',async(o,ok)=>{
  o.valid_member=await probe(memberSql({pol_tracking_version_id:'gen_random_uuid()'}));
  o.zero_sources=await probe(memberSql({}));
  o.two_sources=await probe(memberSql({pol_tracking_version_id:'gen_random_uuid()',pol_attribute_schema_id:'gen_random_uuid()',source_kind:"'pol.attribute_schema'"}));
  o.non_admitted_existing_target=await probe(memberSql({pol_policy_version_id:'gen_random_uuid()',source_kind:"'pol.policy_version'"}));
  const fwd=(await admin`SELECT a.attname FROM pg_attribute a WHERE a.attrelid=to_regclass('ops.configuration_source_member') AND a.attnum>0 AND NOT a.attisdropped
     AND a.attname IN ('inv_stock_lot_id','agr_agreement_version_id','tre_restricted_fund_id','hr_shift_id','com_order_line_id') ORDER BY 1`).map(r=>r.attname);
  o.forward={};for(const c of ['inv_stock_lot_id','agr_agreement_version_id','tre_restricted_fund_id','hr_shift_id','com_order_line_id'])
    o.forward[c]=await probe(memberSql({pol_tracking_version_id:'gen_random_uuid()',[c]:'gen_random_uuid()'}));
  o.forward_columns_present=fwd.length;
  o.forward_checks=(await admin`SELECT count(*)::int n FROM pg_constraint WHERE conrelid=to_regclass('ops.configuration_source_member') AND contype='c' AND pg_get_constraintdef(oid) ~ 'IS NULL\\)\\)?$'`)[0]?.n;
  o.forward_fks=(await admin`SELECT count(*)::int n FROM pg_constraint WHERE conrelid=to_regclass('ops.configuration_source_member') AND contype='f'`)[0]?.n;
  [o.recipe]=await admin`SELECT to_regclass('mfg.recipe_version') IS NOT NULL built, EXISTS (SELECT FROM pg_constraint WHERE conrelid=to_regclass('ops.configuration_source_member') AND contype='f' AND conname='configuration_source_member_mfg_recipe_version_fkey') linked`;   // FE-095, with the first recipe
  o.attestation=await probe(`INSERT INTO ops.configuration_consumption_receipt (id,tenant_id,command_receipt_id,scope_id,dispatch_key,decision_ordinal,resolved_manifest_digest,
      applicability_digest,consumption_state,reason_key,platform_activation_attestation_id) VALUES (gen_random_uuid(),'${A.T}',gen_random_uuid(),'${A.R}','synthetic.dispatch',1,'${H64}','${H64}','HELD','synthetic.reason',gen_random_uuid())`);
  o.receipt_valid=await probe(`INSERT INTO ops.configuration_consumption_receipt (id,tenant_id,command_receipt_id,scope_id,dispatch_key,decision_ordinal,resolved_manifest_digest,
      applicability_digest,consumption_state,reason_key) VALUES (gen_random_uuid(),'${A.T}',gen_random_uuid(),'${A.R}','synthetic.dispatch',1,'${H64}','${H64}','HELD','synthetic.reason')`);
  ok(o.valid_member==='OK','a member with exactly one admitted source passes the CHECKs');
  for(const k of ['zero_sources','two_sources','non_admitted_existing_target','attestation'])ok(String(o[k]).startsWith('23514:'),k+': 23514');
  ok(Object.values(o.forward).every(v=>v.startsWith('23514:'))&&o.forward_columns_present===5,'forward-FK columns non-NULL: 23514');
  ok(o.receipt_valid==='OK','a receipt without the forward link passes');ok(o.recipe.linked===o.recipe.built&&o.forward_fks===27+Number(o.recipe.linked),'T/466 carries 27 FK constraints (com_price_rule_id linked by 176, FE-093, and com_order_line_id by 177, FE-092; the other forward links omitted), and the one to a recipe version once recipes exist (196, FE-095)');
});
await test('A16',async(o,ok)=>{const r=await nw(()=>define('adm',A,{scope:B.R,key:'a16'}));Object.assign(o,r);ok(r.out===AUTH&&empty(r.changed),'cross-tenant scope: 42501 authority held, NW');});
await test('A17',async(o,ok)=>{
  const c={bad_key:{key:'bad key'},long_key:{key:'k'.repeat(161)},bad_entity_kind:{ek:'mdm party'},bad_sensitivity:{sens:'not ok!'},value_type_outside_enum:{vt:'MONEY'},
    missing_key:{key:null},missing_value_type:{vt:null},missing_sensitivity:{sens:null},missing_scope:{scope:null},missing_from:{from:null},bad_idempotency_key:{ik:'bad key'},
    negative_expected_version:{ev:-1},bad_units_pattern:{units:'k g'},infinite_from:{from:'infinity'}};
  for(const [n,x] of Object.entries(c)){const r=await nw(()=>define('adm',A,{scope:H.B1s,key:'a17.'+n,...x}));o[n]=r.out;ok(r.out==='23514:attribute_request_invalid'&&empty(r.changed),n+': 23514, NW');}
  // an extra field cannot be sent: the request is a positional signature; a call with one more argument names no function
  o.extra_argument=await refusal(()=>as('adm',tx=>tx`SELECT * FROM api.define_attribute(${S('adm')},${A.T}::uuid,${H.B1s}::uuid,'mdm.party','a17.x','TEXT','internal',NULL::text[],NULL::text,NULL::integer,NULL::text,${live()}::timestamptz,NULL::bigint,${key('a17')},'extra')`));
  ok(o.extra_argument.startsWith('42883:'),'an extra argument names no function');
  o.time_not_live=await refusal(()=>define('adm',A,{scope:H.B1s,key:'a17.old',from:ago(10_000)}));ok(o.time_not_live==='23514:effective_time_not_live','backdated effective_from 23514');
});

// ================================================================= B: versions and conflicts ===============================================
await test('B01',async(o,ok)=>{
  o.v1=Number((await define('adm',A,{scope:H.B1s,key:'b01'})).version);
  o.missing=await nw(()=>define('adm',A,{scope:H.B1s,key:'b01'}));
  o.stale=await nw(()=>define('adm',A,{scope:H.B1s,key:'b01',ev:0}));
  o.v2=Number((await define('adm',A,{scope:H.B1s,key:'b01',ev:1})).version);
  o.first_with_stale=await refusal(()=>define('adm',A,{scope:H.B1s,key:'b01.new',ev:3}));
  o.first_with_zero=Number((await define('adm',A,{scope:H.B1s,key:'b01.zero',ev:0})).version);
  ok(o.v1===1&&o.v2===2&&o.first_with_zero===1,'versions 1, 2');
  ok(o.missing.out==='23514:expected_version_required'&&empty(o.missing.changed),'missing expected_version 23514');
  ok(o.stale.out==='40001:stale_expected_version'&&empty(o.stale.changed),'stale 40001');ok(o.first_with_stale==='40001:stale_expected_version','first version with expected 3: 40001');
});
await test('B02',async(o,ok)=>{
  const F=new Date(Math.ceil((Date.now()+HOUR)/1000)*1000);
  o.v1=Number((await define('adm',A,{scope:H.B1s,key:'b02',from:F})).version);
  o.equal=await nw(()=>define('adm',A,{scope:H.B1s,key:'b02',ev:1,from:F}));
  o.earlier=await nw(()=>define('adm',A,{scope:H.B1s,key:'b02',ev:1,from:new Date(F.getTime()-10*MIN)}));
  o.not_live=await nw(()=>define('adm',A,{scope:H.B1s,key:'b02',ev:1,from:ago(6000)}));
  ok(o.v1===1,'future version 1 (scheduled)');ok(o.equal.out.startsWith('23505:')&&empty(o.equal.changed),'equal effective_from 23505');
  ok(o.earlier.out.startsWith('23514:')&&empty(o.earlier.changed),'earlier 23514');ok(o.not_live.out==='23514:effective_time_not_live'&&empty(o.not_live.changed),'older than the tolerance 23514');
});
await test('B03',async(o,ok)=>{
  const t1=refusal(()=>as('adm',async tx=>{const r=await defineIn(tx,'adm',A,{scope:H.B2s,key:'b03',ev:0});await sleep(600);return r;},w));
  await sleep(150);
  const t2=refusal(()=>define('adm2',A,{scope:H.B2s,key:'b03',ev:0},w2));
  o.outcomes=[await t1,await t2].sort();
  o.rows=(await admin`SELECT count(*)::int n FROM pol.attribute_schema WHERE tenant_id=${A.T} AND attribute_key='b03'`)[0].n;
  ok(JSON.stringify(o.outcomes)===JSON.stringify(['40001:stale_expected_version','OK']),'one commits, the other 40001');ok(o.rows===1,'one row');
});
await test('B04',async(o,ok)=>{
  await define('adm',A,{scope:H.B1s,key:'b04'});
  o.other_type=await nw(()=>define('adm',A,{scope:H.B1s,key:'b04',vt:'INTEGER',ev:1}));
  ok(o.other_type.out==='23514:attribute_type_conflict'&&empty(o.other_type.changed),'later version with another value_type 23514');
});
await test('B05',async(o,ok)=>{
  await define('adm',A,{scope:A.R,key:'b05.x'});o.tenant_then_business=await refusal(()=>define('adm',A,{scope:H.B1s,key:'b05.x',vt:'INTEGER'}));
  await define('adm',A,{scope:H.B1s,key:'b05.y'});o.business_then_tenant=await refusal(()=>define('adm',A,{scope:A.R,key:'b05.y',vt:'INTEGER'}));
  await define('adm',A,{scope:H.B1s,key:'b05.z'});o.two_businesses=await refusal(()=>define('adm',A,{scope:H.B2s,key:'b05.z',vt:'DATE'}));
  o.same_type_other_scope=await refusal(()=>define('adm',A,{scope:H.B2s,key:'b05.z'}));
  for(const k of ['tenant_then_business','business_then_tenant','two_businesses'])ok(o[k]==='23514:attribute_type_conflict',k);
  ok(o.same_type_other_scope==='OK','the same type at another scope commits');
});
await test('B06',async(o,ok)=>{
  const t1=refusal(()=>as('adm',async tx=>{const r=await defineIn(tx,'adm',A,{scope:A.R,key:'b06',vt:'TEXT'});await sleep(900);return r;},w));
  await sleep(250);const t0=Date.now();
  const second=await refusal(()=>define('adm2',A,{scope:H.B1s,key:'b06',vt:'INTEGER'},w2));
  o.waited=Date.now()-t0>=450;o.second=second;o.first=await t1;
  o.rows=(await admin`SELECT count(*)::int n FROM pol.attribute_schema WHERE tenant_id=${A.T} AND attribute_key='b06'`)[0].n;
  ok(o.first==='OK','first commits');ok(o.waited,'second waits on the scope-free lock');ok(second==='23514:attribute_type_conflict','then 23514');ok(o.rows===1,'exactly one row');
});

// ================================================================= C: mask and isolation ===================================================
let F07={};
await test('F07',async(o,ok)=>{
  const t=await define('adm',A,{scope:A.R,key:'f07'}),b=await define('adm',A,{scope:H.B1s,key:'f07'});F07={t:t.attribute_schema_id,b:b.attribute_schema_id};
  o.in_business=await resolve('adm',A,{ctx:ctxAttr(H.B1s,t.attribute_schema_id)});
  o.other_business=await resolve('adm',A,{ctx:ctxAttr(H.B2s,b.attribute_schema_id)});
  o.at_tenant=await resolve('adm',A,{ctx:ctxAttr(A.R,b.attribute_schema_id)});
  ok(o.in_business.state==='ACTIVE'&&o.in_business.effective_value_ref===b.attribute_schema_id&&o.in_business.origin_scope_ref===H.B1s,'in that BUSINESS: ACTIVE (BUSINESS row)');
  ok(o.other_business.state==='INHERITED'&&o.other_business.effective_value_ref===t.attribute_schema_id&&o.other_business.origin_scope_ref===A.R,'other BUSINESS: INHERITED (TENANT row)');
  ok(o.at_tenant.state==='ACTIVE'&&o.at_tenant.effective_value_ref===t.attribute_schema_id&&o.at_tenant.origin_scope_ref===A.R,'TENANT scope: ACTIVE (TENANT row)');
  ok([o.in_business,o.other_business,o.at_tenant].every(r=>r.definition_version===ATTR_DV&&JSON.stringify(r.reason_keys)==='[]'),'definition_version and empty reason_keys');
});
await test('C01',async(o,ok)=>{
  const ex=await caught(()=>resolve('nob',A,{ctx:ctxAttr(H.B1s,F07.b)})),no=await caught(()=>resolve('nob',A,{ctx:ctxAttr(H.B1s,uuid())}));
  const nm=await caught(()=>resolve('bown',A,{ctx:ctxAttr(H.B1s,F07.b)}));
  o.exists=ex&&fmt(ex);o.absent=no&&fmt(no);o.detail_exists=ex?.detail;o.detail_absent=no?.detail;o.non_member=nm&&fmt(nm);o.detail_non_member=nm?.detail;
  ok(o.exists===AUTH&&o.absent===AUTH,'42501 authority held whether or not the attribute exists');
  ok(o.detail_exists===o.detail_absent,'same DETAIL for the same caller whether or not the attribute exists');
  ok(o.non_member===AUTH,'message text is the same for another caller state (its DETAIL varies by caller state, e.g. NOT_A_MEMBER)');
  const texts=[ex,no,nm].map(e=>`${e?.message}|${e?.detail??''}|${e?.hint??''}`).join('|');
  ok(![F07.b,F07.t,H.B1s,'f07'].some(s=>texts.includes(s)),'no key, scope id or value in any error text');
});
const c02=async(o,ok,tag)=>{
  const cases={};
  for(const [name,who,k,ctx] of [['attribute_granted','adm','attribute.schema',ctxAttr(H.B1s,F07.b)],['attribute_ungranted','nob','attribute.schema',ctxAttr(H.B1s,F07.b)],
     ['tracking_granted','adm','tracking.dimension',ctxTrk(H.B1s)],['tracking_ungranted','nob','tracking.dimension',ctxTrk(H.S1s)],
     ['unsupported_granted','adm','sales.price',{scope_ref:H.B1s,selectors:[]}],['unsupported_ungranted','nob','sales.price',{scope_ref:H.B1s,selectors:[]}]]){
    const r=await nw(()=>resolve(who,A,{key:k,ctx,mode:'AUTHORIZED_HISTORICAL',occ:uuid(),asOf:ago(HOUR)}));cases[name]=r;
    ok(isHold(r.out,HOLD.HISTORICAL)&&empty(r.changed),`${tag}/${name}: RESOLVE_HISTORICAL_VIEW_HELD, NW`);}
  cases.shape_first=await refusal(()=>resolve('adm',A,{ctx:ctxAttr(H.B1s,F07.b),mode:'AUTHORIZED_HISTORICAL'}));
  ok(cases.shape_first==='23514:configuration_request_invalid',`${tag}: AUTHORIZED_HISTORICAL without occurrence_ref 23514`);
  o[tag]=cases;
};
await test('C02',async(o,ok)=>c02(o,ok,'normal'));
await test('C03',async(o,ok)=>{
  o.other_tenant_scope=await nw(()=>resolve('adm',A,{ctx:ctxAttr(B.R,F07.b)}));
  o.unknown_tenant=await refusal(()=>resolve('adm',{T:uuid()},{ctx:ctxAttr(A.R,F07.b)}));
  o.other_tenant_envelope=await refusal(()=>resolve('adm',B,{ctx:ctxAttr(B.R,F07.b)}));
  ok(o.other_tenant_scope.out===AUTH&&empty(o.other_tenant_scope.changed),'scope_ref of another tenant: 42501');
  ok(o.unknown_tenant===AUTH,'a tenant envelope the actor has no membership in (platform/unknown): 42501');ok(o.other_tenant_envelope===AUTH,'another tenant envelope: 42501');
});
await test('C04',async(o,ok)=>{
  await define('bown',B,{scope:B.R,key:'c04'});
  const seen=async ctx=>{let n;try{await admin.begin(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${ctx},true)`;
      n=(await tx`SELECT count(*)::int n FROM pol.attribute_schema WHERE tenant_id=${A.T}`)[0].n;throw ROLLBACK;});}catch(e){if(e!==ROLLBACK)return fmt(e);}return n;};
  o.under_b=await seen(B.T);o.under_a=await seen(A.T);o.no_context=await seen('');
  ok(o.under_b===0,'tenant A rows invisible under tenant B context');ok(o.under_a>0,'visible under tenant A context');ok(o.no_context===0,'invisible without context');
});

// ================================================================= D: replay and staleness =================================================
await test('D01',async(o,ok)=>{
  const ik=key('d01'),f=live();const a=await define('adm',A,{scope:H.B1s,key:'d01',ik,from:f});const b=await define('adm',A,{scope:H.B1s,key:'d01',ik,from:f});
  o.first={replayed:a.replayed,version:Number(a.version)};o.replay={replayed:b.replayed,same_row:a.attribute_schema_id===b.attribute_schema_id,
    same_receipt:a.command_receipt_id===b.command_receipt_id,same_audit:Number(a.audit_seq)===Number(b.audit_seq),same_hash:a.definition_hash===b.definition_hash};
  ok(a.replayed===false&&b.replayed===true&&Object.values(o.replay).every(Boolean),'original receipt and row, replayed=true (0.4 = 0.5 without expected_version)');
  // should-fix 2: an empty allowed_values array is normalized to absent before hashing and storage
  const ik2=key('d01e'),f2=live();const e=await define('adm',A,{scope:H.B1s,key:'d01.empty',av:[],ik:ik2,from:f2});const n=await define('adm',A,{scope:H.B1s,key:'d01.empty',av:null,ik:ik2,from:f2});
  const x=await row(e.attribute_schema_id);
  o.empty_array={stored_null:x.allowed_values===null,param_absent:!('allowed_values' in x.definition.parameters),replay_without:n.replayed,same_row:n.attribute_schema_id===e.attribute_schema_id};
  ok(Object.values(o.empty_array).every(Boolean),'TEXT with [] stores and replays the same as TEXT without allowed_values');
});
await test('D02',async(o,ok)=>{
  const ik=key('d02');await define('adm',A,{scope:H.B1s,key:'d02',ik});
  o.changed_payload=await nw(()=>define('adm',A,{scope:H.B1s,key:'d02',sens:'restricted',ik}));
  o.changed_scope=await refusal(()=>define('adm',A,{scope:H.B2s,key:'d02',ik}));
  ok(o.changed_payload.out==='23505:idempotency_key_reused_with_different_payload'&&empty(o.changed_payload.changed),'changed payload 23505');
  ok(o.changed_scope==='23505:idempotency_key_reused_with_different_payload','changed scope 23505');
});
await test('D03',async(o,ok)=>{
  const ik=key('d03');await define('adm',A,{scope:H.B1s,key:'d03',ik});
  o.other_actor=await nw(()=>define('adm2',A,{scope:H.B1s,key:'d03',ik}));
  ok(o.other_actor.out==='23505:idempotency_key_reused_by_another_actor'&&empty(o.other_actor.changed),'another actor 23505');
});
await test('D04',async(o,ok)=>{
  const g=await grantAuth('owner',A,greq({to:'rev',action:'DefineAttribute',scope:H.B1s}),key('d04g'));o.grant=g.state;
  o.before=await refusal(()=>define('rev',A,{scope:H.B1s,key:'d04.before'}));
  o.revoke=await refusal(()=>as('owner',tx=>tx`SELECT * FROM api.revoke_authority(${S('owner')},${A.T}::uuid,${g.grant_id}::uuid,'synthetic revocation',${key('d04r')})`.then(one)));
  o.after=await nw(()=>define('rev',A,{scope:H.B1s,key:'d04.after'}));
  ok(o.before==='OK','granted actor commits');ok(o.revoke==='OK','grant revoked');ok(o.after.out===AUTH&&empty(o.after.changed),'after revocation 42501, NW');
});
await test('D05',async(o,ok)=>{
  const ik=key('d05');
  o.first=await nw(()=>define('adm',A,{scope:H.B1s,key:'d05',vt:'REFERENCE',ik}));o.again=await nw(()=>define('adm',A,{scope:H.B1s,key:'d05',vt:'REFERENCE',ik}));
  o.receipts=await receipts(A,'DefineAttribute',ik);
  const r=await define('adm',A,{scope:H.B1s,key:'d05',ik});o.admitted={version:Number(r.version),replayed:r.replayed};
  ok(isHold(o.first.out,HOLD.REFERENCE)&&o.again.out===o.first.out,'HELD-refused request refused again (no replay)');ok(empty(o.first.changed)&&empty(o.again.changed),'NW');
  ok(o.receipts===0&&o.admitted.version===1&&o.admitted.replayed===false,'the key then commits an admitted TEXT request');
});

// review G round 1 M1: a client retry more than 5 seconds after its commit replays the original result (the live-time check runs after the
// replay read, as every earlier writer does); a backdated NEW request is still refused (B02, A17)
await test('D07',async(o,ok)=>{
  const ik=key('d07'),f=live();const a=await define('adm',A,{scope:H.B2s,key:'d07',ik,from:f});
  await sleep(6500);
  o.retry=await refusal(async()=>{const b=await define('adm',A,{scope:H.B2s,key:'d07',ik,from:f});
    o.replay={replayed:b.replayed,same_row:b.attribute_schema_id===a.attribute_schema_id,same_receipt:b.command_receipt_id===a.command_receipt_id,
      same_audit:Number(b.audit_seq)===Number(a.audit_seq),same_hash:b.definition_hash===a.definition_hash,version:Number(b.version)};});
  o.rows=(await admin`SELECT count(*)::int n FROM pol.attribute_schema WHERE tenant_id=${A.T} AND attribute_key='d07'`)[0].n;
  o.receipts=await receipts(A,'DefineAttribute',ik);
  o.new_backdated=await refusal(()=>define('adm',A,{scope:H.B2s,key:'d07.new',from:f}));
  ok(o.retry==='OK','retry after more than 5 s is not refused');
  ok(o.replay&&o.replay.replayed===true&&o.replay.same_row&&o.replay.same_receipt&&o.replay.same_audit&&o.replay.same_hash&&o.replay.version===1,'replayed=true, original row, receipt, audit and hash');
  ok(o.rows===1&&o.receipts===1,'no second row or receipt');
  ok(o.new_backdated==='23514:effective_time_not_live','a new request with that backdated effective_from is still refused');
});

// ================================================================= E: effects ===============================================================
await test('E02',async(o,ok)=>{
  const a=await census();const r=await define('adm',A,{scope:H.B2s,key:'e02'});const b=await census();
  o.changed=delta(a,b);
  ok(JSON.stringify(Object.entries(o.changed).sort())===JSON.stringify([['aud.audit_record',1],['iam.scope_decision',1],['ops.command_receipt',1],['ops.occurrence',1],['pol.attribute_schema',1]]),
    'exactly +1 attribute row, receipt, occurrence, audit record, scope decision; nothing else');
  const [c]=await admin`SELECT state,committed_at,effect_refs,contract_version,action_key,scope_id,result_projection FROM ops.command_receipt WHERE id=${r.command_receipt_id}`;
  o.receipt={state:c.state,committed_at:c.committed_at,effect_refs:c.effect_refs,contract_version:c.contract_version,projection_keys:Object.keys(c.result_projection).sort()};
  ok(c.state==='RECORDED'&&c.committed_at===null&&JSON.stringify(c.effect_refs)==='[]'&&c.contract_version==='CR-B02-055/attribute/v1','RECORDED receipt, committed_at NULL, effect_refs [], CR-B02-055/attribute/v1');
  ok(c.result_projection.attribute_schema_id===r.attribute_schema_id&&Number(c.result_projection.version)===1&&c.result_projection.definition_hash===r.definition_hash,'result projection');
  const [x]=await admin`SELECT command_receipt_id FROM pol.attribute_schema WHERE id=${r.attribute_schema_id}`;ok(x.command_receipt_id===r.command_receipt_id,'row bound to its receipt');
});
await test('E03',async(o,ok)=>{
  const a=await census();
  o.results=[await resolve('adm',A,{ctx:ctxAttr(H.B1s,F07.b)}),await resolve('adm',A,{key:'tracking.dimension',ctx:ctxTrk(H.S1s)}),await resolve('adm',A,{key:'sales.price',ctx:{scope_ref:H.B1s,selectors:[]}})].map(r=>r.state);
  o.changed=delta(a,await census());
  ok(JSON.stringify(o.results)===JSON.stringify(['ACTIVE','BLOCKED','UNSUPPORTED']),'three CURRENT reads');ok(empty(o.changed),'Resolve writes nothing');
});

// ================================================================= F: resolve and precedence =================================================
await test('F03',async(o,ok)=>{
  o.business=await resolve('adm',A,{key:'tracking.dimension',ctx:ctxTrk(H.B1s)});o.site=await resolve('adm',A,{key:'tracking.dimension',ctx:ctxTrk(H.S1s)});
  o.epochs={business:await epochOf(A,H.B1s),site:await epochOf(A,H.S1s)};
  for(const [n,r] of [['business',o.business],['site',o.site]]){
    ok(r.state==='BLOCKED'&&JSON.stringify(r.reason_keys)==='["HELD","TRACKING_MANDATORY_SOURCE_ABSENT"]'&&r.definition_version===TRK_DV&&r.setting_key==='tracking.dimension',n+': BLOCKED HELD');
    ok(r.policy_epoch===o.epochs[n],n+': policy_epoch per rule');
    ok(!('effective_value_ref' in r)&&!('origin_scope_ref' in r)&&!('valid_until' in r)&&!('assignment_ref' in r),n+': no value reference');}
});
await test('F06',async(o,ok)=>{
  const v1=await define('adm',A,{scope:H.B2s,key:'f06'});const F=new Date(Math.ceil((Date.now()+HOUR)/1000)*1000);
  const v2=await define('adm',A,{scope:H.B2s,key:'f06',ev:1,from:F});
  o.before=await resolve('adm',A,{ctx:ctxAttr(H.B2s,v1.attribute_schema_id),asOf:ago(HOUR)});
  o.between=await resolve('adm',A,{ctx:ctxAttr(H.B2s,v2.attribute_schema_id),asOf:new Date(F.getTime()-30*MIN)});
  o.after=await resolve('adm',A,{ctx:ctxAttr(H.B2s,v1.attribute_schema_id),asOf:new Date(F.getTime()+MIN)});
  ok(o.before.state==='NO_CURRENT_EFFECT'&&JSON.stringify(o.before.reason_keys)==='["NO_SOURCE_ROW_AT_AS_OF"]'&&!('effective_value_ref' in o.before),'before the first version NO_CURRENT_EFFECT');
  ok(o.between.state==='ACTIVE'&&o.between.effective_value_ref===v1.attribute_schema_id&&new Date(o.between.valid_until).getTime()===F.getTime(),'between: the earlier, valid_until = next effective_from');
  ok(o.after.state==='ACTIVE'&&o.after.effective_value_ref===v2.attribute_schema_id&&!('valid_until' in o.after),'after: the later version');
});
await test('F08',async(o,ok)=>{
  const t=(sel)=>refusal(()=>resolve('adm',A,{key:'tracking.dimension',ctx:{scope_ref:H.B1s,selectors:sel}}));
  const a=(sel,scope=H.B1s)=>refusal(()=>resolve('adm',A,{ctx:{scope_ref:scope,selectors:sel}}));
  o.tracking={other_kind:await t([{kind:'item',record_ref:uuid()}]),zero:await t([]),two:await t([{kind:'dimension',record_ref:uuid()},{kind:'dimension',record_ref:uuid()}])};
  o.attribute={entity_kind_alone:await a([{kind:'entity_kind',record_ref:F07.b}]),different_refs:await a([{kind:'entity_kind',record_ref:F07.b},{kind:'attribute_key',record_ref:F07.t}]),
    other_kind:await a([{kind:'dimension',record_ref:F07.b}]),zero:await a([]),three:await a([{kind:'entity_kind',record_ref:F07.b},{kind:'attribute_key',record_ref:F07.b},{kind:'x',record_ref:F07.b}])};
  o.pair_same_ref=(await resolve('adm',A,{ctx:{scope_ref:H.B1s,selectors:[{kind:'entity_kind',record_ref:F07.b},{kind:'attribute_key',record_ref:F07.b}]}})).state;
  const bRow=(await admin`SELECT id FROM pol.attribute_schema WHERE tenant_id=${B.T} LIMIT 1`)[0]?.id;
  o.unknown=await a([{kind:'attribute_key',record_ref:uuid()}]);o.other_tenant=await a([{kind:'attribute_key',record_ref:bRow??uuid()}]);
  ok(Object.values(o.tracking).every(v=>v==='23514:configuration_selector_unsupported'),'tracking selector errors 23514');
  ok(Object.values(o.attribute).every(v=>v==='23514:configuration_selector_unsupported'),'attribute selector errors 23514');
  ok(o.pair_same_ref==='ACTIVE','entity_kind + attribute_key with the same record_ref resolves');
  ok(o.unknown==='23503:configuration_selector_unknown'&&o.other_tenant==='23503:configuration_selector_unknown','unknown / other tenant record_ref 23503');
});
await test('F09',async(o,ok)=>{
  // should-fix 5: the actor holds ResolveEffectiveConfiguration AT each refused scope
  o.tracking={};for(const [n,s] of [['tenant',A.R],['entity',H.E1s],['location',H.L1s]])o.tracking[n]=await refusal(()=>resolve('adm',A,{key:'tracking.dimension',ctx:ctxTrk(s)}));
  o.attribute={};for(const [n,s] of [['entity',H.E1s],['site',H.S1s],['location',H.L1s]])o.attribute[n]=await refusal(()=>resolve('adm',A,{ctx:ctxAttr(s,F07.b)}));
  ok([...Object.values(o.tracking),...Object.values(o.attribute)].every(v=>v==='23514:configuration_scope_kind_not_allowed'),'scope kind outside the family 23514');
});
await test('F10',async(o,ok)=>{
  const others=SETTING_KEYS.filter(k=>k!=='attribute.schema'&&k!=='tracking.dimension');o.count=others.length;
  const e=await epochOf(A,H.B1s);const bad=[];
  for(const k of others){const r=await resolve('adm',A,{key:k,ctx:{scope_ref:H.B1s,selectors:[]}});
    if(!(r.state==='UNSUPPORTED'&&r.setting_key===k&&r.definition_version==='0.26r-held-control'&&JSON.stringify(r.reason_keys)==='["SETTING_FAMILY_NOT_BUILT_IN_G"]'&&r.policy_epoch===e))bad.push(k);}
  o.bad=bad;o.outside=await refusal(()=>resolve('adm',A,{key:'no.such.key',ctx:{scope_ref:H.B1s,selectors:[]}}));
  ok(o.count===57&&bad.length===0,'57 keys UNSUPPORTED');ok(o.outside==='23514:configuration_request_invalid','key outside the 59: 23514');
});
await test('F11',async(o,ok)=>{
  const ab=()=>resolve('adm',A,{ctx:ctxAttr(H.B2s,F07.t),asOf:new Date(Date.now()-10*DAY)});    // absent-row attribute result (before any version)
  const tb=()=>resolve('adm',A,{key:'tracking.dimension',ctx:ctxTrk(H.B2s)});
  const e0=await epochOf(A,H.B2s);o.e0=e0;o.before={attr:await ab(),trk:await tb()};
  await grantAuth('owner',A,greq({to:'f11',action:'ResolveEffectiveConfiguration',scope:H.B2s}),key('f11g'));
  o.e1=await epochOf(A,H.B2s);o.after={attr:await ab(),trk:await tb()};
  // should-fix 6: policy_epoch counts revisions at the EXACT scope only; an ancestor-scope revision does not move it (disclosed)
  await grantAuth('owner',A,greq({to:'f11',action:'ResolveEffectiveConfiguration',scope:A.R}),key('f11r'));
  o.root_epoch=await epochOf(A,A.R);o.after_ancestor={attr:await ab(),trk:await tb()};
  const pe=x=>[x.attr.policy_epoch,x.trk.policy_epoch];
  ok(o.before.attr.state==='NO_CURRENT_EFFECT'&&o.before.attr.definition_version===ATTR_DV&&o.before.trk.definition_version===TRK_DV,'absent-row results carry definition_version');
  ok(JSON.stringify(pe(o.before))===JSON.stringify([e0,e0]),'policy_epoch = the 048 epoch of scope_ref');
  ok(o.e1===e0+1&&JSON.stringify(pe(o.after))===JSON.stringify([o.e1,o.e1]),'moves after an authority revision at that scope');
  ok(o.root_epoch>0&&JSON.stringify(pe(o.after_ancestor))===JSON.stringify([o.e1,o.e1]),'an ancestor-scope revision does not move it');
});

// ================================================================= G: HELD branches =========================================================
const heldDefine=async(o,ok,h,req,k)=>{
  const ik=key(k);const r=await nw(()=>define('adm',A,{scope:H.B1s,key:k,...req,ik}));
  const again=await refusal(()=>define('adm',A,{scope:H.B1s,key:k,...req,sens:'other',ik}));
  o.out=r.out;o.changed=r.changed;o.receipts=await receipts(A,'DefineAttribute',ik);o.again=again;
  const c=await define('adm',A,{scope:H.B1s,key:k+'.ok',ik});o.reuse={version:Number(c.version),replayed:c.replayed};
  ok(isHold(r.out,h),'hold key and Owner re-entry');ok(empty(r.changed),'NW census');ok(again===r.out,'same refusal again');
  ok(o.receipts===0&&o.reuse.version===1&&o.reuse.replayed===false,'key reuse: an admitted request with that key commits version 1');
};
await test('G01',(o,ok)=>heldDefine(o,ok,HOLD.REFERENCE,{vt:'REFERENCE'},'g01'));
await test('G02',(o,ok)=>heldDefine(o,ok,HOLD.RULE,{rh:'synthetic.rule'},'g02'));
await test('G03',(o,ok)=>heldDefine(o,ok,HOLD.UNITS,{vt:'DECIMAL',units:'synthetic.kg'},'g03'));
await test('G04',(o,ok)=>heldDefine(o,ok,HOLD.SUBJECT,{ek:'mdm.item'},'g04'));
await test('G05',async(o,ok)=>{
  o.all_four=await refusal(()=>define('nob',A,{scope:H.B1s,key:'g05',vt:'REFERENCE',rh:'synthetic.rule',units:'synthetic.kg',ek:'mdm.item'}));
  o.reference_and_structural=await refusal(()=>define('adm',A,{scope:H.B1s,key:'bad key',vt:'REFERENCE'}));
  o.rule_units_subject=await refusal(()=>define('adm',A,{scope:H.B1s,key:'g05.b',rh:'synthetic.rule',units:'synthetic.kg',ek:'mdm.item'}));
  o.units_subject=await refusal(()=>define('adm',A,{scope:H.B1s,key:'g05.c',units:'synthetic.kg',ek:'mdm.item'}));
  o.hold_before_coherence=await refusal(()=>define('adm',A,{scope:H.B1s,key:'g05.d',vt:'REFERENCE',prec:2}));
  ok(isHold(o.all_four,HOLD.REFERENCE),'all four: REFERENCE key (even with no grant)');ok(o.reference_and_structural==='23514:attribute_request_invalid','structure first');
  ok(isHold(o.rule_units_subject,HOLD.RULE)&&isHold(o.units_subject,HOLD.UNITS),'precedence 2, 3, 4');ok(isHold(o.hold_before_coherence,HOLD.REFERENCE),'hold before type coherence');
});
const g09probe=(cols)=>{const base={id:'gen_random_uuid()',tenant_id:`'${A.T}'`,version:'1',created_at:'now()',updated_at:'now()',scope_id:`'${A.R}'`,entity_kind:"'mdm.party'",
  attribute_key:"'g09'",value_type:"'TEXT'",sensitivity:"'internal'",effective_from:"'2026-01-01T00:00:00Z'",state:"'ACTIVE'",command_receipt_id:'gen_random_uuid()',...cols};
  const ek=base.entity_kind.replace(/'/g,''),vt=base.value_type.replace(/'/g,'');
  const params={entity_kind:ek,attribute_key:'g09',value_type:vt,scope_id:A.R,sensitivity:'internal'};
  if('units' in cols)params.units=cols.units.replace(/'/g,'');if('rule_handler' in cols)params.rule_handler=cols.rule_handler.replace(/'/g,'');
  const def={family:'ATTRIBUTE',schema_version:ATTR_DV,artifact_hash:'0'.repeat(64),effective_from:'2026-01-01T00:00:00.000000Z',parameters:params};
  base.definition=`jsonb_set('${JSON.stringify(def)}'::jsonb,'{artifact_hash}',to_jsonb(api._payload_hash('${JSON.stringify(params)}'::jsonb)::text))`;
  return probe(`INSERT INTO pol.attribute_schema (${Object.keys(base).join(',')}) VALUES (${Object.values(base).join(',')})`);};
await test('G09',async(o,ok)=>{
  o.attribute={valid:await g09probe({}),reference:await g09probe({value_type:"'REFERENCE'"}),units:await g09probe({units:"'synthetic.kg'"}),
    rule_handler:await g09probe({rule_handler:"'synthetic.rule'"}),other_entity_kind:await g09probe({entity_kind:"'mdm.item'"}),
    definition_mismatch:await probe(`INSERT INTO pol.attribute_schema (id,tenant_id,version,created_at,updated_at,scope_id,entity_kind,attribute_key,value_type,sensitivity,effective_from,state,command_receipt_id,definition)
      VALUES (gen_random_uuid(),'${A.T}',1,now(),now(),'${A.R}','mdm.party','g09','TEXT','internal','2026-01-01T00:00:00Z','ACTIVE',gen_random_uuid(),'{"family":"ATTRIBUTE"}')`)};
  o.tracking={scope:await probe(`INSERT INTO pol.tracking_version (id,tenant_id,version,created_at,updated_at,scope_id,dimension_key,mode,effective_from,policy_version_id,selector_kind,preview_id,command_receipt_id)
      VALUES (gen_random_uuid(),'${A.T}',1,now(),now(),'${H.S1s}','synthetic.lot','REQUIRED',now(),gen_random_uuid(),'SCOPE',gen_random_uuid(),gen_random_uuid())`),
    item:await probe(`INSERT INTO pol.tracking_version (id,tenant_id,version,created_at,updated_at,scope_id,dimension_key,mode,effective_from,policy_version_id,selector_kind,preview_id,command_receipt_id)
      VALUES (gen_random_uuid(),'${A.T}',1,now(),now(),'${H.S1s}','synthetic.lot','REQUIRED',now(),gen_random_uuid(),'ITEM',gen_random_uuid(),gen_random_uuid())`)};
  o.constraint_names=(await admin`SELECT string_agg(conname,',' ORDER BY conname) n FROM pg_constraint WHERE conrelid IN (to_regclass('pol.attribute_schema'),to_regclass('pol.tracking_version'))
     AND conname IN ('attribute_reference_held','attribute_subject_kind_held','attribute_units_held','attribute_rule_handler_held','tracking_selector_target_held')`)[0].n;
  ok(o.attribute.valid==='OK','a coherent row passes the CHECKs');ok(o.tracking.scope==='OK','a SCOPE tracking row passes the CHECKs');
  ok(o.tracking.item.startsWith('23514:')&&o.tracking.item.includes('tracking_selector_target_held'),'ITEM row: tracking_selector_target_held');
  ok(o.attribute.reference.includes('attribute_reference_held')&&o.attribute.units.includes('attribute_units_held')&&o.attribute.rule_handler.includes('attribute_rule_handler_held')
    &&o.attribute.other_entity_kind.includes('attribute_subject_kind_held'),'each held branch: its CHECK');
  ok(Object.entries(o.attribute).filter(([k])=>k!=='valid').every(([,v])=>v.startsWith('23514:')),'all 23514');
});

// ================================================================= H: common acceptance =====================================================
await test('H01',async(o,ok)=>{
  const rs=[await resolve('adm',A,{ctx:ctxAttr(H.B1s,F07.b)}),await resolve('adm',A,{ctx:ctxAttr(H.B2s,F07.b)}),await resolve('adm',A,{key:'tracking.dimension',ctx:ctxTrk(H.B1s)}),
    await resolve('adm',A,{key:'sales.price',ctx:{scope_ref:H.B1s,selectors:[]}}),await resolve('adm',A,{ctx:ctxAttr(H.B1s,F07.b),asOf:new Date(Date.now()-10*DAY)})];
  o.keys=rs.map(r=>Object.keys(r).sort().join(','));
  ok(rs.every(r=>['state','setting_key','definition_version','policy_epoch','reason_keys'].every(k=>k in r)),'required result fields');
  ok(rs.every(r=>Object.keys(r).every(k=>RESULT_KEYS.includes(k))),'no field outside the 0.26r result schema');
  ok(rs.filter(r=>['ACTIVE','INHERITED'].includes(r.state)).every(r=>r.effective_value_ref&&r.origin_scope_ref),'effective_value_ref and origin_scope_ref when a row wins');
  ok(rs.every(r=>Number.isInteger(r.policy_epoch)&&r.policy_epoch>=0&&Array.isArray(r.reason_keys)),'policy_epoch integer, reason_keys array');
});
await test('H04',async(o,ok)=>{
  const rs={active:await resolve('adm',A,{ctx:ctxAttr(H.B1s,F07.b)}),inherited:await resolve('adm',A,{ctx:ctxAttr(H.B2s,F07.b)}),
    none:await resolve('adm',A,{ctx:ctxAttr(H.B1s,F07.b),asOf:new Date(Date.now()-10*DAY)}),blocked:await resolve('adm',A,{key:'tracking.dimension',ctx:ctxTrk(H.S1s)}),
    unsupported:await resolve('adm',A,{key:'inventory.fefo',ctx:{scope_ref:H.B1s,selectors:[]}})};
  o.states=Object.fromEntries(Object.entries(rs).map(([k,v])=>[k,v.state]));
  ok(JSON.stringify(Object.values(o.states))===JSON.stringify(['ACTIVE','INHERITED','NO_CURRENT_EFFECT','BLOCKED','UNSUPPORTED']),'five distinct states');
  const src=(await admin`SELECT string_agg(p.prosrc,'') s FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='api' AND p.proname IN ('resolve_effective_configuration','_resolve_attribute_schema','_resolve_tracking_dimension')`)[0].s??'';
  o.default_in_source=src.includes("'DEFAULT'");ok(!o.default_in_source&&src.length>0,'DEFAULT is never produced');
});
await test('H05',async(o,ok)=>{
  const a=await census();
  o.rolled_back=await refusal(()=>as('adm',async tx=>{await defineIn(tx,'adm',A,{scope:H.B1s,key:'h05'});throw ROLLBACK;}));
  o.changed=delta(a,await census());
  o.history_deletable=await refusal(()=>admin`DELETE FROM pol.attribute_schema WHERE tenant_id=${A.T}`);
  ok(empty(o.changed),'abort leaves the census unchanged');ok(o.history_deletable.endsWith('identity is immutable'),'no history is deleted');
});
await test('H06',async(o,ok)=>{
  const r=await define('adm',A,{scope:H.B1s,key:'h06'});
  o.audit=(await admin`SELECT count(*)::int n FROM aud.audit_record WHERE tenant_id=${A.T} AND subject_table='pol.attribute_schema' AND subject_id=${r.attribute_schema_id} AND action_key='DefineAttribute'`)[0].n;
  const all=(await admin`SELECT count(*)::int n FROM aud.audit_record WHERE tenant_id=${A.T} AND subject_table='pol.attribute_schema'`)[0].n;
  const rows=(await admin`SELECT count(*)::int n FROM pol.attribute_schema WHERE tenant_id=${A.T}`)[0].n;
  o.audit_records_equal_rows=all===rows;o.chain=(await admin`SELECT ok,length::int FROM aud.verify_audit_chain(${A.T}::uuid)`)[0];
  ok(o.audit===1,'one audit record for the commit');ok(o.audit_records_equal_rows,'one audit record per committed row');ok(o.chain.ok===true,'chain verifies');
});

// ================================================================= arm; G10 with a live marker; UNAVAILABLE ===================================
const marker=await provisionIsolation(admin,database);
const root=await syntheticRoot(admin);
for(const [k,c] of [['cfg','ConfigureResourcePolicy'],['rev1','ReviewAction'],['rev2','ReviewAction'],['evaluator','EvaluateResourceBudget']])
  await platformGrant(admin,root,{principal:P[k],capability:c,tenant:null});
setup.marker=!!marker;
await test('G10',async(o,ok)=>{const [{m}]=await admin`SELECT foundation.live_synthetic_marker() AS m`;o.armed_marker=!!m;await g10(o,ok,'with_live_marker');ok(o.armed_marker,'marker live');});
// the resource policy (two reviewers), the measured project binding (fixture), then UNAVAILABLE by an evaluation at the quota (guards-suite flow)
const evidence=async()=>{const id=uuid(),b=Buffer.from(JSON.stringify({project:PROJ,fixture:uuid()}));
  await admin`INSERT INTO sas.resource_measurement_evidence (id,environment,provider,project_ref,content_hash,media_type,object_bytes,isolation_marker_id,recorded_at)
    VALUES (${id},${ENV},${PROV},${PROJ},${createHash('sha256').update(b).digest('hex')},'application/json',${b},NULL,now())`;return id;};
const evaluate=usage=>as('evaluator',async tx=>{const at=ago(1000),ref=await evidence();
  const mx=[{metric_key:'storage',measurement_status:'MEASURED',unit:'bytes',window_start:new Date(at.getTime()-30*MIN).toISOString(),
    window_end:new Date(at.getTime()-500).toISOString(),evidence_ref:ref,usage:String(usage),quota:'100'}];
  return tx`SELECT * FROM api.evaluate_resource_budget(${S('evaluator')},${ENV},${PROV},${PROJ},${at},${tx.json(mx)},${key('eval')})`.then(one);});
try{
  const rq=one(await as('cfg',tx=>tx`SELECT * FROM api.request_resource_policy(${S('cfg')},60,80,90,60,2,${new Date(Date.now()+HOUR)},${key('req')})`));
  for(const rv of ['rev1','rev2'])await as(rv,tx=>tx`SELECT * FROM api.review_resource_policy(${S(rv)},${rq.request_id},'APPROVE','reviewed')`);
  await as('cfg',tx=>tx`SELECT * FROM api.apply_resource_policy(${S('cfg')},${rq.request_id})`);
  await admin`INSERT INTO sas.resource_project_binding (id,environment,provider,project_ref,isolation_marker_id,recorded_at) VALUES (${uuid()},${ENV},${PROV},${PROJ},NULL,now())`;
  setup.normal=(await evaluate(10)).resource_mode;
}catch(e){setup.resource_error=fmt(e);}
// a key committed under NORMAL, replayed under UNAVAILABLE (O01)
const o01Key=key('o01');const o01Committed=await refusal(()=>define('adm',A,{scope:H.B1s,key:'o01.k',ik:o01Key}));
const g06Key=key('g06');
try{setup.unavailable=(await evaluate(100)).resource_mode;}catch(e){setup.unavailable_error=fmt(e);}
await test('O01',async(o,ok)=>{
  o.mode=setup.unavailable;o.committed_before=o01Committed;
  o.define={bad_shape_no_grant:await refusal(()=>define('nob',A,{scope:H.B1s,key:'bad key'})),
    owner_hold_no_grant:await refusal(()=>define('nob',A,{scope:H.B1s,key:'o01.h',vt:'REFERENCE'})),
    valid_no_grant:await refusal(()=>define('nob',A,{scope:H.B1s,key:'o01.n'})),
    valid_granted:await refusal(()=>define('adm',A,{scope:H.B1s,key:'o01.g'})),
    replay_committed_key:await refusal(()=>define('adm',A,{scope:H.B1s,key:'o01.k',ik:o01Key}))};
  o.resolve={bad_shape_no_grant:await refusal(()=>resolve('nob',A,{key:'no.such.key',ctx:ctxAttr(H.B1s,F07.b)})),
    valid_no_grant:await refusal(()=>resolve('nob',A,{ctx:ctxAttr(H.B1s,F07.b)})),valid_granted:await refusal(()=>resolve('adm',A,{ctx:ctxAttr(H.B1s,F07.b)}))};
  ok(o.mode==='UNAVAILABLE','resource mode UNAVAILABLE');ok(o.committed_before==='OK','a key committed under NORMAL');
  ok(o.define.bad_shape_no_grant==='23514:attribute_request_invalid','define: shape first');ok(isHold(o.define.owner_hold_no_grant,HOLD.REFERENCE),'define: Owner hold before authority');
  ok(o.define.valid_no_grant===AUTH,'define: authority before admission');ok(o.define.valid_granted===ADMISSION_HELD('DefineAttribute'),'define: admission HELD');
  ok(o.define.replay_committed_key===ADMISSION_HELD('DefineAttribute'),'define: a committed key replay is HELD too (admission before the replay read)');
  ok(o.resolve.bad_shape_no_grant==='23514:configuration_request_invalid','resolve: shape first');ok(o.resolve.valid_no_grant===AUTH,'resolve: authority before admission');
  ok(o.resolve.valid_granted===ADMISSION_HELD('ResolveEffectiveConfiguration'),'resolve: admission HELD');
});
await test('C02',async(o,ok)=>c02(o,ok,'unavailable'));
await test('G06',async(o,ok)=>{
  o.mode=setup.unavailable;const r=await nw(()=>define('adm',A,{scope:H.B1s,key:'g06',ik:g06Key}));o.held=r;
  o.receipts=await receipts(A,'DefineAttribute',g06Key);
  try{o.normal=(await evaluate(10)).resource_mode;}catch(e){o.normal=fmt(e);}
  const c=await refusal(async()=>{const x=await define('adm',A,{scope:H.B1s,key:'g06',ik:g06Key});return `v${x.version}:${x.replayed}`;});o.after_normal=c;
  ok(r.out===ADMISSION_HELD('DefineAttribute')&&empty(r.changed),'UNAVAILABLE: 55000 admission, NW');ok(o.receipts===0,'no receipt');
  ok(o.normal==='NORMAL'&&c==='v1:false','after NORMAL the same key commits');
});
if(setup.unavailable==='UNAVAILABLE')try{await evaluate(10);}catch{}

// ================================================================= receipt ==================================================================
const tests={};for(const id of CANON)tests[id]=CLASS[id]==='N'?{class:'N',status:'NOT_RUN',not_run_reentry:NOT_RUN[id]}:(OUT[id]??{class:CLASS[id],status:'FAIL',failed:['not executed']});
const count=(c,s)=>CANON.filter(id=>tests[id].class===c&&tests[id].status===s).length;
const receipt={configuration_engine_postgres:{setup,counts:{total:CANON.length,
  P:{pass:count('P','PASS'),fail:count('P','FAIL')},H:{pass:count('H','PASS'),fail:count('H','FAIL')},N:{not_run:count('N','NOT_RUN')}},
  failed:CANON.filter(id=>tests[id].status==='FAIL'),tests}};
process.stdout.write(JSON.stringify(receipt)+'\n');
const c=receipt.configuration_engine_postgres.counts;
console.error(`configuration_engine_postgres: ${CANON.length} tests: P ${c.P.pass} pass / ${c.P.fail} fail; H ${c.H.pass} pass / ${c.H.fail} fail; N ${c.N.not_run} not run`);
if(c.P.fail||c.H.fail||c.P.pass+c.H.pass!==64||c.N.not_run!==13)process.exitCode=1;
} catch(e){console.error('SUITE ABORTED: '+fmt(e)+'\n'+(e?.stack??''));process.exitCode=1;
} finally {
  await w.end();await w2.end();
  await admin.unsafe(`DROP ROLE IF EXISTS ${W}`).catch(()=>{});
  await admin.end();
}
