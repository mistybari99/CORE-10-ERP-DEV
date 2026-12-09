// C017 single native site writer (the 057 migration; MC04 B02 exit readback 2026-12-08 section 3.1, Drive doc
// 19K2OTmEPG9vFcQjQm1PlRxB5wOad0qdMW9KG_IId8QM). Decision basis: the standing Decision ID C10-OWNER-STANDING-2026-12-08-70361b8e188f.
// Run on real PostgreSQL through an ACTUAL restricted LOGIN role (a member of c10_app_writer) and the real api.* functions.
// What it proves (receipt key site_writer_postgres):
//   census       exactly one function body inserts org.site and exactly one inserts a SITE scope, and it is the same private writer
//                api._create_native_site; both public writers (CreateSite C/13, ProvisionBusinessHierarchy C/291) call it; owner, SECURITY
//                DEFINER, pinned search_path; no app writer / app reader / PUBLIC EXECUTE on the helper; no direct table privilege; K-4 order
//                inside the helper (per-business lock -> clock -> BUSINESS scope read -> INSERT) and in both wrappers (their own locks first).
//   direct       CreateSite: one site + one SITE scope (entity, business, interval of the current BUSINESS scope); same-key replay returns the
//                same ids; changed payload / other actor on the same key refuse 23505; nothing else written.
//   composite    ProvisionBusinessHierarchy with two sites: each site has exactly one SITE scope; this command's own site idempotency key and
//                payload hash; the result manifest lists exactly the written rows; replay returns the first receipt.
//   collision    the same site_code across the two routes refuses (23505), sequentially and concurrently; one row per code.
//   negatives    wrong tenant business, wrong scope (another tenant's root, an unknown scope, a non-root BUSINESS scope: CreateSite
//                authority is root-only) on both public writers, no grant, stale and future effective time, paused business, archived business (BUSINESS
//                scope ended); a missing request value keeps the refusal the 038 writer gave (the same cases run unchanged on 001-056).
//   interval     a SITE scope takes a bounded BUSINESS valid_to (fixture bound, rolled back).
//   helper       called as c10_definer with forged context: missing context, non-NFC name, authority decision of another tenant / actor /
//                action / a refused decision / a decision recorded by an earlier transaction, REPEATABLE READ, stale time, other tenant
//                business: refused and nothing written.
//   concurrency  same-key CreateSite race (one row, one replay); CreateSite racing ARCHIVE of its business (never both; no SITE scope
//                outlives its BUSINESS scope); cross-route same code race.
//   replay_close a CreateSite replay racing CloseSite of the same site (MC04 readback coverage note): CloseSite in flight first (the replay
//                waits on the shared tenant authority barrier (api._mint/_prove) that CloseSite holds exclusively, then returns the original
//                pair), the replay in flight first (CloseSite waits, then closes), and five concurrent rounds; the replay writes no site, SITE
//                scope or lifecycle row (only its own scope_decision), never refuses and always returns the original site and SITE scope ids
//                (history, not the current state); one site and one SITE scope per key, the scope ended by the close, one CLOSE event.
//   hierarchy_recheck  C017-COV-2 (MC04 bounded readback 2 section 2 (ii)): the 057 per-site 5 s live recheck. A controlled test-only barrier
//                after the first site/location pair holds the request until its effective_from is more than 5 s old: 23514 effective_time_not_live,
//                zero new business, association, locale, site, location, scope, occurrence, audit, hierarchy or command receipt row, no false
//                COMMITTED; the same failed key with a freshly validated request provisions and replays; inside the window (barrier 1 s) both sites
//                are provisioned with a correct manifest and replay (NON-NATIVE fixture: an AFTER INSERT trigger on org.location that waits on an
//                advisory lock this suite holds, created and dropped by this section; the live-time floor and the clock are unchanged).
//   replay_close_routed  C017-COV-1 (MC04 bounded readback 2 section 2 (i)) through the command routes: both orderings synchronised on the tenant
//                authority barrier; the replay returns only the original site, SITE scope, receipt and audit record; one site and its original
//                scope, ended at the close instant; close lifecycle event, receipt, occurrence and audit exactly once; current lifecycle read
//                CLOSED; afterwards a replay writes nothing, a changed payload is refused 23505, a second close is refused (no reopen); a revoked
//                actor's replay is refused 42501 and writes nothing. Runs last: it pins a SYNTHETIC subject trust key (N-4).
//   rollback     a fault after the site pair inside ProvisionBusinessHierarchy, and a fault on the SITE scope insert inside CreateSite: no
//                orphan site, scope, business, receipt or audit row.
//   audit        one hierarchy audit record per receipt and an intact chain; manifest digest recomputes.
// Restore equivalence of the site/scope rows and the writer census is checked by tests/postgres.py on a pg_dump copy of this database.
// FIXTURES (NON-NATIVE, the house fixtures of the B02 suites): N-1 world() tenants, root scopes, memberships and root grants
// (tests/lib-settings-flow.mjs); N-2 one READY pro.profile_version; N-3 evidence artifacts through the B01 path (lib-pg-fixtures seedEvidence).
// SYNTHETIC principals, tenants and data in a throwaway database. Usage:
//   node tests/b02-site-writer-postgres.mjs local <unix-socket-dir> <database>
import {generateKeyPairSync,randomUUID as uuid} from 'node:crypto';
import util from 'node:util';
import postgres from 'postgres';
import {SignJWT,importJWK} from 'jose';
import {seedPlan,world} from './lib-settings-flow.mjs';
import {makeFixtures} from './lib-pg-fixtures.mjs';

const [mode,socketDir,database]=process.argv.slice(2);
if(mode!=='local'||!socketDir||!database)throw new Error('usage: local <socket-dir> <database>');
const admin=postgres({host:socketDir,user:'postgres',database,max:4,onnotice:()=>{}});
const NAMES=['maker','owner','cust','staff','bowner'];
const P=Object.fromEntries(NAMES.map(n=>[n,uuid()]));
const PLAN=uuid(),PROFILE=uuid();
const run=uuid().slice(0,8),W='c10_sw_w_'+run;
await admin.unsafe(`CREATE ROLE ${W} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE IN ROLE c10_app_writer`);
const w=postgres({host:socketDir,user:W,database,max:4,onnotice:()=>{}});
const w2=postgres({host:socketDir,user:W,database,max:1,onnotice:()=>{}});
const w3=postgres({host:socketDir,user:W,database,max:1,onnotice:()=>{}});
const S=k=>'synthetic-'+k;
// N-4 binding: no trust key is pinned until the last section (replay_close_routed); as() binds the subject once a key is pinned
let signKey=null;const ISS='https://synthetic-idp.invalid/auth/v1',AUD='authenticated',KID='sw-'+run;
const token=async k=>new SignJWT({session_id:uuid()}).setProtectedHeader({alg:'ES256',kid:KID}).setIssuer(ISS).setAudience(AUD).setSubject(S(k)).setIssuedAt().setExpirationTime('5m').sign(signKey);
const as=(k,f,conn=w)=>conn.begin(async tx=>{if(signKey)await tx`SELECT * FROM api.bind_subject(${await token(k)})`;return f(tx);});
const code=e=>e?.code?`${e.code}:${e.message}`:String(e?.message??e);
const refusal=async f=>{try{const r=await f();return typeof r==='string'?r:'OK';}catch(e){return code(e);}};
const results={};
const section=async(name,f)=>{const r={};results[name]=r;try{await f(r);}catch(e){r.error=code(e);}};
let nk=0;const key=t=>`sw-${t}-${run}-${++nk}`;
const live=()=>new Date(Date.now()-20);
const iso=d=>d.toISOString();
const ROLLBACK=new Error('rollback');
const rolledBack=async f=>{let out;try{await admin.begin(async tx=>{out=await f(tx);throw ROLLBACK;});}catch(e){if(e!==ROLLBACK)return code(e);}return out;};
const settle=ps=>Promise.allSettled(ps).then(rs=>rs.map(r=>r.status==='fulfilled'?(r.value?.replayed?'REPLAYED':'OK'):`${r.reason?.code}:${r.reason?.message}`).sort());
const HELPER='api._create_native_site(uuid,uuid,text,text,text,timestamptz,uuid,uuid,text,char)';
const CREATE='api.create_site(text,uuid,uuid,uuid,text,text,timestamptz,text,text)';
const HIER='api.provision_business_hierarchy(text,uuid,uuid,jsonb)';

// ---- public writers through the restricted LOGIN role
const entity=(who,X,o,db=w)=>db`SELECT * FROM api.provision_legal_entity(${S(who)},${X.T}::uuid,${X.R}::uuid,'Synthetic Legal Name','XTS','XJ-SYNTH',NULL,${o.key},
  ${live()}::timestamptz,${o.evidence}::uuid)`.then(r=>r[0]);
const business=(who,X,o,db=w)=>db`SELECT * FROM api.provision_business(${S(who)},${X.T}::uuid,${X.R}::uuid,${o.entity}::uuid,${o.name??'Synthetic Business'},
  ${PROFILE}::uuid,'EN','XTS','UTC',${o.key},${live()}::timestamptz)`.then(r=>r[0]);
