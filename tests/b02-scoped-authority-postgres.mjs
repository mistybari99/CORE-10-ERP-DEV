// B02 slice C: scoped authority below the tenant root, context selection, the role-key registry and role assignment, and the command
// routes of the 038/042 site writers (migration 051). Owner decisions C10-DEC-0013 and C10-DEC-0016 (slice C); MC04 rulings R-02, R-04,
// R-08 (Lead: switch OFF by default, fail closed), R-09 (2026-12-07). Run on real PostgreSQL through an ACTUAL restricted LOGIN role
// (a member of c10_app_writer) and the real api.* functions. Acceptance IDs this suite pins:
//   FND-B02-11 C/3 ResolveScope and C/2 SwitchContext: a scoped resolver over ENTITY, BUSINESS, SITE and LOCATION scopes and their parent
//              chains; a grant authorizes only its exact scope (R-08 OFF; ON is HELD); DENY at the scope or at any ancestor scope wins; a
//              deny-only parent never delegates; a current delegation chain authorizes; a capped grant stays UNRESOLVED_CURRENCY (H3).
//              GrantAuthority accepts a current scope below the tenant root (048 D-2 closed). SwitchContext returns a scope version.
//   FND-B02-12 R-09: a typed tenant-scoped role-key registry, a versioned role assignment tied to principal, membership and scope, written
//              with bounded native authority, a version and an audit record; the role lookup E calls (no review function changes here).
//   FND-B02-13 command routes and receipts for the 038/042 site writers.
//   H1/H2      the compatibility stage HOLDS every slice-C writer; the per-transaction binding is required; tenant context saved/cleared/restored.
//   K-4/K-5    the authority barrier first for graph writers; resource admission MANDATORY after authority and before effects.
// Sections: roles (census), h1_compat, h1_bound, grants, resolver, producer, resolve_scope, switch_context, role_key, role_assignment, lookup,
//           site_routes, after_close, h2, read_committed, concurrency, audit.
// FIXTURES. Native wherever a writer exists. NON-NATIVE rows, each disclosed where it is written:
//   N-1 world(): tenants, root scopes, memberships and ROOT grants (tests/lib-settings-flow.mjs), the house fixture for every suite.
//       Every grant BELOW the root is written natively through api.grant_authority.
//   N-2 one READY pro.profile_version (no profile writer exists in this slice).
//   N-3 evidence artifacts written through the legitimate B01 path (lib-pg-fixtures seedEvidence, every trigger on).
//   N-4 a SYNTHETIC ES256 provider key pinned by the database owner (the 040/048 test path).
// SYNTHETIC principals, tenants, keys and data in a throwaway database. Usage:
//   node tests/b02-scoped-authority-postgres.mjs local <unix-socket-dir> <database>
import {generateKeyPairSync,randomUUID as uuid} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import postgres from 'postgres';
import {SignJWT,importJWK} from 'jose';
import {seedPlan,world} from './lib-settings-flow.mjs';
import {makeFixtures} from './lib-pg-fixtures.mjs';

const [mode,socketDir,database]=process.argv.slice(2);
if(mode!=='local'||!socketDir||!database)throw new Error('usage: local <socket-dir> <database>');
const admin=postgres({host:socketDir,user:'postgres',database,max:4,onnotice:()=>{}});
const mon=postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
const NAMES=['maker','owner','sec','staff','staff2','rev1','rev2','rev3','deleg','dchild','cust','outsider','bowner','bstaff'];
const P=Object.fromEntries(NAMES.map(n=>[n,uuid()]));
const PLAN=uuid();
const run=uuid().slice(0,8),W='c10_sc_w_'+run;
await admin.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
const w=postgres({host:socketDir,user:W,database,max:4,onnotice:()=>{}});
const w2=postgres({host:socketDir,user:W,database,max:1,onnotice:()=>{}});
const w3=postgres({host:socketDir,user:W,database,max:1,onnotice:()=>{}});
const S=k=>'synthetic-'+k;
const refusal=async f=>{try{const r=await f();return typeof r==='string'?r:'OK';}catch(e){return e?.code?`${e.code}:${e.message}`:String(e?.message);}};
const results={};
const section=async(name,f)=>{const r={};results[name]=r;try{await f(r);}catch(e){r.error=e?.code?`${e.code}:${e.message}`:String(e?.message??e);}};
let nk=0;const key=t=>`sc-${t}-${++nk}`;
const live=()=>new Date(Date.now()-20);
const ROLLBACK=new Error('rollback');
const rolledBack=async f=>{let out;try{await admin.begin(async tx=>{out=await f(tx);throw ROLLBACK;});}catch(e){if(e!==ROLLBACK)return e?.code?`${e.code}:${e.message}`:String(e?.message);}return out;};
const settle=ps=>Promise.allSettled(ps).then(rs=>rs.map(r=>r.status==='fulfilled'?(r.value?.replayed?'REPLAYED':'OK'):`${r.reason?.code}:${r.reason?.message}`).sort());
const pick=(r,ks)=>r&&Object.fromEntries(ks.map(k=>[k,r[k]]));
const ACTIONS=['SwitchContext','RegisterRoleKey','AssignRoleKey','CreateSite','PauseSite','ResumeSite','CloseSite'];
const HELD_H1='55000:HELD: provider-signed subject binding is not configured',UNBOUND='42501:subject is not verified in this transaction';

// ---- binding (N-4): the compatibility stage first (no key), then a pinned SYNTHETIC ES256 key; as() binds when a key is pinned
let signKey=null;const ISS='https://synthetic-idp.invalid/auth/v1',AUD='authenticated',KID='sc-'+run;
const token=async k=>new SignJWT({session_id:uuid()}).setProtectedHeader({alg:'ES256',kid:KID}).setIssuer(ISS).setAudience(AUD).setSubject(S(k)).setIssuedAt().setExpirationTime('5m').sign(signKey);
const as=(k,f,conn=w)=>conn.begin(async tx=>{if(signKey)await tx`SELECT * FROM api.bind_subject(${await token(k)})`;return f(tx);});
const one=q=>q.then(r=>r[0]);

// ---- API wrappers (restricted LOGIN role)
const resolve=(who,X,req,conn)=>as(who,tx=>one(tx`SELECT * FROM api.resolve_scope(${S(who)},${X.T}::uuid,${tx.json(req)}::jsonb)`),conn);
const switchCtx=(who,X,req,k,conn)=>as(who,tx=>one(tx`SELECT * FROM api.switch_context(${S(who)},${X.T}::uuid,${tx.json(req)}::jsonb,${k})`),conn);
const registerRole=(who,X,o,conn)=>as(who,tx=>one(tx`SELECT * FROM api.register_role_key(${S(who)},${X.T}::uuid,${'role' in o?o.role:'reviewer.finance'},${'kind' in o?o.kind:'REVIEWER'},${'key' in o?o.key:key('rk')})`),conn);
const assignRole=(who,X,o,conn)=>as(who,tx=>one(tx`SELECT * FROM api.assign_role_key(${S(who)},${X.T}::uuid,${o.scope}::uuid,${'role' in o?o.role:'reviewer.finance'},${o.principal}::uuid,
  ${o.op??'ASSIGN'},${o.expected}::integer,${o.until??null}::timestamptz,${o.reason??null},${'key' in o?o.key:key('ra')})`),conn);
const cmdCreateSite=(who,X,o,conn)=>as(who,tx=>one(tx`SELECT * FROM api.command_create_site(${S(who)},${X.T}::uuid,${o.scope??X.R}::uuid,${o.business}::uuid,${o.name??'Synthetic Routed Site'},'SHOP',
  ${o.at??live()}::timestamptz,${o.code},${o.key})`),conn);
const cmdPause=(who,X,o,conn)=>as(who,tx=>one(tx`SELECT * FROM api.command_pause_site(${S(who)},${X.T}::uuid,${X.R}::uuid,${o.site}::uuid,${'reason' in o?o.reason:'synthetic pause'},${o.at??live()}::timestamptz,
  ${o.plan}::uuid,${o.key})`),conn);
const cmdResume=(who,X,o,conn)=>as(who,tx=>one(tx`SELECT * FROM api.command_resume_site(${S(who)},${X.T}::uuid,${X.R}::uuid,${o.site}::uuid,${o.at??live()}::timestamptz,${o.recon}::uuid[],
  ${o.review}::uuid,${o.expected}::integer,${o.key})`),conn);
const cmdClose=(who,X,o,conn)=>as(who,tx=>one(tx`SELECT * FROM api.command_close_site(${S(who)},${X.T}::uuid,${X.R}::uuid,${o.site}::uuid,${o.at??live()}::timestamptz,${'reason' in o?o.reason:'synthetic close'},
  ${o.review}::uuid,${o.recon}::uuid[],${o.expected}::integer,${o.key})`),conn);
const grantAuth=(who,X,req,k,conn)=>as(who,tx=>one(tx`SELECT * FROM api.grant_authority(${S(who)},${X.T}::uuid,${tx.json(req)}::jsonb,${k})`),conn);
const greq=(X,o)=>({subject_id:P[o.to],action_key:o.action,scope_id:o.scope,valid_from:new Date(Date.now()-1000).toISOString(),
  valid_to:new Date(Date.now()+86400_000).toISOString(),effect:o.effect??'ALLOW',delegable:o.delegable??false,record_selector_kind:'SCOPE_ALL',
  field_mode:'REGISTERED_ACTION_DEFAULT',...(o.extra??{})});
// the role lookup as slice E will call it: as the definer, after the tenant context is set (049 api._aud_context)
const lookup=(X,who,scope,role='reviewer.finance',ctx=X.T)=>rolledBack(async tx=>{await tx`SET LOCAL ROLE c10_definer`;if(ctx)await tx`SELECT set_config('c10.aud_tenant',${ctx},true)`;
  const [r]=await tx`SELECT * FROM iam.role_key_eligibility(${X.T}::uuid,${P[who]}::uuid,${scope}::uuid,${role})`;return r&&{reason:r.reason,version:r.assignment_version};});

