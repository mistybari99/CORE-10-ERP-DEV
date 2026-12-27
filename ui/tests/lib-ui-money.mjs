// UI thread money fixtures: what the money screens (B02-D reviews, B04 PROVISIONAL treasury) need before a person can use them, set up exactly
// as the B02/B04 suites set it up (tests/b02-synthetic-harness.mjs, tests/lib-b04.mjs, tests/b04-s11-postgres.mjs), but through BOUND
// adapters (every call binds its signed synthetic token), because the UI harness pins its provider key first.
//   * routeMoney: the B02 restricted policy pipeline for MONETARY actions at the tenant root: the first action through the Owner genesis route
//     (tests/b02-synthetic-harness.mjs routePolicy), each further action through the ordinary route (tests/lib-b04.mjs routeNext): register
//     the action subject, propose (threshold 1000 XTS, two independent reviewers), independently reviewed definition registration and
//     publication (rev1 + rev2), publish, adopt. Returns {action: policyVersionId}.
//   * entity / period: a legal entity has no workspace writer before B04 setup is admitted (FIXTURE insert, as tests/b04-s11-postgres.mjs);
//     a fiscal period (B04 only) through the 067 synthetic publisher under the live synthetic marker (api._publish_synthetic_fiscal_period).
//   * periodLeaf: FIXTURE setup following 097/099 (FIN-079 MC04 correction), as tests/b04-s1-postgres.mjs entityScope + grantPeriod:
//     DefineFiscalPeriod re-proves authority at the entity's current ENTITY scope and a root grant is not inherited (051, R-08 OFF), so the
//     entity gets its ENTITY scope row and each named member an ALLOW DefineFiscalPeriod grant at that leaf (their root grant stays).
// SYNTHETIC data only (currency XTS), a throwaway database.
import {createHash,randomUUID as uuid} from 'node:crypto';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import postgres from 'postgres';
import {settingsArtifactBytes,createApprovalSettingsService} from '../../src/approval-settings.ts';
import {createRestrictedSettingsStore,createRestrictedSettingsAuthority,createRestrictedLifecycle} from '../../src/restricted-runtime-postgres.ts';
import {makeFixtures} from '../../tests/lib-pg-fixtures.mjs';
import {supportHarness} from '../../tests/b02-synthetic-harness.mjs';
import {platformGrant,provisionIsolation,syntheticRoot} from '../../tests/lib-synthetic-root.mjs';

export const ROUTE_MEMBERS=['req','sign','publisher','adopter','rev1','rev2'];
export const DAY=86_400_000;