const createSite=(who,X,o,db=w)=>db`SELECT * FROM api.create_site(${S(who)},${X.T}::uuid,${X.R}::uuid,${o.business}::uuid,${o.name??'Synthetic Site'},${o.kind??'SHOP'},
  ${o.at??live()}::timestamptz,${o.code},${o.key})`.then(r=>r[0]);
const lifecycle=(who,X,o,db=w)=>db`SELECT * FROM api.transition_business_lifecycle(${S(who)},${X.T}::uuid,${X.R}::uuid,${o.business}::uuid,${o.transition},
  ${live()}::timestamptz,'synthetic reason',${fx.review.artifact}::uuid,${[fx.recon.artifact]}::uuid[],${o.expected}::bigint,${key('lc')})`.then(r=>r[0]);
const closeSite=(who,X,o,db=w)=>db`SELECT * FROM api.close_site(${S(who)},${X.T}::uuid,${X.R}::uuid,${o.site}::uuid,${o.at??live()}::timestamptz,'Synthetic close',
  ${fx.review.artifact}::uuid,${[fx.recon.artifact]}::uuid[],${o.expected??0}::int,${o.key??key('close')})`.then(r=>r[0]);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// a backend of this suite's login role is waiting on a lock (heavyweight or advisory), polled for up to 10 s
const lockWait=async()=>{for(let i=0;i<100;i++){const [r]=await admin`SELECT count(*)::int n FROM pg_stat_activity WHERE usename=${W} AND wait_event_type='Lock' AND wait_event='advisory'`;
  if(r.n>0)return true;await sleep(100);}return false;};
// a backend of this suite's login role is waiting, not granted, on exactly the tenant authority barrier (pol.take_authority_barrier's key)
const barrierWait=async T=>{for(let i=0;i<100;i++){const [r]=await admin`WITH k AS (SELECT hashtextextended('authority|'||lower(${T}::text),0) v)
    SELECT count(*)::int n FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid,k WHERE a.usename=${W} AND l.locktype='advisory' AND NOT l.granted
      AND l.objsubid=1 AND l.classid::bigint=((k.v>>32)&4294967295) AND l.objid::bigint=(k.v&4294967295)`;
  if(r.n>0)return true;await sleep(100);}return false;};
const preflight=(who,X,req,db=w)=>db`SELECT * FROM api.preflight_business_hierarchy(${S(who)},${X.T}::uuid,${X.R}::uuid,${db.json(req)}::jsonb)`.then(r=>r[0]);
const hierarchy=(who,X,req,db=w)=>db`SELECT * FROM api.provision_business_hierarchy(${S(who)},${X.T}::uuid,${X.R}::uuid,${db.json(req)}::jsonb)`.then(r=>r[0]);
const bversion=async b=>(await admin`SELECT version FROM org.business WHERE id=${b}`)[0].version;
const H=(o={})=>({entity_selector:{entity_id:o.entity??ENT},setup_key:o.key??'sw-h-'+run,effective_from:iso(o.at??live()),
  businesses:[{business_key:o.bkey??'shop',business_name:'Synthetic Hierarchy Shop',profile_version_id:PROFILE,locale:'EN',timezone:'UTC',
    sites:o.sites??[{site_code:'HS-1-'+run,site_name:'Synthetic Hierarchy Site One',site_kind:'SHOP',locations:[{location_code:'H-ROOM',location_kind:'STORE_ROOM'}]},
                    {site_code:'HS-2-'+run,site_name:'Synthetic Hierarchy Site Two',site_kind:'WAREHOUSE',locations:[]}]}]});
const withDigest=async req=>({...req,preflight_digest:(await preflight('owner',A,req)).intent_digest});
// every SITE scope of a site, and whether the pair is well formed (one scope, same entity/business as a BUSINESS scope that covers it)
const pairs=async sites=>(await admin`SELECT s.id, count(r.id)::int scopes,
    bool_and(r.entity_id=bs.entity_id AND r.valid_from=s.effective_from AND r.valid_from>=bs.valid_from
             AND (bs.valid_to IS NULL OR (r.valid_to IS NOT NULL AND r.valid_to<=bs.valid_to))) ok
  FROM org.site s LEFT JOIN iam.scope_registry r ON r.tenant_id=s.tenant_id AND r.scope_kind='SITE' AND r.site_id=s.id
  LEFT JOIN iam.scope_registry bs ON bs.tenant_id=s.tenant_id AND bs.scope_kind='BUSINESS' AND bs.business_id=s.business_id
  WHERE s.id = ANY(${sites}::uuid[]) GROUP BY s.id`).map(r=>({scopes:r.scopes,ok:r.ok}));
// no SITE scope anywhere outlives (or is not covered by) a BUSINESS scope of its business
const orphanScopes=async()=>(await admin`SELECT count(*)::int n FROM iam.scope_registry r WHERE r.scope_kind='SITE' AND NOT EXISTS (
  SELECT FROM iam.scope_registry b WHERE b.tenant_id=r.tenant_id AND b.scope_kind='BUSINESS' AND b.business_id=r.business_id AND b.entity_id=r.entity_id
    AND b.valid_from<=r.valid_from AND (b.valid_to IS NULL OR (r.valid_to IS NOT NULL AND r.valid_to<=b.valid_to)))`)[0].n;
const sitesWithoutScope=async()=>(await admin`SELECT count(*)::int n FROM org.site s WHERE NOT EXISTS (SELECT FROM iam.scope_registry r
  WHERE r.tenant_id=s.tenant_id AND r.scope_kind='SITE' AND r.site_id=s.id)`)[0].n;