let A,B,PROFILE=uuid(),fx={},H={};
try {
// ================================================================= world =================================================================
await seedPlan(admin,P,PLAN);
A=await world(admin,P,PLAN,'sc-a',['owner','sec','staff','staff2','rev1','rev2','rev3','deleg','dchild','cust']);
B=await world(admin,P,PLAN,'sc-b',['bowner','bstaff']);
// N-1: ROOT grants only. Every grant below the root is written natively in the grants section.
const ROOT_ACTIONS=['ProvisionLegalEntity','ProvisionBusiness','ConfigureLocation','CreateSite','PauseSite','ResumeSite','CloseSite','GrantAuthority','RevokeAuthority',
  'RegisterRoleKey','SwitchContext','TransitionBusinessLifecycle'];
for(const a of ROOT_ACTIONS){await A.grant('owner',a);await B.grant('bowner',a);}
await B.grant('bowner','AssignRoleKey');
// N-2
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'synthetic-sc-'+run},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'c'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
    parameters:{profile_key:'synthetic-sc-'+run,required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
// N-3
const fA=makeFixtures(admin,P.maker),old=new Date(Date.now()-3600_000);
for(const t of ['plan','review','recon','plan2','review2','recon2'])fx[t]=(await fA.seedEvidence(A.T,A.R,old,{key:'sc-'+t+'-'+run,body:JSON.stringify({sc:t,run})})).artifact;
// the business hierarchy through the 050 and 038 writers (compatibility stage: their 040 guard is a no-op until a key is pinned)
const mkEntity=async(X,who,k)=>one(w`SELECT * FROM api.provision_legal_entity(${S(who)},${X.T}::uuid,${X.R}::uuid,'Synthetic Legal Name','XTS','XJ-SYNTH',NULL,${k},${live()}::timestamptz,NULL)`);
const mkBusiness=async(X,who,entity,k)=>one(w`SELECT * FROM api.provision_business(${S(who)},${X.T}::uuid,${X.R}::uuid,${entity}::uuid,${'Synthetic Business '+k},${PROFILE}::uuid,'EN','XTS','UTC',${k},${live()}::timestamptz)`);
const mkSite=async(X,who,business,code)=>one(w`SELECT * FROM api.create_site(${S(who)},${X.T}::uuid,${X.R}::uuid,${business}::uuid,${'Synthetic '+code},'SHOP',${live()}::timestamptz,${code+'-'+run},${key('site')})`);
const mkLocation=async(X,who,site,code)=>one(w`SELECT * FROM api.configure_location(${S(who)},${X.T}::uuid,${X.R}::uuid,${site}::uuid,NULL,${code},'SHELF',NULL,${live()}::timestamptz,${key('loc')})`);
const e1=await mkEntity(A,'owner','sc-e1');H.E1=e1.entity_id;H.E1s=e1.entity_scope_id;
const b1=await mkBusiness(A,'owner',H.E1,'sc-b1');H.B1=b1.business_id;H.B1s=b1.business_scope_id;
const b2=await mkBusiness(A,'owner',H.E1,'sc-b2');H.B2=b2.business_id;H.B2s=b2.business_scope_id;
const s1=await mkSite(A,'owner',H.B1,'S1');H.S1=s1.site_id;H.S1s=s1.site_scope_id;
const s2=await mkSite(A,'owner',H.B2,'S2');H.S2=s2.site_id;H.S2s=s2.site_scope_id;
const s3=await mkSite(A,'owner',H.B2,'S3');H.S3=s3.site_id;H.S3s=s3.site_scope_id;
const l1=await mkLocation(A,'owner',H.S1,'L1');H.L1=l1.location_id;H.L1s=l1.location_scope_id;
// a PAUSED business: its BUSINESS scope row stays open, but its scope chain is not current (org.current_business_scope needs ACTIVE)
const b3=await mkBusiness(A,'owner',H.E1,'sc-b3');H.B3=b3.business_id;H.B3s=b3.business_scope_id;
await w`SELECT * FROM api.transition_business_lifecycle(${S('owner')},${A.T}::uuid,${A.R}::uuid,${H.B3}::uuid,'PAUSE',${live()}::timestamptz,'synthetic pause',${fx.review}::uuid,${[fx.recon]}::uuid[],1,'sc-b3-pause')`;
const eb=await mkEntity(B,'bowner','sc-eb');const bb=await mkBusiness(B,'bowner',eb.entity_id,'sc-bb');H.BB=bb.business_id;H.BBs=bb.business_scope_id;

// ================================================================= roles =================================================================
await section('roles',async ro=>{
  const FNS=['api.resolve_scope(text,uuid,jsonb)','api.switch_context(text,uuid,jsonb,text)','api.register_role_key(text,uuid,text,text,text)',
    'api.assign_role_key(text,uuid,uuid,text,uuid,text,integer,timestamptz,text,text)',
    'api.command_create_site(text,uuid,uuid,uuid,text,text,timestamptz,text,text)','api.command_pause_site(text,uuid,uuid,uuid,text,timestamptz,uuid,text)',
    'api.command_resume_site(text,uuid,uuid,uuid,timestamptz,uuid[],uuid,integer,text)','api.command_close_site(text,uuid,uuid,uuid,timestamptz,text,uuid,uuid[],integer,text)'];
  const WRITERS=FNS.filter(f=>!f.startsWith('api.resolve_scope'));
  const INTERNAL=['api._prove_scoped(text,uuid,uuid,text)','api._mint_scoped(text,uuid,uuid,text)'];
  const IAMFNS=['iam.scope_chain(uuid,uuid)','iam.scope_inheritance_mode()','iam.action_registration_state(uuid,text)','iam.resolve_scope_fact(text,uuid,uuid,text)',
    'iam.role_key_eligibility(uuid,uuid,uuid,text)','iam.current_context(uuid,uuid)','iam.check_role_assignment()','iam.check_context_selection()'];
  const TABLES=['iam.role_key','iam.role_assignment','iam.context_selection'];
  const exists=(await admin`SELECT count(*)::int n FROM unnest(${[...FNS,...INTERNAL,...IAMFNS]}::text[]) f WHERE to_regprocedure(f) IS NOT NULL`)[0].n;
  ro.functions_present=exists;
  ro.tables_present=(await admin`SELECT count(*)::int n FROM unnest(${TABLES}::text[]) t WHERE to_regclass(t) IS NOT NULL`)[0].n;
  if(exists<FNS.length+INTERNAL.length+IAMFNS.length||ro.tables_present<TABLES.length)throw new Error('slice-C objects absent');
  for(const r of ['c10_app_writer','c10_app_reader']){
    ro[r]={public_functions:(await admin`SELECT count(*)::int n FROM unnest(${FNS}::text[]) f WHERE has_function_privilege(${r},f::regprocedure,'EXECUTE')`)[0].n,
      internal:(await admin`SELECT count(*)::int n FROM unnest(${[...INTERNAL,...IAMFNS]}::text[]) f WHERE has_function_privilege(${r},f::regprocedure,'EXECUTE')`)[0].n,
      tables:(await admin`SELECT count(*)::int n FROM unnest(${TABLES}::text[]) t, unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p WHERE has_table_privilege(${r},t,p)`)[0].n};
  }
  ro.public_execute=(await admin`SELECT count(*)::int n FROM unnest(${[...FNS,...INTERNAL,...IAMFNS]}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure
    WHERE p.proacl IS NULL OR EXISTS (SELECT FROM aclexplode(p.proacl) a WHERE a.grantee=0)`)[0].n;
  ro.writers_definer_owned_pinned=(await admin`SELECT count(*)::int n FROM unnest(${FNS}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure
    WHERE pg_get_userbyid(p.proowner)='c10_definer' AND p.prosecdef AND p.proconfig = ARRAY['search_path=pg_catalog, pg_temp']`)[0].n;
  ro.internal_definer_owned_pinned_invoker=(await admin`SELECT count(*)::int n FROM unnest(${INTERNAL}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure
    WHERE pg_get_userbyid(p.proowner)='c10_definer' AND NOT p.prosecdef AND p.proconfig = ARRAY['search_path=pg_catalog, pg_temp']`)[0].n;
  ro.iam_invoker=(await admin`SELECT count(*)::int n FROM unnest(${IAMFNS}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure WHERE NOT p.prosecdef
    AND has_function_privilege('c10_definer',p.oid,'EXECUTE')`)[0].n;
  ro.no_custom_set_clause=(await admin`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname IN ('api','iam') AND EXISTS (SELECT FROM unnest(p.proconfig) c WHERE c LIKE 'c10.%')`)[0].n;
  ro.security_definer_outside_api=(await admin`SELECT array_agg(n.nspname||'.'||p.proname ORDER BY n.nspname||'.'||p.proname) f FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.prosecdef AND n.nspname<>'api'`)[0].f;
  ro.forced_rls=(await admin`SELECT count(*)::int n FROM unnest(${TABLES}::text[]) t JOIN pg_class c ON c.oid=t::regclass WHERE c.relrowsecurity AND c.relforcerowsecurity`)[0].n;
  ro.tenant_scoped_policies=(await admin`SELECT array_agg(tablename||':'||cmd ORDER BY tablename,cmd) a FROM pg_policies WHERE schemaname='iam' AND tablename IN ('role_key','role_assignment','context_selection')
    AND roles=ARRAY['c10_definer']::name[] AND coalesce(qual,with_check) LIKE '%rls_tenant()%'`)[0].a;
  ro.unscoped_new_policies=(await admin`SELECT count(*)::int n FROM pg_policies WHERE schemaname='iam' AND tablename IN ('role_key','role_assignment','context_selection')
    AND coalesce(qual,'')||coalesce(with_check,'') NOT LIKE '%rls_tenant()%'`)[0].n;
  ro.writer_context_reset=(await admin`SELECT count(*)::int n FROM unnest(${WRITERS}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure
    WHERE p.prosrc LIKE '%ctx0 text := current_setting(''c10.aud_tenant'', true)%' AND p.prosrc LIKE '%PERFORM set_config(''c10.aud_tenant'', '''', true)%'
      AND (length(p.prosrc)-length(replace(p.prosrc,'RETURN;','')))/7 + 1
          = (length(p.prosrc)-length(replace(p.prosrc,'set_config(''c10.aud_tenant'', coalesce(ctx0, ''''), true)','')))/length('set_config(''c10.aud_tenant'', coalesce(ctx0, ''''), true)')`)[0].n;
  // H1 guard first, READ COMMITTED next; authority before admission; admission before the first INSERT
  ro.guard_first=(await admin`SELECT count(*)::int n FROM unnest(${[...FNS,...INTERNAL]}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure
    WHERE strpos(p.prosrc,'api._require_bound_subject(p_subject)')>0 AND strpos(p.prosrc,'api._require_bound_subject(p_subject)')<=strpos(p.prosrc||'pol.require_read_committed()','pol.require_read_committed()')
      AND strpos(p.prosrc,'_require_verified_subject')=0`)[0].n;
  ro.admission_after_authority_before_effects=(await admin`SELECT count(*)::int n FROM unnest(${WRITERS}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure
    WHERE strpos(p.prosrc,'sas.resource_admission(NULL, NULL, NULL, ''MANDATORY'', clock_timestamp())')>0
      AND greatest(strpos(p.prosrc,'api._mint_scoped('),strpos(p.prosrc,'api._prove('),strpos(p.prosrc,'iam.resolve_scope_fact('))>0
      AND greatest(strpos(p.prosrc,'api._mint_scoped('),strpos(p.prosrc,'api._prove('),strpos(p.prosrc,'iam.resolve_scope_fact(')) < strpos(p.prosrc,'sas.resource_admission(')
      AND strpos(p.prosrc,'sas.resource_admission(') < strpos(p.prosrc||'INSERT INTO','INSERT INTO')
      AND strpos(p.prosrc,'sas.resource_admission(') < coalesce(nullif(regexp_instr(p.prosrc,'FROM api\\.[a-z]'),0),length(p.prosrc)+1)`)[0].n;
  // K-4: graph writers take the exclusive barrier before any other lock and before their authority proof
  ro.graph_lock_first=(await admin`SELECT array_agg(p.proname ORDER BY p.proname) a FROM unnest(${WRITERS}::text[]) f JOIN pg_proc p ON p.oid=f::regprocedure
    WHERE strpos(p.prosrc,'pol.take_authority_barrier(p_tenant)')>0 AND strpos(p.prosrc,'pol.take_authority_barrier(p_tenant)')<least(strpos(p.prosrc||'api._mint_scoped(','api._mint_scoped('),strpos(p.prosrc||'api._prove(','api._prove('))
      AND strpos(p.prosrc,'pol.take_authority_barrier(p_tenant)')<strpos(p.prosrc||'pg_advisory_xact_lock','pg_advisory_xact_lock')`)[0].a;
  ro.registry=(await admin`SELECT array_agg(action_key||':'||subject_kind||':'||handler||':'||handler_migration||':'||state||':'||first_owner_default ORDER BY action_key) a
    FROM iam.grantable_action WHERE handler_migration='051'`)[0].a;
  ro.registry_states=(await admin`SELECT array_agg(k||'='||iam.action_registration_state(${A.T}::uuid,k) ORDER BY k) a
    FROM unnest(ARRAY['SwitchContext','TransitionCapabilityAssignment','SuspendTenant','NoSuchAction']) k`)[0].a;
  ro.inheritance_mode=(await admin`SELECT iam.scope_inheritance_mode() m`)[0].m;
  ro.writer_reads_table=await refusal(()=>w`SELECT count(*) FROM iam.role_assignment`);
  ro.writer_calls_internal=await refusal(()=>w`SELECT * FROM api._mint_scoped(NULL,NULL,NULL,NULL)`);
  ro.writer_calls_lookup=await refusal(()=>w`SELECT * FROM iam.role_key_eligibility(NULL,NULL,NULL,NULL)`);
  ro.producer_config=(await admin`SELECT p.prosecdef, p.proconfig FROM pg_proc p WHERE p.oid='iam.require_scope_audit_producer()'::regprocedure`)[0];
});

// ================================================================= h1 (compatibility stage, then a pinned key) ===========================
await section('h1_compat',async h=>{
  h.resolve_scope=await refusal(()=>resolve('owner',A,{action_key:'SwitchContext',scope_id:A.R}));
  h.switch_context=await refusal(()=>switchCtx('owner',A,{tenant_id:A.T},'h1-sw'));
  h.register_role_key=await refusal(()=>registerRole('owner',A,{key:'h1-rk'}));
  h.assign_role_key=await refusal(()=>assignRole('owner',A,{scope:A.R,principal:P.rev1,expected:0,key:'h1-ra'}));
  h.command_create_site=await refusal(()=>cmdCreateSite('owner',A,{business:H.B1,code:'H1-'+run,key:'h1-cs'}));
  h.command_pause_site=await refusal(()=>cmdPause('owner',A,{site:H.S3,plan:fx.plan,key:'h1-ps'}));
  h.command_resume_site=await refusal(()=>cmdResume('owner',A,{site:H.S3,review:fx.review,recon:[fx.recon],expected:1,key:'h1-rs'}));
  h.command_close_site=await refusal(()=>cmdClose('owner',A,{site:H.S3,review:fx.review,recon:[fx.recon],expected:0,key:'h1-cl'}));
  h.grant_below_root=await refusal(()=>grantAuth('owner',A,greq(A,{to:'staff',action:'SwitchContext',scope:H.E1s}),'h1-g'));
  h.nothing_written=(await admin`SELECT (SELECT count(*) FROM ops.command_receipt WHERE tenant_id=${A.T} AND action_key = ANY(${ACTIONS}::text[]))::int
    + (SELECT count(*) FROM iam.authority_command WHERE tenant_id=${A.T})::int + (SELECT count(*) FROM org.site WHERE tenant_id=${A.T} AND site_code=${'H1-'+run})::int n`)[0].n;
});
{
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'P-256'});const j=publicKey.export({format:'jwk'});
  await admin`INSERT INTO iam.subject_trust_key (issuer,audience,kid,algorithm,public_x,public_y) VALUES (${ISS},${AUD},${KID},'ES256',${Buffer.from(j.x,'base64url')},${Buffer.from(j.y,'base64url')})`;
  signKey=await importJWK({...privateKey.export({format:'jwk'}),alg:'ES256'},'ES256');
}
await section('h1_bound',async h=>{
  h.unbound_switch=await refusal(()=>w.begin(tx=>tx`SELECT * FROM api.switch_context(${S('owner')},${A.T}::uuid,${tx.json({tenant_id:A.T})}::jsonb,'h1b-sw')`));
  h.unbound_resolve=await refusal(()=>w.begin(tx=>tx`SELECT * FROM api.resolve_scope(${S('owner')},${A.T}::uuid,${tx.json({action_key:'SwitchContext',scope_id:A.R})}::jsonb)`));
  h.other_subject=await refusal(()=>as('staff',tx=>tx`SELECT * FROM api.register_role_key(${S('owner')},${A.T}::uuid,'reviewer.x','REVIEWER','h1b-rk')`));
  h.unbound_route=await refusal(()=>w.begin(tx=>tx`SELECT * FROM api.command_create_site(${S('owner')},${A.T}::uuid,${A.R}::uuid,${H.B1}::uuid,'x','SHOP',${live()}::timestamptz,'H1B','h1b-cs')`));
});

