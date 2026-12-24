// C10-FLOW (lane L4-demo, Center H-21.32 (3)): the DEV demo workspace on a throwaway local database, made the way it is made on Protected DEV:
//   1. the migration chain up to the file before the demo seed (001..N-1);
//   2. a migration owner shaped like the hosted one (NOSUPERUSER, CREATEROLE, BYPASSRLS, owner of the CORE 10 objects, ADMIN only on c10_definer);
//   3. the live synthetic marker (tests/lib-synthetic-root.mjs), a pinned SYNTHETIC sign-in key, one sign-in for "the Owner";
//   4. deploy/supabase/preview/bootstrap-owner.sql, unchanged;
//   5. the rest of the chain, the demo seed in it, as ONE unit rendered by deploy/supabase/render_increment.py (the protected batch).
// SYNTHETIC data only; nothing here can reach a hosted database (a Unix socket directory is the only address it takes).
import {createHash,generateKeyPairSync,randomUUID as uuid} from 'node:crypto';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import postgres from 'postgres';
import {SignJWT,importJWK} from 'jose';
import {provisionIsolation} from './lib-synthetic-root.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
export const SEED=readdirSync(join(root,'migrations')).find(f=>/^\d{3}_demo_bakery_seed\.sql$/.test(f));
export const SEED_NUMBER=Number(SEED.slice(0,3));
const LAST=readdirSync(join(root,'migrations')).filter(f=>f.endsWith('.sql')).length;
export const BATCH=LAST-SEED_NUMBER+1;
export const seedSql=()=>readFileSync(join(root,'migrations',SEED),'utf8');
export const DEMO_KEY='demo-preview-owner',ISSUER='https://demo.flow.test/auth/v1',AUDIENCE='authenticated';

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

export async function demoWorkspace(host,database) {
  const connect=(user='postgres',notices=[])=>postgres({host,user,database,max:4,onnotice:n=>notices.push(n.message)});
  const admin=connect(),run=uuid().slice(0,8),OWNER_ROLE='c10_flow_owner_'+run,APP_ROLE='c10_flow_app_'+run;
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
  const owner=uuid(),pair=generateKeyPairSync('ec',{namedCurve:'P-256'}),jwk={...pair.publicKey.export({format:'jwk'}),kid:'demo-flow',alg:'ES256',use:'sig'};
  const signing=await importJWK({...pair.privateKey.export({format:'jwk'}),alg:'ES256'},'ES256');
  const token=sub=>new SignJWT({session_id:uuid(),role:'authenticated'}).setProtectedHeader({alg:'ES256',kid:jwk.kid}).setIssuer(ISSUER).setAudience(AUDIENCE)
    .setSubject(sub).setIssuedAt().setExpirationTime('10m').sign(signing).then(t=>'Bearer '+t);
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
  return {admin,connect,apply,arm,signIn,bootstrap,batch,again,census,delta,end,owner,jwk,token,APP_ROLE,OWNER_ROLE,database,host,
    sha:t=>createHash('sha256').update(t).digest('hex')};
}