let A,B,ENT,ENTB,fx={},biz={};
try {
// ================================================================= world =================================================================
await seedPlan(admin,P,PLAN);
A=await world(admin,P,PLAN,'sw-a',['owner','cust','staff']);
B=await world(admin,P,PLAN,'sw-b',['bowner']);
for(const a of ['ProvisionLegalEntity','ProvisionBusiness','CreateSite','ProvisionBusinessHierarchy','TransitionBusinessLifecycle','CloseSite']){
  await A.grant('owner',a);await B.grant('bowner',a);}
const CUST_GRANT=await A.grant('cust','CreateSite');
// N-2
await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${PROFILE},1,now(),now(),${'synthetic-sw-'+run},
  ${admin.json({family:'PROFILE',schema_version:'profile.v1',artifact_hash:'c'.repeat(64),effective_from:'2026-01-01T00:00:00Z',
    parameters:{profile_key:'synthetic-sw-'+run,required_methods:['fixture'],conditional_methods:[],excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
// N-3
const old=new Date(Date.now()-3600_000),fA=makeFixtures(admin,P.maker);
for(const t of ['review','recon','legal'])fx[t]=await fA.seedEvidence(A.T,A.R,old,{key:'sw-'+t+'-'+run,body:JSON.stringify({sw:t,run})});
fx.legalB=await fA.seedEvidence(B.T,B.R,old,{key:'sw-legalb-'+run,body:JSON.stringify({sw:'legalb',run})});
ENT=(await entity('owner',A,{key:key('le'),evidence:fx.legal.artifact})).entity_id;
ENTB=(await entity('bowner',B,{key:key('le'),evidence:fx.legalB.artifact})).entity_id;
for(const t of ['main','race','paused','archived','arch_race','bounded','rc'])biz[t]=(await business('owner',A,{entity:ENT,key:key('b-'+t),name:'Synthetic '+t})).business_id;
biz.b=(await business('bowner',B,{entity:ENTB,key:key('b-b')})).business_id;

// ================================================================= census =================================================================
await section('census',async c=>{
  const fns=await admin`SELECT n.nspname||'.'||p.proname f, p.prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND p.prolang IN (SELECT oid FROM pg_language WHERE lanname IN ('plpgsql','sql'))`;
  const site=/insert\s+into\s+org\.site\s*\(/i, scope=/insert\s+into\s+iam\.scope_registry\s*\([^)]*\)\s*values\s*\(\s*[^,]+,\s*[^,]+,\s*'SITE'/i;
  c.org_site_writers=fns.filter(r=>site.test(r.prosrc)).map(r=>r.f).sort();
  c.site_scope_writers=fns.filter(r=>scope.test(r.prosrc)).map(r=>r.f).sort();
  c.callers=fns.filter(r=>r.prosrc.includes('api._create_native_site(')).map(r=>r.f).sort();
  c.dynamic_sql_mentions=fns.filter(r=>/execute\s/i.test(r.prosrc)&&/org\.site\b/i.test(r.prosrc)&&/insert/i.test(r.prosrc)).map(r=>r.f).sort();
  const attrs=async f=>(await admin`SELECT pg_get_userbyid(p.proowner) owner, p.prosecdef definer, p.proconfig::text config,
      has_function_privilege('c10_app_writer',p.oid,'EXECUTE') app_writer, has_function_privilege('c10_app_reader',p.oid,'EXECUTE') app_reader,
      has_function_privilege('public',p.oid,'EXECUTE') public FROM pg_proc p WHERE p.oid=${f}::regprocedure`)[0];
  c.helper=await attrs(HELPER);c.create_site=await attrs(CREATE);c.hierarchy=await attrs(HIER);
  c.table_privileges=(await admin`SELECT array_agg(r||':'||t||':'||p ORDER BY r,t,p) a FROM unnest(ARRAY['c10_app_writer','c10_app_reader']) r,
    unnest(ARRAY['org.site','iam.scope_registry']) t, unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p WHERE has_table_privilege(r,t,p)`)[0].a;
  c.direct_helper_call=await refusal(()=>w`SELECT * FROM api._create_native_site(${A.T}::uuid,${biz.main}::uuid,'X','X','SHOP',now(),${P.owner}::uuid,${uuid()}::uuid,'x',${'0'.repeat(64)})`);
  c.direct_site_insert=await refusal(()=>w`INSERT INTO org.site (id) VALUES (${uuid()})`);
  c.direct_scope_insert=await refusal(()=>w`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from) VALUES (${uuid()},${A.T},'SITE',now())`);
  // K-4 order in the helper and in both wrappers (positions in the function body)
  // every token present (strpos>0) and in order
  const [o]=await admin`SELECT
      strpos(h.prosrc,'pol.require_read_committed()')>0
      AND strpos(h.prosrc,'pol.require_read_committed()') < strpos(h.prosrc,'org.lock_business_scopes(p_tenant, p_business)')
      AND strpos(h.prosrc,'org.lock_business_scopes(p_tenant, p_business)') < strpos(h.prosrc,'at := clock_timestamp()')
      AND strpos(h.prosrc,'at := clock_timestamp()') < strpos(h.prosrc,'api._live_instant(p_effective_from, at)')
      AND strpos(h.prosrc,'api._live_instant(p_effective_from, at)') < strpos(h.prosrc,'FROM iam.scope_registry r')
      AND strpos(h.prosrc,'FROM iam.scope_registry r') < strpos(h.prosrc,'INSERT INTO org.site') helper,
      strpos(c.prosrc,'api._mint(')>0
      AND strpos(c.prosrc,'api._mint(') < strpos(c.prosrc,'pg_advisory_xact_lock(hashtextextended(''org.site:''')
      AND strpos(c.prosrc,'pg_advisory_xact_lock(hashtextextended(''org.site:''') < strpos(c.prosrc,'api._create_native_site(') create_site,
      strpos(y.prosrc,'pol.take_authority_barrier(p_tenant)')>0
      AND strpos(y.prosrc,'pol.take_authority_barrier(p_tenant)') < strpos(y.prosrc,'org.entity_scope:')
      AND strpos(y.prosrc,'org.entity_scope:') < strpos(y.prosrc,'sas.resource_admission(')
      AND strpos(y.prosrc,'sas.resource_admission(') < strpos(y.prosrc,'api._provision_business(')
      AND strpos(y.prosrc,'api._provision_business(') < strpos(y.prosrc,'api._create_native_site(') hierarchy
    FROM pg_proc h, pg_proc c, pg_proc y WHERE h.oid=${HELPER}::regprocedure AND c.oid=${CREATE}::regprocedure AND y.oid=${HIER}::regprocedure`;
  c.lock_order=o;
});

// ================================================================= direct (CreateSite) ====================================================
await section('direct',async d=>{
  const at=live(),k=key('site'),o={business:biz.main,code:'D-1-'+run,key:k,at};
  const r1=await createSite('owner',A,o);
  d.created={replayed:r1.replayed,pair:await pairs([r1.site_id])};
  const [row]=await admin`SELECT s.idempotency_key=${k} key, s.name, s.state, s.version, s.actor_id=${P.owner} actor,
      (SELECT action_key FROM iam.scope_decision x WHERE x.id=s.authority_decision_id) decision_action,
      r.id=${r1.site_scope_id} scope_id, r.business_id=${biz.main} business, r.valid_to IS NULL open_ended, s.created_at>=s.effective_from created_after_effective
    FROM org.site s JOIN iam.scope_registry r ON r.site_id=s.id WHERE s.id=${r1.site_id}`;
  d.row=row;
  const r2=await createSite('owner',A,o);
  d.replay={replayed:r2.replayed,same_site:r2.site_id===r1.site_id,same_scope:r2.site_scope_id===r1.site_scope_id};
  d.changed_payload=await refusal(()=>createSite('owner',A,{...o,name:'Changed'}));
  d.other_actor=await refusal(()=>createSite('cust',A,o));
  d.rows=(await admin`SELECT (SELECT count(*) FROM org.site WHERE tenant_id=${A.T} AND business_id=${biz.main})::int sites,
    (SELECT count(*) FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='SITE' AND business_id=${biz.main})::int scopes`)[0];
  d.nfc_name=await (async()=>{const r=await createSite('owner',A,{business:biz.main,code:'D-NFC-'+run,key:key('site'),name:'Café Site'});
    return (await admin`SELECT name=normalize(name,NFC) AND name='Café Site' ok FROM org.site WHERE id=${r.site_id}`)[0].ok;})();
});

// ================================================================= composite (ProvisionBusinessHierarchy) =================================
await section('composite',async c=>{
  const req=await withDigest(H());
  const r=await hierarchy('owner',A,req);
  c.created={replayed:r.replayed,businesses:r.business_ids.length,sites:r.site_ids.length,locations:r.location_ids.length,pairs:await pairs(r.site_ids)};
  const rows=await admin`SELECT s.site_code, s.idempotency_key, s.payload_hash, s.business_id=${r.business_ids[0]} business, s.actor_id=${P.owner} actor,
      (SELECT action_key FROM iam.scope_decision x WHERE x.id=s.authority_decision_id) decision_action
    FROM org.site s WHERE s.id = ANY(${r.site_ids}::uuid[]) ORDER BY s.site_code`;
  const [hr]=await admin`SELECT occurrence_id, intent_digest, result_manifest, result_manifest_digest,
      result_manifest_digest=encode(sha256(convert_to(result_manifest::text,'UTF8')),'hex') digest_ok FROM org.hierarchy_setup_receipt WHERE id=${r.setup_receipt_id}`;
  const expHash=async sc=>(await admin`SELECT api._payload_hash(jsonb_build_object('action','ProvisionBusinessHierarchy','intent_digest',${hr.intent_digest}::text,'site_code',${sc}::text)) h`)[0].h;
  c.site_rows=[];for(const x of rows)c.site_rows.push({key_ok:(x.idempotency_key==='hierarchy:'+hr.occurrence_id+':'+x.site_code),hash_ok:x.payload_hash===await expHash(x.site_code),
    business:x.business,actor:x.actor,decision_action:x.decision_action});
  const man=hr.result_manifest.businesses[0].sites;
  c.manifest={digest_ok:hr.digest_ok,
    sites_match:JSON.stringify(man.map(s=>s.site_id).sort())===JSON.stringify([...r.site_ids].sort()),
    scopes_match:(await admin`SELECT count(*)::int n FROM iam.scope_registry WHERE scope_kind='SITE' AND id = ANY(${man.map(s=>s.site_scope_id)}::uuid[])
      AND site_id = ANY(${r.site_ids}::uuid[])`)[0].n===man.length};
  const again=await hierarchy('owner',A,req);
  c.replay={replayed:again.replayed,same_receipt:again.setup_receipt_id===r.setup_receipt_id,same_sites:JSON.stringify(again.site_ids)===JSON.stringify(r.site_ids)};
  c.rows_after_replay=(await admin`SELECT count(*)::int n FROM org.site WHERE id = ANY(${r.site_ids}::uuid[]) OR site_code IN (${'HS-1-'+run},${'HS-2-'+run})`)[0].n;
});

// ================================================================= collision (cross route) ================================================
await section('collision',async c=>{
  c.create_after_hierarchy=await refusal(()=>createSite('owner',A,{business:biz.main,code:'HS-1-'+run,key:key('site')}));
  c.hierarchy_after_create=await refusal(async()=>hierarchy('owner',A,await withDigest(H({key:'sw-hc-'+run,bkey:'hc',sites:[{site_code:'D-1-'+run,site_name:'Clash',site_kind:'SHOP',locations:[]}]}))));
  // concurrent: a CreateSite and a hierarchy name the same new code
  const codeX='X-1-'+run,req=await withDigest(H({key:'sw-hx-'+run,bkey:'hx',sites:[{site_code:codeX,site_name:'Race',site_kind:'SHOP',locations:[]}]}));
  // which refusal the loser gets depends on timing (the hierarchy pre-check or the table's unique key): both are the same 23505 collision
  c.concurrent=(await settle([createSite('owner',A,{business:biz.race,code:codeX,key:key('site')},w2),hierarchy('owner',A,req,w3)])).map(x=>x.startsWith('23505:')?'23505':x).sort();
  c.concurrent_rows=(await admin`SELECT count(*)::int n FROM org.site WHERE tenant_id=${A.T} AND site_code=${codeX}`)[0].n;
  c.concurrent_pairs=await pairs((await admin`SELECT array_agg(id) a FROM org.site WHERE tenant_id=${A.T} AND site_code=${codeX}`)[0].a??[]);
  c.receipts_for_failed=(await admin`SELECT count(*)::int n FROM org.hierarchy_setup_receipt WHERE tenant_id=${A.T} AND setup_key IN (${'sw-hc-'+run})`)[0].n;
});

// ================================================================= negatives (public writers) =============================================
await section('negatives',async n=>{
  n.other_tenant_business=await refusal(()=>createSite('owner',A,{business:biz.b,code:'N-1-'+run,key:key('site')}));
  n.no_grant=await refusal(()=>createSite('staff',A,{business:biz.main,code:'N-2-'+run,key:key('site')}));
  n.stale_effective=await refusal(()=>createSite('owner',A,{business:biz.main,code:'N-3-'+run,key:key('site'),at:new Date(Date.now()-60_000)}));
  n.future_effective=await refusal(()=>createSite('owner',A,{business:biz.main,code:'N-4-'+run,key:key('site'),at:new Date(Date.now()+60_000)}));
  await lifecycle('owner',A,{business:biz.paused,transition:'PAUSE',expected:await bversion(biz.paused)});
  n.paused_business=await refusal(()=>createSite('owner',A,{business:biz.paused,code:'N-5-'+run,key:key('site')}));
  await lifecycle('owner',A,{business:biz.archived,transition:'ARCHIVE',expected:await bversion(biz.archived)});
  n.archived_business=await refusal(()=>createSite('owner',A,{business:biz.archived,code:'N-6-'+run,key:key('site')}));
  n.unknown_business=await refusal(()=>createSite('owner',A,{business:uuid(),code:'N-7-'+run,key:key('site')}));
  n.hierarchy_stale=await refusal(async()=>hierarchy('owner',A,await withDigest(H({key:'sw-hs-'+run,bkey:'hs',at:new Date(Date.now()-60_000),
    sites:[{site_code:'N-8-'+run,site_name:'Stale',site_kind:'SHOP',locations:[]}]}))));
  n.hierarchy_no_grant=await refusal(async()=>hierarchy('staff',A,await withDigest(H({key:'sw-hn-'+run,bkey:'hn',sites:[{site_code:'N-9-'+run,site_name:'No grant',site_kind:'SHOP',locations:[]}]}))));
  // wrong scope on both public writers (MC04 readback 3.1 "wrong tenant/scope/actor")
  const raceScope=(await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='BUSINESS' AND business_id=${biz.race}`)[0].id;
  n.other_tenant_scope=await refusal(()=>createSite('owner',{...A,R:B.R},{business:biz.main,code:'N-10-'+run,key:key('site')}));
  n.unknown_scope=await refusal(()=>createSite('owner',{...A,R:uuid()},{business:biz.main,code:'N-11-'+run,key:key('site')}));
  // CreateSite authority is root-only (api._prove: root membership and root grant), so any non-root scope is refused, covering or not
  n.scope_not_root=await refusal(()=>createSite('owner',{...A,R:raceScope},{business:biz.main,code:'N-12-'+run,key:key('site')}));
  n.hierarchy_other_tenant_scope=await refusal(async()=>hierarchy('owner',{...A,R:B.R},await withDigest(H({key:'sw-ht-'+run,bkey:'ht',sites:[{site_code:'N-13-'+run,site_name:'Other scope',site_kind:'SHOP',locations:[]}]}))));
  n.hierarchy_unknown_scope=await refusal(async()=>hierarchy('owner',{...A,R:uuid()},await withDigest(H({key:'sw-hu-'+run,bkey:'hu',sites:[{site_code:'N-14-'+run,site_name:'Unknown scope',site_kind:'SHOP',locations:[]}]}))));
  n.hierarchy_scope_not_root=await refusal(async()=>hierarchy('owner',{...A,R:raceScope},await withDigest(H({key:'sw-hr-'+run,bkey:'hr',sites:[{site_code:'N-15-'+run,site_name:'Business scope',site_kind:'SHOP',locations:[]}]}))));
  // a missing request value: the refusal of the 038 writer (this section runs unchanged on 001-056 for the comparison)
  const raw=(o)=>w`SELECT * FROM api.create_site(${S('owner')},${A.T}::uuid,${A.R}::uuid,${o.business}::uuid,${o.name},${o.kind},${live()}::timestamptz,${o.code},${o.key})`;
  const ok={business:biz.main,name:'Synthetic Site',kind:'SHOP',code:'N-16-'+run};
  n.null_business=await refusal(()=>raw({...ok,business:null,key:key('site')}));
  n.null_name=await refusal(()=>raw({...ok,name:null,key:key('site')}));
  n.null_kind=await refusal(()=>raw({...ok,kind:null,key:key('site')}));
  n.null_code=await refusal(()=>raw({...ok,code:null,key:key('site')}));
  n.null_key=await refusal(()=>raw({...ok,key:null}));
  n.written=(await admin`SELECT count(*)::int n FROM org.site WHERE site_code LIKE ${'N-%-'+run}`)[0].n;
});

// ================================================================= interval (bounded BUSINESS scope) =======================================
await section('interval',async v=>{
  // no native writer gives an ACTIVE business a future end; the fixture bounds one site-less business scope (as postgres, rolled back)
  v.bounded=await rolledBack(async tx=>{
    const [b]=await tx`UPDATE iam.scope_registry SET valid_to=date_trunc('second',now())+interval '30 days'
      WHERE tenant_id=${A.T} AND scope_kind='BUSINESS' AND business_id=${biz.bounded} RETURNING valid_to`;
    await tx.unsafe('SET LOCAL ROLE '+W);
    const r=(await tx`SELECT * FROM api.create_site(${S('owner')},${A.T}::uuid,${A.R}::uuid,${biz.bounded}::uuid,'Bounded','SHOP',${live()}::timestamptz,${'V-1-'+run},${key('site')})`)[0];
    await tx`RESET ROLE`;
    const [x]=await tx`SELECT valid_to=${b.valid_to}::timestamptz same_end, valid_to IS NOT NULL bounded FROM iam.scope_registry WHERE id=${r.site_scope_id}`;
    return {site_scope_ends_with_business:x.same_end,bounded:x.bounded};});
  v.after=(await admin`SELECT count(*)::int n FROM org.site WHERE site_code=${'V-1-'+run}`)[0].n;
});

// ================================================================= helper (forged context, as c10_definer) ================================
await section('helper',async h=>{
  // each case: c10_definer, a real decision minted in the same transaction (or a forged one), then the private writer; always rolled back
  const call=(tx,o)=>tx`SELECT * FROM api._create_native_site(${o.tenant??A.T}::uuid,${o.business??biz.main}::uuid,${o.code??'F-'+run},${o.name??'Forged'},'SHOP',
    ${o.at??live()}::timestamptz,${o.actor}::uuid,${o.decision}::uuid,${o.key??key('f')},${o.hash??'0'.repeat(64)})`;
  const asDefiner=(f,iso='READ COMMITTED')=>rolledBack(async tx=>{
    if(iso!=='READ COMMITTED')await tx.unsafe('SET TRANSACTION ISOLATION LEVEL '+iso);
    const mint=async(X,who,action)=>(await tx`SELECT * FROM api._mint(${S(who)},${X.T}::uuid,${X.R}::uuid,${action})`)[0];
    // a REFUSED decision row of this tenant (fixture, written as postgres before the role switch: a refused api._mint raises and keeps no row)
    const [rd]=await tx`INSERT INTO iam.scope_decision (id,tenant_id,version,created_at,updated_at,principal_id,membership_id,scope_id,action_key,allowed,reason_code,policy_version_id,decided_at)
      VALUES (${uuid()},${A.T},1,now(),now(),${P.staff},${A.m.staff},${A.R},'CreateSite',false,'SYNTHETIC_REFUSED',NULL,now()) RETURNING id`;
    tx.refusedDecision=rd.id;
    await tx`SET LOCAL ROLE c10_definer`;
    const r=await refusal(()=>tx.savepoint(sp=>f(sp,mint,tx.refusedDecision)));
    await tx`RESET ROLE`;
    const [c]=await tx`SELECT count(*)::int n FROM org.site WHERE site_code LIKE ${'F-%'+run}`;
    return {refusal:r,written:c.n};});
  h.positive=await asDefiner(async(tx,mint)=>{const m=await mint(A,'owner','CreateSite');const [r]=await call(tx,{actor:m.actor_id,decision:m.authority_decision_id});return r.site_id?'OK':'none';});
  h.missing_context=await asDefiner(async(tx,mint)=>{const m=await mint(A,'owner','CreateSite');return call(tx,{actor:m.actor_id,decision:null});});
  h.not_nfc=await asDefiner(async(tx,mint)=>{const m=await mint(A,'owner','CreateSite');return call(tx,{actor:m.actor_id,decision:m.authority_decision_id,name:'Café'});});
  h.forged_decision=await asDefiner(async(tx,mint)=>{const m=await mint(A,'owner','CreateSite');return call(tx,{actor:m.actor_id,decision:uuid()});});
  h.other_tenant_decision=await asDefiner(async(tx,mint)=>{const m=await mint(B,'bowner','CreateSite');return call(tx,{actor:m.actor_id,decision:m.authority_decision_id});});
  h.other_actor=await asDefiner(async(tx,mint)=>{const m=await mint(A,'owner','CreateSite');return call(tx,{actor:P.cust,decision:m.authority_decision_id});});
  h.other_action=await asDefiner(async(tx,mint)=>{const m=await mint(A,'owner','ProvisionBusiness');return call(tx,{actor:m.actor_id,decision:m.authority_decision_id});});
  h.refused_decision=await asDefiner(async(tx,mint,rd)=>call(tx,{actor:P.staff,decision:rd}));
  h.stale_time=await asDefiner(async(tx,mint)=>{const m=await mint(A,'owner','CreateSite');return call(tx,{actor:m.actor_id,decision:m.authority_decision_id,at:new Date(Date.now()-60_000)});});
  h.other_tenant_business=await asDefiner(async(tx,mint)=>{const m=await mint(A,'owner','CreateSite');return call(tx,{actor:m.actor_id,decision:m.authority_decision_id,business:biz.b});});
  h.decision_tenant_mismatch=await asDefiner(async(tx,mint)=>{const m=await mint(B,'bowner','CreateSite');return call(tx,{tenant:B.T,business:biz.main,actor:m.actor_id,decision:m.authority_decision_id});});
  h.earlier_transaction_decision=await asDefiner(async tx=>{const [d]=await tx`SELECT actor_id,authority_decision_id FROM org.site WHERE tenant_id=${A.T} AND site_code=${'D-1-'+run}`;
    return call(tx,{actor:d.actor_id,decision:d.authority_decision_id});});
  h.repeatable_read=await asDefiner(async(tx,mint)=>{const m=await mint(A,'owner','CreateSite');return call(tx,{actor:m.actor_id,decision:m.authority_decision_id});},'REPEATABLE READ');
});

// ================================================================= concurrency ============================================================
await section('concurrency',async c=>{
  // same key, same payload: one site, one replay
  const o={business:biz.race,code:'C-1-'+run,key:key('site'),at:live()};
  c.same_key=await settle([createSite('owner',A,o,w2),createSite('owner',A,o,w3)]);
  c.same_key_rows=(await admin`SELECT count(*)::int n FROM org.site WHERE tenant_id=${A.T} AND site_code=${o.code}`)[0].n;
  // CreateSite racing ARCHIVE of its (site-less) business: never both, five rounds on fresh businesses
  c.archive_race=[];
  for(let i=0;i<5;i++){
    const b=(await business('owner',A,{entity:ENT,key:key('b-ar'),name:'Synthetic race '+i})).business_id;
    const v=await bversion(b);
    const out=await settle([createSite('owner',A,{business:b,code:`C-AR-${i}-${run}`,key:key('site')},w2),lifecycle('owner',A,{business:b,transition:'ARCHIVE',expected:v},w3)]);
    const [s]=await admin`SELECT (SELECT state FROM org.business WHERE id=${b}) state, (SELECT count(*) FROM org.site WHERE business_id=${b})::int sites`;
    c.archive_race.push(out.includes('OK')&&out.filter(x=>x==='OK').length===1&&((s.state==='ARCHIVED'&&s.sites===0)||(s.state==='ACTIVE'&&s.sites===1)));
  }
  c.orphan_site_scopes=await orphanScopes();
  c.sites_without_scope=await sitesWithoutScope();
});

// ================================================================= replay_close ===========================================================
await section('replay_close',async q=>{
  const fresh=async t=>{const o={business:biz.rc,code:`RC-${t}-${run}`,key:key('site'),at:live()};const r=await createSite('owner',A,o);
    await sleep(80);   // a lifecycle event never takes effect before the site was created (org.site_lifecycle_contiguous)
    return {o,site:r.site_id,scope:r.site_scope_id};};
  const same=(x,r)=>({replayed:r?.replayed===true,same_site:r?.site_id===x.site,same_scope:r?.site_scope_id===x.scope});
  const state=async x=>(await admin`SELECT (SELECT count(*) FROM org.site WHERE tenant_id=${A.T} AND idempotency_key=${x.o.key})::int sites,
      (SELECT count(*) FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='SITE' AND site_id=${x.site})::int scopes,
      (SELECT valid_to IS NOT NULL FROM iam.scope_registry WHERE id=${x.scope}) scope_ended,
      (SELECT count(*) FROM org.site_lifecycle WHERE tenant_id=${A.T} AND site_id=${x.site} AND kind='CLOSE')::int closes`)[0];
  // CloseSite in flight first: its transaction stays open holding the tenant authority barrier exclusively (taken first, before the lifecycle
  // and per-business locks); the replay of the original CreateSite waits on that barrier (shared, in api._mint/_prove), then returns the
  // original pair. CloseSite's effective_at is fixed before the wait, so lockWait must return well within the 5 s live window (~4.7 s margin)
  {const x=await fresh('cf');let done=false,rep;
    const out=await w3.begin(async tx=>{const c=await closeSite('owner',A,{site:x.site},tx);
      rep=createSite('owner',A,x.o,w2).then(r=>{done=true;return r;},e=>{done=true;return {error:code(e)};});
      const waited=await lockWait();return {close:c.state,replay_waited:waited,replay_done_before_close_commit:done};});
    const r=await rep;q.close_first={...out,replay:r?.error??same(x,r),after:await state(x)};}
  // the replay in flight first: its transaction stays open holding the barrier shared; CloseSite waits for it exclusively, then closes
  {const x=await fresh('rf');let done=false,cl;
    const out=await w2.begin(async tx=>{const r=await createSite('owner',A,x.o,tx);
      cl=closeSite('owner',A,{site:x.site},w3).then(c=>{done=true;return c.state;},e=>{done=true;return code(e);});
      const waited=await lockWait();return {replay:same(x,r),close_waited:waited,close_done_before_replay_commit:done};});
    q.replay_first={...out,close:await cl,after:await state(x)};}
  // started together; serialised by the tenant authority barrier, so each round runs one of the two orders; five rounds on fresh sites;
  // afterwards the replay still returns the original pair
  q.race=[];
  for(let i=0;i<5;i++){
    const x=await fresh('r'+i);
    const out=await settle([createSite('owner',A,x.o,w2),closeSite('owner',A,{site:x.site},w3)]);
    const again=same(x,await createSite('owner',A,x.o));const s=await state(x);
    q.race.push(out.join()==='OK,REPLAYED'&&again.replayed&&again.same_site&&again.same_scope&&s.sites===1&&s.scopes===1&&s.scope_ended===true&&s.closes===1);
  }
  q.orphan_site_scopes=await orphanScopes();
  q.sites_without_scope=await sitesWithoutScope();
});

// ================================================================= hierarchy_recheck ======================================================
// MC04 bounded readback 2 section 2 (ii), C017-COV-2: a controlled test-only barrier after the first site/location pair, before the second
// site's helper. Two requests of two sites each (no batch-size or capacity claim; no business timing value).
await section('hierarchy_recheck',async v=>{
  // NON-NATIVE fixture: an AFTER INSERT trigger on org.location takes and releases a session advisory lock that this suite holds (the barrier);
  // the schema is dropped below whatever happens. The live-time floor and the clock are not changed.
  const FX='sw_fx_'+run,BAR=[73173,Number.parseInt(run.slice(0,6),16)];
  const gate=postgres({host:socketDir,user:'postgres',database,max:1,onnotice:()=>{}});
  await admin.unsafe(`CREATE SCHEMA ${FX}`);
  try{
    await admin.unsafe(`CREATE FUNCTION ${FX}.barrier() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_lock(${BAR[0]},${BAR[1]});
      PERFORM pg_advisory_unlock(${BAR[0]},${BAR[1]}); RETURN NULL; END $$`);
    await admin.unsafe(`CREATE TRIGGER ${FX}_barrier AFTER INSERT ON org.location FOR EACH ROW WHEN (NEW.location_code = 'HR-BARRIER-${run}') EXECUTE FUNCTION ${FX}.barrier()`);
    const two=p=>[{site_code:`HR-${p}-1-${run}`,site_name:'Recheck One',site_kind:'SHOP',locations:[{location_code:'HR-BARRIER-'+run,location_kind:'STORE_ROOM'}]},
                  {site_code:`HR-${p}-2-${run}`,site_name:'Recheck Two',site_kind:'SHOP',locations:[]}];
    // every row a hierarchy writes, by tenant A (sections run one after another)
    const rows=async()=>(await admin`SELECT (SELECT count(*) FROM org.business WHERE tenant_id=${A.T})::int business,
        (SELECT count(*) FROM org.business_entity WHERE tenant_id=${A.T})::int association,(SELECT count(*) FROM org.locale_policy WHERE tenant_id=${A.T})::int locale,
        (SELECT count(*) FROM org.site WHERE tenant_id=${A.T})::int site,(SELECT count(*) FROM org.location WHERE tenant_id=${A.T})::int location,
        (SELECT count(*) FROM iam.scope_registry WHERE tenant_id=${A.T})::int scope,(SELECT count(*) FROM ops.occurrence WHERE tenant_id=${A.T})::int occurrence,
        (SELECT count(*) FROM aud.audit_record WHERE tenant_id=${A.T})::int audit,(SELECT count(*) FROM org.hierarchy_setup_receipt WHERE tenant_id=${A.T})::int hierarchy_receipt,
        (SELECT count(*) FROM ops.command_receipt WHERE tenant_id=${A.T})::int command_receipt`)[0];
    const delta=(a,b)=>Object.fromEntries(Object.keys(a).map(k=>[k,b[k]-a[k]]));
    // the barrier is reached: a backend of this suite's role waits on exactly this advisory lock (polled up to 10 s)
    const reached=async()=>{for(let i=0;i<100;i++){const [r]=await admin`SELECT count(*)::int n FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid
        WHERE a.usename=${W} AND l.locktype='advisory' AND NOT l.granted AND l.classid=${BAR[0]} AND l.objid=${BAR[1]}`;if(r.n>0)return true;await sleep(100);}return false;};
    const through=async(req,holdUntil)=>{await gate`SELECT pg_advisory_lock(${BAR[0]},${BAR[1]})`;
      const call=hierarchy('owner',A,req,w2).then(r=>({ok:r}),e=>({error:code(e)}));
      const hit=await reached();await holdUntil();await gate`SELECT pg_advisory_unlock(${BAR[0]},${BAR[1]})`;return {hit,out:await call};};
    // (1) the first site/location pair is written, then the barrier holds the transaction until the effective_from is more than 5 s old
    const slow=await withDigest(H({key:'sw-hrs-'+run,bkey:'hrs',sites:two('S')}));
    const eff=Date.parse(slow.effective_from),before=await rows();
    const s=await through(slow,async()=>{while(Date.now()-eff<5600)await sleep(100);});
    const after=await rows();
    v.slow={barrier_reached:s.hit,released_after_5s:Date.now()-eff>5000,refusal:s.out.error??'OK',delta:delta(before,after),
      committed_for_key:(await admin`SELECT (SELECT count(*) FROM ops.command_receipt WHERE tenant_id=${A.T} AND action_key='ProvisionBusinessHierarchy' AND idempotency_key=${'sw-hrs-'+run})::int
        + (SELECT count(*) FROM org.hierarchy_setup_receipt WHERE tenant_id=${A.T} AND setup_key=${'sw-hrs-'+run})::int n`)[0].n,
      orphan_site_scopes:await orphanScopes(),sites_without_scope:await sitesWithoutScope()};
    // (2) the same failed key with a freshly validated request (new effective_from and preflight digest) provisions, and replays
    const again=await withDigest(H({key:'sw-hrs-'+run,bkey:'hrs',sites:two('S')}));
    const g=await hierarchy('owner',A,again),gr=await hierarchy('owner',A,again);
    v.reuse_failed_key={fresh_effective_from:again.effective_from!==slow.effective_from,replayed:g.replayed,sites:g.site_ids.length,locations:g.location_ids.length,
      pairs:await pairs(g.site_ids),replay:{replayed:gr.replayed,same_receipt:gr.setup_receipt_id===g.setup_receipt_id,same_sites:gr.site_ids.join()===g.site_ids.join()}};
    // (3) in the window: the barrier holds 1 s, both sites are provisioned with a correct manifest, and the request replays
    const fast=await withDigest(H({key:'sw-hrf-'+run,bkey:'hrf',sites:two('F')}));
    const f=await through(fast,()=>sleep(1000));const r=f.out.ok;
    const [m]=await admin`SELECT result_manifest m, result_manifest_digest d, encode(sha256(convert_to(result_manifest::text,'UTF8')),'hex') re FROM org.hierarchy_setup_receipt WHERE id=${r.setup_receipt_id}`;
    const ms=m.m.businesses.flatMap(b=>b.sites);
    const rr=await hierarchy('owner',A,fast);
    v.fast={barrier_reached:f.hit,replayed:r.replayed,sites:r.site_ids.length,locations:r.location_ids.length,pairs:await pairs(r.site_ids),
      manifest:{digest_ok:m.d===m.re&&m.d===r.result_manifest_digest,sites_match:ms.map(x=>x.site_id).join()===r.site_ids.join(),
        locations_match:ms.flatMap(x=>x.locations.map(l=>l.location_id)).join()===r.location_ids.join(),first_site_locations:ms[0].locations.length},
      replay:{replayed:rr.replayed,same_receipt:rr.setup_receipt_id===r.setup_receipt_id,same_digest:rr.result_manifest_digest===r.result_manifest_digest,
        same_sites:rr.site_ids.join()===r.site_ids.join(),same_locations:rr.location_ids.join()===r.location_ids.join()}};
  }finally{
    await gate.end().catch(()=>{});
    await admin.unsafe(`DROP SCHEMA ${FX} CASCADE`);
  }
  v.fixture_dropped=(await admin`SELECT count(*)::int n FROM pg_trigger WHERE tgname LIKE ${'sw_fx_%'}`)[0].n===0;
});

// ================================================================= rollback ===============================================================
await section('rollback',async r=>{
  const req=await withDigest(H({key:'sw-rb-'+run,bkey:'rb',sites:[{site_code:'R-1-'+run,site_name:'Rollback',site_kind:'SHOP',locations:[{location_code:'R-ROOM',location_kind:'STORE_ROOM'}]}]}));
  const before=(await admin`SELECT count(*)::int n FROM aud.audit_record WHERE tenant_id=${A.T}`)[0].n;
  const siteScopesBefore=(await admin`SELECT count(*)::int n FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='SITE'`)[0].n;
  r.hierarchy_fault_after_site=await rolledBack(async tx=>{
    await tx`CREATE FUNCTION pg_temp.sw_fault() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected fault after site pair' USING ERRCODE='P0001'; END $$`;
    await tx`CREATE TRIGGER sw_fault BEFORE INSERT ON org.location FOR EACH ROW EXECUTE FUNCTION pg_temp.sw_fault()`;
    await tx.unsafe('SET LOCAL ROLE '+W);
    const e=await refusal(()=>tx.savepoint(sp=>sp`SELECT * FROM api.provision_business_hierarchy(${S('owner')},${A.T}::uuid,${A.R}::uuid,${tx.json(req)}::jsonb)`));
    await tx`RESET ROLE`;
    const [n]=await tx`SELECT (SELECT count(*) FROM org.site WHERE site_code=${'R-1-'+run})::int sites,
      (SELECT count(*) FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='SITE')::int-${siteScopesBefore}::int scopes,
      (SELECT count(*) FROM org.business WHERE setup_key LIKE ${'sw-rb-'+run+':%'})::int businesses,
      (SELECT count(*) FROM org.hierarchy_setup_receipt WHERE setup_key=${'sw-rb-'+run})::int receipts,
      (SELECT count(*) FROM aud.audit_record WHERE tenant_id=${A.T})::int audit`;
    return {refusal:e,sites:n.sites,scopes:n.scopes,businesses:n.businesses,receipts:n.receipts,audit_unchanged:n.audit===before};});
  r.create_fault_on_scope=await rolledBack(async tx=>{
    await tx`CREATE FUNCTION pg_temp.sw_fault2() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected fault on the SITE scope' USING ERRCODE='P0001'; END $$`;
    await tx`CREATE TRIGGER sw_fault2 BEFORE INSERT ON iam.scope_registry FOR EACH ROW WHEN (NEW.scope_kind='SITE') EXECUTE FUNCTION pg_temp.sw_fault2()`;
    await tx.unsafe('SET LOCAL ROLE '+W);
    const e=await refusal(()=>tx.savepoint(sp=>sp`SELECT * FROM api.create_site(${S('owner')},${A.T}::uuid,${A.R}::uuid,${biz.main}::uuid,'Fault','SHOP',${live()}::timestamptz,${'R-2-'+run},${key('site')})`));
    await tx`RESET ROLE`;
    const [n]=await tx`SELECT count(*)::int sites FROM org.site WHERE site_code=${'R-2-'+run}`;
    return {refusal:e,sites:n.sites};});
  r.after=(await admin`SELECT (SELECT count(*) FROM org.site WHERE site_code IN (${'R-1-'+run},${'R-2-'+run}))::int sites`)[0].sites;
  r.sites_without_scope=await sitesWithoutScope();
});

// ================================================================= audit ==================================================================
await section('audit',async a=>{
  a.chain_A=(await admin`SELECT ok, first_broken_seq FROM aud.verify_audit_chain(${A.T}::uuid)`)[0];
  a.hierarchy_one_per_receipt=(await admin`SELECT count(*)::int n FROM org.hierarchy_setup_receipt h WHERE h.tenant_id=${A.T}
    AND (SELECT count(*) FROM aud.audit_record x WHERE x.tenant_id=h.tenant_id AND x.occurrence_id=h.occurrence_id)<>1`)[0].n;
  a.hierarchy_receipts=(await admin`SELECT count(*)::int n FROM org.hierarchy_setup_receipt WHERE tenant_id=${A.T} AND setup_key IN (${'sw-h-'+run},${'sw-hrf-'+run},${'sw-hrs-'+run})`)[0].n;
});

// ================================================================= replay_close_routed ====================================================
// MC04 bounded readback 2 section 2 (i), C017-COV-1, through the command routes (receipt and audit): runs LAST because it pins a SYNTHETIC
// ES256 subject trust key (N-4, as the scoped-authority suite does), after which every writer needs a bound subject.
await section('replay_close_routed',async q=>{
  const custGrant=CUST_GRANT;
  await A.grant('owner','RevokeAuthority');await A.grant('owner','ResumeSite');
  {const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'P-256'});const j=publicKey.export({format:'jwk'});
    await admin`INSERT INTO iam.subject_trust_key (issuer,audience,kid,algorithm,public_x,public_y) VALUES (${ISS},${AUD},${KID},'ES256',${Buffer.from(j.x,'base64url')},${Buffer.from(j.y,'base64url')})`;
    signKey=await importJWK({...privateKey.export({format:'jwk'}),alg:'ES256'},'ES256');}
  const cmdCreate=(who,o,conn=w)=>as(who,tx=>tx`SELECT * FROM api.command_create_site(${S(who)},${A.T}::uuid,${A.R}::uuid,${o.business}::uuid,${o.name??'Synthetic Site'},'SHOP',
    ${o.at}::timestamptz,${o.code},${o.key})`.then(r=>r[0]),conn);
  const closeIn=(tx,who,o)=>tx`SELECT * FROM api.command_close_site(${S(who)},${A.T}::uuid,${A.R}::uuid,${o.site}::uuid,${o.at??live()}::timestamptz,'Synthetic close',
    ${fx.review.artifact}::uuid,${[fx.recon.artifact]}::uuid[],${o.expected??0}::int,${o.key})`.then(r=>r[0]);
  const cmdClose=(who,o,conn=w)=>as(who,tx=>closeIn(tx,who,o),conn);
  const fresh=async(t,who='owner')=>{const o={business:biz.rc,code:`RR-${t}-${run}`,key:key('rsite'),at:live()};const r=await cmdCreate(who,o);
    await sleep(80);   // org.site_lifecycle_contiguous: a lifecycle event never takes effect before the site was created
    return {o,site:r.site_id,scope:r.site_scope_id,receipt:r.command_receipt_id,audit:r.audit_seq,close:key('rclose')};};
  const same=(x,r)=>({replayed:r?.replayed===true,same_site:r?.site_id===x.site,same_scope:r?.site_scope_id===x.scope,
    same_receipt:r?.command_receipt_id===x.receipt,same_audit:r?.audit_seq===x.audit});
  const totals=async()=>(await admin`SELECT (SELECT count(*) FROM org.site WHERE tenant_id=${A.T})::int site,
      (SELECT count(*) FROM iam.scope_registry WHERE tenant_id=${A.T})::int scope,(SELECT count(*) FROM org.site_lifecycle WHERE tenant_id=${A.T})::int lifecycle,
      (SELECT count(*) FROM ops.command_receipt WHERE tenant_id=${A.T})::int receipt,(SELECT count(*) FROM ops.occurrence WHERE tenant_id=${A.T})::int occurrence,
      (SELECT count(*) FROM aud.audit_record WHERE tenant_id=${A.T})::int audit,(SELECT count(*) FROM sas.support_revocation WHERE tenant_id=${A.T})::int support_revocation`)[0];
  const delta=(a,b)=>Object.fromEntries(Object.keys(a).map(k=>[k,b[k]-a[k]]));
  // the site after the race: one site and its original scope, ended at the close instant (never extended), one CLOSE event with one receipt and
  // one audit record, and the current lifecycle read CLOSED
  const state=async(x,closeAt)=>(await admin`SELECT (SELECT count(*) FROM org.site WHERE tenant_id=${A.T} AND idempotency_key=${x.o.key})::int sites,
      (SELECT count(*) FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='SITE' AND site_id=${x.site})::int scopes,
      (SELECT id=${x.scope} FROM iam.scope_registry WHERE tenant_id=${A.T} AND scope_kind='SITE' AND site_id=${x.site} ORDER BY valid_from LIMIT 1) original_scope,
      (SELECT valid_to=${closeAt}::timestamptz FROM iam.scope_registry WHERE id=${x.scope}) scope_ends_at_close,
      (SELECT count(*) FROM org.site_lifecycle WHERE tenant_id=${A.T} AND site_id=${x.site})::int events,
      (SELECT count(*) FROM org.site_lifecycle WHERE tenant_id=${A.T} AND site_id=${x.site} AND kind='CLOSE')::int closes,
      (SELECT count(*) FROM ops.command_receipt WHERE tenant_id=${A.T} AND action_key='CloseSite' AND idempotency_key=${x.close})::int close_receipts,
      (SELECT count(*) FROM aud.audit_record a JOIN ops.command_receipt c ON (c.tenant_id,c.occurrence_id)=(a.tenant_id,a.occurrence_id)
        WHERE c.tenant_id=${A.T} AND c.action_key='CloseSite' AND c.idempotency_key=${x.close})::int close_audit,
      (SELECT count(*) FROM ops.command_receipt WHERE tenant_id=${A.T} AND action_key='CreateSite' AND idempotency_key=${x.o.key})::int create_receipts,
      org.site_state(${A.T}::uuid,${x.site}::uuid,clock_timestamp()) current_state`)[0];
  // (1) CloseSite in flight first (it holds the tenant authority barrier exclusively); the replay waits on it (shared), then returns the original
  {const x=await fresh('cf'),at=live(),t0=await totals();let done=false,rep;
    const out=await as('owner',async tx=>{const c=await closeIn(tx,'owner',{site:x.site,at,key:x.close});
      rep=cmdCreate('owner',x.o,w2).then(r=>{done=true;return r;},e=>{done=true;return {error:code(e)};});
      const waited=await barrierWait(A.T);return {close:c.state,replay_waited:waited,replay_done_before_close_commit:done};},w3);
    const r=await rep;q.close_first={...out,replay:r?.error??same(x,r),after:await state(x,at),delta:delta(t0,await totals())};}
  // (2) the replay in flight first (its transaction holds the barrier shared); CloseSite waits for it exclusively, then closes
  {const x=await fresh('rf'),at=live(),t0=await totals();let done=false,cl;
    const out=await as('owner',async tx=>{const r=(await tx`SELECT * FROM api.command_create_site(${S('owner')},${A.T}::uuid,${A.R}::uuid,${x.o.business}::uuid,
        'Synthetic Site','SHOP',${x.o.at}::timestamptz,${x.o.code},${x.o.key})`)[0];
      cl=cmdClose('owner',{site:x.site,at,key:x.close},w3).then(c=>{done=true;return c.state;},e=>{done=true;return code(e);});
      const waited=await barrierWait(A.T);return {replay:same(x,r),close_waited:waited,close_done_before_replay_commit:done};},w2);
    q.replay_first={...out,close:await cl,after:await state(x,at),delta:delta(t0,await totals())};
    // after the close: the replay still returns only the original identity (history, not a current ACTIVE site) and writes nothing;
    // a changed payload under the same key is refused; the closed site cannot be closed again (no reopen, no second effect)
    const t1=await totals();
    q.after_close={replay:same(x,await cmdCreate('owner',x.o)),
      changed_payload:await refusal(()=>cmdCreate('owner',{...x.o,name:'Synthetic Site Changed'})),
      close_again:await refusal(()=>cmdClose('owner',{site:x.site,expected:1,key:key('rclose')})),
      reopen:await refusal(()=>as('owner',tx=>tx`SELECT * FROM api.command_resume_site(${S('owner')},${A.T}::uuid,${A.R}::uuid,${x.site}::uuid,${live()}::timestamptz,
        ${[fx.recon.artifact]}::uuid[],${fx.review.artifact}::uuid,1,${key('rresume')})`)),
      state:await state(x,at),delta:delta(t1,await totals())};}
  // (3) revoked actor: cust creates a site, owner closes it; cust's replay of its own key returns the original (positive control); owner revokes
  // cust's CreateSite grant and the same replay is refused; after a fresh grant (restoration) the replay again returns only the original identity
  {const x=await fresh('rv','cust');await cmdClose('owner',{site:x.site,key:x.close});
    const t0=await totals(),before=same(x,await cmdCreate('cust',x.o)),tb=await totals();
    const rv=await as('owner',tx=>tx`SELECT * FROM api.revoke_authority(${S('owner')},${A.T}::uuid,${custGrant}::uuid,'synthetic revocation',${key('rrev')})`.then(r=>r[0]));
    const t1=await totals(),replay=await refusal(()=>cmdCreate('cust',x.o)),t2=await totals();
    await sleep(50);await A.grant('cust','CreateSite',{from:new Date()});await sleep(50);
    const restored=await cmdCreate('cust',x.o).then(r=>same(x,r),e=>code(e)),t3=await totals();
    q.revoked_actor={before_revocation:before,before_delta:delta(t0,tb),revoked:!!rv,replay,delta:delta(t1,t2),
      restored,restored_delta:delta(t2,t3),
      original_kept:(await admin`SELECT count(*)::int n FROM org.site WHERE id=${x.site} AND idempotency_key=${x.o.key}`)[0].n};}
  q.orphan_site_scopes=await orphanScopes();
  q.sites_without_scope=await sitesWithoutScope();
});

// ================================================================= expected ===============================================================
const RC='C1E03:live authority checks require READ COMMITTED isolation; a transaction snapshot taken earlier cannot prove current authority';
const PRIV={owner:'c10_definer',definer:true,config:'{"search_path=pg_catalog, pg_temp"}'};
const EXPECTED={
  census:{org_site_writers:['api._create_native_site'],site_scope_writers:['api._create_native_site'],
    callers:['api.create_site','api.provision_business_hierarchy'],dynamic_sql_mentions:[],
    helper:{...PRIV,app_writer:false,app_reader:false,public:false},create_site:{...PRIV,app_writer:true,app_reader:false,public:false},
    hierarchy:{...PRIV,app_writer:true,app_reader:false,public:false},table_privileges:null,
    direct_helper_call:'42501:permission denied for function _create_native_site',
    direct_site_insert:'42501:permission denied for schema org',direct_scope_insert:'42501:permission denied for schema iam',
    lock_order:{helper:true,create_site:true,hierarchy:true}},
  direct:{created:{replayed:false,pair:[{scopes:1,ok:true}]},
    row:{key:true,name:'Synthetic Site',state:'ACTIVE',version:'1',actor:true,decision_action:'CreateSite',scope_id:true,business:true,open_ended:true,created_after_effective:true},
    replay:{replayed:true,same_site:true,same_scope:true},changed_payload:'23505:idempotency_key_reused_with_different_payload',
    other_actor:'23505:idempotency_key_reused_by_another_actor',rows:{sites:1,scopes:1},nfc_name:true},
  composite:{created:{replayed:false,businesses:1,sites:2,locations:1,pairs:[{scopes:1,ok:true},{scopes:1,ok:true}]},
    site_rows:[{key_ok:true,hash_ok:true,business:true,actor:true,decision_action:'ProvisionBusinessHierarchy'},
               {key_ok:true,hash_ok:true,business:true,actor:true,decision_action:'ProvisionBusinessHierarchy'}],
    manifest:{digest_ok:true,sites_match:true,scopes_match:true},replay:{replayed:true,same_receipt:true,same_sites:true},rows_after_replay:2},
  collision:{create_after_hierarchy:'23505:duplicate key value violates unique constraint "site_tenant_id_site_code_key"',
    hierarchy_after_create:'23505:hierarchy_site_code_already_used',
    concurrent:['23505','OK'],
    concurrent_rows:1,concurrent_pairs:[{scopes:1,ok:true}],receipts_for_failed:0},
  negatives:{other_tenant_business:'23503:site_business_not_active_in_tenant',no_grant:'42501:authority held',
    stale_effective:'23514:effective_time_not_live',future_effective:'23514:effective_time_not_live',
    paused_business:'23503:site_business_not_active_in_tenant',archived_business:'23503:site_business_not_active_in_tenant',
    unknown_business:'23503:site_business_not_active_in_tenant',hierarchy_stale:'23514:effective_time_not_live',
    hierarchy_no_grant:'42501:authority held',
    other_tenant_scope:'42501:authority held',unknown_scope:'42501:authority held',scope_not_root:'42501:authority held',
    hierarchy_other_tenant_scope:'42501:authority held',hierarchy_unknown_scope:'42501:authority held',hierarchy_scope_not_root:'42501:authority held',
    null_business:'23503:site_business_not_active_in_tenant',
    null_name:'23502:null value in column "name" of relation "site" violates not-null constraint',
    null_kind:'23502:null value in column "site_kind" of relation "site" violates not-null constraint',
    null_code:'23502:null value in column "site_code" of relation "site" violates not-null constraint',
    null_key:'23502:null value in column "idempotency_key" of relation "site" violates not-null constraint',written:0},
  interval:{bounded:{site_scope_ends_with_business:true,bounded:true},after:0},
  helper:{positive:{refusal:'OK',written:1},
    missing_context:{refusal:'23514:site_writer_context_missing',written:0},not_nfc:{refusal:'23514:site_name_not_normalized',written:0},
    forged_decision:{refusal:'42501:site_writer_authority_not_current',written:0},other_tenant_decision:{refusal:'42501:site_writer_authority_not_current',written:0},
    other_actor:{refusal:'42501:site_writer_authority_not_current',written:0},other_action:{refusal:'42501:site_writer_authority_not_current',written:0},
    refused_decision:{refusal:'42501:site_writer_authority_not_current',written:0},stale_time:{refusal:'23514:effective_time_not_live',written:0},
    other_tenant_business:{refusal:'23503:site_business_not_active_in_tenant',written:0},
    decision_tenant_mismatch:{refusal:'23503:site_business_not_active_in_tenant',written:0},
    earlier_transaction_decision:{refusal:'42501:site_writer_authority_not_current',written:0},
    repeatable_read:{refusal:RC,written:0}},
  concurrency:{same_key:['OK','REPLAYED'],same_key_rows:1,archive_race:[true,true,true,true,true],orphan_site_scopes:0,sites_without_scope:0},
  replay_close:{
    close_first:{close:'CLOSED',replay_waited:true,replay_done_before_close_commit:false,replay:{replayed:true,same_site:true,same_scope:true},
      after:{sites:1,scopes:1,scope_ended:true,closes:1}},
    replay_first:{replay:{replayed:true,same_site:true,same_scope:true},close_waited:true,close_done_before_replay_commit:false,close:'CLOSED',
      after:{sites:1,scopes:1,scope_ended:true,closes:1}},
    race:[true,true,true,true,true],orphan_site_scopes:0,sites_without_scope:0},
  hierarchy_recheck:{slow:{barrier_reached:true,released_after_5s:true,refusal:'23514:effective_time_not_live',
      delta:{business:0,association:0,locale:0,site:0,location:0,scope:0,occurrence:0,audit:0,hierarchy_receipt:0,command_receipt:0},
      committed_for_key:0,orphan_site_scopes:0,sites_without_scope:0},
    reuse_failed_key:{fresh_effective_from:true,replayed:false,sites:2,locations:1,pairs:[{scopes:1,ok:true},{scopes:1,ok:true}],
      replay:{replayed:true,same_receipt:true,same_sites:true}},
    fast:{barrier_reached:true,replayed:false,sites:2,locations:1,pairs:[{scopes:1,ok:true},{scopes:1,ok:true}],
      manifest:{digest_ok:true,sites_match:true,locations_match:true,first_site_locations:1},
      replay:{replayed:true,same_receipt:true,same_digest:true,same_sites:true,same_locations:true}},fixture_dropped:true},
  rollback:{hierarchy_fault_after_site:{refusal:'P0001:injected fault after site pair',sites:0,scopes:0,businesses:0,receipts:0,audit_unchanged:true},
    create_fault_on_scope:{refusal:'P0001:injected fault on the SITE scope',sites:0},after:0,sites_without_scope:0},
  audit:{chain_A:{ok:true,first_broken_seq:null},hierarchy_one_per_receipt:0,hierarchy_receipts:3},
  replay_close_routed:(()=>{
    const same={replayed:true,same_site:true,same_scope:true,same_receipt:true,same_audit:true};
    const after={sites:1,scopes:1,original_scope:true,scope_ends_at_close:true,events:1,closes:1,close_receipts:1,close_audit:1,create_receipts:1,current_state:'CLOSED'};
    const closeOnce={site:0,scope:0,lifecycle:1,receipt:1,occurrence:1,audit:1,support_revocation:0};
    const none={site:0,scope:0,lifecycle:0,receipt:0,occurrence:0,audit:0,support_revocation:0};
    return {close_first:{close:'CLOSED',replay_waited:true,replay_done_before_close_commit:false,replay:same,after,delta:closeOnce},
      replay_first:{replay:same,close_waited:true,close_done_before_replay_commit:false,close:'CLOSED',after,delta:closeOnce},
      after_close:{replay:same,changed_payload:'23505:idempotency_key_reused_with_different_payload',close_again:'23514:site_state_does_not_allow_close',
        reopen:'23514:site_state_does_not_allow_resume',state:after,delta:none},
      revoked_actor:{before_revocation:same,before_delta:none,revoked:true,replay:'42501:authority held',delta:none,restored:same,restored_delta:none,original_kept:1},orphan_site_scopes:0,sites_without_scope:0};})()};
const diff=(x,y,path,out)=>{
  if(y===null)return out;   // recorded, not pinned here (pinned by tools/b02_gates.py where stable)
  if(x!==null&&y!==null&&typeof x==='object'&&typeof y==='object'&&Array.isArray(x)===Array.isArray(y)){
    for(const k of new Set([...Object.keys(x),...Object.keys(y)]))diff(x[k],y[k],path+'.'+k,out);
  }else if(!util.isDeepStrictEqual(x,y))out.push(path+': got '+JSON.stringify(x)+' expected '+JSON.stringify(y));
  return out;};
const d=diff(JSON.parse(JSON.stringify(results)),EXPECTED,'site_writer_postgres',[]);
console.log(JSON.stringify({site_writer_postgres:d.length?'fail':'pass',...results}));
if(d.length){console.error('site writer mismatch ('+d.length+'):\n'+d.join('\n'));process.exitCode=1;}
} finally {
  await w.end().catch(()=>{});await w2.end().catch(()=>{});await w3.end().catch(()=>{});
  await admin.unsafe(`DROP OWNED BY ${W}`).catch(()=>{});await admin.unsafe(`DROP ROLE IF EXISTS ${W}`).catch(()=>{});
  await admin.end();
}