// ================================================================= grants (048 D-2 closed: a current scope below the tenant root) ===========
const G={};
await section('grants',async g=>{
  const strip=r=>r&&{state:r.state,epoch:r.revision_epoch==null?null:Number(r.revision_epoch),hold:r.hold_reason??null,replayed:r.replayed};
  const q1=greq(A,{to:'staff',action:'SwitchContext',scope:H.E1s}),r1=await grantAuth('owner',A,q1,'g-staff-e1');G.staffE1=r1.grant_id;
  g.entity=strip(r1);
  g.entity_stored=(await admin`SELECT g.scope_id=${H.E1s} scope, t.record_selector_kind, c.state, c.hold_reason,
      (SELECT string_agg(r.change_kind||':'||r.epoch,',') FROM iam.authority_revision r WHERE r.tenant_id=g.tenant_id AND r.scope_id=g.scope_id) revisions
    FROM iam.authority_grant g JOIN iam.grant_terms t ON (t.tenant_id,t.grant_id)=(g.tenant_id,g.id) JOIN iam.authority_command c ON (c.tenant_id,c.grant_id)=(g.tenant_id,g.id)
    WHERE g.id=${G.staffE1}`)[0];
  g.replay=strip(await grantAuth('owner',A,q1,'g-staff-e1').catch(e=>({state:`${e.code}:${e.message}`})));
  // the DENY and ALLOW pairs the resolver reads; every row native
  g.business_deny=strip(await grantAuth('owner',A,greq(A,{to:'staff',action:'SwitchContext',scope:H.B1s,effect:'DENY'}),'g-staff-b1-deny'));
  g.site_allow_under_deny=strip(await grantAuth('owner',A,greq(A,{to:'staff',action:'SwitchContext',scope:H.S1s}),'g-staff-s1'));
  g.site_allow=strip(await grantAuth('owner',A,greq(A,{to:'staff',action:'SwitchContext',scope:H.S2s}),'g-staff-s2'));
  g.location_allow=strip(await grantAuth('owner',A,greq(A,{to:'staff2',action:'SwitchContext',scope:H.L1s}),'g-staff2-l1'));
  g.business_allow=strip(await grantAuth('owner',A,greq(A,{to:'sec',action:'AssignRoleKey',scope:H.B1s}),'g-sec-b1'));
  g.site_assign=strip(await grantAuth('owner',A,greq(A,{to:'sec',action:'AssignRoleKey',scope:H.S3s}),'g-sec-s3'));
  g.root_assign=strip(await grantAuth('owner',A,greq(A,{to:'sec',action:'AssignRoleKey',scope:A.R}),'g-sec-root'));
  const par=await grantAuth('owner',A,greq(A,{to:'deleg',action:'ResumeSite',scope:H.B2s,delegable:true}),'g-deleg-b2');G.delegB2=par.grant_id;
  g.delegable_parent=strip(par);
  const ch=await grantAuth('deleg',A,greq(A,{to:'dchild',action:'ResumeSite',scope:H.B2s,extra:{parent_grant_id:G.delegB2,valid_to:new Date(Date.now()+3600_000).toISOString()}}),'g-dchild-b2');G.dchildB2=ch.grant_id;
  g.delegation_below_root=strip(ch);
  const dn=await grantAuth('owner',A,greq(A,{to:'deleg',action:'PauseSite',scope:H.B2s,effect:'DENY'}),'g-deleg-deny');G.denyParent=dn.grant_id;
  g.deny_only_parent=await refusal(()=>grantAuth('deleg',A,greq(A,{to:'dchild',action:'PauseSite',scope:H.B2s,extra:{parent_grant_id:G.denyParent,valid_to:new Date(Date.now()+3600_000).toISOString()}}),'g-from-deny'));
  g.capped=strip(await grantAuth('owner',A,greq(A,{to:'staff2',action:'TransitionCapabilityAssignment',scope:H.E1s,extra:{amount_cap:'10',currency:'XTS'}}),'g-staff2-cap'));
  g.other_tenant_scope=await refusal(()=>grantAuth('owner',A,greq(A,{to:'staff',action:'SwitchContext',scope:H.BBs}),'g-foreign'));
  g.still_held_narrowing=strip(await grantAuth('owner',A,greq(A,{to:'staff',action:'CreateSite',scope:H.E1s,extra:{field_mode:'EXPLICIT_ALLOWLIST',allowed_field_paths:['a']}}),'g-narrow'));
  // a BUSINESS scope row that is still open while its business is PAUSED: the scope chain is not current, so nothing is granted
  g.chain_not_current=await refusal(()=>grantAuth('owner',A,greq(A,{to:'cust',action:'SwitchContext',scope:H.B3s}),'g-chain'));
  // 009 unchanged: a scoped grant gives no root fact; an existing root-only writer still refuses a scope below the root (D-1 for 034-050 writers)
  g.root_fact_for_scoped=(await admin`SELECT iam.root_grant_fact(${S('staff')},${A.T}::uuid,${H.E1s}::uuid,'SwitchContext') f`)[0].f;
  g.delegated_root_fact=(await admin`SELECT iam.root_grant_fact(${S('dchild')},${A.T}::uuid,${H.B2s}::uuid,'ResumeSite') f`)[0].f;
});

// ================================================================= resolver ==============================================================
const fact=(who,X,scope,action)=>admin`SELECT fact FROM iam.resolve_scope_fact(${S(who)},${X.T}::uuid,${scope}::uuid,${action})`.then(r=>r[0]?.fact);
await section('resolver',async r=>{
  r.exact_entity=await fact('staff',A,H.E1s,'SwitchContext');
  r.not_inherited_business=await fact('staff',A,H.B2s,'SwitchContext');       // R-08 OFF: the ENTITY grant does not reach its business
  r.not_inherited_location=await fact('staff2',A,H.S1s,'SwitchContext');      // nor does a LOCATION grant reach its site (no grant above either)
  r.root_without_grant=await fact('staff',A,A.R,'SwitchContext');
  r.deny_at_scope=await fact('staff',A,H.B1s,'SwitchContext');
  r.deny_at_ancestor_wins=await fact('staff',A,H.S1s,'SwitchContext');       // ALLOW at the site, DENY at its business
  r.allow_other_branch=await fact('staff',A,H.S2s,'SwitchContext');
  r.location=await fact('staff2',A,H.L1s,'SwitchContext');
  r.delegated=await fact('dchild',A,H.B2s,'ResumeSite');
  r.delegator=await fact('deleg',A,H.B2s,'ResumeSite');
  r.capped=await fact('staff2',A,H.E1s,'TransitionCapabilityAssignment');
  r.root_grant=await fact('owner',A,A.R,'SwitchContext');
  r.unknown_action=await fact('owner',A,A.R,'NoSuchAction');
  r.held_action=await fact('owner',A,A.R,'SuspendTenant');
  r.non_member=await fact('outsider',A,H.E1s,'SwitchContext');
  r.other_tenant_scope=await fact('staff',A,H.BBs,'SwitchContext');
  r.paused_business=await fact('owner',A,H.B3s,'SwitchContext');
  r.chain=(await admin`SELECT array_agg(scope_kind||':'||depth ORDER BY depth) a FROM iam.scope_chain(${A.T}::uuid,${H.L1s}::uuid)`)[0].a;
  r.chain_ids=(await admin`SELECT array_agg(scope_id ORDER BY depth)=ARRAY[${H.L1s},${H.S1s},${H.B1s},${H.E1s},${A.R}]::uuid[] ok FROM iam.scope_chain(${A.T}::uuid,${H.L1s}::uuid)`)[0].ok;
  // the delegator's later DENY at an ANCESTOR scope stops the delegated grant (a denied delegator never delegates; DENY wins)
  r.delegator_denied_at_ancestor=await rolledBack(async tx=>{await tx.unsafe('SET LOCAL ROLE '+W);await tx`SELECT * FROM api.bind_subject(${await token('owner')})`;
    await tx`SELECT * FROM api.grant_authority(${S('owner')},${A.T}::uuid,${tx.json(greq(A,{to:'deleg',action:'ResumeSite',scope:H.E1s,effect:'DENY'}))}::jsonb,'g-deny-delegator')`;
    await tx`RESET ROLE`;
    return (await tx`SELECT (SELECT fact FROM iam.resolve_scope_fact(${S('dchild')},${A.T}::uuid,${H.B2s}::uuid,'ResumeSite'))||'/'||
      (SELECT fact FROM iam.resolve_scope_fact(${S('deleg')},${A.T}::uuid,${H.B2s}::uuid,'ResumeSite')) f`)[0].f;});
  // the delegator's parent grant revoked: the chain is no longer current
  r.parent_revoked=await rolledBack(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`UPDATE iam.authority_grant SET revoked_at=clock_timestamp(), version=version+1 WHERE id=${G.delegB2}`;
    await tx`RESET ROLE`;return (await tx`SELECT fact FROM iam.resolve_scope_fact(${S('dchild')},${A.T}::uuid,${H.B2s}::uuid,'ResumeSite') f`)[0].fact;});
  // R-08 ON is HELD (fail closed): the switch exists, only OFF is supported
  r.r08_on_held=await rolledBack(async tx=>{await tx`CREATE OR REPLACE FUNCTION iam.scope_inheritance_mode() RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$ SELECT 'ON'::text $$`;
    return refusal(()=>tx.savepoint(sp=>sp`SELECT * FROM iam.resolve_scope_fact(${S('staff')},${A.T}::uuid,${H.E1s}::uuid,'SwitchContext')`));});
});

