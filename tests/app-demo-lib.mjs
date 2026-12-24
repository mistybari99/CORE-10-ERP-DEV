// C10-FLOW (lane L4-demo, Center H-21.32 (3)): the DEV demo workspace on a throwaway local database, made the way it is made on Protected DEV:
//   1. the migration chain up to the file before the demo seed (001..N-1);
//   2. a migration owner shaped like the hosted one (NOSUPERUSER, CREATEROLE, BYPASSRLS, owner of the CORE 10 objects, ADMIN only on c10_definer);
//   3. the live synthetic marker (tests/lib-synthetic-root.mjs), a pinned SYNTHETIC sign-in key, one sign-in for "the Owner";
//   4. deploy/supabase/preview/bootstrap-owner.sql, unchanged;
//   5. the rest of the chain, the demo seed in it, as ONE unit rendered by deploy/supabase/render_increment.py (the protected batch).
// SYNTHETIC data only; nothing here can reach a hosted database (a Unix socket directory is the only address it takes).
import {randomUUID as uuid} from 'node:crypto';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import postgres from 'postgres';
import {createApprovalSettingsService,settingsArtifactBytes} from '../src/approval-settings.ts';
import {createRestrictedLifecycle,createRestrictedSettingsAuthority,createRestrictedSettingsStore} from '../src/restricted-runtime-postgres.ts';
import {makeFixtures} from './lib-pg-fixtures.mjs';
import {provisionIsolation} from './lib-synthetic-root.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
export const SEED=readdirSync(join(root,'migrations')).find(f=>/^\d{3}_demo_bakery_seed\.sql$/.test(f));
export const SEED_NUMBER=Number(SEED.slice(0,3));
const LAST=readdirSync(join(root,'migrations')).filter(f=>f.endsWith('.sql')).length;
export const BATCH=LAST-SEED_NUMBER+1;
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
        subprocess.run([*run_pg.docker,'rm','-f',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`,file,String(SEED_NUMBER-1),JSON.stringify(copies),JSON.stringify(args)],{cwd:root,encoding:'utf8',maxBuffer:1<<26,stdio:['ignore','pipe','inherit']}));
}

// `owner`: the provider subject of the one eligible sign-in, "the Owner".
export async function demoWorkspace(host,database,owner=uuid()) {
  const connect=(user='postgres',notices=[])=>postgres({host,user,database,max:4,onnotice:n=>notices.push(n.message)});
  const admin=connect(),OWNER_ROLE='c10_flow_owner_'+uuid().slice(0,8);
  const tmp=mkdtempSync(join(tmpdir(),'c10-flow-'));
  // One simple-query message in one implicit transaction, as deploy/supabase/apply-simple.mjs sends it. Returns the notices.
  const apply=async text=>{const notices=[],s=connect(OWNER_ROLE,notices);try{await s.unsafe(text).simple();return notices;}finally{await s.end();}};
  // Two test files, or two databases of one file, share the cluster's roles; the grants below are per database.
  await admin.unsafe(`CREATE ROLE ${OWNER_ROLE} LOGIN NOSUPERUSER CREATEROLE BYPASSRLS NOCREATEDB NOREPLICATION;
    GRANT c10_definer TO ${OWNER_ROLE} WITH ADMIN TRUE, INHERIT FALSE, SET FALSE;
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
  // The seed and whatever follows it, as the protected batch renders it.
  const batch=()=>{const last=LAST,out=join(tmp,'unit.sql'),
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