export function moneyFixtures(H,A,{SH:given}={}){
  const {admin,w,verify,bearer,P}=H;
  const TOK={};const tok=k=>TOK[k];
  const ropts={bindSubject:true};
  const rt={store:createRestrictedSettingsStore(w,verify,ropts),authority:createRestrictedSettingsAuthority(w,verify,ropts),life:createRestrictedLifecycle(w,verify,undefined,ropts)};
  const service=createApprovalSettingsService(rt.store,rt.authority);
  const {seedEvidence}=makeFixtures(admin,P.maker);
  const fresh=async()=>{for(const k of ['owner',...ROUTE_MEMBERS])TOK[k]=await bearer(k);};
  const SH=given??supportHarness({admin,rt,service,seedEvidence,tok,P,A});
  const routeNext=async action=>{
    const approve=async id=>{let last;for(const k of ['rev1','rev2'])last=await SH.vote(k,id);return last;};
    await rt.life.registerActionSubject({authorization:tok('owner'),tenantId:A.T,scopeId:A.R,actionKey:action,subjectKind:'MONETARY'});
    const params={action_key:action,threshold_amount:'1000',currency:'XTS',reviewer_role_keys:['fixture.reviewer'],independent:true,expiry_minutes:30,
      qualification_age_minutes:5,required_reviewer_count:2};
    const v=await service.propose(tok('owner'),A.T,A.R,action,false,params);
    const ev=await seedEvidence(A.T,A.R,A.vf,{key:'route-'+uuid().slice(0,8),body:settingsArtifactBytes(v.parameters).toString('utf8')});
    if(ev.hash!==v.artifactHash)throw new Error('artifact hash mismatch');
    const base={tenantId:A.T,scopeId:A.R,actionKey:action,settingsVersionId:v.id,authorization:tok('req')};
    const reg=await rt.life.requestDefinitionRegistration({...base,reviewUntil:new Date(Date.now()+DAY)});
    const r=await approve(reg.requestId);
    const def=await rt.life.registerDefinition({authorization:tok('req'),tenantId:A.T,scopeId:A.R,approvalId:r.decisionId,versionKey:'route-'+uuid().slice(0,6),
      schemaVersion:'fixture.v1',artifactId:ev.artifact});
    const effFrom=new Date(Math.ceil((Date.now()+3000)/1000)*1000);
    const prq=await rt.life.requestPolicyPublication({...base,proofId:ev.receipt,effectiveFrom:effFrom,effectiveTo:null,reviewUntil:new Date(Date.now()+DAY)});
    const p=await approve(prq.requestId);
    const pub=await rt.life.publishSettings({authorization:tok('publisher'),tenantId:A.T,scopeId:A.R,actionKey:action,settingsVersionId:v.id,approvalId:p.decisionId,
      ruleDefinitionId:def.definitionId,proofId:ev.receipt,effectiveFrom:effFrom,effectiveTo:null,schemaVersion:'fixture.v1'});
    await sleep(Math.max(0,effFrom.getTime()-Date.now()+300));
    await rt.life.adopt({authorization:tok('adopter'),tenantId:A.T,scopeId:A.R,actionKey:action,publicationId:pub.publicationId});
    return pub.policyVersionId;};
  // genesis: true when this world has no approval route yet (the first action takes the Owner genesis route)
  const routeMoney=async(actions,{genesis=true}={})=>{const out={};
    for(const [n,a] of actions.entries()){await fresh();out[a]=n===0&&genesis?(await SH.routePolicy({quorum:2,action:a})).policyVersionId:await routeNext(a);}
    return out;};
  const entity=async(name='Synthetic Trading Ltd',cur='XTS')=>{const E=uuid();
    await admin`INSERT INTO org.legal_entity (id,tenant_id,version,created_at,updated_at,legal_name,registration_ref,base_currency,state,setup_key,jurisdiction_key,effective_from)
      VALUES (${E},${A.T},1,now(),now(),${name},NULL,${cur},'ACTIVE',${'le-'+E.slice(0,8)},'XX',now()-interval '30 days')`;return E;};
  const period=(E,s,e)=>admin`SELECT api._publish_synthetic_fiscal_period(${A.T}::uuid,${E}::uuid,${s}::date,${e}::date) AS id`.then(r=>r[0].id);
  const periodLeaf=async(E,members)=>{const leaf=uuid();
    await admin`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,entity_id,valid_from) VALUES (${leaf},${A.T},'ENTITY',${E},now()-interval '1 day')`;
    for(const who of members)await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,
      valid_from,valid_to,effect) VALUES (${uuid()},${A.T},1,now(),now(),${A.m[who]},'DefineFiscalPeriod',${leaf},now(),NULL,'ALLOW')`;
    return leaf;};
  return {SH,routeMoney,entity,period,periodLeaf,fresh};
}

// ---- the DEV demo workspace on a throwaway database (C10-FLOW, #421; one shared harness file, because a helper of its own is no allowed path) ----
// C10-FLOW (lane L4-demo, Center H-21.32 (3)): the DEV demo workspace on a throwaway local database, made the way it is made on Protected DEV:
//   1. the migration chain up to the file before the demo seed (001..N-1);
//   2. a migration owner shaped like the hosted one (NOSUPERUSER, CREATEROLE, BYPASSRLS, owner of the CORE 10 objects, ADMIN only on c10_definer);
//   3. the live synthetic marker (tests/lib-synthetic-root.mjs), a pinned SYNTHETIC sign-in key, one sign-in for "the Owner";
//   4. deploy/supabase/preview/bootstrap-owner.sql, unchanged;
//   5. the rest of the chain, the demo seed in it, as ONE unit rendered by deploy/supabase/render_increment.py (the protected batch).
// SYNTHETIC data only; nothing here can reach a hosted database (a Unix socket directory is the only address it takes).
const root=fileURLToPath(new URL('../..',import.meta.url));
export const SEED=readdirSync(join(root,'migrations')).find(f=>/^\d{3}_demo_bakery_seed\.sql$/.test(f));
export const SEED_NUMBER=Number(SEED.slice(0,3));
const LAST=readdirSync(join(root,'migrations')).filter(f=>f.endsWith('.sql')).length;
export const seedSql=()=>readFileSync(join(root,'migrations',SEED),'utf8');
export const DEMO_KEY='demo-preview-owner';

// A private PostgreSQL container for one test file, with one database migrated to the file before the seed (and `extra` bare copies of it).
// `body(socketDir)` is the rest of the test, run as a child process so that the container always stops.
export function withPostgres(file,args,copies=['flow']) {
  return JSON.parse(execFileSync('python3',['-c',String.raw`
import json, os, subprocess, sys, tempfile, shutil
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
file, before, copies, args = sys.argv[1], int(sys.argv[2]), json.loads(sys.argv[3]), json.loads(sys.argv[4])
with tempfile.TemporaryDirectory(prefix='core10-flow-') as tmp:
    sock=Path(tmp)/'socket'; sock.mkdir(); chain=Path(tmp)/'migrations'; chain.mkdir()
    for f in sorted(Path('migrations').glob('*.sql'))[:before]: shutil.copy(f,chain)
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE '+copies[0]); psql(run_pg.migration_sql(chain),db=copies[0])
        for c in copies[1:]: psql('CREATE DATABASE '+c+' TEMPLATE '+copies[0])
        r=subprocess.run(['node',file,str(sock),*args],stdout=subprocess.PIPE,text=True)
        sys.stdout.write(r.stdout)
        if r.returncode: raise SystemExit(r.returncode)
    finally:
        subprocess.run([*run_pg.docker,'stop','--time','20',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`,file,String(SEED_NUMBER-1),JSON.stringify(copies),JSON.stringify(args)],{cwd:root,encoding:'utf8',maxBuffer:1<<26,stdio:['ignore','pipe','inherit']}));
}

// `owner`: the provider subject of the one eligible sign-in, "the Owner".
export async function demoWorkspace(host,database,owner=uuid()) {
  const connect=(user='postgres',notices=[])=>postgres({host,user,database,max:4,onnotice:n=>notices.push(n.message)});
  const admin=connect(),OWNER_ROLE='c10_flow_owner_'+uuid().slice(0,8);
  const tmp=mkdtempSync(join(tmpdir(),'c10-flow-'));
  // One simple-query message in one implicit transaction, as deploy/supabase/apply-simple.mjs sends it. Returns the notices.
  const apply=async text=>{const notices=[],s=connect(OWNER_ROLE,notices);try{await s.unsafe(text).simple();return notices;}finally{await s.end();}};
  // The batch may open a schema (175: com), as the hosted batches with 084, 088, 091, 092 and 095 did.
  // Two test files, or two databases of one file, share the cluster's roles; the grants below are per database.
  await admin.unsafe(`CREATE ROLE ${OWNER_ROLE} LOGIN NOSUPERUSER CREATEROLE BYPASSRLS NOCREATEDB NOREPLICATION;
    GRANT c10_definer TO ${OWNER_ROLE} WITH ADMIN TRUE, INHERIT FALSE, SET FALSE;
    GRANT CREATE ON DATABASE ${database} TO ${OWNER_ROLE};
    CREATE SCHEMA auth; CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, is_anonymous boolean NOT NULL DEFAULT false, created_at timestamptz,
      last_sign_in_at timestamptz, deleted_at timestamptz, banned_until timestamptz);
    GRANT USAGE ON SCHEMA auth TO ${OWNER_ROLE}; GRANT SELECT ON auth.users TO ${OWNER_ROLE};
    DO $$ DECLARE r record; su oid := 'postgres'::regrole; BEGIN
      FOR r IN SELECT n.nspname FROM pg_namespace n WHERE n.nspowner=su AND n.nspname NOT IN ('information_schema','public','auth') AND n.nspname NOT LIKE 'pg\\_%' LOOP
        EXECUTE format('ALTER SCHEMA %I OWNER TO ${OWNER_ROLE}', r.nspname); END LOOP;
      FOR r IN SELECT c.oid::regclass AS o FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relowner=su AND c.relkind IN ('r','p','S','v','m','f')
          AND n.nspowner='${OWNER_ROLE}'::regrole AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype IN ('e','a','i')) LOOP
        EXECUTE format('ALTER TABLE %s OWNER TO ${OWNER_ROLE}', r.o); END LOOP;
      FOR r IN SELECT p.oid::regprocedure AS o, p.prokind FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.proowner=su AND n.nspowner='${OWNER_ROLE}'::regrole
          AND NOT p.prosecdef AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e') LOOP
        EXECUTE format('ALTER %s %s OWNER TO ${OWNER_ROLE}', CASE r.prokind WHEN 'p' THEN 'PROCEDURE' WHEN 'a' THEN 'AGGREGATE' ELSE 'FUNCTION' END, r.o); END LOOP;
      FOR r IN SELECT t.oid::regtype AS o FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE t.typowner=su AND n.nspowner='${OWNER_ROLE}'::regrole AND t.typtype IN ('d','e','r') LOOP
        EXECUTE format('ALTER TYPE %s OWNER TO ${OWNER_ROLE}', r.o); END LOOP;
    END $$`);
  const arm=()=>provisionIsolation(admin,database);
  const signIn=()=>admin`INSERT INTO auth.users (id,email,created_at,last_sign_in_at) VALUES (${owner},'owner@shop.synthetic',now(),now())`;
  const bootstrap=()=>apply(readFileSync(join(root,'deploy/supabase/preview/bootstrap-owner.sql'),'utf8'));
  // The seed and whatever follows it (or the seed alone), as the protected batch renders it.
  const batch=(last=LAST)=>{const out=join(tmp,'unit.sql'),
    r=spawnSync('python3',['deploy/supabase/render_increment.py',SEED_NUMBER===last?String(last):`${SEED_NUMBER}-${last}`,out],{cwd:root,encoding:'utf8'});
    if(r.status)throw new Error(r.stderr);return readFileSync(out,'utf8');};
  // The same file once more, outside the ledger, with the grant the batch gives for the unit only.
  const again=()=>apply(`GRANT c10_definer TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;\n${seedSql()}\nREVOKE c10_definer FROM CURRENT_USER;`);
  const census=async()=>Object.fromEntries((await admin`SELECT n.nspname||'.'||c.relname AS t,
      (xpath('/row/c/text()',query_to_xml(format('SELECT count(*) AS c FROM %I.%I',n.nspname,c.relname),false,true,'')))[1]::text::bigint AS n
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','p') AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast')`).map(r=>[r.t,Number(r.n)]));
  const delta=(x,y)=>Object.fromEntries([...new Set([...Object.keys(x),...Object.keys(y)])].map(k=>[k,(y[k]??0)-(x[k]??0)]).filter(([,v])=>v).sort(([a],[b])=>a<b?-1:1));
  const end=async()=>{rmSync(tmp,{recursive:true,force:true});await admin.end();};
  return {admin,apply,arm,signIn,bootstrap,batch,again,census,delta,end,owner,OWNER_ROLE};
}

// The approval policies of MONETARY actions at the workspace root, in the workspace's own currency, by the real restricted pipeline (as
// ui/tests/lib-ui-money.mjs, whose policies are in XTS: an approval in another currency than the policy's is refused, 056 CURRENCY_MISMATCH).
// Two independent reviewers. The first policy needs the Owner-ceremony precondition (pol.genesis_route), FIXTURE setup as everywhere.
export async function moneyPolicies(H,A,actions,currency) {
  const {admin,w,verify,P}=H,DAY=86400000,opts={bindSubject:true},tok={};
  const life=createRestrictedLifecycle(w,verify,undefined,opts),service=createApprovalSettingsService(createRestrictedSettingsStore(w,verify,opts),createRestrictedSettingsAuthority(w,verify,opts));
  const {seedEvidence}=makeFixtures(admin,P.maker),until=()=>new Date(Date.now()+DAY);
  for(const [who,list] of [['sign',['approval_settings.read','approval_settings.propose','approval_settings.register_action','pol.genesis.intent']],['publisher',['approval_settings.publish']],
    ['adopter',['approval_settings.adopt']],['req',['RegisterRuleDefinition','PublishPolicy']],['rev1',['ReviewAction']],['rev2',['ReviewAction']]])for(const a of list)await A.grant(who,a);
  for(const [n,actionKey] of actions.entries()) {
    for(const k of ['sign','req','publisher','adopter','rev1','rev2'])tok[k]=await H.bearer(k);
    const at={tenantId:A.T,scopeId:A.R,actionKey};
    const approve=async requestId=>{let last;for(const k of ['rev1','rev2'])last=await life.castReview({authorization:tok[k],tenantId:A.T,requestId,decision:'APPROVE',reason:'synthetic review'});return last.decisionId;};
    await life.registerActionSubject({authorization:tok.sign,...at,subjectKind:'MONETARY'});
    const v=await service.propose(tok.sign,A.T,A.R,actionKey,false,{action_key:actionKey,threshold_amount:'1000',currency,reviewer_role_keys:['fixture.reviewer'],independent:true,
      expiry_minutes:30,qualification_age_minutes:5,required_reviewer_count:2});
    const ev=await seedEvidence(A.T,A.R,A.vf,{key:'route-'+uuid().slice(0,8),body:settingsArtifactBytes(v.parameters).toString('utf8')});
    if(n===0) {
      const decision=uuid(),t=new Date();
      await admin`INSERT INTO iam.scope_decision (id,tenant_id,version,created_at,updated_at,principal_id,membership_id,scope_id,action_key,allowed,reason_code,policy_version_id,decided_at)
        VALUES (${decision},${A.T},1,${t},${t},${P.sign},${A.m.sign},${A.R},'pol.genesis.intent',true,'SYNTHETIC',NULL,${t})`;
      await admin`INSERT INTO pol.genesis_route ${admin({id:uuid(),tenant_id:A.T,scope_id:A.R,family_key:'APPROVAL',schema_version:'fixture.v1',route_version:'CR-B02-GENESIS-028/G2/v1',
        definition_hash:ev.hash,intent_digest:'d'.repeat(64),intent_actor_id:P.sign,authority_decision_id:decision,verification_receipt_id:ev.receipt,created_at:t,expires_at:until()})}`;
    }
    const base={...at,settingsVersionId:v.id,authorization:tok.req};
    const definition=await life.registerDefinition({authorization:tok.req,tenantId:A.T,scopeId:A.R,approvalId:await approve((await life.requestDefinitionRegistration({...base,reviewUntil:until()})).requestId),
      versionKey:'route-'+uuid().slice(0,6),schemaVersion:'fixture.v1',artifactId:ev.artifact});
    const effective={effectiveFrom:new Date(Math.ceil((Date.now()+1500)/1000)*1000),effectiveTo:null};
    const approvalId=await approve((await life.requestPolicyPublication({...base,proofId:ev.receipt,...effective,reviewUntil:until()})).requestId);
    const {publicationId}=await life.publishSettings({authorization:tok.publisher,...at,settingsVersionId:v.id,approvalId,ruleDefinitionId:definition.definitionId,proofId:ev.receipt,
      ...effective,schemaVersion:'fixture.v1'});
    await new Promise(done=>setTimeout(done,Math.max(0,effective.effectiveFrom-Date.now()+200)));
    await life.adopt({authorization:tok.adopter,...at,publicationId});
  }
}

// The stock valuation method by the native route (053 with 132; K-159 (1), K-160): the paper goes in through the console and names MOVING_AVERAGE; the same
// paper with another method is refused. It is also the paper the capability is proved with. No definition, review or approval row is written by hand.
// Every step goes through the console, each by its own signed-in person, with the values the read method_definitions shows that person.
// Harness, not product: the platform root with its two grants, and the release row, which a deployment writes (049).
export const VALUATION={action:'ApproveOpening',schema:'c10.stock-valuation-method.r1',method:'MOVING_AVERAGE'};
// `capability` false: another workspace of this database already had it registered; the platform has one of each (053).
export async function registerMethod(H,{T,R,who,registrar,checker,done,send,read,review,capability=true}) {
  const {admin,P,key}=H,sha=b=>createHash('sha256').update(b).digest('hex'),until=()=>new Date(Date.now()+3600000).toISOString();
  // every value below is one the page shows to that person
  const row=async(k,kind)=>{const rows=(await read(k,'method_definitions')).rows.filter(r=>r.kind===kind);if(rows.length!==1)throw new Error(k+' '+kind+' '+JSON.stringify(rows));return rows[0];};
  const paper=async(version_key,body)=>{
    const bytes=Buffer.from(JSON.stringify(body)),hash=sha(bytes),iso=t=>new Date(t).toISOString().replace(/\.\d+Z$/,'Z');
    const {intent_id}=await done(who,'open_evidence_intent',{intent_kind:'RULE_DEFINITION',intent_key:key('method'),target_key:'method_version_ref',version_key,target_digest:hash,
      expires_at:iso(Date.now()+3600000)});
    const no=await send(who,'register_rule_definition_evidence',{intent_id,quarantine_id:uuid(),expected_content_hash:hash,captured_at:iso(Date.now()-1000),
      source_description:'কাল্পনিক পদ্ধতির কাগজ',content_base64:bytes.toString('base64')},R);
    if(no.status!==200)throw Object.assign(new Error(JSON.stringify(no)),{refusal:[no.status,no.body.reason]});
    return {hash,intent_id,artifact_id:no.body.receipt.artifact_id};
  };
  // 1. the capability: a PASS of the current release, reviewed by one platform person and registered by another. Platform root, release record and the
  //    two platform grants are the demo members file's (E-135): nothing of it is set up here.
  const h=await row(who,'SCHEMA'),names={action_key:h.action_key,version_key:h.version_key,schema_version:h.schema_version};
  const document={family_key:'method_version_ref',...names,handler_key:h.handler_key};
  if(h.action_key!==VALUATION.action||h.schema_version!==VALUATION.schema)throw new Error('another schema is selected: '+h.schema_version);
  const refused_method=await paper(h.version_key,{...document,method:'FIFO'}).then(()=>null,e=>{if(!e.refusal)throw e;return e.refusal;});
  const doc=await paper(h.version_key,{...document,method:VALUATION.method});
  if(capability){
    const release=await row(who,'RELEASE');
    await done(who,'record_release_evidence',{release_id:release.id,environment:release.environment,artifact_id:doc.artifact_id,artifact_hash:doc.hash,test_key:'demo.slice1.release',result:'PASS'});
    const proof=await row(checker,'PROOF');
    await done(checker,'review_capability_registration',{registration_digest:proof.digest,decision:'APPROVE',reason:'synthetic capability review',valid_until:until()});
    const reviewed=await row(registrar,'REVIEW');
    await done(registrar,'register_capability',{action_key:h.action_key,handler_key:h.handler_key,schema_version:h.schema_version,proof_id:proof.id,review_id:reviewed.id});
  }
  // 2. the method: its document, the request, the reviews by other people, the registration
  const {request_id}=await done(who,'request_method_definition',{...names,artifact_id:doc.artifact_id,artifact_hash:doc.hash,intent_id:doc.intent_id,valid_until:until()});
  await review(request_id);
  const decisions=await admin`SELECT id,reviewer_id FROM pol.review_decision WHERE tenant_id=${T} AND request_id=${request_id} ORDER BY reviewed_at DESC`;
  const {definition_id}=await done(who,'register_method_definition',{approval_id:(await row(who,'REQUEST')).approval_id,effective_from:new Date(Date.now()+1500).toISOString()});
  await new Promise(r=>setTimeout(r,1700));
  return {definition_id,requester:P[who],reviewers:decisions.map(d=>d.reviewer_id),refused_method};
}

// ---- a new workspace from zero (C10-FLOW, H-21.39 (4) (5)): nothing of the demo seed or of the demo members option ----
// What a deployment writes, and no command of a person (disclosed): the synthetic platform root and its grants, the catalogue row of a READY profile
// (043 B-3), the sign-ins, and the reserved row of the workspace with its root scope. Then api.provision_independent_tenant makes the first owner, and
// everything else is a command of a signed-in member. Where no public command serves yet, the step is named in `stops` and a synthetic publisher
// bridges it, so that the rest of the path is still proved; when the command opens, the stop goes away by itself.
export async function platformStaff(H,{operator,reviewer,registrar,checker}) {
  const {admin,as,S,P,key,PLAN}=H,root=await syntheticRoot(admin),profile=uuid();
  for(const [who,c] of [[operator,'ProvisionTenant'],[reviewer,'ReviewTenantProvisioning'],[operator,'TransitionActivationLane'],[reviewer,'ReviewActivationLane'],
    [registrar,'RegisterCapability'],[checker,'ReviewCapabilityRegistration']])await platformGrant(admin,root,{principal:P[who],capability:c});
  await admin`INSERT INTO pro.profile_version (id,version,created_at,updated_at,profile_key,definition,state) VALUES (${profile},1,now(),now(),'synthetic-any-shop',${admin.json({family:'PROFILE',
    schema_version:'profile.v1',artifact_hash:'a'.repeat(64),effective_from:'2026-01-01T00:00:00Z',parameters:{profile_key:'synthetic-any-shop',required_methods:[],conditional_methods:[],
    excluded_methods:[],pack_version_ids:[],proof_id:uuid()}})},'READY')`;
  const reviewed=async(action,digest)=>(await as(reviewer,tx=>tx`SELECT review_id FROM api.review_platform_command(${S(reviewer)},${action},${digest},'APPROVE','synthetic review',${new Date(Date.now()+3600000)})`))[0].review_id;
  const [{d:lane}]=await admin`SELECT api._lane_request_digest('INDEPENDENT_ONBOARDING','ACTIVE',0::bigint)::text d`,id=await reviewed('TransitionActivationLane',lane);
  await as(operator,tx=>tx`SELECT * FROM api.transition_activation_lane(${S(operator)},'INDEPENDENT_ONBOARDING','ACTIVE',0::bigint,${id}::uuid,${key('lane')})`);
  // the reserved workspace, and its first owner by the public command after another person's review
  const provision=async(owner,name)=>{
    const T=uuid(),R=uuid(),since=new Date(Date.now()-86400000);
    await admin.begin(async tx=>{
      await tx`INSERT INTO sas.tenant (id,version,created_at,updated_at,name,plan_version_id,state,setup_key,bootstrap_principal_id,bootstrap_fingerprint)
        VALUES (${T},1,${since},${since},${name},${PLAN},'RESERVED',${'new-'+T.slice(0,8)},${P[owner]},${createHash('sha256').update(T).digest('hex')})`;
      await tx`INSERT INTO iam.scope_registry (id,tenant_id,scope_kind,valid_from) VALUES (${R},${T},'TENANT',${since})`;
      await tx`UPDATE sas.tenant SET state='ACTIVE' WHERE id=${T}`;});
    const consent=(await makeFixtures(admin,P[owner]).seedEvidence(T,R,new Date(Date.now()-3600000),{key:'consent',body:'{"consent":"synthetic"}'})).artifact;
    const [{d}]=await admin`SELECT api._independent_provisioning_digest(${T}::uuid,${consent}::uuid)::text d`,ok=await reviewed('ProvisionTenant',d);
    await as(operator,tx=>tx`SELECT * FROM api.provision_independent_tenant(${S(operator)},${T}::uuid,${ok}::uuid,${consent}::uuid,${key('prov')})`);
    // the release record that a method is proved against (049: a deployment writes it)
    await admin`INSERT INTO aud.release_identity (id,tenant_id,version,created_at,updated_at,release_key,repository_artifact_hash,commit_ref,build_manifest_hash,environment)
      VALUES (${uuid()},${T},1,now(),now(),'new-workspace',${'1'.repeat(64)},${'2'.repeat(40)},${'3'.repeat(64)},'SYNTHETIC-LOCAL')`;
    return {T,R};};
  return {provision,profile};
}

// One workspace of any trade, from its reserved row to a shelf that can take goods. `spec` says everything the engine must not assume:
//   {key,name,entity:{name,currency,country,timezone,locale,year:[first,last]},businesses:[{key,name,sites:[{code,name,kind,store}]}],
//    units:[[code,dimension,digits]],accounts:[[code,kind,role?]],conversions:[[from,to,n,d]],parties:[[key,name,role]],
//    items:[{key,name,unit,kind?,use:{<business key>:{...profile}}}],staff:[...names of clerks]}
// People: <key>_owner (first owner), <key>_partner, <key>_approver, the clerks, and the platform's registrar and checker as members without a right.
export async function newWorkspace(H,platform,route,spec,{registrar,checker}) {
  const {admin,bearer,key,P,S,as}=H,who=n=>spec.key+'_'+n,owner=who('owner'),partner=who('partner'),approver=who('approver'),clerks=(spec.staff??[]).map(who),stops={};
  const now=(ms=0)=>new Date(Date.now()+ms).toISOString(),until=()=>now(3600000).replace(/\.\d+Z$/,'Z'),wait=ms=>new Promise(r=>setTimeout(r,ms));
  const {T,R}=await platform.provision(owner,spec.name),fail=(w,op,r)=>Object.assign(new Error(spec.key+': '+w+' '+op+' '+r.status+' '+JSON.stringify(r.body)),{reason:r.body.reason});
  const call=async(w,op,input={},scope=R,extra={})=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(w),body:{tenant_id:T,scope_id:scope,input,...extra}});
  const send=(w,op,input,scope,k=key(op))=>call(w,op,input,scope,{idempotency_key:k});
  const done=async(w,op,input,scope,k)=>{const r=await send(w,op,input,scope,k);if(r.status!==200)throw fail(w,op,r);return r.body.receipt;};
  const read=async(w,op,input,scope)=>{const r=await call(w,op,input,scope);if(r.status!==200)throw fail(w,op,r);return r.body;};
  const review=async id=>{const r=(await read(approver,'reviews')).rows.find(x=>x.id===id||x.request_id===id);if(!r)throw new Error(spec.key+': the approver does not see '+id);
    await done(approver,'review_approve',{request_id:id,expected_request_version:Number(r.request_version),review_stage_key:r.stage_key,request_payload_hash:r.request_payload_hash,
      route_version_id:r.route_version_id,stage_assignment_id:r.stage_assignment_id,reason:'কাল্পনিক: মিলিয়ে দেখা হয়েছে'});};
  // nobody gives oneself a right (051): the Owner gives the partner's, the partner gives the Owner's
  const give=async(from,to,actions,place)=>{for(const action_key of actions)await done(from,place?'grant_authority_below_root':'grant_authority',{subject_id:P[to],action_key,...(place?{place_id:place}:{}),
    valid_from:now(-25),valid_to:now(7200000),effect:'ALLOW',delegable:false});};
  const scopeOf=async(kind,column,id)=>(await admin.unsafe(`SELECT id FROM iam.scope_registry WHERE tenant_id=$1 AND scope_kind=$2 AND ${column}=$3`,[T,kind,id]))[0].id;

  // the people
  for(const w of [partner,approver,...clerks,registrar,checker])await done(owner,'add_member',{principal_id:P[w]});
  await give(owner,partner,['GrantAuthority']);await give(owner,approver,['ReviewAction','TransitionRequest']);
  await give(partner,owner,['ProvisionLegalEntity','ProvisionBusiness','CreateSite','ConfigureLocation','RegisterParty','RegisterItem','PublishConversion',
    'OpenEvidenceIntent','RegisterRuleDefinitionEvidence','RegisterRuleDefinition','RecordEvidence','ApproveOpening','PublishChartOfAccounts','DefineFiscalPeriod','SetAccountRole',
    'AuthorizePurchase','RegisterBankAccount','RecordManualBankTender']);
  // the legal entity, its businesses, their sites and stores
  const e=spec.entity,from=now(-50),{entity_id:entity}=await done(owner,'provision_legal_entity',{legal_name:e.name,base_currency:e.currency,jurisdiction_key:e.country,effective_from:from});
  const leaf=await scopeOf('ENTITY','entity_id',entity),businesses={},sites={},units={},items={},parties={},accounts={};await wait(100);
  for(const b of spec.businesses){
    const {business_id:id}=await done(owner,'provision_business',{entity_id:entity,business_name:b.name,profile_version_id:platform.profile,locale:e.locale,base_currency:e.currency,timezone:e.timezone,effective_from:now(-50)});
    businesses[b.key]={id,scope:await scopeOf('BUSINESS','business_id',id)};await wait(100);
    for(const s of b.sites){
      const {site_id}=await done(owner,'create_site',{business_id:id,site_name:s.name,site_kind:s.kind,site_code:s.code,effective_from:now(-50)});await wait(100);
      const {location_id}=await done(owner,'configure_location',{site_id,location_code:s.store,location_kind:'STORE',effective_from:now(-50)});
      sites[s.code]={id:site_id,scope:await scopeOf('SITE','site_id',site_id),place:location_id,code:s.code,store:s.store,name:s.name,business:b.key};
    }
  }
  // units: the Owner makes them (C-330, K-201). Until the console has the operation the Owner calls the public command itself; without the command a synthetic publisher stands in
  const [{open:unitCommand}]=await admin`SELECT to_regprocedure('api.publish_unit(text,uuid,jsonb,text)') IS NOT NULL AS open`;
  if(unitCommand)await give(partner,owner,['PublishUnit']);
  for(const [unit_code,dimension,precision] of spec.units){
    const input={unit_code,dimension,precision},r=await send(owner,'publish_unit',input);
    if(r.status===200){units[unit_code]=r.body.receipt.unit_id;continue;}
    if(r.body.reason!=='UNIT_REGISTRY_NOT_ADMITTED')throw fail(owner,'publish_unit',r);
    stops[unitCommand?'units_console':'units']=r.body.reason;
    units[unit_code]=unitCommand?(await as(owner,tx=>tx`SELECT * FROM api.publish_unit(${S(owner)},${T}::uuid,${tx.json(input)},${key('unit')})`))[0].unit_id
      :(await admin`SELECT api._publish_synthetic_unit(${T}::uuid,${unit_code},${dimension},${precision}::integer) id`)[0].id;
  }
  // the fiscal year, asked for by the Owner and approved by another person
  await give(partner,owner,['DefineFiscalPeriod','PublishChartOfAccounts','SetAccountRole'],leaf);
  const [starts_on,ends_on]=e.year,asked=await send(owner,'b04_request_period_approval',{entity_id:entity,starts_on,ends_on,reason:'কাল্পনিক অর্থবছর',valid_until:until()});
  if(asked.status===200){await review(asked.body.receipt.request_id);
    const [{id:review_id}]=await admin`SELECT id FROM pol.review_decision WHERE tenant_id=${T} AND request_id=${asked.body.receipt.request_id} ORDER BY reviewed_at DESC LIMIT 1`;
    await done(owner,'b04_define_fiscal_period',{entity_id:entity,starts_on,ends_on,review_id},leaf);}
  else{stops.fiscal_year=asked.body.reason??asked.body.code;await admin`SELECT api._publish_synthetic_fiscal_period(${T}::uuid,${entity}::uuid,${starts_on}::date,${ends_on}::date)`;}
  Object.assign(stops,await chartOfAccounts());
  for(const a of await admin`SELECT id,account_code FROM fin.account WHERE tenant_id=${T}`)accounts[a.account_code]=a.id;
  for(const [code,,role_key] of spec.accounts)if(role_key)await done(owner,'set_account_role',{entity_id:entity,role_key,account_id:accounts[code],expected_revision:0,effective_from:now(-1000)},leaf);

  // what the workspace deals in, and what each of its businesses does with it
  for(const [k,party_name,role_key] of spec.parties)parties[k]=(await done(owner,'register_party',{party_name,role_key})).party_id;
  for(const [a,b,numerator,denominator] of spec.conversions??[])await done(owner,'publish_conversion',{from_uom_id:units[a],to_uom_id:units[b],numerator,denominator,rounding:'HALF_EVEN',effective_from:now(-1000)});
  for(const i of spec.items){
    const id=(await done(owner,'register_item',{item_name:i.name,item_kind:i.kind??'GOODS',base_uom_id:units[i.unit]})).item_id;
    items[i.key]={id,name:i.name,uom:units[i.unit],unit:i.unit,code:(await admin`SELECT item_code c FROM mdm.item WHERE id=${id}`)[0].c};
  }
  // C-311 SetBusinessItemProfile is HELD in the registry until K-200; the command itself is the public one, called by the Owner
  const [held]=await admin`SELECT handler_migration h FROM iam.grantable_action WHERE action_key='SetBusinessItemProfile' AND state='HELD'`;
  if(held){stops.item_profile='ACTION_HELD';await admin`SELECT iam._promote_grantable_action('SetBusinessItemProfile','set_business_item_profile',${held.h},'999')`;}
  else if(platform.itemProfileBridged)stops.item_profile='ACTION_HELD';
  if(held)platform.itemProfileBridged=true;                                    // the registry is one for the whole database
  const profile=async(b,item,use)=>{const q={business_id:businesses[b].id,item_id:items[item].id,expected_revision:0,roles:['SELLABLE'],can_buy:true,can_sell:true,can_stock:true,can_manufacture:false,can_rent:false,
      can_maintain:false,accounting_class:'INVENTORY',tracking_mode:'BULK',expiry_required:false,valuation_method:'MOVING_AVERAGE',negative_stock_allowed:false,stock_uom_id:items[item].uom,
      purchase_uom_id:items[item].uom,sales_uom_id:items[item].uom,effective_from:now(150),...use};
    for(const k of ['purchase_uom_id','sales_uom_id'])q[k]=units[q[k]]??q[k];
    return as(owner,tx=>tx`SELECT * FROM api.set_business_item_profile(${S(owner)},${T}::uuid,${tx.json(q)},${key('profile')})`);};
  for(const k of Object.keys(businesses))await give(partner,owner,['SetBusinessItemProfile'],businesses[k].scope);
  for(const i of spec.items)for(const [b,use] of Object.entries(i.use))await profile(b,i.key,use);
  await wait(200);
  const accountOf=Object.fromEntries(spec.accounts.filter(a=>a[2]).map(([code,,role])=>[role,code]));
  return {T,R,key:spec.key,accountOf,currency:e.currency,timezone:e.timezone,owner,partner,approver,clerks,entity,leaf,businesses,sites,units,items,parties,accounts,stops,call,send,done,read,review,give,profile,now,until};

  // the chart of accounts: its paper through the console, the request and the registration by the public commands of 053 (no console page yet)
  async function chartOfAccounts() {
    const version='shop/1',schema='b04.chart_of_accounts.r1',family='account_definition_ref',bytes=Buffer.from(JSON.stringify({schema_version:schema,chart_key:'shop',scope_id:R,
      accounts:spec.accounts.map(([account_code,account_kind])=>({account_code,account_kind,currency:null,parent_code:null}))})),hash=createHash('sha256').update(bytes).digest('hex');
    const opened=await send(owner,'open_evidence_intent',{intent_kind:'RULE_DEFINITION',intent_key:key('chart'),target_key:family,version_key:version,target_digest:hash,expires_at:until()});
    const paper=opened.status===200?await send(owner,'register_rule_definition_evidence',{intent_id:opened.body.receipt.intent_id,quarantine_id:uuid(),expected_content_hash:hash,
      captured_at:now(-1000).replace(/\.\d+Z$/,'Z'),source_description:'কাল্পনিক হিসাবের খাতা',content_base64:bytes.toString('base64')}):opened;
    const bridge=async stop=>{for(const [code,kind] of spec.accounts)await admin`SELECT api._publish_synthetic_account(${T}::uuid,${entity}::uuid,${code},${kind},NULL::text)`;return stop;};
    if(paper.status!==200)return bridge({chart_paper:paper.body.reason??paper.body.code});
    let request;
    try{request=await as(owner,tx=>tx`SELECT * FROM api.request_method_definition(${S(owner)}::text,${T}::uuid,${R}::uuid,${family}::text,'shop',${version}::text,${schema}::text,
      ${paper.body.receipt.artifact_id}::uuid,${hash}::text,${opened.body.receipt.intent_id}::uuid,${until()}::timestamptz,${key('ask')}::text)`.then(r=>r[0]));}
    catch(x){return bridge({chart_request:x.message.split(':').slice(0,2).join(':')});}
    await review(request.request_id);
    const [{id:approval}]=await admin`SELECT id FROM pol.review_decision WHERE tenant_id=${T} AND request_id=${request.request_id} ORDER BY reviewed_at DESC LIMIT 1`;
    const {definition_id}=await as(owner,tx=>tx`SELECT * FROM api.register_method_definition(${S(owner)}::text,${T}::uuid,${R}::uuid,${family}::text,${approval}::uuid,${new Date(Date.now()+300)}::timestamptz,
      NULL::timestamptz,${key('reg')}::text)`.then(r=>r[0]));await wait(500);
    const plan={entity_id:entity,revision:0,account_definition_ref:definition_id,effective_from:starts_on},ask=await send(owner,'b04_request_chart_approval',{...plan,reason:'কাল্পনিক হিসাবের খাতা',valid_until:until()});
    if(ask.status!==200)return bridge({chart_publish:ask.body.reason??ask.body.code});
    await review(ask.body.receipt.request_id);
    const [{id:review_id}]=await admin`SELECT id FROM pol.review_decision WHERE tenant_id=${T} AND request_id=${ask.body.receipt.request_id} ORDER BY reviewed_at DESC LIMIT 1`;
    await done(owner,'b04_publish_chart_of_accounts',{...plan,review_id},leaf);return {};
  }
}