// ================================================================= producer (029 trigger, 051 body) ======================================
await section('producer',async p=>{
  const ins=(who,scope,action,allowed=true)=>rolledBack(async tx=>{await tx`INSERT INTO iam.scope_decision (id,tenant_id,version,created_at,updated_at,principal_id,membership_id,scope_id,action_key,allowed,reason_code,policy_version_id,decided_at)
    VALUES (${uuid()},${A.T},1,now(),now(),${P[who]},${A.m[who]},${scope},${action},${allowed},'FIXTURE',NULL,clock_timestamp())`;return 'inserted';});
  p.scoped_allow=await ins('staff',H.E1s,'SwitchContext');
  p.ancestor_only=await ins('staff',H.B2s,'SwitchContext');
  p.ancestor_deny=await ins('staff',H.S1s,'SwitchContext');
  p.exact_deny=await ins('staff',H.B1s,'SwitchContext');
  p.root_unchanged=await ins('staff',A.R,'SwitchContext');
  p.root_allow_unchanged=await ins('owner',A.R,'SwitchContext');
  p.deny_decision=await ins('staff',H.B1s,'SwitchContext',false);
  p.other_membership=await rolledBack(async tx=>{await tx`INSERT INTO iam.scope_decision (id,tenant_id,version,created_at,updated_at,principal_id,membership_id,scope_id,action_key,allowed,reason_code,policy_version_id,decided_at)
    VALUES (${uuid()},${A.T},1,now(),now(),${P.staff},${A.m.owner},${H.E1s},'SwitchContext',true,'FIXTURE',NULL,clock_timestamp())`;return 'inserted';});
});

// ================================================================= resolve_scope (C/3) ===================================================
await section('resolve_scope',async r=>{
  const a=await resolve('staff',A,{action_key:'SwitchContext',scope_id:H.E1s});
  r.allowed=pick(a,['allowed','reason_code']);
  r.stored=(await admin`SELECT allowed, reason_code, scope_id=${H.E1s} scope, membership_id=${A.m.staff} membership, principal_id=${P.staff} principal, action_key FROM iam.scope_decision WHERE id=${a.decision_id}`)[0];
  r.denied=pick(await resolve('staff',A,{action_key:'SwitchContext',scope_id:H.S1s}),['allowed','reason_code']);
  r.not_inherited=pick(await resolve('staff',A,{action_key:'SwitchContext',scope_id:H.B2s}),['allowed','reason_code']);
  r.unknown_action=pick(await resolve('staff',A,{action_key:'NoSuchAction',scope_id:H.E1s}),['allowed','reason_code']);
  r.delegated=pick(await resolve('dchild',A,{action_key:'ResumeSite',scope_id:H.B2s}),['allowed','reason_code']);
  r.capped=pick(await resolve('staff2',A,{action_key:'TransitionCapabilityAssignment',scope_id:H.E1s}),['allowed','reason_code']);
  r.denied_stored=(await admin`SELECT count(*)::int n FROM iam.scope_decision WHERE tenant_id=${A.T} AND principal_id=${P.staff} AND NOT allowed AND reason_code='DENY_FACT'`)[0].n;
  r.amount_held=await refusal(()=>resolve('staff2',A,{action_key:'TransitionCapabilityAssignment',scope_id:H.E1s,amount:'5',currency:'XTS'}));
  r.amount_without_currency=await refusal(()=>resolve('staff2',A,{action_key:'TransitionCapabilityAssignment',scope_id:H.E1s,amount:'5'}));
  r.record_refs_held=await refusal(()=>resolve('staff',A,{action_key:'SwitchContext',scope_id:H.E1s,record_refs:[uuid()]}));
  r.field_paths_held=await refusal(()=>resolve('staff',A,{action_key:'SwitchContext',scope_id:H.E1s,requested_field_paths:['name']}));
  r.context_rule_held=await refusal(()=>resolve('staff',A,{action_key:'SwitchContext',scope_id:H.E1s,context_rule_ref:uuid()}));
  r.unknown_property=await refusal(()=>resolve('staff',A,{action_key:'SwitchContext',scope_id:H.E1s,subject_id:P.owner}));
  r.missing_scope=await refusal(()=>resolve('staff',A,{action_key:'SwitchContext'}));
  r.bad_action_key=await refusal(()=>resolve('staff',A,{action_key:'bad key',scope_id:H.E1s}));
  r.scope_other_tenant=await refusal(()=>resolve('staff',A,{action_key:'SwitchContext',scope_id:H.BBs}));
  r.non_member=await refusal(()=>resolve('outsider',A,{action_key:'SwitchContext',scope_id:H.E1s}));
  r.no_receipt=(await admin`SELECT count(*)::int n FROM ops.command_receipt WHERE tenant_id=${A.T} AND action_key='ResolveScope'`)[0].n;
});

// ================================================================= switch_context (C/2) ==================================================
await section('switch_context',async s=>{
  const res=r=>r&&{scope:r.scope_id,version:r.scope_version,replayed:r.replayed};
  const s1=await switchCtx('staff',A,{tenant_id:A.T,entity_id:H.E1},'sw-1');
  s.entity={...res(s1),scope:s1.scope_id===H.E1s};
  s.replay={...res(await switchCtx('staff',A,{tenant_id:A.T,entity_id:H.E1},'sw-1')),scope:true};
  s.same_key_other_payload=await refusal(()=>switchCtx('staff',A,{tenant_id:A.T,site_id:H.S2},'sw-1'));
  const s2=await switchCtx('staff',A,{tenant_id:A.T,business_id:H.B2,site_id:H.S2},'sw-2');
  s.site={version:s2.scope_version,scope:s2.scope_id===H.S2s,replayed:s2.replayed};
  const s3=await switchCtx('staff',A,{tenant_id:A.T,site_id:H.S2},'sw-3');
  s.site_descendant_only={version:s3.scope_version,scope:s3.scope_id===H.S2s};
  s.no_grant_ancestor_only=await refusal(()=>switchCtx('staff',A,{tenant_id:A.T,business_id:H.B2},'sw-4'));
  s.denied_by_ancestor=await refusal(()=>switchCtx('staff',A,{tenant_id:A.T,site_id:H.S1},'sw-5'));
  s.hierarchy_mismatch=await refusal(()=>switchCtx('staff',A,{tenant_id:A.T,business_id:H.B1,site_id:H.S2},'sw-6'));
  s.entity_mismatch=await refusal(()=>switchCtx('staff2',A,{tenant_id:A.T,entity_id:uuid(),location_id:H.L1},'sw-7'));
  const l=await switchCtx('staff2',A,{tenant_id:A.T,location_id:H.L1},'sw-8');
  s.location={version:l.scope_version,scope:l.scope_id===H.L1s};
  s.unknown_site=await refusal(()=>switchCtx('staff',A,{tenant_id:A.T,site_id:uuid()},'sw-9'));
  s.other_tenant_business=await refusal(()=>switchCtx('staff',A,{tenant_id:A.T,business_id:H.BB},'sw-10'));
  s.tenant_mismatch=await refusal(()=>switchCtx('staff',A,{tenant_id:B.T},'sw-11'));
  s.tenant_missing=await refusal(()=>switchCtx('staff',A,{entity_id:H.E1},'sw-12'));
  s.unknown_property=await refusal(()=>switchCtx('staff',A,{tenant_id:A.T,scope_id:A.R},'sw-13'));
  s.paused_business=await refusal(()=>switchCtx('owner',A,{tenant_id:A.T,business_id:H.B3},'sw-p'));
  s.not_uuid=await refusal(()=>switchCtx('staff',A,{tenant_id:A.T,site_id:'S1'},'sw-14'));
  s.bad_key=await refusal(()=>switchCtx('staff',A,{tenant_id:A.T},'bad key'));
  s.non_member=await refusal(()=>switchCtx('outsider',A,{tenant_id:A.T},'sw-15'));
  const root=await switchCtx('owner',A,{tenant_id:A.T},'sw-16');
  s.root={version:root.scope_version,scope:root.scope_id===A.R};
  s.history=(await admin`SELECT string_agg(c.version||':'||s.scope_kind,',' ORDER BY c.version) h FROM iam.context_selection c JOIN iam.scope_registry s ON s.id=c.scope_id
    WHERE c.tenant_id=${A.T} AND c.principal_id=${P.staff}`)[0].h;
  s.chain_linked=(await admin`SELECT bool_and((c.version=1)=(c.prior_id IS NULL) AND (c.prior_id IS NULL OR p.version=c.version-1)) ok FROM iam.context_selection c
    LEFT JOIN iam.context_selection p ON (p.tenant_id,p.id)=(c.tenant_id,c.prior_id) WHERE c.tenant_id=${A.T}`)[0].ok;
  s.receipt=(await admin`SELECT c.state, c.contract_version, c.result_projection->>'scope_version' v, c.scope_id=${H.E1s} scope,
      (SELECT count(*)::int FROM aud.audit_record a WHERE a.tenant_id=c.tenant_id AND a.occurrence_id=c.occurrence_id) audits,
      (SELECT d.reason_code FROM iam.context_selection x JOIN iam.scope_decision d ON (d.tenant_id,d.id)=(x.tenant_id,x.authority_decision_id) WHERE x.tenant_id=c.tenant_id AND x.occurrence_id=c.occurrence_id) decision
    FROM ops.command_receipt c WHERE (c.tenant_id,c.action_key,c.idempotency_key)=(${A.T},'SwitchContext','sw-1')`)[0];
  s.current=await rolledBack(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;
    const [c]=await tx`SELECT * FROM iam.current_context(${A.T}::uuid,${P.staff}::uuid)`;return c&&{version:c.scope_version,scope:c.scope_id===H.S2s};});
  s.update=await refusal(()=>admin`UPDATE iam.context_selection SET version=9 WHERE tenant_id=${A.T}`);
  s.forged_fork=await refusal(()=>admin.begin(async tx=>{const [h]=await tx`SELECT * FROM iam.context_selection WHERE tenant_id=${A.T} AND principal_id=${P.staff} ORDER BY version DESC LIMIT 1`;
    await tx`INSERT INTO iam.context_selection ${tx({...h,id:uuid(),version:Number(h.version)+2,prior_id:h.id})}`;}));
});

// ================================================================= role_key (R-09) ======================================================
await section('role_key',async k=>{
  const r1=await registerRole('owner',A,{key:'rk-1'});
  k.registered={replayed:r1.replayed,audit:Number(r1.audit_seq)>0};
  k.replay=(await registerRole('owner',A,{key:'rk-1'})).replayed;
  k.same_key_other_payload=await refusal(()=>registerRole('owner',A,{key:'rk-1',role:'reviewer.ops'}));
  k.duplicate_role=await refusal(()=>registerRole('owner',A,{key:'rk-2'}));
  k.kind_unsupported=await refusal(()=>registerRole('owner',A,{key:'rk-3',role:'manager.x',kind:'MANAGER'}));
  k.bad_role_key=await refusal(()=>registerRole('owner',A,{key:'rk-4',role:'bad role'}));
  k.no_grant=await refusal(()=>registerRole('staff',A,{key:'rk-5',role:'reviewer.staff'}));
  k.non_member=await refusal(()=>registerRole('outsider',A,{key:'rk-6',role:'reviewer.out'}));
  k.other_tenant_same_name=(await registerRole('bowner',B,{key:'rk-b1'})).replayed;
  await registerRole('owner',A,{key:'rk-7',role:'reviewer.ops'});
  k.stored=(await admin`SELECT array_agg(k.role_key||':'||k.role_kind||':'||(d.reason_code) ORDER BY k.role_key) a FROM iam.role_key k
    JOIN iam.scope_decision d ON (d.tenant_id,d.id)=(k.tenant_id,k.authority_decision_id) WHERE k.tenant_id=${A.T}`)[0].a;
  k.update=await refusal(()=>admin`UPDATE iam.role_key SET role_kind='REVIEWER' WHERE tenant_id=${A.T}`);
  k.delete=await refusal(()=>admin`DELETE FROM iam.role_key WHERE tenant_id=${A.T}`);
});

// ================================================================= role_assignment (R-09) ================================================
await section('role_assignment',async a=>{
  const ok=r=>r&&{version:r.version,operation:r.operation,replayed:r.replayed};
  a.assign=ok(await assignRole('sec',A,{scope:H.B1s,principal:P.rev1,expected:0,key:'ra-1'}));
  a.replay=ok(await assignRole('sec',A,{scope:H.B1s,principal:P.rev1,expected:0,key:'ra-1'}));
  a.same_key_other_payload=await refusal(()=>assignRole('sec',A,{scope:H.B1s,principal:P.rev2,expected:0,key:'ra-1'}));
  a.again_current=await refusal(()=>assignRole('sec',A,{scope:H.B1s,principal:P.rev1,expected:1,key:'ra-2'}));
  a.stale=await refusal(()=>assignRole('sec',A,{scope:H.B1s,principal:P.rev1,expected:0,key:'ra-3'}));
  a.self=await refusal(()=>assignRole('sec',A,{scope:H.B1s,principal:P.sec,expected:0,key:'ra-4'}));
  a.non_member=await refusal(()=>assignRole('sec',A,{scope:H.B1s,principal:P.outsider,expected:0,key:'ra-5'}));
  a.other_tenant_principal=await refusal(()=>assignRole('sec',A,{scope:H.B1s,principal:P.bstaff,expected:0,key:'ra-6'}));
  a.unknown_role=await refusal(()=>assignRole('sec',A,{scope:H.B1s,principal:P.rev2,role:'reviewer.none',expected:0,key:'ra-7'}));
  a.no_grant_at_scope=await refusal(()=>assignRole('sec',A,{scope:H.S1s,principal:P.rev2,expected:0,key:'ra-8'}));   // R-08 OFF: B1 grant, S1 target
  a.no_grant=await refusal(()=>assignRole('staff',A,{scope:H.B1s,principal:P.rev2,expected:0,key:'ra-9'}));
  a.root_grant_cannot_reach=await refusal(()=>assignRole('owner',A,{scope:H.B1s,principal:P.rev2,expected:0,key:'ra-10'}));
  a.revoke_without_reason=await refusal(()=>assignRole('sec',A,{scope:H.B1s,principal:P.rev1,op:'REVOKE',expected:1,key:'ra-11'}));
  a.revoke_with_until=await refusal(()=>assignRole('sec',A,{scope:H.B1s,principal:P.rev1,op:'REVOKE',expected:1,reason:'x',until:new Date(Date.now()+60_000),key:'ra-12'}));
  a.past_until=await refusal(()=>assignRole('sec',A,{scope:H.B1s,principal:P.rev2,expected:0,until:new Date(Date.now()-60_000),key:'ra-13'}));
  a.bad_operation=await refusal(()=>assignRole('sec',A,{scope:H.B1s,principal:P.rev2,op:'MOVE',expected:0,key:'ra-14'}));
  a.foreign_scope=await refusal(()=>assignRole('sec',A,{scope:H.BBs,principal:P.rev2,expected:0,key:'ra-15'}));
  a.revoke=ok(await assignRole('sec',A,{scope:H.B1s,principal:P.rev1,op:'REVOKE',expected:1,reason:'synthetic rotation',key:'ra-16'}));
  a.revoke_again=await refusal(()=>assignRole('sec',A,{scope:H.B1s,principal:P.rev1,op:'REVOKE',expected:2,reason:'again',key:'ra-17'}));
  a.reassign=ok(await assignRole('sec',A,{scope:H.B1s,principal:P.rev1,expected:2,key:'ra-18'}));
  a.second_reviewer=ok(await assignRole('sec',A,{scope:H.B1s,principal:P.rev2,expected:0,until:new Date(Date.now()+1500),key:'ra-19'}));
  a.root_scope=ok(await assignRole('sec',A,{scope:A.R,principal:P.rev3,expected:0,key:'ra-20'}));
  a.other_role_key=ok(await assignRole('sec',A,{scope:H.B1s,principal:P.rev1,role:'reviewer.ops',expected:0,key:'ra-21'}));
  a.history=(await admin`SELECT string_agg(x.operation||':'||x.version||':'||(x.prior_id IS NULL),',' ORDER BY x.version) h FROM iam.role_assignment x JOIN iam.role_key k ON k.id=x.role_key_id
    WHERE x.tenant_id=${A.T} AND x.principal_id=${P.rev1} AND x.scope_id=${H.B1s} AND k.role_key='reviewer.finance'`)[0].h;
  a.stored=(await admin`SELECT x.membership_id=${A.m.rev1} membership, x.actor_id=${P.sec} actor, d.scope_id=${H.B1s} decision_scope, d.reason_code, x.reason,
      c.action_key, c.state, (SELECT count(*)::int FROM aud.audit_record r WHERE r.tenant_id=x.tenant_id AND r.occurrence_id=x.occurrence_id AND r.subject_table='iam.role_assignment') audits
    FROM iam.role_assignment x JOIN iam.scope_decision d ON (d.tenant_id,d.id)=(x.tenant_id,x.authority_decision_id)
    JOIN ops.command_receipt c ON (c.tenant_id,c.occurrence_id)=(x.tenant_id,x.occurrence_id) WHERE x.tenant_id=${A.T} AND x.idempotency_key='ra-16'`)[0];
  a.update=await refusal(()=>admin`UPDATE iam.role_assignment SET reason='rewritten' WHERE tenant_id=${A.T}`);
  a.delete=await refusal(()=>admin`DELETE FROM iam.role_assignment WHERE tenant_id=${A.T}`);
  const forge=o=>refusal(()=>admin.begin(async tx=>{const [h]=await tx`SELECT * FROM iam.role_assignment WHERE tenant_id=${A.T} AND principal_id=${P.rev1} AND scope_id=${H.B1s} ORDER BY version DESC LIMIT 1`;
    await tx`INSERT INTO iam.role_assignment ${tx({...h,id:uuid(),version:h.version+1,prior_id:h.id,operation:'REVOKE',reason:'forged',idempotency_key:'forged-'+uuid().slice(0,8),...o})}`;}));
  a.forge_skip_version=await forge({version:9});
  a.forge_other_membership=await forge({membership_id:A.m.rev2});
  a.forge_wrong_prior=await forge({prior_id:null});
});

// ================================================================= lookup (the helper slice E calls) =====================================
await section('lookup',async l=>{
  l.eligible=await lookup(A,'rev1',H.B1s);
  l.descendant_not_inherited=await lookup(A,'rev1',H.S1s);
  l.ancestor_not_inherited=await lookup(A,'rev3',H.B1s);
  l.root=await lookup(A,'rev3',A.R);
  l.not_assigned=await lookup(A,'staff',H.B1s);
  l.unknown_key=await lookup(A,'rev1',H.B1s,'reviewer.none');
  l.other_key=await lookup(A,'rev1',H.B1s,'reviewer.ops');
  l.second=await lookup(A,'rev2',H.B1s);
  await sleep(1700);
  l.expired=await lookup(A,'rev2',H.B1s);
  l.inactive_principal=await rolledBack(async tx=>{await tx`UPDATE iam.principal SET state='INACTIVE' WHERE id=${P.rev1}`;await tx`SET LOCAL ROLE c10_definer`;
    await tx`SELECT set_config('c10.aud_tenant',${A.T},true)`;const [r]=await tx`SELECT * FROM iam.role_key_eligibility(${A.T}::uuid,${P.rev1}::uuid,${H.B1s}::uuid,'reviewer.finance')`;return r.reason;});
  l.other_tenant_scope=await lookup(A,'rev1',H.BBs);
  l.no_context=await lookup(A,'rev1',H.B1s,'reviewer.finance',null);
  l.other_context=await lookup(A,'rev1',H.B1s,'reviewer.finance',B.T);
});

// ================================================================= site_routes (FND-B02-13) ==============================================
const RT={};
await section('site_routes',async s=>{
  const at=live(),c1=await cmdCreateSite('owner',A,{business:H.B2,code:'RS1-'+run,key:'rs-1',at});RT.site=c1.site_id;
  s.create={replayed:c1.replayed,scope:!!c1.site_scope_id,receipt:!!c1.command_receipt_id,audit:Number(c1.audit_seq)>0};
  const c2=await cmdCreateSite('owner',A,{business:H.B2,code:'RS1-'+run,key:'rs-1',at});
  s.create_replay={replayed:c2.replayed,same_receipt:c2.command_receipt_id===c1.command_receipt_id,same_site:c2.site_id===c1.site_id};
  s.create_same_key_other_payload=await refusal(()=>cmdCreateSite('owner',A,{business:H.B2,code:'RS2-'+run,key:'rs-1',at}));
  const lat=live();await as('owner',tx=>tx`SELECT * FROM api.create_site(${S('owner')},${A.T}::uuid,${A.R}::uuid,${H.B2}::uuid,'Synthetic Routed Site','SHOP',${lat}::timestamptz,${'RS3-'+run},'rs-legacy')`);
  s.legacy_key=await refusal(()=>cmdCreateSite('owner',A,{business:H.B2,code:'RS3-'+run,key:'rs-legacy',at:lat}));
  s.create_no_grant=await refusal(()=>cmdCreateSite('staff',A,{business:H.B2,code:'RS4-'+run,key:'rs-4'}));
  s.create_bad_key=await refusal(()=>cmdCreateSite('owner',A,{business:H.B2,code:'RS5-'+run,key:'bad key'}));
  const pat=live(),p=await cmdPause('owner',A,{site:RT.site,plan:fx.plan,key:'rs-p',at:pat});
  s.pause=pick(p,['state','version','replayed']);
  s.pause_replay=pick(await cmdPause('owner',A,{site:RT.site,plan:fx.plan,key:'rs-p',at:pat}),['state','version','replayed']);
  s.pause_again=await refusal(()=>cmdPause('owner',A,{site:RT.site,plan:fx.plan,key:'rs-p2'}));
  s.resume_stale=await refusal(()=>cmdResume('owner',A,{site:RT.site,review:fx.review,recon:[fx.recon],expected:0,key:'rs-r0'}));
  s.resume=pick(await cmdResume('owner',A,{site:RT.site,review:fx.review,recon:[fx.recon],expected:1,key:'rs-r'}),['state','version','replayed']);
  s.close_no_reason=await refusal(()=>cmdClose('owner',A,{site:RT.site,review:fx.review2,recon:[fx.recon2],expected:2,reason:null,key:'rs-c0'}));
  s.close=pick(await cmdClose('owner',A,{site:RT.site,review:fx.review2,recon:[fx.recon2],expected:2,key:'rs-c'}),['state','version','replayed']);
  s.close_no_grant=await refusal(()=>cmdClose('staff',A,{site:H.S3,review:fx.review2,recon:[fx.recon2],expected:0,key:'rs-c2'}));
  s.receipts=(await admin`SELECT array_agg(c.action_key||':'||c.idempotency_key||':'||c.state||':'||(c.payload_hash=coalesce(si.payload_hash,l.payload_hash))||':'||
      (SELECT count(*) FROM aud.audit_record a WHERE a.tenant_id=c.tenant_id AND a.occurrence_id=c.occurrence_id) ORDER BY c.created_at) a
    FROM ops.command_receipt c LEFT JOIN org.site si ON (si.tenant_id,si.idempotency_key)=(c.tenant_id,c.idempotency_key) AND c.action_key='CreateSite'
    LEFT JOIN org.site_lifecycle l ON (l.tenant_id,l.idempotency_key)=(c.tenant_id,c.idempotency_key) AND c.action_key<>'CreateSite'
    WHERE c.tenant_id=${A.T} AND c.action_key IN ('CreateSite','PauseSite','ResumeSite','CloseSite')`)[0].a;
  s.audit_subjects=(await admin`SELECT array_agg(DISTINCT a.action_key||':'||a.subject_table ORDER BY a.action_key||':'||a.subject_table) a FROM aud.audit_record a
    WHERE a.tenant_id=${A.T} AND a.action_key IN ('CreateSite','PauseSite','ResumeSite','CloseSite')`)[0].a;
  s.site_scope_closed=(await admin`SELECT valid_to IS NOT NULL AND valid_to<=clock_timestamp() ended FROM iam.scope_registry WHERE scope_kind='SITE' AND site_id=${RT.site}`)[0].ended;
  s.legacy_writer_untouched=(await admin`SELECT count(*)::int n FROM ops.command_receipt WHERE tenant_id=${A.T} AND idempotency_key='rs-legacy'`)[0].n;
});

// ================================================================= after_close ==========================================================
await section('after_close',async c=>{
  const cs=(await admin`SELECT id FROM iam.scope_registry WHERE scope_kind='SITE' AND site_id=${RT.site}`)[0].id;
  c.resolve_closed=pick(await resolve('owner',A,{action_key:'SwitchContext',scope_id:cs}),['allowed','reason_code']);
  c.switch_closed=await refusal(()=>switchCtx('owner',A,{tenant_id:A.T,site_id:RT.site},'ac-sw'));
  c.assign_closed=await refusal(()=>assignRole('sec',A,{scope:cs,principal:P.rev2,expected:0,key:'ac-ra'}));
  c.lookup_closed=await lookup(A,'rev1',cs);
  c.grant_closed=await refusal(()=>grantAuth('owner',A,greq(A,{to:'staff',action:'SwitchContext',scope:cs}),'ac-g2'));
});

// ================================================================= h2 =====================================================================
await section('h2',async h=>{
  h.preset_context=await refusal(()=>w.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant',${B.T},true)`;await tx`SELECT * FROM api.bind_subject(${await token('staff')})`;
    return (await tx`SELECT * FROM api.switch_context(${S('staff')},${A.T}::uuid,${tx.json({tenant_id:A.T,entity_id:H.E1})}::jsonb,'h2-sw')`)[0].scope_id===H.E1s?'own tenant':'other';}));
  h.context_after_call=await w.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant','caller-value',true)`;await tx`SELECT * FROM api.bind_subject(${await token('owner')})`;
    await tx`SELECT * FROM api.register_role_key(${S('owner')},${A.T}::uuid,'reviewer.h2','REVIEWER','h2-rk')`;return (await tx`SELECT current_setting('c10.aud_tenant',true) v`)[0].v;});
  h.context_after_replay=await w.begin(async tx=>{await tx`SELECT set_config('c10.aud_tenant','caller-value',true)`;await tx`SELECT * FROM api.bind_subject(${await token('owner')})`;
    const r=(await tx`SELECT * FROM api.register_role_key(${S('owner')},${A.T}::uuid,'reviewer.h2','REVIEWER','h2-rk')`)[0];
    return r.replayed+':'+(await tx`SELECT current_setting('c10.aud_tenant',true) v`)[0].v;});
  const probe=ctx=>rolledBack(async tx=>{await tx`SET LOCAL ROLE c10_definer`;if(ctx)await tx`SELECT set_config('c10.aud_tenant',${ctx},true)`;
    const o={};for(const t of ['role_key','role_assignment','context_selection'])o[t]=(await tx.unsafe(`SELECT count(*)::int n FROM iam.${t} WHERE tenant_id='${A.T}'`))[0].n;return JSON.stringify(o);});
  h.definer_no_context=JSON.parse(await probe(null));
  h.definer_context_B=JSON.parse(await probe(B.T));
  h.definer_context_A_own=JSON.parse(await probe(A.T));
  h.definer_insert_A_under_B=await rolledBack(async tx=>{await tx`SET LOCAL ROLE c10_definer`;await tx`SELECT set_config('c10.aud_tenant',${B.T},true)`;
    await tx`INSERT INTO iam.role_key (id,tenant_id,role_key,role_kind,actor_id,authority_decision_id,occurrence_id,idempotency_key,payload_hash,registered_at)
      SELECT ${uuid()},${A.T},'reviewer.forged','REVIEWER',actor_id,authority_decision_id,occurrence_id,'h2-forged',payload_hash,now() FROM iam.role_key LIMIT 1`;return 'inserted';});
  h.assign_other_tenant_role=await refusal(()=>assignRole('bowner',B,{scope:B.R,principal:P.rev1,expected:0,key:'h2-ra'}));
});

// ================================================================= read committed =========================================================
await section('read_committed',async r=>{
  const iso_=(lvl,who,f)=>refusal(()=>w.begin(lvl,async tx=>{await tx`SELECT * FROM api.bind_subject(${await token(who)})`;return f(tx);}));
  r.resolve_repeatable_read=await iso_('ISOLATION LEVEL REPEATABLE READ','staff',tx=>tx`SELECT * FROM api.resolve_scope(${S('staff')},${A.T}::uuid,${tx.json({action_key:'SwitchContext',scope_id:H.E1s})}::jsonb)`);
  r.switch_serializable=await iso_('ISOLATION LEVEL SERIALIZABLE','staff',tx=>tx`SELECT * FROM api.switch_context(${S('staff')},${A.T}::uuid,${tx.json({tenant_id:A.T,entity_id:H.E1})}::jsonb,'rc-sw')`);
  r.register_repeatable_read=await iso_('ISOLATION LEVEL REPEATABLE READ','owner',tx=>tx`SELECT * FROM api.register_role_key(${S('owner')},${A.T}::uuid,'reviewer.rc','REVIEWER','rc-rk')`);
  r.assign_serializable=await iso_('ISOLATION LEVEL SERIALIZABLE','sec',tx=>tx`SELECT * FROM api.assign_role_key(${S('sec')},${A.T}::uuid,${H.B1s}::uuid,'reviewer.finance',${P.rev3}::uuid,'ASSIGN',0,NULL,NULL,'rc-ra')`);
  r.route_repeatable_read=await iso_('ISOLATION LEVEL REPEATABLE READ','owner',tx=>tx`SELECT * FROM api.command_create_site(${S('owner')},${A.T}::uuid,${A.R}::uuid,${H.B2}::uuid,'x','SHOP',${live()}::timestamptz,'RC-1','rc-cs')`);
});

// ================================================================= concurrency ============================================================
await section('concurrency',async c=>{
  c.assign_same_chain=await settle([assignRole('sec',A,{scope:H.B1s,principal:P.rev3,expected:0,key:'cc-a1'},w2),assignRole('sec',A,{scope:H.B1s,principal:P.rev3,expected:0,key:'cc-a2'},w3)]);
  c.assign_rows=(await admin`SELECT count(*)::int n FROM iam.role_assignment x JOIN iam.role_key k ON k.id=x.role_key_id WHERE x.tenant_id=${A.T} AND x.principal_id=${P.rev3} AND x.scope_id=${H.B1s} AND k.role_key='reviewer.finance'`)[0].n;
  c.assign_same_key=await settle([assignRole('sec',A,{scope:H.S3s,principal:P.rev3,expected:0,key:'cc-a3'},w2),assignRole('sec',A,{scope:H.S3s,principal:P.rev3,expected:0,key:'cc-a3'},w3)]);
  c.register_same_role=await settle([registerRole('owner',A,{role:'reviewer.cc',key:'cc-r1'},w2),registerRole('owner',A,{role:'reviewer.cc',key:'cc-r2'},w3)]);
  c.switch_two_keys=await settle([switchCtx('staff',A,{tenant_id:A.T,entity_id:H.E1},'cc-s1',w2),switchCtx('staff',A,{tenant_id:A.T,site_id:H.S2},'cc-s2',w3)]);
  c.switch_gapless=(await admin`SELECT count(*)=max(version) AND count(DISTINCT version)=count(*) ok FROM iam.context_selection WHERE tenant_id=${A.T} AND principal_id=${P.staff}`)[0].ok;
  const at=live();
  c.route_same_key=await settle([cmdCreateSite('owner',A,{business:H.B2,code:'CC-'+run,key:'cc-cs',at},w2),cmdCreateSite('owner',A,{business:H.B2,code:'CC-'+run,key:'cc-cs',at},w3)]);
  c.route_receipts=(await admin`SELECT count(*)::int n FROM ops.command_receipt WHERE tenant_id=${A.T} AND action_key='CreateSite' AND idempotency_key='cc-cs'`)[0].n;
  // R-04: a graph mutation (RevokeAuthority of sec's AssignRoleKey grant at B1) holds the barrier; the assignment waits, then sees it
  const gid=(await admin`SELECT grant_id FROM iam.authority_command WHERE tenant_id=${A.T} AND idempotency_key='g-sec-b1'`)[0].grant_id;
  let assignDone=false;
  const revoker=as('owner',async tx=>{await tx`SELECT * FROM api.revoke_authority(${S('owner')},${A.T}::uuid,${gid}::uuid,'synthetic barrier test','cc-revoke')`;await sleep(900);return 'COMMITTED';},w2);
  await sleep(250);
  const assigner=refusal(()=>assignRole('sec',A,{scope:H.B1s,principal:P.cust,expected:0,key:'cc-after-revoke'},w3)).finally(()=>{assignDone=true;});
  await sleep(400);
  c.revoke_vs_assign={assign_waited:!assignDone&&(await mon`SELECT count(*)::int n FROM pg_locks WHERE locktype='advisory' AND NOT granted`)[0].n>0,
    revoke:await revoker,assign:await assigner};
  c.no_partial=(await admin`SELECT count(*)::int n FROM iam.role_assignment WHERE tenant_id=${A.T} AND idempotency_key='cc-after-revoke'`)[0].n
    +(await admin`SELECT count(*)::int n FROM ops.command_receipt WHERE tenant_id=${A.T} AND idempotency_key='cc-after-revoke'`)[0].n;
  c.audit_chain=(await admin`SELECT ok, first_broken_seq FROM aud.verify_audit_chain(${A.T}::uuid)`)[0];
});

// ================================================================= audit ==================================================================
await section('audit',async a=>{
  a.chain_A=(await admin`SELECT ok, first_broken_seq FROM aud.verify_audit_chain(${A.T}::uuid)`)[0];
  a.chain_B=(await admin`SELECT ok, first_broken_seq FROM aud.verify_audit_chain(${B.T}::uuid)`)[0];
  a.one_per_receipt=(await admin`SELECT array_agg(c.action_key||'='||(SELECT count(*) FROM aud.audit_record x WHERE x.tenant_id=c.tenant_id AND x.action_key=c.action_key AND x.occurrence_id=c.occurrence_id) ORDER BY c.action_key)
    FILTER (WHERE (SELECT count(*) FROM aud.audit_record x WHERE x.tenant_id=c.tenant_id AND x.action_key=c.action_key AND x.occurrence_id=c.occurrence_id)<>1) bad
    FROM ops.command_receipt c WHERE c.tenant_id IN (${A.T},${B.T}) AND c.action_key = ANY(${ACTIONS}::text[])`)[0].bad;
  a.actions=(await admin`SELECT array_agg(DISTINCT action_key ORDER BY action_key) a FROM aud.audit_record WHERE tenant_id=${A.T} AND action_key = ANY(${ACTIONS}::text[])`)[0].a;
});
} finally {
  await w.end();await w2.end();await w3.end();await mon.end();
  try{await admin.unsafe(`DROP OWNED BY ${W}`);await admin.unsafe(`DROP ROLE ${W}`);}catch{}
  await admin.end();
}
process.stdout.write(JSON.stringify(results,null,1)+'\n');

// Fail loudly on the load-bearing outcomes (the JSON above is the receipt).
const get=p=>p.split('.').reduce((o,k)=>o?.[k],results);
const H42='42501:authority held';
const RC='C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current authority';
const EXPECT=[
  ['roles.functions_present',18],['roles.tables_present',3],['roles.c10_app_writer',{"public_functions":8,"internal":0,"tables":0}],
  ['roles.c10_app_reader',{"public_functions":0,"internal":0,"tables":0}],['roles.public_execute',0],['roles.writers_definer_owned_pinned',8],
  ['roles.internal_definer_owned_pinned_invoker',2],['roles.iam_invoker',8],['roles.no_custom_set_clause',0],
  ['roles.security_definer_outside_api',["pol.require_enforcement_current","pol.require_settings_audit","pol.require_settings_audit_matches"]],['roles.forced_rls',3],
  ['roles.tenant_scoped_policies',["context_selection:INSERT","context_selection:SELECT","role_assignment:INSERT","role_assignment:SELECT","role_key:INSERT","role_key:SELECT"]],
  ['roles.unscoped_new_policies',0],['roles.writer_context_reset',7],['roles.guard_first',10],['roles.admission_after_authority_before_effects',7],
  ['roles.graph_lock_first',["assign_role_key","command_close_site","command_pause_site","register_role_key"]],
  ['roles.registry',["AssignRoleKey:NONMONETARY:assign_role_key:051:SUPPORTED:false","RegisterRoleKey:NONMONETARY:register_role_key:051:SUPPORTED:false","SwitchContext:NONMONETARY:switch_context:051:SUPPORTED:false"]],
  ['roles.registry_states',["NoSuchAction=UNKNOWN","SuspendTenant=HELD","SwitchContext=NONMONETARY","TransitionCapabilityAssignment=MONETARY"]],
  ['roles.inheritance_mode',"OFF"],['roles.writer_reads_table',"42501:permission denied for schema iam"],
  ['roles.writer_calls_internal',"42501:permission denied for function _mint_scoped"],['roles.writer_calls_lookup',"42501:permission denied for schema iam"],
  ['roles.producer_config',{"prosecdef":false,"proconfig":["search_path=pg_catalog"]}],
  ['h1_compat.resolve_scope',HELD_H1],['h1_compat.switch_context',HELD_H1],['h1_compat.register_role_key',HELD_H1],['h1_compat.assign_role_key',HELD_H1],
  ['h1_compat.command_create_site',HELD_H1],['h1_compat.command_pause_site',HELD_H1],['h1_compat.command_resume_site',HELD_H1],['h1_compat.command_close_site',HELD_H1],
  ['h1_compat.grant_below_root',HELD_H1],['h1_compat.nothing_written',0],
  ['h1_bound.unbound_switch',UNBOUND],['h1_bound.unbound_resolve',UNBOUND],['h1_bound.other_subject',UNBOUND],['h1_bound.unbound_route',UNBOUND],
  ['grants.entity',{"state":"COMMITTED","epoch":1,"hold":null,"replayed":false}],
  ['grants.entity_stored',{"scope":true,"record_selector_kind":"SCOPE_ALL","state":"COMMITTED","hold_reason":null,"revisions":"GRANT:1"}],
  ['grants.replay',{"state":"COMMITTED","epoch":1,"hold":null,"replayed":true}],['grants.business_deny',{"state":"COMMITTED","epoch":1,"hold":null,"replayed":false}],
  ['grants.site_allow_under_deny',{"state":"COMMITTED","epoch":1,"hold":null,"replayed":false}],
  ['grants.site_allow',{"state":"COMMITTED","epoch":1,"hold":null,"replayed":false}],
  ['grants.location_allow',{"state":"COMMITTED","epoch":1,"hold":null,"replayed":false}],
  ['grants.business_allow',{"state":"COMMITTED","epoch":2,"hold":null,"replayed":false}],
  ['grants.site_assign',{"state":"COMMITTED","epoch":1,"hold":null,"replayed":false}],['grants.root_assign',{"state":"COMMITTED","epoch":1,"hold":null,"replayed":false}],
  ['grants.delegable_parent',{"state":"COMMITTED","epoch":1,"hold":null,"replayed":false}],
  ['grants.delegation_below_root',{"state":"COMMITTED","epoch":2,"hold":null,"replayed":false}],['grants.deny_only_parent',"23514:parent_grant_not_allow"],
  ['grants.capped',{"state":"COMMITTED","epoch":2,"hold":null,"replayed":false}],['grants.other_tenant_scope',"23503:grant_scope_not_in_tenant"],
  ['grants.still_held_narrowing',{"state":"HELD","epoch":null,"hold":"FIELD_NARROWING_UNSUPPORTED","replayed":false}],
  ['grants.chain_not_current',"23514:grant_scope_not_current"],['grants.root_fact_for_scoped',"NO_CURRENT_GRANT"],['grants.delegated_root_fact',"NO_CURRENT_GRANT"],
  ['resolver.exact_entity',"SCOPED_ALLOW_FACT"],['resolver.not_inherited_business',"ANCESTOR_GRANT_NOT_INHERITED"],['resolver.not_inherited_location',"NO_CURRENT_GRANT"],
  ['resolver.root_without_grant',"NO_CURRENT_GRANT"],['resolver.deny_at_scope',"DENY_FACT"],['resolver.deny_at_ancestor_wins',"DENY_FACT"],
  ['resolver.allow_other_branch',"SCOPED_ALLOW_FACT"],['resolver.location',"SCOPED_ALLOW_FACT"],['resolver.delegated',"DELEGATED_ALLOW_FACT"],
  ['resolver.delegator',"SCOPED_ALLOW_FACT"],['resolver.capped',"UNRESOLVED_CURRENCY"],['resolver.root_grant',"ROOT_ALLOW_FACT"],
  ['resolver.unknown_action',"ACTION_NOT_REGISTERED"],['resolver.held_action',"ACTION_NOT_REGISTERED"],['resolver.non_member',"NOT_A_MEMBER"],
  ['resolver.other_tenant_scope',"SCOPE_NOT_CURRENT"],['resolver.paused_business',"SCOPE_NOT_CURRENT"],
  ['resolver.chain',["LOCATION:0","SITE:1","BUSINESS:2","ENTITY:3","TENANT:4"]],['resolver.chain_ids',true],
  ['resolver.delegator_denied_at_ancestor',"UNRESOLVED_ANCESTRY/DENY_FACT"],['resolver.parent_revoked',"UNRESOLVED_ANCESTRY"],
  ['resolver.r08_on_held',"55000:HELD: R-08 ancestor-scope inheritance is not decided; only the OFF switch is supported"],
  ['producer.scoped_allow',"inserted"],['producer.ancestor_only',"23514:ALLOW scope decision requires a current ALLOW grant for this action and scope"],
  ['producer.ancestor_deny',"23514:ALLOW scope decision is overridden by a current DENY grant"],
  ['producer.exact_deny',"23514:ALLOW scope decision requires a current ALLOW grant for this action and scope"],
  ['producer.root_unchanged',"23514:ALLOW scope decision requires a current ALLOW grant for this action and scope"],['producer.root_allow_unchanged',"inserted"],
  ['producer.deny_decision',"inserted"],
  ['producer.other_membership',"23514:ALLOW scope decision below the tenant root requires the principal's own ACTIVE tenant-root membership and a current scope chain"],
  ['resolve_scope.allowed',{"allowed":true,"reason_code":"SCOPED_ALLOW_FACT"}],
  ['resolve_scope.stored',{"allowed":true,"reason_code":"SCOPED_ALLOW_FACT","scope":true,"membership":true,"principal":true,"action_key":"SwitchContext"}],
  ['resolve_scope.denied',{"allowed":false,"reason_code":"DENY_FACT"}],['resolve_scope.not_inherited',{"allowed":false,"reason_code":"ANCESTOR_GRANT_NOT_INHERITED"}],
  ['resolve_scope.unknown_action',{"allowed":false,"reason_code":"ACTION_NOT_REGISTERED"}],
  ['resolve_scope.delegated',{"allowed":true,"reason_code":"DELEGATED_ALLOW_FACT"}],['resolve_scope.capped',{"allowed":false,"reason_code":"UNRESOLVED_CURRENCY"}],
  ['resolve_scope.denied_stored',1],['resolve_scope.amount_held',"55000:HELD: amount resolution needs the native amount proof (H3); resolve without amount and currency"],
  ['resolve_scope.amount_without_currency',"23514:resolve_scope_request_invalid"],
  ['resolve_scope.record_refs_held',"55000:HELD: record, field and context-rule resolution is not supported; grants are SCOPE_ALL with the registered default fields"],
  ['resolve_scope.field_paths_held',"55000:HELD: record, field and context-rule resolution is not supported; grants are SCOPE_ALL with the registered default fields"],
  ['resolve_scope.context_rule_held',"55000:HELD: record, field and context-rule resolution is not supported; grants are SCOPE_ALL with the registered default fields"],
  ['resolve_scope.unknown_property',"23514:resolve_scope_request_invalid"],['resolve_scope.missing_scope',"23514:resolve_scope_request_invalid"],
  ['resolve_scope.bad_action_key',"23514:resolve_scope_request_invalid"],['resolve_scope.scope_other_tenant',"23503:resolve_scope_scope_not_in_tenant"],
  ['resolve_scope.non_member',H42],['resolve_scope.no_receipt',0],
  ['switch_context.entity',{"scope":true,"version":1,"replayed":false}],['switch_context.replay',{"scope":true,"version":1,"replayed":true}],
  ['switch_context.same_key_other_payload',"23505:idempotency_key_reused_with_different_payload"],['switch_context.site',{"version":2,"scope":true,"replayed":false}],
  ['switch_context.site_descendant_only',{"version":3,"scope":true}],['switch_context.no_grant_ancestor_only',H42],['switch_context.denied_by_ancestor',H42],
  ['switch_context.hierarchy_mismatch',"23514:context_hierarchy_mismatch"],['switch_context.entity_mismatch',"23514:context_hierarchy_mismatch"],
  ['switch_context.location',{"version":1,"scope":true}],['switch_context.unknown_site',"23503:context_scope_not_current"],
  ['switch_context.other_tenant_business',"23503:context_scope_not_current"],['switch_context.tenant_mismatch',"23514:context_request_invalid"],
  ['switch_context.tenant_missing',"23514:context_request_invalid"],['switch_context.unknown_property',"23514:context_request_invalid"],
  ['switch_context.paused_business',"23503:context_scope_not_current"],['switch_context.not_uuid',"23514:context_request_invalid"],
  ['switch_context.bad_key',"23514:context_request_invalid"],['switch_context.non_member',H42],['switch_context.root',{"version":1,"scope":true}],
  ['switch_context.history',"1:ENTITY,2:SITE,3:SITE"],['switch_context.chain_linked',true],
  ['switch_context.receipt',{"state":"RECORDED","contract_version":"0.4-semantic-audit-candidate","v":"1","scope":true,"audits":1,"decision":"SCOPED_ALLOW_FACT"}],
  ['switch_context.current',{"version":3,"scope":true}],['switch_context.update',"23514:context_selection identity is immutable"],
  ['switch_context.forged_fork',"23514:context_selection_chain_mismatch"],
  ['role_key.registered',{"replayed":false,"audit":true}],['role_key.replay',true],
  ['role_key.same_key_other_payload',"23505:idempotency_key_reused_with_different_payload"],['role_key.duplicate_role',"23505:role_key_already_registered"],
  ['role_key.kind_unsupported',"23514:role_key_request_invalid"],['role_key.bad_role_key',"23514:role_key_request_invalid"],['role_key.no_grant',H42],
  ['role_key.non_member',H42],['role_key.other_tenant_same_name',false],
  ['role_key.stored',["reviewer.finance:REVIEWER:ROOT_ALLOW_FACT","reviewer.ops:REVIEWER:ROOT_ALLOW_FACT"]],['role_key.update',"23514:role_key identity is immutable"],
  ['role_key.delete',"23514:role_key identity is immutable"],
  ['role_assignment.assign',{"version":1,"operation":"ASSIGN","replayed":false}],['role_assignment.replay',{"version":1,"operation":"ASSIGN","replayed":true}],
  ['role_assignment.same_key_other_payload',"23505:idempotency_key_reused_with_different_payload"],
  ['role_assignment.again_current',"23514:role_assignment_already_current"],['role_assignment.stale',"23514:role_assignment_version_conflict"],
  ['role_assignment.self',"42501:self_role_assignment_forbidden"],['role_assignment.non_member',"23514:role_assignee_not_current_member"],
  ['role_assignment.other_tenant_principal',"23514:role_assignee_not_current_member"],['role_assignment.unknown_role',"23503:role_key_not_registered"],
  ['role_assignment.no_grant_at_scope',H42],['role_assignment.no_grant',H42],['role_assignment.root_grant_cannot_reach',H42],
  ['role_assignment.revoke_without_reason',"23514:role_assignment_request_invalid"],['role_assignment.revoke_with_until',"23514:role_assignment_request_invalid"],
  ['role_assignment.past_until',"23514:role_assignment_interval_invalid"],['role_assignment.bad_operation',"23514:role_assignment_request_invalid"],
  ['role_assignment.foreign_scope',H42],['role_assignment.revoke',{"version":2,"operation":"REVOKE","replayed":false}],
  ['role_assignment.revoke_again',"23514:role_assignment_not_assigned"],['role_assignment.reassign',{"version":3,"operation":"ASSIGN","replayed":false}],
  ['role_assignment.second_reviewer',{"version":1,"operation":"ASSIGN","replayed":false}],
  ['role_assignment.root_scope',{"version":1,"operation":"ASSIGN","replayed":false}],
  ['role_assignment.other_role_key',{"version":1,"operation":"ASSIGN","replayed":false}],['role_assignment.history',"ASSIGN:1:true,REVOKE:2:false,ASSIGN:3:false"],
  ['role_assignment.stored',{"membership":true,"actor":true,"decision_scope":true,"reason_code":"SCOPED_ALLOW_FACT","reason":"synthetic rotation","action_key":"AssignRoleKey","state":"RECORDED","audits":1}],
  ['role_assignment.update',"23514:role_assignment identity is immutable"],['role_assignment.delete',"23514:role_assignment identity is immutable"],
  ['role_assignment.forge_skip_version',"23514:role_assignment_chain_mismatch"],['role_assignment.forge_other_membership',"23514:role_assignment_membership_mismatch"],
  ['role_assignment.forge_wrong_prior',"23514:role_assignment_chain_mismatch"],
  ['lookup.eligible',{"reason":"ELIGIBLE","version":3}],['lookup.descendant_not_inherited',{"reason":"NOT_ASSIGNED","version":null}],
  ['lookup.ancestor_not_inherited',{"reason":"NOT_ASSIGNED","version":null}],['lookup.root',{"reason":"ELIGIBLE","version":1}],
  ['lookup.not_assigned',{"reason":"NOT_ASSIGNED","version":null}],['lookup.unknown_key',{"reason":"ROLE_KEY_UNKNOWN","version":null}],
  ['lookup.other_key',{"reason":"ELIGIBLE","version":1}],['lookup.second',{"reason":"ELIGIBLE","version":1}],
  ['lookup.expired',{"reason":"ASSIGNMENT_EXPIRED","version":1}],['lookup.inactive_principal',"MEMBERSHIP_NOT_CURRENT"],
  ['lookup.other_tenant_scope',{"reason":"SCOPE_NOT_CURRENT","version":null}],['lookup.no_context',"42501:role lookup requires the tenant context"],
  ['lookup.other_context',"42501:role lookup requires the tenant context"],
  ['site_routes.create',{"replayed":false,"scope":true,"receipt":true,"audit":true}],['site_routes.create_replay',{"replayed":true,"same_receipt":true,"same_site":true}],
  ['site_routes.create_same_key_other_payload',"23505:idempotency_key_reused_with_different_payload"],
  ['site_routes.legacy_key',"23505:idempotency_key_used_outside_command_route"],['site_routes.create_no_grant',H42],
  ['site_routes.create_bad_key',"23514:site_command_request_invalid"],['site_routes.pause',{"state":"PAUSED","version":1,"replayed":false}],
  ['site_routes.pause_replay',{"state":"PAUSED","version":1,"replayed":true}],['site_routes.pause_again',"23514:site_state_does_not_allow_pause"],
  ['site_routes.resume_stale',"23514:site_version_conflict"],['site_routes.resume',{"state":"ACTIVE","version":2,"replayed":false}],
  ['site_routes.close_no_reason',"23514:site_close_reason_required"],['site_routes.close',{"state":"CLOSED","version":3,"replayed":false}],
  ['site_routes.close_no_grant',H42],
  ['site_routes.receipts',["CreateSite:rs-1:RECORDED:true:1","PauseSite:rs-p:RECORDED:true:1","ResumeSite:rs-r:RECORDED:true:1","CloseSite:rs-c:RECORDED:true:1"]],
  ['site_routes.audit_subjects',["CloseSite:org.site_lifecycle","CreateSite:org.site","PauseSite:org.site_lifecycle","ResumeSite:org.site_lifecycle"]],
  ['site_routes.site_scope_closed',true],['site_routes.legacy_writer_untouched',0],
  ['after_close.resolve_closed',{"allowed":false,"reason_code":"SCOPE_NOT_CURRENT"}],['after_close.switch_closed',"23503:context_scope_not_current"],
  ['after_close.assign_closed',H42],['after_close.lookup_closed',{"reason":"SCOPE_NOT_CURRENT","version":null}],
  ['after_close.grant_closed',"23503:grant_scope_not_in_tenant"],
  ['h2.preset_context',"own tenant"],['h2.context_after_call',"caller-value"],['h2.context_after_replay',"true:caller-value"],
  ['h2.definer_no_context',{"role_key":0,"role_assignment":0,"context_selection":0}],['h2.definer_context_B',{"role_key":0,"role_assignment":0,"context_selection":0}],
  ['h2.definer_context_A_own',{"role_key":3,"role_assignment":6,"context_selection":6}],
  ['h2.definer_insert_A_under_B',"42501:new row violates row-level security policy for table \"role_key\""],
  ['h2.assign_other_tenant_role',"23514:role_assignee_not_current_member"],
  ['read_committed.resolve_repeatable_read',RC],['read_committed.switch_serializable',RC],['read_committed.register_repeatable_read',RC],
  ['read_committed.assign_serializable',RC],['read_committed.route_repeatable_read',RC],
  ['concurrency.assign_same_chain',["23514:role_assignment_version_conflict","OK"]],['concurrency.assign_rows',1],['concurrency.assign_same_key',["OK","REPLAYED"]],
  ['concurrency.register_same_role',["23505:role_key_already_registered","OK"]],['concurrency.switch_two_keys',["OK","OK"]],['concurrency.switch_gapless',true],
  ['concurrency.route_same_key',["OK","REPLAYED"]],['concurrency.route_receipts',1],
  ['concurrency.revoke_vs_assign',{"assign_waited":true,"revoke":"COMMITTED","assign":"42501:authority held"}],['concurrency.no_partial',0],
  ['concurrency.audit_chain',{"ok":true,"first_broken_seq":null}],
  ['audit.chain_A',{"ok":true,"first_broken_seq":null}],['audit.chain_B',{"ok":true,"first_broken_seq":null}],['audit.one_per_receipt',null],
  ['audit.actions',["AssignRoleKey","CloseSite","CreateSite","PauseSite","RegisterRoleKey","ResumeSite","SwitchContext"]],
];
const val=p=>{const v=get(p);return typeof v==='object'&&v!==null?JSON.stringify(v):String(v);};
const bad=EXPECT.filter(([p,v])=>typeof v==='function'?!v(val(p)):JSON.stringify(get(p))!==JSON.stringify(v));
const errors=Object.entries(results).filter(([,r])=>r&&r.error).map(([k,r])=>({section:k,error:r.error}));
if(bad.length||errors.length||!EXPECT.length){console.error('UNEXPECTED: '+JSON.stringify({pinned:EXPECT.length,errors,mismatches:bad.map(([p,v])=>({path:p,expected:typeof v==='function'?'predicate':v,got:get(p)}))}));process.exitCode=1;}
else console.error(`OK: ${EXPECT.length} pinned outcomes`);
